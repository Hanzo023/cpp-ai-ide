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

# Prevent core dumps and runaway disk output; bound virtual memory and CPU seconds.
# Note: Do NOT set a fixed `ulimit -u` (RLIMIT_NPROC) here; on shared-UID containers
# (e.g. Render Node runtime), Node/V8/platform threads under the same UID already count
# toward RLIMIT_NPROC and a low cap triggers `fork: retry: Resource temporarily unavailable`.
ulimit -c 0 2>/dev/null || true
ulimit -f 16384 2>/dev/null || true

if [[ "$MEMORY_MB" -gt 0 ]] 2>/dev/null; then
  ulimit -v $((MEMORY_MB * 1024)) 2>/dev/null || true
fi

TIMEOUT_SECS=$(( (TIMEOUT_MS + 999) / 1000 ))
if [[ "$TIMEOUT_SECS" -lt 1 ]]; then
  TIMEOUT_SECS=1
fi
ulimit -t $((TIMEOUT_SECS + 1)) 2>/dev/null || true

EXIT_CODE=0
TIMED_OUT=false
MEMORY_HIT=false

if command -v timeout >/dev/null 2>&1 && [[ "$TIMEOUT_MS" -gt 0 ]]; then
  MS_PAD=$(printf '%04d' "$TIMEOUT_MS" 2>/dev/null || echo "10000")
  TIMEOUT_FLOAT="${MS_PAD%???}.${MS_PAD: -3}"
  timeout --signal=KILL --kill-after=1s "${TIMEOUT_FLOAT}s" "$@"
  EXIT_CODE=$?
  if [[ "$EXIT_CODE" -eq 124 || "$EXIT_CODE" -eq 137 ]]; then
    TIMED_OUT=true
  fi
else
  "$@"
  EXIT_CODE=$?
fi

if [[ "$EXIT_CODE" -eq 134 || "$EXIT_CODE" -eq 137 || "$EXIT_CODE" -eq 139 ]]; then
  if [[ "$TIMED_OUT" != "true" ]]; then
    MEMORY_HIT=true
  fi
fi

if [[ -n "$REPORT_FILE" ]]; then
  printf '{"exitCode":%d,"timedOut":%s,"memoryLimitHit":%s,"peakMemoryKb":0}\n' \
    "$EXIT_CODE" "$TIMED_OUT" "$MEMORY_HIT" > "$REPORT_FILE" 2>/dev/null || true
fi

exit "$EXIT_CODE"
