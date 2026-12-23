"""Exercise the build and signing gates without using real keys or customer data."""
import base64
import json
from pathlib import Path
import plistlib
import runpy
import unittest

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

    def test_personal_device_is_separate_from_distribution(self):
        self.entitlements["get-task-allow"] = True
        del self.entitlements["beta-reports-active"]
        release["verify_entitlements"](self.entitlements)


if __name__ == "__main__":
    unittest.main()
