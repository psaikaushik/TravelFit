#!/usr/bin/env bash
# Retry fetching the tools on a fresh hosted runner, never the customer tests.
set -euo pipefail

case "${1:-}" in
  app) test_command='node scripts/verify-firebase.cjs' ;;
  simulator) test_command='bash scripts/run-ios-simulator-e2e.sh test' ;;
  *) echo 'Expected app or simulator.' >&2; exit 2 ;;
esac

firebase=(npx --yes firebase-tools@15.37.0)
for attempt in 1 2 3; do
  if "${firebase[@]}" setup:emulators:database; then
    exec "${firebase[@]}" emulators:exec \
      --project demo-travelfit-audit --only auth,database,functions "$test_command"
  fi
  if [[ "$attempt" == 3 ]]; then
    echo 'Failed to install the Firebase Database emulator after three attempts.' >&2
    exit 1
  fi
  sleep "$((attempt * 5))"
done
