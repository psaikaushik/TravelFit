#!/usr/bin/env python3
"""Check the Firebase configuration and signature for a TravelFit iOS build."""

import argparse
import base64
import json
from pathlib import Path
import plistlib
import re
import subprocess
import sys
from urllib.parse import urlsplit
from xml.parsers.expat import ExpatError

PRODUCTION_PROJECT = "travelfit-app"
TEAM_ID = "U3V8PCW5Q3"
BUNDLE_ID = "com.travelfit.app"
PRIVACY_KEYS = {
    "NSPrivacyTracking": bool,
    "NSPrivacyTrackingDomains": list,
    "NSPrivacyCollectedDataTypes": list,
    "NSPrivacyAccessedAPITypes": list,
}


def app_path(target):
    if target.suffix == ".xcarchive":
        target = target / "Products" / "Applications" / "TravelFit.app"
    if target.suffix != ".app" or not target.is_dir():
        raise ValueError("Expected the signed TravelFit .app or its .xcarchive.")
    return target


def read_plist(path):
    with path.open("rb") as source:
        return plistlib.load(source)


def verify_staging_config(path, expected_project):
    if (
        not re.fullmatch(r"[a-z][a-z0-9-]{4,28}[a-z0-9]", expected_project)
        or expected_project == PRODUCTION_PROJECT
        or {"prod", "production", "live"}.intersection(expected_project.split("-"))
        or expected_project.startswith("demo-")
    ):
        raise ValueError("Specify the authorized non-production Firebase staging project.")

    verify_firebase_config(path, expected_project)


def verify_store_contact(contact):
    if not isinstance(contact, dict):
        raise ValueError("Missing public support details.")
    email = contact.get("email") or ""
    url = urlsplit(contact.get("privacyURL") or "")
    if (not re.fullmatch(r"[^@\s]+@[^@\s]+\.[A-Za-z]{2,}", email)
            or url.scheme != "https" or not url.hostname or "." not in url.hostname
            or url.username is not None or url.password is not None
            or any(host.lower().rstrip(".").endswith((".test", ".invalid", ".example", "example.com", "example.org", "example.net"))
                   for host in (email.split("@")[-1], url.hostname))):
        raise ValueError("Set the monitored email and public HTTPS privacy URL in src/config/support.json.")


def verify_firebase_config(path, expected_project):
    config = read_plist(path)
    if (
        not isinstance(config, dict)
        or config.get("PROJECT_ID") != expected_project
        or config.get("BUNDLE_ID") != BUNDLE_ID
        or config.get("PLIST_VERSION") != "1"
    ):
        raise ValueError("Use the downloaded Firebase iOS plist for the authorized project.")

    api_key = config.get("API_KEY")
    app_id = config.get("GOOGLE_APP_ID")
    if (
        not isinstance(api_key, str)
        or not re.fullmatch(r"AIza[\w-]{35}", api_key, flags=re.ASCII)
        or api_key == "AIza" + "0" * 35
        or not isinstance(app_id, str)
        or not re.fullmatch(r"1:[0-9]+:ios:[a-f0-9]+", app_id)
    ):
        raise ValueError("The Firebase iOS plist must include the app registration and API key.")

    database_url = config.get("DATABASE_URL")
    if not isinstance(database_url, str):
        raise ValueError("The Firebase iOS plist is missing the default Realtime Database URL.")
    try:
        url = urlsplit(database_url)
        host = url.hostname or ""
    except ValueError:
        raise ValueError("Use the HTTPS default Realtime Database URL for the selected project.") from None
    default_db = re.escape(expected_project + "-default-rtdb")
    matches_project = host in {
        f"{expected_project}.firebaseio.com",
        f"{expected_project}-default-rtdb.firebaseio.com",
    } or re.fullmatch(rf"{default_db}\.[a-z0-9-]+\.firebasedatabase\.app", host)
    if (
        not matches_project
        or url.scheme != "https"
        or url.netloc != host
        or url.path not in {"", "/"}
        or url.query
        or url.fragment
    ):
        raise ValueError("Use the HTTPS default Realtime Database URL for the selected project.")


def verify_collection_settings(info):
    encoded = info.get("firebase_json_raw")
    if not isinstance(encoded, str):
        raise ValueError("The application is missing its React Native Firebase settings.")
    settings = json.loads(base64.b64decode(encoded, validate=True))
    if (
        not isinstance(settings, dict)
        or settings.get("crashlytics_auto_collection_enabled") is not False
        or settings.get("analytics_auto_collection_enabled") is not False
        or settings.get("analytics_collection_deactivated") is not True
        or info.get("FirebaseCrashlyticsCollectionEnabled") is not False
        or info.get("FIREBASE_ANALYTICS_COLLECTION_ENABLED") is not False
        or info.get("FIREBASE_ANALYTICS_COLLECTION_DEACTIVATED") is not True
    ):
        raise ValueError("The app must disable Firebase analytics and automatic crash collection.")


def verify_entitlements(entitlements, distribution=False):
    if not isinstance(entitlements, dict):
        raise ValueError("The signature does not contain an entitlements dictionary.")
    identifier = entitlements.get("application-identifier")
    if identifier != f"{TEAM_ID}.{BUNDLE_ID}":
        raise ValueError("The signature does not contain the TravelFit application identifier.")
    if distribution and (
        entitlements.get("com.apple.developer.team-identifier") != TEAM_ID
        or entitlements.get("get-task-allow") is not False
        or entitlements.get("beta-reports-active") is not True
    ):
        raise ValueError("Expected an App Store distribution signature for the TravelFit team.")
    for key in ("com.apple.developer.healthkit", "com.apple.developer.healthkit.background-delivery"):
        if entitlements.get(key) is not True:
            raise ValueError(f"The signature is missing the {key} entitlement.")
    apple_sign_in = entitlements.get("com.apple.developer.applesignin")
    if not isinstance(apple_sign_in, list) or "Default" not in apple_sign_in:
        raise ValueError("The signature is missing default Sign in with Apple.")


def verify_manifest(path):
    manifest = read_plist(path)
    if not isinstance(manifest, dict) or not (manifest.keys() & PRIVACY_KEYS.keys()):
        raise ValueError(f"Expected an Apple privacy manifest dictionary at {path}.")
    for key, expected_type in PRIVACY_KEYS.items():
        if key in manifest and not isinstance(manifest[key], expected_type):
            raise ValueError(f"{path}: {key} must be a {expected_type.__name__}.")


def verify_privacy(app):
    verify_manifest(app / "PrivacyInfo.xcprivacy")
    firebase_manifests = [
        manifest for manifest in app.rglob("PrivacyInfo.xcprivacy")
        if any(
            parent.name.startswith("FirebaseCoreExtension")
            and parent.suffix in {".bundle", ".framework"}
            for parent in manifest.relative_to(app).parents
        )
    ]
    if not firebase_manifests:
        raise ValueError("The application has no bundled FirebaseCoreExtension privacy manifest.")
    for manifest in firebase_manifests:
        verify_manifest(manifest)


def verify_device_bundle(app, info):
    bundle = app / "main.jsbundle"
    if (not isinstance(info, dict) or info.get("CFBundleIdentifier") != BUNDLE_ID
            or info.get("CFBundleSupportedPlatforms") != ["iPhoneOS"]):
        raise ValueError("Expected the TravelFit iPhoneOS application.")
    if bundle.is_symlink() or not bundle.is_file() or bundle.stat().st_size == 0:
        raise ValueError("Missing or empty JavaScript bundle in the iPhone application.")
    transport = info.get("NSAppTransportSecurity", {})
    if transport.get("NSAllowsArbitraryLoads"):
        raise ValueError("The simulator network configuration is forbidden on device.")
    verify_collection_settings(info)


def verify_signed_app(app, distribution=False):
    info = read_plist(app / "Info.plist")
    verify_device_bundle(app, info)
    subprocess.run(["/usr/bin/codesign", "--verify", "--strict", str(app)], check=True)
    signed_entitlements = subprocess.run(
        ["/usr/bin/codesign", "--display", "--entitlements", "-", "--xml", str(app)],
        check=True,
        stdout=subprocess.PIPE,
    ).stdout
    verify_entitlements(plistlib.loads(signed_entitlements), distribution)
    verify_privacy(app)


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    channel = parser.add_mutually_exclusive_group(required=True)
    channel.add_argument("--staging-project", help="Authorized Firebase staging project ID")
    channel.add_argument("--app-store", action="store_true", help="Require the pinned production project and public support details")
    parser.add_argument("--distribution", action="store_true", help="Require an App Store distribution signature")
    artifact = parser.add_mutually_exclusive_group(required=True)
    artifact.add_argument("--firebase-config", type=Path, help="Path to a pre-build Firebase plist")
    artifact.add_argument("target", nargs="?", type=Path, help="Path to a signed .app or .xcarchive")
    args = parser.parse_args()
    try:
        app = None if args.firebase_config else app_path(args.target)
        config = args.firebase_config or app / "GoogleService-Info.plist"
        if args.app_store:
            contact = Path(__file__).resolve().parent.parent / "src/config/support.json"
            verify_store_contact(json.loads(contact.read_text()))
            verify_firebase_config(config, PRODUCTION_PROJECT)
        else:
            verify_staging_config(config, args.staging_project)
        if app:
            verify_signed_app(app, args.distribution)
            print("TravelFit signature, capabilities and privacy manifests verified.")
        print("TravelFit Firebase configuration verified.")
    except (OSError, ValueError, plistlib.InvalidFileException, ExpatError, subprocess.CalledProcessError) as error:
        print(f"TravelFit release verification failed: {error}", file=sys.stderr)
        return 1
    return 0


if __name__ == "__main__":
    sys.exit(main())
