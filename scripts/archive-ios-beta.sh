#!/usr/bin/env bash
set -euo pipefail
exec bash "$(dirname "$0")/archive-ios.sh" internal "$@"
