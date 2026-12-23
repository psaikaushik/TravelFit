"""Require a successful TravelFit push run on exactly the revision going to Apple."""
import json
import os
import re
import sys
from urllib.request import Request, urlopen

API = 'https://api.github.com/repos/psaikaushik/TravelFit/actions'
REQUIRED = {'app', 'ios-simulator', 'ios-device-archive'}


def get(path):
    request = Request(API + path)
    token = os.environ.get('TRAVELFIT_CHECKS_TOKEN')
    if token:
        request.add_unredirected_header('Authorization', 'Bearer ' + token)
    with urlopen(request, timeout=20) as response:
        return json.load(response)


def verify_run(sha):
    if not re.fullmatch('[a-f0-9]{40}', sha):
        raise ValueError('Invalid source revision.')
    runs = get(f'/workflows/verify.yml/runs?head_sha={sha}&event=push&per_page=10')
    for run in runs['workflow_runs']:
        if (run['head_sha'] != sha or run['event'] != 'push'
                or run['head_branch'] not in {'release/testflight', 'master'}):
            continue
        jobs = get(f"/runs/{int(run['id'])}/jobs")['jobs']
        passed = {job['name'] for job in jobs if job['conclusion'] == 'success'}
        if run['conclusion'] == 'success' and REQUIRED <= passed:
            print('Verified app, simulator and iPhone archive checks on ' + sha)
            return
        break
    raise ValueError('This revision still needs a passing release workflow, including both Xcode jobs.')


if __name__ == '__main__':
    try:
        verify_run(sys.argv[1])
    except (ValueError, KeyError, IndexError, OSError) as error:
        sys.exit(f'Unable to confirm GitHub checks. {error}')
