#!/usr/bin/env bash
set -euo pipefail

fail() {
  printf '%s\n' "$1" >&2
  exit 1
}

[[ "${GITHUB_ACTIONS:-}" == true && "$(uname -s)" == Darwin && -d "${RUNNER_TEMP:-}" ]] ||
  fail 'Run this script on the hosted macOS TestFlight workflow.'
umask 077
work=$(mktemp -d "$RUNNER_TEMP/travelfit-signing.XXXXXX")
keychain="$work/signing.keychain-db"
profile_path=''
firebase_config=''

cleanup() {
  security delete-keychain "$keychain" >/dev/null 2>&1 || true
  [[ -z "$profile_path" ]] || rm -f "$profile_path"
  [[ -z "$firebase_config" ]] || rm -f "$firebase_config"
  rm -rf "$work"
}
trap cleanup EXIT
ipa="$RUNNER_TEMP/travelfit-testflight/export/TravelFit.ipa"

case "${1:-}" in
  archive)
    build_number=${2:-}
    [[ "$build_number" =~ ^[1-9][0-9]*$ ]] || fail 'Use an unused positive iOS build number.'
    : "${TRAVELFIT_STAGING_PROJECT_ID:?Set the staging project ID in the TestFlight environment.}"
    : "${APPLE_DISTRIBUTION_P12_PASSWORD:?Set the distribution certificate password.}"
    [[ ! -e ios/GoogleService-Info.local.plist ]] || fail 'Use a clean checkout for TestFlight.'

    python3 - "$work" <<'PY'
import base64
from pathlib import Path
import os
import sys

directory = Path(sys.argv[1])
for secret, filename in (
    ('APPLE_DISTRIBUTION_P12_B64', 'distribution.p12'),
    ('APPLE_APP_STORE_PROFILE_B64', 'distribution.mobileprovision'),
    ('TRAVELFIT_STAGING_FIREBASE_PLIST_B64', 'GoogleService-Info.plist'),
):
    value = os.environ.get(secret, '')
    try:
        data = base64.b64decode(''.join(value.split()), validate=True)
    except ValueError:
        data = b''
    if not data:
        sys.exit(f'Provide a base64 value for {secret} in the TestFlight environment.')
    (directory / filename).write_bytes(data)
PY
    unset APPLE_DISTRIBUTION_P12_B64 APPLE_APP_STORE_PROFILE_B64 TRAVELFIT_STAGING_FIREBASE_PLIST_B64
    python3 scripts/verify-ios-release.py --staging-project "$TRAVELFIT_STAGING_PROJECT_ID" \
      --firebase-config "$work/GoogleService-Info.plist" >/dev/null 2>&1 ||
      fail 'The Firebase configuration does not match the staging project and TravelFit iOS app.'

    security cms -D -i "$work/distribution.mobileprovision" -o "$work/profile.plist" >/dev/null 2>&1 ||
      fail 'The Apple provisioning profile could not be decoded.'
    profile_uuid=$(python3 - "$work/profile.plist" <<'PY'
from datetime import datetime, timezone
from pathlib import Path
import plistlib
import re
import runpy
import sys

profile = plistlib.loads(Path(sys.argv[1]).read_bytes())
entitlements = profile.get('Entitlements', {})
profile_uuid = profile.get('UUID', '')
if (
    not re.fullmatch(r'[A-Fa-f0-9]{8}(?:-[A-Fa-f0-9]{4}){3}-[A-Fa-f0-9]{12}', profile_uuid)
    or profile['ExpirationDate'].replace(tzinfo=timezone.utc) <= datetime.now(timezone.utc)
    or profile.get('ProvisionedDevices') or profile.get('ProvisionsAllDevices')
):
    sys.exit(1)
try:
    runpy.run_path('scripts/verify-ios-release.py')['verify_entitlements'](entitlements, distribution=True)
except ValueError:
    sys.exit(1)
print(profile_uuid)
PY
    ) || fail 'Use an active App Store distribution profile for TravelFit on the configured Apple team.'
    profiles="$HOME/Library/Developer/Xcode/UserData/Provisioning Profiles"
    mkdir -p "$profiles"
    profile_path="$profiles/$profile_uuid.mobileprovision"
    cp "$work/distribution.mobileprovision" "$profile_path"

    keychain_password=$(openssl rand -hex 32)
    if ! {
      security create-keychain -p "$keychain_password" "$keychain" &&
      security set-keychain-settings -lut 3600 "$keychain" &&
      security unlock-keychain -p "$keychain_password" "$keychain" &&
      security import "$work/distribution.p12" -P "$APPLE_DISTRIBUTION_P12_PASSWORD" -T /usr/bin/codesign -t cert -f pkcs12 -k "$keychain" &&
      security set-key-partition-list -S apple-tool:,apple: -k "$keychain_password" "$keychain" &&
      security list-keychain -d user -s "$keychain"
    } >"$work/signing.log" 2>&1; then
      fail 'The runner could not import the distribution signing identity. Check the .p12 and its password.'
    fi
    unset APPLE_DISTRIBUTION_P12_PASSWORD keychain_password
    rm -f "$work/distribution.p12"
    firebase_config=ios/GoogleService-Info.local.plist
    cp "$work/GoogleService-Info.plist" "$firebase_config"
    mkdir "$RUNNER_TEMP/travelfit-testflight"
    if ! TRAVELFIT_ARCHIVE_OUTPUT_DIR="$RUNNER_TEMP/travelfit-testflight" \
      TRAVELFIT_PROVISIONING_PROFILE_UUID="$profile_uuid" \
      bash scripts/archive-ios-beta.sh "$build_number" >"$work/archive.log" 2>&1; then
      fail 'The signed archive or export failed. Xcode diagnostics are withheld from public logs.'
    fi
    [[ -s "$ipa" ]] || fail 'The verified archive did not produce an IPA.'
    printf 'Verified the signed TravelFit IPA for build %s.\n' "$build_number"
    ;;
  upload)
    [[ -s "$ipa" ]] || fail 'The verified IPA is required before upload.'
    [[ "${APP_STORE_CONNECT_KEY_ID:-}" =~ ^[A-Z0-9]{10}$ ]] || fail 'Set the App Store Connect key ID.'
    [[ "${APP_STORE_CONNECT_ISSUER_ID:-}" =~ ^[a-fA-F0-9]{8}(-[a-fA-F0-9]{4}){3}-[a-fA-F0-9]{12}$ ]] || fail 'Set the App Store Connect issuer ID.'
    : "${APP_STORE_CONNECT_PRIVATE_KEY:?Set the App Store Connect .p8 key.}"
    cd "$work"
    mkdir private_keys
    printf '%s\n' "$APP_STORE_CONNECT_PRIVATE_KEY" > "private_keys/AuthKey_${APP_STORE_CONNECT_KEY_ID}.p8"
    unset APP_STORE_CONNECT_PRIVATE_KEY
    if ! xcrun altool --upload-app -t ios -f "$ipa" --apiKey "$APP_STORE_CONNECT_KEY_ID" \
      --apiIssuer "$APP_STORE_CONNECT_ISSUER_ID" >"$work/upload.log" 2>&1; then
      fail 'App Store Connect rejected the upload. Check the upload credential, app record, and build number.'
    fi
    printf 'App Store Connect accepted the upload for processing.\n'
    ;;
  *) fail 'Usage: bash scripts/run-testflight-ci.sh archive BUILD_NUMBER | upload' ;;
esac
