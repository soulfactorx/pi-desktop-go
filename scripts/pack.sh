#!/bin/sh
# Makes what a release holds of build/bin/pi-desktop-server, as
# internal/update looks for it, and of build/hosts, for internal/remote.
#   pack.sh <version> <os>-<arch> <folder>
set -eu
to=$3/pi-desktop-server-$2
mkdir -p "$3"
gzip -9nc build/bin/pi-desktop-server >"$to.gz"
printf '{"version":"%s","sha256":"%s"}\n' "$1" "$(sha256sum build/bin/pi-desktop-server | cut -d' ' -f1)" >"$to.json"
for f in build/hosts/*; do gzip -9nc "$f" >"$3/$(basename "$f").gz"; done
