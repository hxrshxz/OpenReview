#!/usr/bin/env bash
export XDG_RUNTIME_DIR="${XDG_RUNTIME_DIR:-/run/user/1000}"
DOCKER_HOST="${DOCKER_HOST:-unix:///run/user/1000/docker.sock}" npm run verify:m003-s01 \
&& npm run verify:m003-s02 \
&& npm run verify:m003-s03 \
&& XDG_RUNTIME_DIR="${XDG_RUNTIME_DIR}" DOCKER_HOST="${DOCKER_HOST:-unix:///run/user/1000/docker.sock}" npx tsx scripts/verify-m003-s04.ts \
&& echo "M003 verification passed: provider breadth, native adapter coverage, self-host operations, and final multi-provider deployment proof all passed."
