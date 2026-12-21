#!/bin/bash
set -e

export NODE_OPTIONS="${NODE_OPTIONS:---max-old-space-size=4096}"

check_tsconfig() {
  local label="$1"
  shift
  echo "Running ${label} TypeScript check"
  if tsc --noEmit "$@"; then
    echo "${label} TypeScript check passed"
  else
    local status=$?
    echo "${label} TypeScript check failed (exit ${status})" >&2
    return "$status"
  fi
}

check_tsconfig app &
app_pid=$!
check_tsconfig e2e -p tests/e2e/tsconfig.json &
e2e_pid=$!

status=0
wait "$app_pid" || status=1
wait "$e2e_pid" || status=1
exit "$status"
