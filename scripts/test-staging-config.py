"""Run the staging installer against a local fake Firebase CLI only."""

import json
import os
from pathlib import Path
import plistlib
import shutil
import stat
import subprocess
import sys
import tempfile
import unittest

PROJECT = "travelfit-stage"
APP_ID = "1:123456:ios:abc123"
KEY = "AIza" + "x" * 35
APP = {"projectId": PROJECT, "platform": "IOS", "bundleId": "com.travelfit.app",
       "appId": APP_ID, "state": "ACTIVE"}
CONFIG = {"PROJECT_ID": PROJECT, "BUNDLE_ID": APP["bundleId"], "PLIST_VERSION": "1",
          "GOOGLE_APP_ID": APP_ID, "API_KEY": KEY,
          "DATABASE_URL": f"https://{PROJECT}-default-rtdb.firebaseio.com"}

CLI = """#!/usr/bin/env python3
import json, os, sys
from pathlib import Path
root = Path(__file__).parent
request = json.loads((root / 'request.json').read_text())
with (root / 'calls').open('a') as calls:
    print(sys.argv[1], file=calls)
assert Path(os.environ['FIREBASE_DEBUG_PATH']).resolve() == Path(os.devnull)
args = sys.argv[1:]
assert args[-4:] == ['--project', request['project'], '--non-interactive', '--json']
print(request['key'], file=sys.stderr)
if request['fail']:
    print(request['key'])
    sys.exit(1)
if args[:-4] == ['apps:list', 'IOS']:
    result = request['apps']
else:
    assert args[:-4] == ['apps:sdkconfig', 'IOS', request['appId']]
    if request['race']:
        (root / 'ios/GoogleService-Info.local.plist').write_text('existing')
    result = {'fileContents': request['plist'], 'fileName': 'GoogleService-Info.plist'}
print(json.dumps({'status': 'success', 'result': result}))
"""


class StagingConfig(unittest.TestCase):
    def setUp(self):
        temp = tempfile.TemporaryDirectory()
        self.addCleanup(temp.cleanup)
        self.root = Path(temp.name)
        self.output = self.root / "ios/GoogleService-Info.local.plist"
        self.output.parent.mkdir()
        scripts = self.root / "scripts"
        scripts.mkdir()
        for name in ("fetch-staging-config.py", "verify-ios-release.py"):
            shutil.copyfile(Path(__file__).with_name(name), scripts / name)
        cli = self.root / "firebase"
        cli.write_text(CLI)
        cli.chmod(0o700)

    def fetch(self, *, project=PROJECT, apps=None, config=None, fail=False, race=False, success=False):
        request = {
            "apps": [APP] if apps is None else apps, "appId": APP_ID, "project": project,
            "plist": plistlib.dumps({**CONFIG, **(config or {})}).decode(),
            "key": KEY, "race": race, "fail": fail,
        }
        (self.root / "request.json").write_text(json.dumps(request))
        result = subprocess.run(
            [sys.executable, "scripts/fetch-staging-config.py", "--staging-project", project],
            cwd=self.root, env={**os.environ, "PATH": f"{self.root}{os.pathsep}{os.environ['PATH']}"},
            capture_output=True, text=True, timeout=10,
        )
        self.assertNotIn(KEY, result.stdout + result.stderr)
        self.assertEqual(result.returncode, 0 if success else 1, result.stderr)
        self.assertEqual(set(self.output.parent.iterdir()) - {self.output}, set())

    def test_installs_matching_registration_privately(self):
        self.fetch(apps=[{**APP, "bundleId": "com.example.other"}, APP], success=True)
        self.assertEqual(plistlib.loads(self.output.read_bytes()), CONFIG)
        self.assertEqual(stat.S_IMODE(self.output.stat().st_mode), 0o600)
        self.assertEqual((self.root / "calls").read_text().splitlines(), ["apps:list", "apps:sdkconfig"])

    def test_rejects_production_demo_and_invalid_projects_before_cli(self):
        for project in ("travelfit-app", "demo-travelfit", "travelfit-prod", "../invalid"):
            self.fetch(project=project)
        self.assertFalse((self.root / "calls").exists())

    def test_requires_one_active_matching_app(self):
        for apps in ([], [APP, APP], [{**APP, "state": "DELETED"}],
                     [{**APP, "projectId": "travelfit-app"}], [{**APP, "bundleId": "other"}]):
            self.fetch(apps=apps)
        self.assertNotIn("apps:sdkconfig", (self.root / "calls").read_text())
        self.assertFalse(self.output.exists())

    def test_invalid_plist_or_cli_failure_leaves_no_file_or_secrets(self):
        self.fetch(fail=True)
        for config in ({"PROJECT_ID": "travelfit-app"}, {"BUNDLE_ID": "other"},
                       {"GOOGLE_APP_ID": APP_ID + "f"}, {"DATABASE_URL": "https://travelfit-app.firebaseio.com"}):
            self.fetch(config=config)
        self.assertEqual(list(self.output.parent.iterdir()), [])

    def test_never_replaces_files_or_links(self):
        self.output.symlink_to(self.root / "missing")
        self.fetch()
        self.assertTrue(self.output.is_symlink())
        self.output.unlink()
        self.assertFalse((self.root / "calls").exists())
        self.fetch(race=True)
        self.fetch()
        self.assertEqual(self.output.read_text(), "existing")


if __name__ == "__main__":
    unittest.main()
