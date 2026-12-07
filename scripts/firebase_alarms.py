#!/usr/bin/env python3
"""firebase_alarms.py — the read-rate alarm of FIREBASE_COST.md §10, set up in one command (V4.154).

    python3 scripts/firebase_alarms.py --email someone@example.edu            # create what is missing
    python3 scripts/firebase_alarms.py --email someone@example.edu --dry-run  # say what it would do, change nothing
    python3 scripts/firebase_alarms.py --list                                 # what the project has now
    python3 scripts/firebase_alarms.py --email … --threshold 150000           # another line (reads in one hour)

It makes two things in Cloud Monitoring, and nothing else:
  1. an email notification channel for the address given (Google sends a verification mail first);
  2. an alert policy: Firestore document reads summed over one hour, above 100,000. A night with nothing polling
     reads under 5,000 an hour; November 2026's open-tab nights ran at 70,000 to 520,000.

Run it again and it changes nothing: the channel is found by its address and the policy by its name. With a policy
already there, --threshold replaces its line.

Neither stops spending; both only tell someone. The budget (a day late, catches everything else) is still a console
step: Billing → Budgets & alerts → Create budget, $25 a month, alerts at 40%, 100% and 200%.

Needs what scripts/firebase_usage.py needs: the Google Cloud CLI signed in to an account that may edit Monitoring on
the project (`gcloud auth login`), and curl. The address is never written to this repository; pass it each time.
"""
import argparse, json, os, shutil, subprocess, sys

HERE = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, HERE)
import firebase_usage as U   # find_gcloud, project_id, token

POLICY_NAME = 'Firestore reads above the hourly line (FIREBASE_COST.md §10)'
METRIC = 'firestore.googleapis.com/document/read_count'
API = 'https://monitoring.googleapis.com/v3/projects/'


def call(method, url, body=None):
    if not shutil.which('curl'):
        U.die('curl was not found')
    cmd = ['curl', '-sS', '--max-time', '60', '-X', method, '-H', 'Authorization: Bearer ' + U.token(),
           '-H', 'x-goog-user-project: ' + U.project_id(), '-H', 'Content-Type: application/json', url]
    if body is not None:
        cmd += ['--data-binary', '@-']
    r = subprocess.run(cmd, input=json.dumps(body) if body is not None else None, capture_output=True, text=True)
    try:
        d = json.loads(r.stdout or '{}')
    except ValueError:
        U.die('no usable answer from Google: ' + (r.stdout or r.stderr)[:300])
    if 'error' in d:
        U.die('Google answered %s: %s' % (d['error'].get('code'), d['error'].get('message', '')[:300]))
    return d


def listing(kind):
    out, page = [], ''
    while True:
        d = call('GET', API + U.project_id() + '/' + kind + ('?pageToken=' + page if page else ''))
        out += d.get(kind, [])
        page = d.get('nextPageToken')
        if not page:
            return out


def policy_body(channel, threshold):
    return {
        'displayName': POLICY_NAME,
        'combiner': 'OR',
        'conditions': [{
            'displayName': 'Document reads, summed over one hour, above %d' % threshold,
            'conditionThreshold': {
                'filter': 'resource.type = "firestore_instance" AND metric.type = "%s"' % METRIC,
                'aggregations': [{'alignmentPeriod': '3600s', 'perSeriesAligner': 'ALIGN_SUM',
                                  'crossSeriesReducer': 'REDUCE_SUM'}],
                'comparison': 'COMPARISON_GT',
                'thresholdValue': threshold,
                'duration': '0s',
                'trigger': {'count': 1},
            },
        }],
        'notificationChannels': [channel] if channel else [],
        'alertStrategy': {'autoClose': '86400s'},
        'documentation': {'mimeType': 'text/markdown', 'content': (
            'Firestore read more than %d documents in the last hour. Something is reading on a timer.\n\n'
            'Find it: `python3 scripts/firebase_usage.py --hourly` in the website repo, then '
            'CodeLog/Architecture/FIREBASE_COST.md §8–9. The Scientia hub\'s background syncs can be turned off '
            'at once by setting `labConfig/scientiaHub.backgroundSyncs` to false (§11).' % threshold)},
    }


def main(argv):
    ap = argparse.ArgumentParser(description='Set up the Firestore read-rate alarm (FIREBASE_COST.md §10).')
    ap.add_argument('--email', help='where the alarm is sent (not stored in the repository)')
    ap.add_argument('--threshold', type=int, default=100000, help='reads in one hour (default 100000)')
    ap.add_argument('--dry-run', action='store_true', help='say what would be done, change nothing')
    ap.add_argument('--list', action='store_true', help='print the project\'s channels and policies, change nothing')
    a = ap.parse_args(argv)
    p = U.project_id()

    channels, policies = listing('notificationChannels'), listing('alertPolicies')
    if a.list or not a.email:
        print('project %s' % p)
        print('notification channels: %d' % len(channels))
        for c in channels:
            print('  %s  %s  %s' % (c.get('type'), c.get('labels', {}).get('email_address', ''), c.get('verificationStatus', '')))
        print('alert policies: %d' % len(policies))
        for x in policies:
            print('  %s  (%s)' % (x.get('displayName'), 'on' if x.get('enabled', True) else 'off'))
        if not a.email and not a.list:
            print('\nPass --email to set the alarm up.')
        return 0

    ch = next((c for c in channels if c.get('type') == 'email'
               and c.get('labels', {}).get('email_address', '').lower() == a.email.lower()), None)
    if ch:
        print('channel: there already (%s)' % ch['name'])
        chan = ch['name']
    elif a.dry_run:
        print('channel: would create an email channel for the address given')
        chan = None
    else:
        ch = call('POST', API + p + '/notificationChannels', {
            'type': 'email', 'displayName': 'Firebase cost alarm', 'labels': {'email_address': a.email}})
        chan = ch['name']
        print('channel: created (%s). Google sends a verification email to the address first.' % chan)

    pol = next((x for x in policies if x.get('displayName') == POLICY_NAME), None)
    body = policy_body(chan, a.threshold)
    if pol:
        cur = pol.get('conditions', [{}])[0].get('conditionThreshold', {}).get('thresholdValue')
        has = chan in pol.get('notificationChannels', []) if chan else True
        if cur == a.threshold and has:
            print('policy: there already, line %s an hour, sending to the channel' % int(cur))
        elif a.dry_run:
            print('policy: would update (line %s → %d an hour%s)' % (cur, a.threshold, '' if has else ', add the channel'))
        else:
            body['notificationChannels'] = sorted(set(pol.get('notificationChannels', []) + ([chan] if chan else [])))
            call('PATCH', 'https://monitoring.googleapis.com/v3/' + pol['name']
                 + '?updateMask=conditions,notificationChannels,documentation', body)
            print('policy: updated (line %d an hour)' % a.threshold)
    elif a.dry_run:
        print('policy: would create "%s", line %d reads an hour\n%s' % (POLICY_NAME, a.threshold, json.dumps(body, indent=2)))
    else:
        pol = call('POST', API + p + '/alertPolicies', body)
        print('policy: created (%s), line %d reads an hour' % (pol['name'], a.threshold))
    if a.dry_run:
        print('\n--dry-run: nothing was changed.')
    return 0


if __name__ == '__main__':
    sys.exit(main(sys.argv[1:]))
