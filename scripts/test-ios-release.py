"""Exercise the build and signing gates without using real keys or customer data."""
import base64
import json
from pathlib import Path
import plistlib
import runpy
import tempfile
import unittest
from unittest.mock import patch

ROOT = Path(__file__).resolve().parent.parent
release = runpy.run_path(str(ROOT / "scripts/verify-ios-release.py"))


class ReleaseChecks(unittest.TestCase):
    def setUp(self):
        self.settings = json.loads((ROOT / "firebase.json").read_text())["react-native"]
        self.info = {
            "FirebaseCrashlyticsCollectionEnabled": False,
            "FIREBASE_ANALYTICS_COLLECTION_ENABLED": False,
            "FIREBASE_ANALYTICS_COLLECTION_DEACTIVATED": True,
        }
        self.entitlements = plistlib.loads((ROOT / "ios/TravelFit/TravelFit.entitlements").read_bytes())
        self.entitlements.update({
            "application-identifier": "U3V8PCW5Q3.com.travelfit.app",
            "com.apple.developer.team-identifier": "U3V8PCW5Q3",
            "get-task-allow": False,
            "beta-reports-active": True,
        })

    def verify_settings(self):
        raw = base64.b64encode(json.dumps(self.settings).encode()).decode()
        release["verify_collection_settings"]({**self.info, "firebase_json_raw": raw})

    def test_checked_in_settings_and_capabilities(self):
        self.verify_settings()
        release["verify_entitlements"](self.entitlements, distribution=True)

    def test_missing_or_changed_react_native_settings(self):
        for key in ("crashlytics_auto_collection_enabled", "analytics_auto_collection_enabled",
                    "analytics_collection_deactivated"):
            value = self.settings.pop(key)
            with self.subTest(key=key), self.assertRaises(ValueError):
                self.verify_settings()
            self.settings[key] = not value
            with self.subTest(key=key), self.assertRaises(ValueError):
                self.verify_settings()
            self.settings[key] = value

    def test_native_overrides(self):
        for key, value in self.info.items():
            self.info[key] = not value
            with self.subTest(key=key), self.assertRaises(ValueError):
                self.verify_settings()
            self.info[key] = value

    def test_malformed_config(self):
        for raw in (None, "bad!", "e30=", "bnVsbA=="):
            with self.subTest(raw=raw), self.assertRaises(ValueError):
                release["verify_collection_settings"]({**self.info, "firebase_json_raw": raw})

    def test_wrong_identity_or_missing_capabilities(self):
        for key, value in {
            "application-identifier": "OTHER.com.travelfit.app",
            "com.apple.developer.team-identifier": "OTHER",
            "com.apple.developer.healthkit": False,
            "com.apple.developer.healthkit.background-delivery": False,
            "com.apple.developer.applesignin": [],
            "get-task-allow": True,
            "beta-reports-active": None,
        }.items():
            with self.subTest(key=key), self.assertRaises(ValueError):
                release["verify_entitlements"]({**self.entitlements, key: value}, distribution=True)

    def test_device_bundle_excludes_simulator_and_missing_payload(self):
        verify = release["verify_device_bundle"]
        info = {**self.info, "CFBundleIdentifier": release["BUNDLE_ID"],
                "CFBundleSupportedPlatforms": ["iPhoneOS"],
                "firebase_json_raw": base64.b64encode(json.dumps(self.settings).encode()).decode()}
        with tempfile.TemporaryDirectory() as folder:
            app = Path(folder) / "TravelFit.app"
            app.mkdir()
            bundle = app / "main.jsbundle"
            with self.assertRaises(ValueError):
                verify(app, info)
            bundle.touch()
            with self.assertRaises(ValueError):
                verify(app, info)
            bundle.write_bytes(b"fixture")
            verify(app, info)
            with self.assertRaises(ValueError):
                verify(app, {**info, "CFBundleSupportedPlatforms": ["iPhoneSimulator"]})
            with self.assertRaises(ValueError):
                verify(app, {**info, "NSAppTransportSecurity": {"NSAllowsArbitraryLoads": True}})

    def test_production_cannot_be_selected_as_staging(self):
        project = release["PRODUCTION_PROJECT"]
        with tempfile.TemporaryDirectory() as folder:
            path = Path(folder) / "fixture.plist"
            path.write_bytes(plistlib.dumps({
                "PROJECT_ID": project,
                "BUNDLE_ID": release["BUNDLE_ID"],
                "PLIST_VERSION": "1",
                "API_KEY": "AIza" + "1" * 35,
                "GOOGLE_APP_ID": "1:123456:ios:abcdef",
                "DATABASE_URL": f"https://{project}.firebaseio.com",
            }))
            release["verify_firebase_config"](path, project)
            with self.assertRaises(ValueError):
                release["verify_staging_config"](path, project)
            with self.assertRaises(ValueError):
                release["verify_staging_config"](path, "travelfit-staging")

    def test_store_contact(self):
        verify = release["verify_store_contact"]
        contact = {"email": "support@walk.testsite.dev", "privacyURL": "https://walk.testsite.dev/privacy"}
        verify(contact)
        for invalid in ({}, {"email": None}, {"email": "x@example.com"},
                        {"privacyURL": "http://walk.testsite.dev"}, {"privacyURL": None}):
            with self.subTest(invalid=invalid), self.assertRaises(ValueError):
                verify({**contact, **invalid} if invalid else {})

    def test_required_checks_for_local_distribution(self):
        verify = runpy.run_path(str(ROOT / "scripts/check-release-run.py"))["verify_run"]
        sha = "c" * 40
        run = {"id": 1, "head_sha": sha, "event": "push",
               "head_branch": "release/testflight", "conclusion": "success"}
        jobs = [{"name": name, "conclusion": "success"}
                for name in ("app", "ios-simulator", "ios-device-archive")]
        def fetch(path):
            return {"jobs": jobs} if path.endswith("/jobs") else {"workflow_runs": [run]}
        with patch.dict(verify.__globals__, {"get": fetch}):
            verify(sha)
            with self.assertRaises(ValueError):
                verify("d" * 40)
            jobs[1]["conclusion"] = "skipped"
            with self.assertRaises(ValueError):
                verify(sha)

    def test_personal_device_is_separate_from_distribution(self):
        self.entitlements["get-task-allow"] = True
        del self.entitlements["beta-reports-active"]
        release["verify_entitlements"](self.entitlements)


if __name__ == "__main__":
    unittest.main()
