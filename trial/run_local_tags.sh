#!/bin/bash
# Dedicated local batch. No scheduled Codex/model-credit calls.
set -u
cd "$(dirname "$0")/.." || exit 1
mkdir -p .cache/local-tags-v3
while [ ! -f .cache/local-tags-v3/complete.json ]; do
  python3 trial/complete_local_tags.py run --publish
  result=$?
  if [ "$result" -eq 0 ]; then
    echo "Local focus and style stages complete; see publication and excluded reports."
    exit 0
  fi
  echo "$(date -u '+%FT%TZ') Batch paused (exit $result); retrying saved queue in 5 minutes."
  sleep 300
done
