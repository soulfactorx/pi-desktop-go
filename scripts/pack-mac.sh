#!/bin/sh
# Makes Pi Desktop.app of a program for each processor, and a disk image of
# it. On macOS only.
#   pack-mac.sh <version> <the arm64 program> <the amd64 program> <folder>
set -eu
version=$1 to=$4
work=$(mktemp -d)
app="$work/image/Pi Desktop.app"
mkdir -p "$to" "$app/Contents/MacOS" "$app/Contents/Resources" "$work/icon.iconset"
lipo -create "$2" "$3" -output "$app/Contents/MacOS/pi-desktop"
chmod 755 "$app/Contents/MacOS/pi-desktop"
for size in 16 32 128 256 512; do
	sips -z $size $size build/icon.png --out "$work/icon.iconset/icon_${size}x$size.png" >/dev/null
	sips -z $((size * 2)) $((size * 2)) build/icon.png --out "$work/icon.iconset/icon_${size}x$size@2x.png" >/dev/null
done
iconutil -c icns "$work/icon.iconset" -o "$app/Contents/Resources/icon.icns"
cat >"$app/Contents/Info.plist" <<PLIST
<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0">
<dict>
	<key>CFBundleIdentifier</key><string>io.github.soulfactorx.pi-desktop-go</string>
	<key>CFBundleName</key><string>Pi Desktop</string>
	<key>CFBundleExecutable</key><string>pi-desktop</string>
	<key>CFBundleIconFile</key><string>icon</string>
	<key>CFBundlePackageType</key><string>APPL</string>
	<key>CFBundleShortVersionString</key><string>$version</string>
	<key>CFBundleVersion</key><string>$version</string>
	<key>CFBundleDevelopmentRegion</key><string>ko</string>
	<key>LSApplicationCategoryType</key><string>public.app-category.developer-tools</string>
	<key>LSMinimumSystemVersion</key><string>12.0</string>
	<key>NSHighResolutionCapable</key><true/>
</dict>
</plist>
PLIST
plutil -lint -s "$app/Contents/Info.plist"
# There is no certificate of Apple's. Signed by nobody ("-") the user can
# still allow it in the settings; not signed at all, macOS calls it damaged.
codesign --force --sign - "$app"
codesign --verify --deep --strict "$app"
ln -s /Applications "$work/image/Applications"
hdiutil create -quiet -volname "Pi Desktop" -srcfolder "$work/image" -format UDZO "$to/pi-desktop-macos.dmg"
printf '{"version":"%s"}\n' "$version" >"$to/pi-desktop-macos.json"
rm -rf "$work"
