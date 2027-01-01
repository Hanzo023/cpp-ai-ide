#!/usr/bin/env bash
set -u

TIMEOUT_MS=10000
MEMORY_MB=256
CWD=""
REPORT_FILE=""

while [[ $# -gt 0 ]]; do
  case "$1" in
    --timeout-ms)
      TIMEOUT_MS="${2:-10000}"
      shift 2
      ;;
    --memory-mb)
      MEMORY_MB="${2:-256}"
      shift 2
      ;;
    --cwd)
      CWD="${2:-}"
      shift 2
      ;;
    --report-file)
      REPORT_FILE="${2:-}"
      shift 2
      ;;
    --)
      shift
      break
      ;;
    -*)
      echo "[unix_sandbox] Unknown option: $1" >&2
      exit 125
      ;;
    *)
      break
      ;;
  esac
done

if [[ $# -lt 1 ]]; then
  echo "[unix_sandbox] Usage: unix_sandbox.sh [--timeout-ms N] [--memory-mb N] [--cwd DIR] [--report-file PATH] -- <exe> [args...]" >&2
  exit 125
fi

if [[ -n "$CWD" ]]; then
  cd "$CWD" || exit 125
fi

now_ms() {
  if [[ -n "${EPOCHREALTIME:-}" ]]; then
    local s="${EPOCHREALTIME%.*}"
    local f="${EPOCHREALTIME#*.}000"
    printf '%s%s' "$s" "${f:0:3}"
    return
  fi
  local ts
  ts=$(date +%s%3N 2>/dev/null || true)
  if [[ "$ts" =~ ^[0-9]+$ ]]; then
    printf '%s' "$ts"
  else
    printf '%s' "$((SECONDS * 1000))"
  fi
}

TIMEOUT_SECS=$(( (TIMEOUT_MS + 999) / 1000 ))
if [[ "$TIMEOUT_SECS" -lt 1 ]]; then
  TIMEOUT_SECS=1
fi

HAS_TIMEOUT=false
TIMEOUT_ARGS=()
TIMEOUT_DURATION=""
if command -v timeout >/dev/null 2>&1 && [[ "$TIMEOUT_MS" -gt 0 ]]; then
  HAS_TIMEOUT=true
  MS_PAD=$(printf '%04d' "$TIMEOUT_MS" 2>/dev/null || echo "10000")
  TIMEOUT_FLOAT="${MS_PAD%???}.${MS_PAD: -3}"
  # Probe before setting ulimits so the probe is unaffected by tight memory/CPU caps.
  # --foreground keeps timeout and the child binary in bash's process group so
  # process.kill(-pid, 'SIGKILL') kills the entire tree cleanly with no orphans.
  if timeout --foreground --signal=TERM --kill-after=0.5s 1.000s true >/dev/null 2>&1; then
    TIMEOUT_ARGS=(--foreground --signal=TERM --kill-after=0.5s)
    TIMEOUT_DURATION="${TIMEOUT_FLOAT}s"
  elif timeout --foreground 1.000s true >/dev/null 2>&1; then
    TIMEOUT_ARGS=(--foreground)
    TIMEOUT_DURATION="${TIMEOUT_FLOAT}s"
  elif timeout --foreground 1 true >/dev/null 2>&1; then
    TIMEOUT_ARGS=(--foreground)
    TIMEOUT_DURATION="$TIMEOUT_SECS"
  elif timeout -s TERM -k 1 1 true >/dev/null 2>&1; then
    TIMEOUT_ARGS=(-s TERM -k 1)
    TIMEOUT_DURATION="$TIMEOUT_SECS"
  else
    TIMEOUT_DURATION="$TIMEOUT_SECS"
  fi
fi

# Prevent core dumps, runaway disk output, FD exhaustion, and unbounded CPU/memory.
# Note: Do NOT set a fixed `ulimit -u` (RLIMIT_NPROC) here; on shared-UID containers
# (e.g. Render Node runtime), Node/V8/platform threads under the same UID already count
# toward RLIMIT_NPROC and a low cap triggers `fork: retry: Resource temporarily unavailable`.
IS_LINUX=false
if [[ "$(uname -s 2>/dev/null || echo '')" == "Linux" ]]; then
  IS_LINUX=true
fi

apply_ulimit() {
  local flag="$1"
  local target="$2"
  local label="$3"
  local critical="${4:-false}"
  local hard_limit
  hard_limit=$(ulimit "-H${flag#-}" 2>/dev/null || echo "")
  if [[ "$hard_limit" =~ ^[0-9]+$ ]] && [[ "$target" =~ ^[0-9]+$ ]] && [[ "$hard_limit" -lt "$target" ]]; then
    target="$hard_limit"
  fi
  if ! ulimit "$flag" "$target" 2>/dev/null; then
    echo "[unix_sandbox] Failed to enforce ${label} (ulimit ${flag} ${target})." >&2
    if [[ "$critical" == "true" && "$IS_LINUX" == "true" ]]; then
      exit 125
    fi
  fi
}

apply_ulimit -c 0 "RLIMIT_CORE" true
apply_ulimit -f 16384 "RLIMIT_FSIZE" true
apply_ulimit -n 64 "RLIMIT_NOFILE" true

# AddressSanitizer reserves ~16-20 TB of MAP_NORESERVE virtual shadow memory on Linux x86_64,
# which fails immediately under RLIMIT_AS (`ulimit -v`). Skip RLIMIT_AS when --memory-mb 0
# or when ASAN_OPTIONS is set (physical RSS is bounded by ASAN_OPTIONS hard_rss_limit_mb).
if [[ "$MEMORY_MB" -gt 0 ]] 2>/dev/null && [[ -z "${ASAN_OPTIONS:-}" ]]; then
  apply_ulimit -v $((MEMORY_MB * 1024)) "RLIMIT_AS" false
fi

apply_ulimit -t $((TIMEOUT_SECS + 1)) "RLIMIT_CPU" true

EXIT_CODE=0
TIMED_OUT=false
MEMORY_HIT=false

if [[ "$HAS_TIMEOUT" == "true" ]]; then
  START_MS=$(now_ms)
  timeout ${TIMEOUT_ARGS[@]+"${TIMEOUT_ARGS[@]}"} "$TIMEOUT_DURATION" "$@"
  EXIT_CODE=$?
  END_MS=$(now_ms)

  ELAPSED_MS=$((10#$END_MS - 10#$START_MS))
  GRACE_MS=250
  if [[ "$TIMEOUT_MS" -lt 1000 ]]; then
    GRACE_MS=$((TIMEOUT_MS / 4))
  fi
  THRESHOLD_MS=$((TIMEOUT_MS - GRACE_MS))
  if [[ "$THRESHOLD_MS" -lt 0 ]]; then
    THRESHOLD_MS=0
  fi

  # Exit 124 = timeout's TERM expiration; exit 137 = SIGKILL (timeout escalation
  # when TERM is ignored, non-GNU timeout, external kill, or RLIMIT_CPU hard kill).
  # Only mark timedOut when elapsed wall time reached the configured timeout window.
  if [[ "$EXIT_CODE" -eq 124 || "$EXIT_CODE" -eq 137 ]]; then
    if [[ "$ELAPSED_MS" -ge "$THRESHOLD_MS" ]]; then
      TIMED_OUT=true
    fi
  fi
else
  "$@"
  EXIT_CODE=$?
fi

# Note: Do not map SIGABRT (134), SIGKILL (137), or SIGSEGV (139) directly to
# memoryLimitHit here; sandboxRunner.ts inspects stderr for genuine allocation
# failures (e.g. std::bad_alloc under RLIMIT_AS) and reports crash signals accurately.

if [[ -n "$REPORT_FILE" ]]; then
  printf '{"exitCode":%d,"timedOut":%s,"memoryLimitHit":%s,"peakMemoryKb":0}\n' \
    "$EXIT_CODE" "$TIMED_OUT" "$MEMORY_HIT" > "$REPORT_FILE" 2>/dev/null || true
fi

exit "$EXIT_CODE"
