#!/bin/sh
# Makes what a release holds of a program in build/bin, as
# internal/update looks for it, and of build/hosts, for internal/remote.
#   pack.sh <version> <os>-<arch> <folder> [program]
set -eu
name=${4-pi-desktop-server}
to=$3/$name-$2
mkdir -p "$3"
gzip -9nc "build/bin/$name" >"$to.gz"
printf '{"version":"%s","sha256":"%s"}\n' "$1" "$(sha256sum "build/bin/$name" | cut -d' ' -f1)" >"$to.json"
for f in build/hosts/*; do gzip -9nc "$f" >"$3/$(basename "$f").gz"; done
