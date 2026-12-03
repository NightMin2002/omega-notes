#!/usr/bin/env bash
set -euo pipefail

tag=${1:?Use a release tag such as v2.8.0.}
sdk_tools="${ANDROID_HOME:?Set ANDROID_HOME.}/build-tools/36.0.0"
output="release-apk/Omega.Notes_${tag#v}_arm64.apk"
tmp=$(mktemp -d)
trap 'rm -rf -- "$tmp"' EXIT
umask 077

mapfile -t apks < <(find src-tauri/gen/android/app/build/outputs/apk -type f -name '*release-unsigned.apk')
if [[ ${#apks[@]} -ne 1 ]]; then
  echo '预期恰好一个未签名的正式 APK。' >&2
  exit 1
fi

printf '%s' "${ANDROID_KEYSTORE_BASE64:?Missing Android keystore.}" | base64 --decode > "$tmp/omega.p12"
mkdir -p release-apk
"$sdk_tools/zipalign" -P 16 -f 4 "${apks[0]}" "$tmp/aligned.apk"
"$sdk_tools/apksigner" sign --ks "$tmp/omega.p12" --ks-key-alias omega \
  --ks-pass env:ANDROID_KEYSTORE_PASSWORD --key-pass env:ANDROID_KEYSTORE_PASSWORD \
  --out "$output" "$tmp/aligned.apk"
"$sdk_tools/apksigner" verify --verbose "$output"
