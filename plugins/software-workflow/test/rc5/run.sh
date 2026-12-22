#!/usr/bin/env bash
# Isolated Linux integration test. Keep every worktree, credential and cache under mktemp.
set -euo pipefail
cd "$(dirname "$0")"
repo=$(cd ../../../.. && pwd)
deps=${DSH_TEST_MODULES:-"$repo/node_modules"}
if [[ ! -d "$deps/@deepseek-ai/dsh" ]]; then deps="$repo/plugins/software-workflow/node_modules"; fi
test -d "$deps/@deepseek-ai/dsh" || { echo 'Install DSH 0.2.2-rc.5 test dependencies first'; exit 1; }
tmp=$(mktemp -d)
trap 'rm -rf -- "$tmp"' EXIT
mkdir -p "$tmp"/{local/sub,remote,home,dsh,case/{candidate,plugins/dsh-remote,services/project-config-mcp/test}}
cp "$repo/plugins/software-workflow/"{*.js,package.json} "$tmp/case/candidate/"
cp -r "$repo/plugins/dsh-remote/"{lib,package.json,vendor} "$tmp/case/plugins/dsh-remote/"
cp -r "$repo/services/project-config-mcp/"{lib,public,package.json,server.js} "$tmp/case/services/project-config-mcp/"
cp "$repo/services/project-config-mcp/test/login.js" "$tmp/case/services/project-config-mcp/test/"
cp "$repo/examples/cpp-code-review.zip" *.mjs "$tmp/case/"
ln -s "$deps" "$tmp/case/node_modules"
mkdir "$tmp/case/plugins/dsh-remote/node_modules"
ln -s ../vendor/ssh2 "$tmp/case/plugins/dsh-remote/node_modules/ssh2"
ssh-keygen -q -t ed25519 -N '' -f "$tmp/host"
ssh-keygen -q -t ed25519 -N '' -f "$tmp/key"
cd "$tmp/case"
env -i PATH="$PATH" HOME="$tmp/home" DSH_HOME="$tmp/dsh" LAB="$tmp" DSH_TELEMETRY_DISABLED=1 DEEPSEEK_API_KEY=local-test-only LANG=C.UTF-8 timeout -k 5 120 node acceptance.mjs | sed -E 's/\?token=.*/ (private)/'
