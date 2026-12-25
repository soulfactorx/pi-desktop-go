#!/bin/sh
# Runs pi-desktop's own daemon tests against the Go daemon.
#   scripts/conformance/run.sh <pi-desktop checkout, after npm ci> <pi-desktop-host>
set -eu
here=$(cd "$(dirname "$0")" && pwd)
bin=$(cd "$(dirname "$2")" && pwd)/$(basename "$2")
cd "$1"
mkdir -p packages/host-agent/dist
cp "$here/host-agent.mjs" packages/host-agent/dist/host-agent.mjs
# Left out: the build id (theirs is the hash of the bundle), and what isn't
# made yet: archiving and the trash.
PI_DESKTOP_GO_HOST_BIN=$bin npx vitest run \
	packages/host-agent/test/daemon.test.ts \
	packages/host-agent/test/writer.test.ts \
	packages/host-agent/test/real-pi.test.ts \
	packages/host-agent/test/real-pi-extension-ui.test.ts \
	packages/host-agent/test/real-pi-trust.test.ts \
	packages/host-agent/test/real-pi-sessions.test.ts \
	-t '^(?!.*(host.info에 답한다|아카이브는))'
