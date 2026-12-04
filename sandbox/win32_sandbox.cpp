#ifndef WIN32_LEAN_AND_MEAN
#define WIN32_LEAN_AND_MEAN
#endif
#ifndef NOMINMAX
#define NOMINMAX
#endif

#include <windows.h>
#include <shellapi.h>

#include <cstdint>
#include <cstdlib>
#include <filesystem>
#include <fstream>
#include <iostream>
#include <limits>
#include <optional>
#include <string>
#include <vector>

namespace {

constexpr DWORD kExitTimeout = 124;
constexpr DWORD kExitSandboxSetupError = 125;
constexpr DWORD kExitMemoryLimit = 137;

struct Options {
  DWORD timeout_ms = 10000;
  std::uint64_t memory_mb = 256;
  std::optional<std::wstring> cwd;
  std::optional<std::wstring> report_file;
  std::wstring executable;
  std::vector<std::wstring> args;
};

struct UniqueHandle {
  HANDLE handle = nullptr;
  UniqueHandle() = default;
  explicit UniqueHandle(HANDLE h) : handle(h) {}
  ~UniqueHandle() { reset(); }
  UniqueHandle(const UniqueHandle&) = delete;
  UniqueHandle& operator=(const UniqueHandle&) = delete;
  UniqueHandle(UniqueHandle&& other) noexcept : handle(other.handle) {
    other.handle = nullptr;
  }
  UniqueHandle& operator=(UniqueHandle&& other) noexcept {
    if (this != &other) {
      reset();
      handle = other.handle;
      other.handle = nullptr;
    }
    return *this;
  }
  void reset(HANDLE h = nullptr) {
    if (handle != nullptr && handle != INVALID_HANDLE_VALUE) {
      CloseHandle(handle);
    }
    handle = h;
  }
  [[nodiscard]] bool valid() const {
    return handle != nullptr && handle != INVALID_HANDLE_VALUE;
  }
};

std::string WideToUtf8(const std::wstring& input) {
  if (input.empty()) return {};
  const int needed = WideCharToMultiByte(
      CP_UTF8, 0, input.data(), static_cast<int>(input.size()), nullptr, 0, nullptr, nullptr);
  if (needed <= 0) return {};
  std::string out(static_cast<std::size_t>(needed), '\0');
  WideCharToMultiByte(
      CP_UTF8, 0, input.data(), static_cast<int>(input.size()), out.data(), needed, nullptr, nullptr);
  return out;
}

std::wstring QuoteWindowsArg(const std::wstring& arg) {
  if (arg.empty()) return L"\"\"";
  const bool needs_quotes = arg.find_first_of(L" \t\n\v\"") != std::wstring::npos;
  if (!needs_quotes) return arg;

  std::wstring quoted;
  quoted.push_back(L'"');
  for (auto it = arg.begin();; ++it) {
    std::size_t backslashes = 0;
    while (it != arg.end() && *it == L'\\') {
      ++it;
      ++backslashes;
    }
    if (it == arg.end()) {
      quoted.append(backslashes * 2, L'\\');
      break;
    }
    if (*it == L'"') {
      quoted.append(backslashes * 2 + 1, L'\\');
      quoted.push_back(L'"');
    } else {
      quoted.append(backslashes, L'\\');
      quoted.push_back(*it);
    }
  }
  quoted.push_back(L'"');
  return quoted;
}

std::wstring BuildCommandLine(const std::wstring& exe, const std::vector<std::wstring>& args) {
  std::wstring cmd = QuoteWindowsArg(exe);
  for (const auto& arg : args) {
    cmd.push_back(L' ');
    cmd.append(QuoteWindowsArg(arg));
  }
  return cmd;
}

bool ParseUnsigned(const std::wstring& s, std::uint64_t& out) {
  if (s.empty()) return false;
  wchar_t* end = nullptr;
  const unsigned long long val = std::wcstoull(s.c_str(), &end, 10);
  if (end == s.c_str() || *end != L'\0') return false;
  out = static_cast<std::uint64_t>(val);
  return true;
}

bool ParseArgs(Options& opts, std::string& error_msg) {
  int argc = 0;
  LPWSTR* raw_argv = CommandLineToArgvW(GetCommandLineW(), &argc);
  if (!raw_argv) {
    error_msg = "Failed to parse Win32 command line.";
    return false;
  }

  std::vector<std::wstring> argv(raw_argv, raw_argv + argc);
  LocalFree(raw_argv);

  bool saw_separator = false;
  std::size_t idx = 1;
  while (idx < argv.size()) {
    const std::wstring& token = argv[idx];
    if (token == L"--") {
      saw_separator = true;
      ++idx;
      break;
    }
    if (token == L"--timeout-ms" && idx + 1 < argv.size()) {
      std::uint64_t v = 0;
      if (!ParseUnsigned(argv[idx + 1], v) || v > std::numeric_limits<DWORD>::max()) {
        error_msg = "Invalid --timeout-ms value.";
        return false;
      }
      opts.timeout_ms = static_cast<DWORD>(v);
      idx += 2;
      continue;
    }
    if (token == L"--memory-mb" && idx + 1 < argv.size()) {
      std::uint64_t v = 0;
      if (!ParseUnsigned(argv[idx + 1], v)) {
        error_msg = "Invalid --memory-mb value.";
        return false;
      }
      opts.memory_mb = v;
      idx += 2;
      continue;
    }
    if (token == L"--cwd" && idx + 1 < argv.size()) {
      opts.cwd = argv[idx + 1];
      idx += 2;
      continue;
    }
    if (token == L"--report-file" && idx + 1 < argv.size()) {
      opts.report_file = argv[idx + 1];
      idx += 2;
      continue;
    }
    if (!token.empty() && token[0] == L'-') {
      error_msg = "Unknown sandbox flag: " + WideToUtf8(token);
      return false;
    }
    break;
  }

  if (idx >= argv.size()) {
    error_msg =
        "Usage: win32_sandbox.exe [--timeout-ms N] [--memory-mb N] [--cwd DIR] "
        "[--report-file PATH] -- <exe> [args...]";
    return false;
  }
  (void)saw_separator;

  opts.executable = argv[idx++];
  while (idx < argv.size()) {
    opts.args.push_back(argv[idx++]);
  }
  return true;
}

HANDLE PrepareInheritableStdHandle(DWORD std_id, UniqueHandle& owned_dup) {
  HANDLE h = GetStdHandle(std_id);
  if (h == nullptr || h == INVALID_HANDLE_VALUE) {
    return nullptr;
  }
  DWORD flags = 0;
  if (GetHandleInformation(h, &flags)) {
    if ((flags & HANDLE_FLAG_INHERIT) != 0) {
      return h;
    }
    if (SetHandleInformation(h, HANDLE_FLAG_INHERIT, HANDLE_FLAG_INHERIT)) {
      return h;
    }
  }
  HANDLE dup = nullptr;
  if (DuplicateHandle(
          GetCurrentProcess(), h, GetCurrentProcess(), &dup, 0, TRUE, DUPLICATE_SAME_ACCESS)) {
    owned_dup.reset(dup);
    return dup;
  }
  return h;
}

void WriteReport(const std::optional<std::wstring>& path,
                 DWORD exit_code,
                 bool timed_out,
                 bool memory_limit_hit,
                 std::uint64_t peak_memory_bytes) {
  if (!path.has_value() || path->empty()) return;
  std::filesystem::path fs_path(*path);
  std::ofstream out(fs_path, std::ios::binary | std::ios::trunc);
  if (!out.is_open()) return;
  out << "{"
      << "\"exitCode\":" << exit_code << ","
      << "\"timedOut\":" << (timed_out ? "true" : "false") << ","
      << "\"memoryLimitHit\":" << (memory_limit_hit ? "true" : "false") << ","
      << "\"peakMemoryKb\":" << ((peak_memory_bytes + 1023ULL) / 1024ULL)
      << "}\n";
}

}  // namespace

int main() {
  Options opts;
  std::string parse_err;
  if (!ParseArgs(opts, parse_err)) {
    std::cerr << "[win32_sandbox] " << parse_err << "\n";
    return static_cast<int>(kExitSandboxSetupError);
  }

  // Prevent Windows Error Reporting popups when sandboxed code crashes or hits OOM.
  SetErrorMode(SEM_FAILCRITICALERRORS | SEM_NOGPFAULTERRORBOX | SEM_NOOPENFILEERRORBOX);

  UniqueHandle job(CreateJobObjectW(nullptr, nullptr));
  if (!job.valid()) {
    std::cerr << "[win32_sandbox] CreateJobObjectW failed (error " << GetLastError() << ")\n";
    return static_cast<int>(kExitSandboxSetupError);
  }

  JOBOBJECT_EXTENDED_LIMIT_INFORMATION ext_limits{};
  ext_limits.BasicLimitInformation.LimitFlags = JOB_OBJECT_LIMIT_KILL_ON_JOB_CLOSE |
                                                JOB_OBJECT_LIMIT_ACTIVE_PROCESS |
                                                JOB_OBJECT_LIMIT_DIE_ON_UNHANDLED_EXCEPTION;
  ext_limits.BasicLimitInformation.ActiveProcessLimit = 4;

  std::uint64_t memory_limit_bytes = 0;
  if (opts.memory_mb > 0) {
    memory_limit_bytes = opts.memory_mb * 1024ULL * 1024ULL;
    ext_limits.BasicLimitInformation.LimitFlags |= JOB_OBJECT_LIMIT_JOB_MEMORY;
    ext_limits.JobMemoryLimit = static_cast<SIZE_T>(memory_limit_bytes);
  }

  if (!SetInformationJobObject(
          job.handle, JobObjectExtendedLimitInformation, &ext_limits, sizeof(ext_limits))) {
    std::cerr << "[win32_sandbox] SetInformationJobObject(Extended) failed (error "
              << GetLastError() << ")\n";
    return static_cast<int>(kExitSandboxSetupError);
  }

  JOBOBJECT_BASIC_UI_RESTRICTIONS ui_limits{};
  ui_limits.UIRestrictionsClass = JOB_OBJECT_UILIMIT_NONE;
  SetInformationJobObject(
      job.handle, JobObjectBasicUIRestrictions, &ui_limits, sizeof(ui_limits));

  UniqueHandle dup_in, dup_out, dup_err;
  STARTUPINFOW si{};
  si.cb = sizeof(si);
  si.dwFlags = STARTF_USESHOWWINDOW;
  si.wShowWindow = SW_HIDE;

  HANDLE h_in = PrepareInheritableStdHandle(STD_INPUT_HANDLE, dup_in);
  HANDLE h_out = PrepareInheritableStdHandle(STD_OUTPUT_HANDLE, dup_out);
  HANDLE h_err = PrepareInheritableStdHandle(STD_ERROR_HANDLE, dup_err);
  if (h_in != nullptr || h_out != nullptr || h_err != nullptr) {
    si.dwFlags |= STARTF_USESTDHANDLES;
    si.hStdInput = h_in;
    si.hStdOutput = h_out;
    si.hStdError = h_err;
  }

  std::wstring cmdline = BuildCommandLine(opts.executable, opts.args);
  std::vector<wchar_t> mutable_cmd(cmdline.begin(), cmdline.end());
  mutable_cmd.push_back(L'\0');

  const wchar_t* cwd_ptr = opts.cwd.has_value() ? opts.cwd->c_str() : nullptr;

  PROCESS_INFORMATION pi{};
  const DWORD creation_flags = CREATE_SUSPENDED | CREATE_NO_WINDOW | CREATE_BREAKAWAY_FROM_JOB;
  BOOL created = CreateProcessW(opts.executable.c_str(),
                                mutable_cmd.data(),
                                nullptr,
                                nullptr,
                                TRUE,
                                creation_flags,
                                nullptr,
                                cwd_ptr,
                                &si,
                                &pi);

  // If parent process is already inside a job that disallows breakaway, retry without breakaway
  // (Windows 8+ supports nested jobs natively).
  if (!created && GetLastError() == ERROR_ACCESS_DENIED) {
    created = CreateProcessW(opts.executable.c_str(),
                             mutable_cmd.data(),
                             nullptr,
                             nullptr,
                             TRUE,
                             CREATE_SUSPENDED | CREATE_NO_WINDOW,
                             nullptr,
                             cwd_ptr,
                             &si,
                             &pi);
  }

  if (!created) {
    std::cerr << "[win32_sandbox] CreateProcessW failed for '" << WideToUtf8(opts.executable)
              << "' (error " << GetLastError() << ")\n";
    return static_cast<int>(kExitSandboxSetupError);
  }

  UniqueHandle proc_handle(pi.hProcess);
  UniqueHandle thread_handle(pi.hThread);

  if (!AssignProcessToJobObject(job.handle, proc_handle.handle)) {
    const DWORD err = GetLastError();
    TerminateProcess(proc_handle.handle, kExitSandboxSetupError);
    std::cerr << "[win32_sandbox] AssignProcessToJobObject failed (error " << err << ")\n";
    return static_cast<int>(kExitSandboxSetupError);
  }

  if (ResumeThread(thread_handle.handle) == static_cast<DWORD>(-1)) {
    const DWORD err = GetLastError();
    TerminateJobObject(job.handle, kExitSandboxSetupError);
    std::cerr << "[win32_sandbox] ResumeThread failed (error " << err << ")\n";
    return static_cast<int>(kExitSandboxSetupError);
  }

  const DWORD wait_ms = opts.timeout_ms == 0 ? INFINITE : opts.timeout_ms;
  const DWORD wait_res = WaitForSingleObject(proc_handle.handle, wait_ms);

  bool timed_out = false;
  DWORD exit_code = 0;

  if (wait_res == WAIT_TIMEOUT) {
    timed_out = true;
    TerminateJobObject(job.handle, kExitTimeout);
    WaitForSingleObject(proc_handle.handle, 1000);
    exit_code = kExitTimeout;
  } else if (wait_res == WAIT_OBJECT_0) {
    if (!GetExitCodeProcess(proc_handle.handle, &exit_code)) {
      exit_code = kExitSandboxSetupError;
    }
  } else {
    TerminateJobObject(job.handle, kExitSandboxSetupError);
    exit_code = kExitSandboxSetupError;
  }

  JOBOBJECT_EXTENDED_LIMIT_INFORMATION stats{};
  std::uint64_t peak_mem = 0;
  if (QueryInformationJobObject(
          job.handle, JobObjectExtendedLimitInformation, &stats, sizeof(stats), nullptr)) {
    peak_mem = static_cast<std::uint64_t>(stats.PeakJobMemoryUsed);
  }

  bool memory_limit_hit = false;
  if (memory_limit_bytes > 0 && peak_mem >= (memory_limit_bytes * 92ULL) / 100ULL &&
      exit_code != 0) {
    memory_limit_hit = true;
  }
  if (exit_code == 0xC0000017UL || exit_code == 0xC00000FDUL || exit_code == kExitMemoryLimit) {
    memory_limit_hit = true;
  }

  // Ensure any surviving background grandchild inside the job is killed before returning.
  TerminateJobObject(job.handle, exit_code);
  WriteReport(opts.report_file, exit_code, timed_out, memory_limit_hit, peak_mem);

  return static_cast<int>(exit_code);
}
