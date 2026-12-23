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
LINKED_ACCOUNT_TYPES = {
    "NSPrivacyCollectedDataTypeName", "NSPrivacyCollectedDataTypeEmailAddress",
    "NSPrivacyCollectedDataTypeUserID", "NSPrivacyCollectedDataTypeOtherDataTypes",
}
REQUIRED_API_REASONS = {
    ("NSPrivacyAccessedAPICategoryUserDefaults", "CA92.1"),
    ("NSPrivacyAccessedAPICategoryFileTimestamp", "C617.1"),
    ("NSPrivacyAccessedAPICategorySystemBootTime", "35F9.1"),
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


def public_domain(host):
    """Check DNS name syntax and reserved suffixes offline, without resolving hosts."""
    try:
        domain = host.encode("idna").decode("ascii").lower()
    except UnicodeError:
        return False
    labels = domain.split(".")
    reserved = ("test", "invalid", "example", "localhost", "local", "internal",
                "home.arpa", "example.com", "example.org", "example.net")
    return (
        len(domain) <= 253 and len(labels) >= 2
        and all(re.fullmatch(r"[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?", label) for label in labels)
        and (re.fullmatch(r"[a-z]{2,}", labels[-1]) or labels[-1].startswith("xn--"))
        and not any(domain == suffix or domain.endswith("." + suffix) for suffix in reserved)
    )


def verify_store_contact(contact):
    if not isinstance(contact, dict):
        raise ValueError("Missing public support details.")
    message = "Set the monitored email and public HTTPS privacy URL in src/config/support.json."
    email, address = contact.get("email"), contact.get("privacyURL")
    if not isinstance(email, str) or not isinstance(address, str):
        raise ValueError(message)
    local, _, domain = email.partition("@")
    if (len(email) > 254 or len(local) > 64
            or not all(re.fullmatch(r"[A-Za-z0-9!#$%&'*+/=?^_`{|}~-]+", atom)
                       for atom in local.split("."))
            or not public_domain(domain)
            or re.search(r"[\s\x00-\x1f\x7f\\]", address)):
        raise ValueError(message)
    try:
        url = urlsplit(address)
        port = url.port  # Accessing port checks the range and rejects non-numeric values.
    except ValueError:
        raise ValueError(message) from None
    if (url.scheme != "https" or not url.hostname or not public_domain(url.hostname)
            or url.username is not None or url.password is not None
            or url.netloc.endswith(":") or port == 0):
        raise ValueError(message)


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
    return manifest


def nonempty_strings(values):
    return (isinstance(values, list) and bool(values)
            and all(isinstance(value, str) and value.strip() for value in values))


def verify_app_manifest(path):
    manifest = verify_manifest(path)
    if manifest.get("NSPrivacyTracking") is not False or manifest.get("NSPrivacyTrackingDomains"):
        raise ValueError("TravelFit must declare tracking disabled and no tracking domains.")

    accounts = set()
    for item in manifest.get("NSPrivacyCollectedDataTypes", []):
        if (not isinstance(item, dict) or not isinstance(item.get("NSPrivacyCollectedDataType"), str)
                or not item["NSPrivacyCollectedDataType"].strip()
                or not isinstance(item.get("NSPrivacyCollectedDataTypeLinked"), bool)
                or item.get("NSPrivacyCollectedDataTypeTracking") is not False
                or not nonempty_strings(item.get("NSPrivacyCollectedDataTypePurposes"))):
            raise ValueError("Invalid TravelFit data collection declaration or tracking enabled.")
        data_type = item["NSPrivacyCollectedDataType"]
        if data_type in LINKED_ACCOUNT_TYPES:
            if (not item["NSPrivacyCollectedDataTypeLinked"]
                    or "NSPrivacyCollectedDataTypePurposeAppFunctionality" not in item["NSPrivacyCollectedDataTypePurposes"]):
                raise ValueError(f"TravelFit must declare {data_type} linked for app functionality.")
            accounts.add(data_type)
    if accounts != LINKED_ACCOUNT_TYPES:
        raise ValueError("The TravelFit privacy manifest is missing account data declarations.")

    reasons = set()
    for item in manifest.get("NSPrivacyAccessedAPITypes", []):
        if (not isinstance(item, dict) or not isinstance(item.get("NSPrivacyAccessedAPIType"), str)
                or not item["NSPrivacyAccessedAPIType"].strip()
                or not nonempty_strings(item.get("NSPrivacyAccessedAPITypeReasons"))):
            raise ValueError("Invalid TravelFit required reason API declaration.")
        reasons.update((item["NSPrivacyAccessedAPIType"], reason) for reason in item["NSPrivacyAccessedAPITypeReasons"])
    if not REQUIRED_API_REASONS <= reasons:
        raise ValueError("The TravelFit privacy manifest is missing required API reasons.")


def verify_privacy(app):
    verify_app_manifest(app / "PrivacyInfo.xcprivacy")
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
