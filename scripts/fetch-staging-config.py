#!/usr/bin/env python3
"""Install the missing TravelFit iOS staging plist using an authorized Firebase CLI."""

import argparse
import json
import os
from pathlib import Path
import plistlib
import re
import runpy
import subprocess
import sys
import tempfile
from xml.parsers.expat import ExpatError

SCRIPTS = Path(__file__).resolve().parent
RELEASE = runpy.run_path(str(SCRIPTS / "verify-ios-release.py"))
DESTINATION = SCRIPTS.parent / "ios/GoogleService-Info.local.plist"


class SetupError(Exception):
    """Only messages written here may be shown to the caller."""


def firebase(project, command, *args):
    # Run outside the checkout so a local .firebaserc cannot redirect the project.
    # firebase-tools 15 logs even JSON responses. Discard its log via a disposable
    # link because the CLI may unlink the log on exit.
    with tempfile.TemporaryDirectory() as directory:
        log = Path(directory) / "firebase-debug.log"
        log.symlink_to(os.devnull)
        try:
            result = subprocess.run(
                ["firebase", command, "IOS", *args, "--project", project,
                 "--non-interactive", "--json"],
                cwd=directory, env={**os.environ, "FIREBASE_DEBUG_PATH": str(log)},
                stdin=subprocess.DEVNULL, stdout=subprocess.PIPE, stderr=subprocess.DEVNULL,
                timeout=90, check=True,
            )
            payload = json.loads(result.stdout)
        except FileNotFoundError:
            raise SetupError("Install firebase-tools and make firebase available on PATH.") from None
        except (subprocess.SubprocessError, ValueError):
            raise SetupError(f"Firebase {command} failed. Check CLI authorization and project access.") from None
    if not isinstance(payload, dict) or payload.get("status") != "success":
        raise SetupError(f"Firebase {command} did not return a successful result.")
    return payload.get("result")


def install(project):
    if (not re.fullmatch(r"[a-z][a-z0-9-]{4,28}[a-z0-9]", project)
            or project == "travelfit-app" or project.startswith("demo-")
            or {"prod", "production", "live"}.intersection(project.split("-"))):
        raise SetupError("Specify an authorized staging project ID.")
    if DESTINATION.parent.is_symlink() or os.path.lexists(DESTINATION):
        raise SetupError("Refusing to replace an existing configuration or follow a link.")

    apps = firebase(project, "apps:list")
    if not isinstance(apps, list):
        raise SetupError("Firebase did not return an iOS app list.")
    matches = [
        app for app in apps if isinstance(app, dict)
        and app.get("platform") == "IOS" and app.get("bundleId") == RELEASE["BUNDLE_ID"]
        and app.get("projectId") == project and app.get("state", "ACTIVE") == "ACTIVE"
    ]
    if len(matches) != 1:
        raise SetupError("Expected exactly one active TravelFit iOS app in staging.")
    app_id = matches[0].get("appId")
    if not isinstance(app_id, str) or not re.fullmatch(r"1:[0-9]+:ios:[a-f0-9]+", app_id):
        raise SetupError("The staging iOS app registration is invalid.")
    result = firebase(project, "apps:sdkconfig", app_id)
    if not isinstance(result, dict) or not isinstance(result.get("fileContents"), str):
        raise SetupError("Firebase did not return an iOS plist.")

    # Verify privately on the same filesystem, then publish atomically without
    # replacing a file created by someone else while the CLI was running.
    with tempfile.NamedTemporaryFile(dir=DESTINATION.parent, prefix="GoogleService-Info.",
                                     suffix=".plist") as candidate:
        os.fchmod(candidate.fileno(), 0o600)
        candidate.write(result["fileContents"].encode("utf-8"))
        candidate.flush()
        path = Path(candidate.name)
        RELEASE["verify_staging_config"](path, project)
        if RELEASE["read_plist"](path)["GOOGLE_APP_ID"] != app_id:
            raise SetupError("The returned plist belongs to a different Firebase app.")
        os.link(path, DESTINATION)


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--staging-project", required=True, help="Authorized staging project ID")
    args = parser.parse_args()
    try:
        install(args.staging_project)
    except SetupError as error:
        print(error, file=sys.stderr)
        return 1
    except (ValueError, plistlib.InvalidFileException, ExpatError, OverflowError):
        print("Invalid staging plist. Check the app registration and Realtime Database.", file=sys.stderr)
        return 1
    except OSError:
        print("Could not safely create the local staging configuration.", file=sys.stderr)
        return 1
    print("Verified and installed ios/GoogleService-Info.local.plist.")
    return 0


if __name__ == "__main__":
    sys.exit(main())
