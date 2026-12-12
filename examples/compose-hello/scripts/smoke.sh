#!/usr/bin/env bash
set -euo pipefail
app_url=${1:-http://127.0.0.1:8088}
test "$(curl --fail --silent --show-error --max-time 10 "$app_url/healthz")" = ok
curl --fail --silent --show-error --max-time 10 "$app_url/" | grep -E '^Hello .+'
