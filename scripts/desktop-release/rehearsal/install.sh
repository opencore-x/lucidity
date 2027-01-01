#!/bin/bash
set -euo pipefail
exec node "$(dirname "$0")/mac-baseline.mjs"
