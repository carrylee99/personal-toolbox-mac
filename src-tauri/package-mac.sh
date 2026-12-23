#!/usr/bin/env bash
set -euo pipefail
cd "$(dirname "$0")"
name="记性真不好"
out="$PWD/../dist"
app="$PWD/target/release/bundle/macos/$name.app"
version=$(node -p "require('./tauri.conf.json').version")
arch=$(uname -m)
image="$out/$name-$version-$arch.dmg"

mkdir -p "$out"
work=$(mktemp -d "$out/true-memory-bundle.XXXXXX")
trap 'rm -rf "$work"' EXIT
# 仅供本地验证的临时签名。外部分发前仍需 Developer ID 签名和公证。
codesign --force --sign - --timestamp=none "$app"
codesign --verify --deep --strict "$app"
ditto "$app" "$work/$name.app"
ln -s /Applications "$work/Applications"
hdiutil create -volname "$name" -srcfolder "$work" -format UDZO -ov "$image"
hdiutil verify "$image"
du -sh "$app" "$image"
