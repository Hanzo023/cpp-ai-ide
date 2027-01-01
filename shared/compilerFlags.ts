import type {
  CppOptimizationLevel,
  CppSanitizerMode,
  RunRequest,
} from './types';

export const CPP_OPTIMIZATION_SET = new Set<CppOptimizationLevel>(['O0', 'O2', 'O3']);
export const CPP_SANITIZER_SET = new Set<CppSanitizerMode>(['none', 'ubsan', 'asan_ubsan']);

export const ALLOWED_EXTRA_FLAGS: ReadonlySet<string> = new Set<string>([
  '-O0',
  '-O1',
  '-O2',
  '-O3',
  '-Os',
  '-Og',
  '-g',
  '-g1',
  '-g2',
  '-g3',
  '-Wall',
  '-Wextra',
  '-Wpedantic',
  '-Werror',
  '-Wshadow',
  '-Wconversion',
  '-Wnon-virtual-dtor',
  '-Wsign-conversion',
  '-Wdouble-promotion',
  '-Wformat=2',
  '-fno-omit-frame-pointer',
  '-fsanitize=address',
  '-fsanitize=undefined',
  '-fsanitize=thread',
  '-fsanitize=leak',
  '-lm',
  '-pthread',
  '-DNDEBUG',
]);

export const MAX_EXTRA_FLAGS_COUNT = 20;

export const ASAN_RUNTIME_OPTIONS =
  'detect_leaks=0:abort_on_error=1:halt_on_error=1:quarantine_size_mb=16:hard_rss_limit_mb=200:color=never';

export const UBSAN_RUNTIME_OPTIONS = 'print_stacktrace=1:color=never';

export interface CppCompilerFlagOptions {
  optimization?: CppOptimizationLevel;
  sanitizer?: CppSanitizerMode;
  warningsAsErrors?: boolean;
}

export function isValidOptimizationLevel(value: unknown): value is CppOptimizationLevel {
  return typeof value === 'string' && CPP_OPTIMIZATION_SET.has(value as CppOptimizationLevel);
}

export function isValidSanitizerMode(value: unknown): value is CppSanitizerMode {
  return typeof value === 'string' && CPP_SANITIZER_SET.has(value as CppSanitizerMode);
}

/**
 * Maps structured UI compiler options into a deduplicated, allowlisted GCC/G++ flag array.
 */
export function buildCppExtraFlags(options: CppCompilerFlagOptions): string[] {
  const flags: string[] = [];

  if (options.optimization && CPP_OPTIMIZATION_SET.has(options.optimization)) {
    flags.push(`-${options.optimization}`);
  }

  if (options.sanitizer === 'ubsan') {
    flags.push('-fsanitize=undefined', '-fno-omit-frame-pointer', '-g1');
  } else if (options.sanitizer === 'asan_ubsan') {
    flags.push('-fsanitize=address', '-fsanitize=undefined', '-fno-omit-frame-pointer', '-g1');
  }

  if (options.warningsAsErrors) {
    flags.push('-Werror');
  }

  return flags;
}

/**
 * Strictly validates an array of compiler flags against `ALLOWED_EXTRA_FLAGS`.
 * Throws an Error if any non-string, empty, excessive, or disallowed flag is encountered.
 */
export function validateCppExtraFlags(flags: readonly unknown[] | undefined): string[] {
  if (!flags || flags.length === 0) return [];
  if (flags.length > MAX_EXTRA_FLAGS_COUNT) {
    throw new Error(`Too many compiler flags supplied (max ${MAX_EXTRA_FLAGS_COUNT}).`);
  }

  const seen = new Set<string>();
  const validated: string[] = [];

  for (const raw of flags) {
    const flag = typeof raw === 'string' ? raw.trim() : '';
    if (!flag || !ALLOWED_EXTRA_FLAGS.has(flag)) {
      throw new Error(`Disallowed compiler flag rejected: ${String(raw)}`);
    }
    if (!seen.has(flag)) {
      seen.add(flag);
      validated.push(flag);
    }
  }

  return validated;
}

/**
 * Combines structured `RunRequest` compiler options with explicit `extraFlags`
 * and validates the resulting array against `ALLOWED_EXTRA_FLAGS`.
 */
export function resolveCppRunFlags(
  request: Pick<RunRequest, 'optimization' | 'sanitizer' | 'warningsAsErrors' | 'extraFlags'>
): string[] {
  if (request.optimization !== undefined && !isValidOptimizationLevel(request.optimization)) {
    throw new Error(`Invalid optimization level: ${String(request.optimization)}`);
  }
  if (request.sanitizer !== undefined && !isValidSanitizerMode(request.sanitizer)) {
    throw new Error(`Invalid sanitizer mode: ${String(request.sanitizer)}`);
  }
  if (request.warningsAsErrors !== undefined && typeof request.warningsAsErrors !== 'boolean') {
    throw new Error('Invalid warningsAsErrors option: boolean expected.');
  }

  const explicitValidated = validateCppExtraFlags(request.extraFlags);
  const structured = buildCppExtraFlags({
    optimization: request.optimization,
    sanitizer: request.sanitizer,
    warningsAsErrors: request.warningsAsErrors,
  });

  if (structured.length === 0) {
    return explicitValidated;
  }

  // Merge structured flags first, then explicit flags (deduplicated while preserving order).
  return validateCppExtraFlags([...structured, ...explicitValidated]);
}

export function hasAsanFlag(flags: readonly string[] | undefined): boolean {
  return Boolean(flags?.some((f) => f === '-fsanitize=address'));
}

export function hasUbsanFlag(flags: readonly string[] | undefined): boolean {
  return Boolean(flags?.some((f) => f === '-fsanitize=undefined'));
}

/**
 * Returns container-safe runtime environment variables for ASan/UBSan execution.
 * Notably disables LeakSanitizer ptrace (`detect_leaks=0`) and caps ASan quarantine/RSS
 * so ASan runs reliably inside 512 MB Linux containers.
 */
export function getSanitizerRuntimeEnv(flags: readonly string[] | undefined): Record<string, string> {
  const env: Record<string, string> = {};
  if (hasAsanFlag(flags)) {
    env.ASAN_OPTIONS = ASAN_RUNTIME_OPTIONS;
  }
  if (hasUbsanFlag(flags)) {
    env.UBSAN_OPTIONS = UBSAN_RUNTIME_OPTIONS;
  }
  return env;
}
