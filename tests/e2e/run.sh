#!/usr/bin/env bash
# Starts a throwaway server on an isolated data dir, runs the browser flow, then stops the server.
set -u
DIR=$(mktemp -d)
BP_DATA_DIR="$DIR" PORT=8800 node --import tsx server/index.ts > "$DIR/server.log" 2>&1 &
PID=$!
for i in $(seq 1 40); do curl -sf localhost:8800/api/config >/dev/null && break; sleep 0.5; done
BASE=http://localhost:8800 node tests/e2e/flow.mjs
CODE=$?
kill $PID
rm -rf "$DIR"
exit $CODE
