#!/usr/bin/env bash
set -euo pipefail

umask 077
if [[ $# != 2 || ! "$2" =~ ^[1-9][0-9]*$ ]]; then
  echo 'Usage: bash scripts/archive-ios.sh internal|internal-upload|app-store BUILD_NUMBER' >&2
  exit 2
fi
if [[ "$(uname -s)" != Darwin ]]; then
  echo 'Archive this build on a Mac with Xcode 26 and Apple distribution signing configured.' >&2
  exit 1
fi

repository=$(cd "$(dirname "$0")/.." && pwd -P)
mode=$1
build_number=$2
profile=${TRAVELFIT_PROVISIONING_PROFILE_UUID:-}
channel=internal
provisioning=''
case "$mode" in
  internal|internal-upload)
    : "${TRAVELFIT_STAGING_PROJECT_ID:?Set the authorized Firebase staging project ID.}"
    config="$repository/ios/GoogleService-Info.local.plist"
    verify_args=(--staging-project "$TRAVELFIT_STAGING_PROJECT_ID")
    if [[ "$mode" == internal-upload ]]; then
      [[ -z "$profile" && -z "${CI:-}" ]] || { echo 'Use a local signed-in Xcode account.' >&2; exit 1; }
      provisioning=-allowProvisioningUpdates
      if [[ ! -e "$config" ]]; then
        python3 "$repository/scripts/fetch-staging-config.py" "${verify_args[@]}"
      fi
    fi
    ;;
  app-store)
    channel=app-store
    config="$repository/ios/GoogleService-Info.production.plist"
    verify_args=(--app-store)
    ;;
  *) echo 'Unknown distribution mode.' >&2; exit 2 ;;
esac
revision=$(git -C "$repository" rev-parse HEAD)
results=${TRAVELFIT_ARCHIVE_OUTPUT_DIR:-}
if [[ -z "$results" ]]; then
  results=$(mktemp -d "${TMPDIR:-/tmp}/travelfit-ios-beta.XXXXXX")
fi
results=$(cd "$results" && pwd -P)
work=$(mktemp -d "${TMPDIR:-/tmp}/travelfit-archive-work.XXXXXX")
trap 'rm -rf "$work"' EXIT
mkdir "$work/checkout"
git -C "$repository" archive "$revision" | tar -x -C "$work/checkout"
cd "$work/checkout"
if [[ "$mode" == internal-upload || "$mode" == app-store ]]; then
  python3 scripts/check-release-run.py "$revision"
fi
python3 scripts/verify-ios-release.py "${verify_args[@]}" --firebase-config "$config"
if grep -q 'ios-simulator-fixture' index.js; then
  echo 'The committed build must use the normal signed-app entry point.' >&2
  exit 1
fi
cp "$config" ios/GoogleService-Info.local.plist

echo "TravelFit source commit: $revision"
echo "Archive, IPA, and logs: $results"
export BUNDLE_PATH="${BUNDLE_PATH:-$work/bundle}"
export RCT_NO_LAUNCH_PACKAGER=1
unset SKIP_BUNDLING
npm ci --engine-strict
bundle check || bundle install
(cd ios && bundle exec pod install --deployment)
if [[ -n "$profile" ]]; then
  bundle exec ruby -rxcodeproj - "$profile" <<'RUBY'
project = Xcodeproj::Project.open('ios/TravelFit.xcodeproj')
target = project.targets.find { |item| item.name == 'TravelFit' }
release = target.build_configurations.find { |item| item.name == 'Release' }
release.build_settings.merge!(
  'CODE_SIGN_STYLE' => 'Manual',
  'CODE_SIGN_IDENTITY' => 'Apple Distribution',
  'CODE_SIGN_IDENTITY[sdk=iphoneos*]' => 'Apple Distribution',
  'PROVISIONING_PROFILE_SPECIFIER' => ARGV.fetch(0)
)
project.save
RUBY
fi

archive="$results/TravelFit.xcarchive"
xcodebuild archive ${provisioning:+"$provisioning"} \
  -workspace ios/TravelFit.xcworkspace \
  -scheme TravelFit \
  -configuration Release \
  -destination 'generic/platform=iOS' \
  -derivedDataPath "$work/derived" \
  -archivePath "$archive" \
  TRAVELFIT_RELEASE_CHANNEL="$channel" CURRENT_PROJECT_VERSION="$build_number" | tee "$results/archive.log"
python3 scripts/verify-ios-release.py "${verify_args[@]}" "$archive"

python3 - "$work/export-options.plist" "$profile" "$channel" <<'PY'
import plistlib
import sys

options = {
    'method': 'app-store-connect',
    'destination': 'export',
    'manageAppVersionAndBuildNumber': False,
}
if sys.argv[3] == 'internal':
    options['testFlightInternalTestingOnly'] = True
if sys.argv[2]:
    options.update(
        signingStyle='manual',
        signingCertificate='Apple Distribution',
        provisioningProfiles={'com.travelfit.app': sys.argv[2]},
    )
with open(sys.argv[1], 'wb') as file:
    plistlib.dump(options, file)
PY

xcodebuild -exportArchive ${provisioning:+"$provisioning"} \
  -archivePath "$archive" \
  -exportOptionsPlist "$work/export-options.plist" \
  -exportPath "$results/export" | tee "$results/export.log"
ipa="$results/export/TravelFit.ipa"
unzip -q "$ipa" 'Payload/TravelFit.app/*' -d "$work/export-check"
exported_app="$work/export-check/Payload/TravelFit.app"
python3 scripts/verify-ios-release.py "${verify_args[@]}" \
  --distribution "$exported_app"
python3 - "$archive/Products/Applications/TravelFit.app" "$exported_app" "$build_number" <<'PY'
from pathlib import Path
import plistlib
import sys

archive_app, exported_app, build_number = sys.argv[1:]
with (Path(archive_app) / 'Info.plist').open('rb') as source:
    archived = plistlib.load(source)
with (Path(exported_app) / 'Info.plist').open('rb') as source:
    exported = plistlib.load(source)
if archived.get('CFBundleVersion') != build_number or exported.get('CFBundleVersion') != build_number:
    sys.exit('The archive and IPA must both contain the requested build number.')
if not archived.get('CFBundleShortVersionString') or exported.get('CFBundleShortVersionString') != archived['CFBundleShortVersionString']:
    sys.exit('The IPA version must match the archive version.')
PY
echo "Verified $channel export: $ipa"

# Only an explicit local internal-upload may send the checked archive to Apple.
# Xcode signs and uploads from the same archive with the same internal-only flag.
if [[ "$mode" == internal-upload ]]; then
  /usr/libexec/PlistBuddy -c 'Set :destination upload' "$work/export-options.plist"
  xcodebuild -exportArchive -allowProvisioningUpdates \
    -archivePath "$archive" -exportOptionsPlist "$work/export-options.plist" \
    -exportPath "$results/upload" | tee "$results/upload.log"
  echo "Xcode completed the internal TestFlight upload. Apple processing is separate."
fi
