#!/usr/bin/env bash
set -euo pipefail

[[ "$(uname -s)" == Darwin ]] || { echo 'Build the Mac app on macOS.' >&2; exit 1; }
cd "$(dirname "$0")/.."
arch="$(node -p 'process.arch')"
case "$arch" in
  arm64) sha=6b09fcc666a880fa5431730b71c7cf4c8149b02603c025c2e827bc6f8a54f50d ;;
  x64) sha=04d851fe0c3f832c18ea36088b490e9a61684b0f3e5af38fa6e01ba664fccc0a ;;
  *) echo "Unsupported Mac architecture: $arch" >&2; exit 1 ;;
esac
version=45.6.2
runtime="electron-v${version}-darwin-${arch}.zip"
work="$(mktemp -d)"
trap 'rm -rf -- "$work"' EXIT
curl --fail --location --silent --show-error --retry 3 --output "$work/$runtime" \
  "https://github.com/electron/electron/releases/download/v$version/$runtime"
printf '%s  %s\n' "$sha" "$work/$runtime" | shasum -a 256 -c -
ditto -x -k "$work/$runtime" "$work"

mkdir -p dist
bundle="dist/WangWangRiichi.app"
if [[ -e "$bundle" ]]; then echo "Move the existing $bundle before building." >&2; exit 1; fi
mv "$work/Electron.app" "$bundle"
resources="$bundle/Contents/Resources"
payload="$resources/app"
mkdir -p "$payload/macos"
cp -R engine ai japanese fonts server.js accounts.js room-store.js league.js replay-data.js replay-analysis.js \
  drills.js drill-bank.json statistics.js index.html account-ui.js replay.js drill-ui.js statistics-ui.js \
  tiles.js meshes.js table.css faces.png faces-blue.png author-payment.jpg tiles.glb tiles.glb.gz \
  tiles-blue.glb.gz package.json package-lock.json "$payload/"
cp macos/{main,preload,network}.cjs "$payload/macos/"
npm --prefix "$payload" ci --omit=dev --no-audit --no-fund
for runtime_file in "$payload"/node_modules/onnxruntime-web/dist/*; do
  case "${runtime_file##*/}" in
    ort.node.min.js|ort.node.min.mjs|ort-wasm-simd-threaded.mjs|ort-wasm-simd-threaded.wasm) ;;
    *) if [[ -f "$runtime_file" ]]; then rm "$runtime_file"; fi ;;
  esac
done
for license in LICENSE LICENSES.chromium.html; do
  if [[ -f "$work/$license" ]]; then cp "$work/$license" "$resources/Electron-$license"; fi
done

app_version="$(node -p "require('./package.json').version")"
node - "$payload/package.json" <<'NODE'
const fs=require('node:fs');
const file=process.argv[2];
const metadata=JSON.parse(fs.readFileSync(file,'utf8'));
fs.writeFileSync(file,JSON.stringify({...metadata,main:'macos/main.cjs'},null,2)+'\n');
NODE
node - "$work/icon.png" <<'NODE'
const fs=require('node:fs');
const ico=fs.readFileSync('desktop/app.ico');
const pngHeader='89504e470d0a1a0a';
for(let index=0;index<ico.readUInt16LE(4);index++){
 const entry=6+16*index;
 const start=ico.readUInt32LE(entry+12);
 if(ico.subarray(start,start+8).toString('hex')!==pngHeader)continue;
 fs.writeFileSync(process.argv[2],ico.subarray(start,start+ico.readUInt32LE(entry+8)));
 break;
}
NODE
mkdir "$work/riichi.iconset"
for size in 16 32 128 256 512; do
  sips -z "$size" "$size" "$work/icon.png" --out "$work/riichi.iconset/icon_${size}x${size}.png" >/dev/null
  sips -z "$((2*size))" "$((2*size))" "$work/icon.png" --out "$work/riichi.iconset/icon_${size}x${size}@2x.png" >/dev/null
done
iconutil -c icns "$work/riichi.iconset" -o "$resources/riichi.icns"
plist="$bundle/Contents/Info.plist"
plutil -replace CFBundleIdentifier -string com.wangwang.riichi "$plist"
plutil -replace CFBundleDisplayName -string '汪汪队 · 立直对局室' "$plist"
plutil -replace CFBundleName -string '汪汪队 · 立直对局室' "$plist"
plutil -replace CFBundleIconFile -string riichi.icns "$plist"
plutil -replace CFBundleShortVersionString -string "$app_version" "$plist"
plutil -replace CFBundleVersion -string "$app_version" "$plist"
plutil -remove NSLocalNetworkUsageDescription "$plist" >/dev/null 2>&1 || true
plutil -insert NSLocalNetworkUsageDescription -string '用于加入同一网络上的好友麻将房间。' "$plist"
codesign --force --deep --sign - "$bundle"
codesign --verify --deep --strict "$bundle"
file "$bundle/Contents/MacOS/Electron"
archive="dist/wangwang-riichi-macos-${arch}-preview.zip"
ditto -c -k --keepParent "$bundle" "$archive"
shasum -a 256 "$archive"
