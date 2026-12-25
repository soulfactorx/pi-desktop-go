#!/bin/bash
# Tries the released desktop program on a screen that nobody sees: it is put
# in the menu, opens its window, and an older one becomes the new one.
#   linux-test.sh <version> <folder with older and release/>
set -euo pipefail
version=$1
dir=$(realpath "$2")
if [ -z "${LINUX_TEST_INSIDE-}" ]; then
	export LINUX_TEST_INSIDE=1
	exec dbus-run-session -- xvfb-run -a "$0" "$version" "$dir"
fi
HOME=$(mktemp -d)
export HOME
unset XDG_DATA_HOME WAYLAND_DISPLAY
export GDK_BACKEND=x11 WEBKIT_DISABLE_SANDBOX_THIS_IS_DANGEROUS=1 PI_DESKTOP_GO_RELEASES=http://127.0.0.1:18082
program=$HOME/.local/bin/pi-desktop
"$dir/older" -install
grep -q "^Exec=\"$program\"" "$HOME/.local/share/applications/io.github.soulfactorx.pi-desktop-go.desktop"
[ "$("$program" -version)" = 0.0.1 ]
node -e '
	const { createReadStream } = require("fs");
	require("http").createServer((q, r) => createReadStream(process.argv[1] + "/" + q.url.split("/").pop()).on("error", () => r.writeHead(404).end()).pipe(r)).listen(18082, "127.0.0.1");
' "$dir/release" &
files=$!
"$program" >"$HOME/log" 2>&1 &
app=$!
trap 'kill $app $files 2>/dev/null; cat "$HOME/log"' EXIT
for _ in $(seq 60); do [ "$("$program.new" -check 2>/dev/null || true)" = "$version" ] && break; sleep 0.5; done
# The window's page starts the daemon: it loaded, and Go answers it.
for _ in $(seq 60); do [ -e "$HOME/.pi-desktop-go/pi/run/agentd.log" ] && break; sleep 0.5; done
[ -e "$HOME/.pi-desktop-go/pi/run/agentd.log" ]
kill -0 $app
[ "$("$program.new" -check)" = "$version" ]
echo "all ok"
