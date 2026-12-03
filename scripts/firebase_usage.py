#!/usr/bin/env python3
"""firebase_usage.py — what the lab's Firebase project actually used, and roughly what that costs (V4.118).

Read-only. It asks Cloud Monitoring for the project's usage counters and prints one report:

    python3 scripts/firebase_usage.py              # the last 14 days
    python3 scripts/firebase_usage.py --days 30    # up to about 42 (Cloud Monitoring keeps six weeks)
    python3 scripts/firebase_usage.py --hourly     # also: reads per hour for the last 48 h (is it flat at 3 a.m.?)
    python3 scripts/firebase_usage.py --check      # exit 1 when a warning line is printed (for a scheduled check)
    python3 scripts/firebase_usage.py --prices     # re-read the Firestore list prices from Google's billing catalog

What it prints, and why each part is there (CodeLog/Architecture/FIREBASE_COST.md §8 walks through reading it):
  1. Firestore reads / writes / deletes per day with the cost above the free daily allowance. Reads are the bill.
  2. The night floor: reads per hour between 01:00 and 05:00 lab time. People are asleep, so anything here is a
     machine on a timer. Above NIGHT_FLOOR_WARN it is flagged.
  3. Cloud Functions by busy seconds and requests. One function far above the rest is where to look.
  4. How much of the reading came through server-side queries (RunQuery: Cloud Functions and scripts) rather than
     browser listeners.
  5. Stored bytes (Firestore, the Storage bucket) and the month so far.

Dollar figures are list prices times usage, not the invoice: there is no billing export to read. The invoice is in
the Google Cloud console under Billing → Reports (group by SKU) and Billing → Transactions.

Needs: the Google Cloud CLI signed in to an account that can read the project (`gcloud auth login`), and `curl`.
gcloud is looked for in $GCLOUD, on PATH, then in "gcloud auth login/google-cloud-sdk/bin/" in this repo.
No third-party packages; Python 3.9+. curl does the HTTPS because the python.org build of Python on a Mac has no
certificate store until "Install Certificates.command" has been run.
"""
import collections, datetime, json, os, shutil, statistics, subprocess, sys, time, urllib.parse
from zoneinfo import ZoneInfo

HERE = os.path.dirname(os.path.abspath(__file__))
ROOT = os.path.dirname(HERE)
LAB_TZ = ZoneInfo('America/Phoenix')
BILL_TZ = ZoneInfo('America/Los_Angeles')   # the free daily allowance resets around midnight Pacific

# List prices for this project's Firestore location (nam5), read from the Cloud Billing Catalog on 2026-12-03.
# `--prices` prints the current ones; change these if they differ.
PRICE = {
    'read':   {'per_100k': 0.06, 'free_per_day': 50000},
    'write':  {'per_100k': 0.18, 'free_per_day': 20000},
    'delete': {'per_100k': 0.02, 'free_per_day': 20000},
}
CPU_PER_SECOND = 0.000024          # Cloud Run, request-based billing, us-central1
CPU_FREE_SECONDS_PER_MONTH = 180000  # approximate; Google's two pricing pages give 180k and 200k
FIRESTORE_SERVICE_ID = 'EE2C-7FAC-5E08'

# Warning thresholds. The lab's whole site, without a runaway, reads well under half a million documents a day.
READS_PER_DAY_WARN = 1000000     # about $0.57 a day, $17 a month
NIGHT_FLOOR_WARN = 20000         # reads per hour between 01:00 and 05:00 lab time
ONE_FUNCTION_SHARE_WARN = 0.80   # one function with this share of all busy seconds …
ONE_FUNCTION_SECONDS_WARN = 3000  # … and at least this many busy seconds a day


def die(msg):
    print('firebase_usage: ' + msg, file=sys.stderr)
    sys.exit(2)


def find_gcloud():
    cands = [os.environ.get('GCLOUD'), shutil.which('gcloud'),
             os.path.join(ROOT, 'gcloud auth login', 'google-cloud-sdk', 'bin', 'gcloud')]
    for c in cands:
        if c and os.path.isfile(c):
            return c
    die('the Google Cloud CLI was not found. Install it (https://cloud.google.com/sdk/docs/install), run '
        '`gcloud auth login`, or set GCLOUD=/path/to/gcloud.')


def project_id():
    try:
        with open(os.path.join(ROOT, '.firebaserc'), encoding='utf-8') as fh:
            return json.load(fh)['projects']['default']
    except Exception:
        die('could not read the project id from .firebaserc')


_token = None


def token():
    global _token
    if _token is None:
        r = subprocess.run([find_gcloud(), 'auth', 'print-access-token'], capture_output=True, text=True)
        if r.returncode != 0 or not r.stdout.strip():
            die('gcloud has no signed-in account: run `gcloud auth login` (%s)' % r.stderr.strip()[:200])
        _token = r.stdout.strip()
    return _token


def get_json(url, tries=4):
    if not shutil.which('curl'):
        die('curl was not found')
    last = ''
    for i in range(tries):
        r = subprocess.run(['curl', '-sS', '--max-time', '90', '-H', 'Authorization: Bearer ' + token(),
                            '-H', 'x-goog-user-project: ' + project_id(), url], capture_output=True, text=True)
        last = r.stdout or r.stderr
        try:
            d = json.loads(r.stdout)
        except ValueError:
            continue
        if 'error' in d:
            if d['error'].get('code') == 429 and i < tries - 1:   # the billing catalog rate-limits the first call
                time.sleep(20); continue
            die('Google answered %s: %s' % (d['error'].get('code'), d['error'].get('message', '')[:300]))
        return d
    die('no usable answer from Google: ' + last[:300])


def series(metric, start, end, period, group=(), extra='', aligner='ALIGN_SUM'):
    """[(labels tuple, [(end time UTC, value), …])] for one metric, summed across everything not in `group`."""
    params = [('filter', 'metric.type="%s"' % metric + (' AND ' + extra if extra else '')),
              ('interval.startTime', start.strftime('%Y-%m-%dT%H:%M:%SZ')),
              ('interval.endTime', end.strftime('%Y-%m-%dT%H:%M:%SZ')),
              ('aggregation.alignmentPeriod', '%ds' % period),
              ('aggregation.perSeriesAligner', aligner),
              ('aggregation.crossSeriesReducer', 'REDUCE_SUM'), ('pageSize', '5000')]
    params += [('aggregation.groupByFields', g) for g in group]
    out, page = [], None
    while True:
        url = ('https://monitoring.googleapis.com/v3/projects/%s/timeSeries?' % project_id()
               + urllib.parse.urlencode(params + ([('pageToken', page)] if page else [])))
        d = get_json(url)
        for ts in d.get('timeSeries', []):
            labels = []
            for g in group:
                kind, key = g.split('.labels.')
                labels.append(ts.get('metric' if kind == 'metric' else 'resource', {}).get('labels', {}).get(key, '?'))
            pts = []
            for p in ts.get('points', []):
                v = p['value']
                if 'distributionValue' in v:
                    dv = v['distributionValue']; val = float(dv.get('count', 0)) * float(dv.get('mean', 0))
                else:
                    val = float(v.get('int64Value', v.get('doubleValue', 0)))
                t = datetime.datetime.fromisoformat(p['interval']['endTime'].replace('Z', '+00:00'))
                pts.append((t - datetime.timedelta(seconds=1), val))   # the bucket that ENDS at t
            out.append((tuple(labels), pts))
        page = d.get('nextPageToken')
        if not page:
            return out


def by_day(pts, tz):
    agg = collections.defaultdict(float)
    for t, v in pts:
        agg[t.astimezone(tz).strftime('%Y-%m-%d')] += v
    return agg


def cost(kind, n):
    p = PRICE[kind]
    return max(0.0, n - p['free_per_day']) * p['per_100k'] / 100000.0


def show_prices():
    d = get_json('https://cloudbilling.googleapis.com/v1/services/%s/skus?pageSize=5000' % FIRESTORE_SERVICE_ID)
    skus, page = d.get('skus', []), d.get('nextPageToken')
    while page:
        d = get_json('https://cloudbilling.googleapis.com/v1/services/%s/skus?pageSize=5000&pageToken=%s' % (FIRESTORE_SERVICE_ID, page))
        skus += d.get('skus', []); page = d.get('nextPageToken')
    print('Firestore list prices for "North America 5" (nam5), from the Cloud Billing Catalog:')
    for s in sorted(skus, key=lambda s: s['description']):
        name = s['description']
        if 'North America 5' not in name or any(x in name for x in ('Enterprise', 'Backup', 'Point-in-time', 'Restore', 'Clone')):
            continue
        for pi in s.get('pricingInfo', []):
            pe = pi['pricingExpression']
            tiers = []
            for t in pe.get('tieredRates', []):
                up = t['unitPrice']; price = float(up.get('units', 0)) + up.get('nanos', 0) / 1e9
                unit = pe.get('usageUnitDescription', '')
                tiers.append('from %g: $%.4f per 100k' % (t.get('startUsageAmount', 0), price * 1e5) if unit == 'count'
                             else 'from %g: $%.4f per %s' % (t.get('startUsageAmount', 0), price, unit))
            print('  %-62s %s' % (name, '; '.join(tiers)))
    print('This script assumes: reads $%.2f, writes $%.2f, deletes $%.2f per 100k.' % (
        PRICE['read']['per_100k'], PRICE['write']['per_100k'], PRICE['delete']['per_100k']))


def main(argv):
    if '-h' in argv or '--help' in argv:
        print(__doc__); return 0
    if '--prices' in argv:
        show_prices(); return 0
    days = 14
    if '--days' in argv:
        try:
            days = max(2, min(42, int(argv[argv.index('--days') + 1])))
        except (IndexError, ValueError):
            die('--days needs a number')
    # Cloud Monitoring cuts its buckets back from the END of the window, so end on the hour: buckets are then clock hours
    now = datetime.datetime.now(datetime.timezone.utc).replace(minute=0, second=0, microsecond=0)
    start = now - datetime.timedelta(days=days)
    warnings = []
    print('Firebase usage for %s — the last %d days, list prices (not the invoice)\n' % (project_id(), days))

    # 1 ── Firestore operations per Pacific day (the day the free allowance is counted over)
    ops = {}
    for kind, metric in (('read', 'document/read_count'), ('write', 'document/write_count'), ('delete', 'document/delete_count')):
        pts = [p for _, s in series('firestore.googleapis.com/' + metric, start, now, 3600) for p in s]
        ops[kind] = (pts, by_day(pts, BILL_TZ))
    read_days = ops['read'][1]
    dates = sorted(read_days)
    full = dates[1:-1] if len(dates) > 2 else dates       # the first and last days are partial
    print('Firestore, per day (Pacific):          reads      writes   deletes    cost above the free allowance')
    total = 0.0
    for d in dates:
        r, w, x = read_days[d], ops['write'][1].get(d, 0), ops['delete'][1].get(d, 0)
        c = cost('read', r) + cost('write', w) + cost('delete', x); total += c
        flag = '   <-- high' if r > READS_PER_DAY_WARN else ''
        part = ' (part)' if d not in full else ''
        print('  %s%-7s %18s %11s %9s    $%6.2f%s' % (d, part, format(int(r), ','), format(int(w), ','), format(int(x), ','), c, flag))
    last7 = [read_days[d] for d in full[-7:]]
    if last7:
        mean = sum(last7) / len(last7)
        per_day = sum(cost('read', r) for r in last7) / len(last7)
        print('  the last %d full days: %s reads a day on average, about $%.2f a day, $%.0f over 30 days'
              % (len(last7), format(int(mean), ','), per_day, per_day * 30))
        if mean > READS_PER_DAY_WARN:
            warnings.append('Firestore is averaging %s reads a day (warning line: %s).' % (format(int(mean), ','), format(READS_PER_DAY_WARN, ',')))
    print('  total over the window: about $%.2f' % total)

    # 2 ── the night floor: 01:00–05:00 lab time, the last three nights
    night = collections.defaultdict(list)
    for t, v in ops['read'][0]:
        lt = t.astimezone(LAB_TZ)
        if 1 <= lt.hour < 5:
            night[lt.strftime('%Y-%m-%d')].append(v)
    nights = sorted(k for k, v in night.items() if len(v) == 4)[-3:]
    if nights:
        floors = [statistics.median(night[k]) for k in nights]
        print('\nNight floor (reads per hour, 01:00–05:00 lab time): ' + ', '.join('%s %s' % (k[5:], format(int(f), ',')) for k, f in zip(nights, floors)))
        if max(floors) > NIGHT_FLOOR_WARN:
            warnings.append('Something reads Firestore on a timer while the lab is asleep: %s reads an hour at night '
                            '(warning line: %s). Find it in section 3 below and in FIREBASE_COST.md §9.'
                            % (format(int(max(floors)), ','), format(NIGHT_FLOOR_WARN, ',')))
        else:
            print('  quiet at night: nothing is polling on a timer at a scale that matters.')

    # 3 ── Cloud Functions (each is a Cloud Run service): busy seconds and requests
    busy = {l[0]: sum(v for _, v in s) for l, s in series('run.googleapis.com/container/billable_instance_time', start, now, 86400, ('resource.labels.service_name',))}
    reqs = {l[0]: sum(v for _, v in s) for l, s in series('run.googleapis.com/request_count', start, now, 86400, ('resource.labels.service_name',))}
    all_busy = sum(busy.values()) or 1.0
    print('\nCloud Functions over the window:            busy seconds   share     requests')
    for name, b in sorted(busy.items(), key=lambda kv: -kv[1])[:10]:
        print('  %-40s %13s   %4.0f%%  %11s' % (name, format(int(b), ','), 100 * b / all_busy, format(int(reqs.get(name, 0)), ',')))
    month_rate = all_busy / days * 30
    print('  all functions: %s busy seconds, about %s a month; CPU above the free ~%s costs about $%.2f a month'
          % (format(int(all_busy), ','), format(int(month_rate), ','), format(CPU_FREE_SECONDS_PER_MONTH, ','),
             max(0.0, month_rate - CPU_FREE_SECONDS_PER_MONTH) * CPU_PER_SECOND))
    if busy:
        top, top_b = max(busy.items(), key=lambda kv: kv[1])
        if top_b / all_busy > ONE_FUNCTION_SHARE_WARN and top_b / days > ONE_FUNCTION_SECONDS_WARN:
            warnings.append('One function, %s, is %d%% of all function time (%s busy seconds a day). Read its request log.'
                            % (top, 100 * top_b / all_busy, format(int(top_b / days), ',')))

    # 4 ── where the reads came from
    total_reads = sum(v for _, v in ops['read'][0]) or 1.0
    q = series('firestore.googleapis.com/query_stat/per_query/result_counts', start, now, 86400,
               ('metric.labels.method',), aligner='ALIGN_DELTA')
    server = sum(v for l, s in q if l[0] == 'RunQuery' for _, v in s)
    print('\nReads through server-side queries (RunQuery — Cloud Functions, scripts): %d%% of %s'
          % (min(100, 100 * server / total_reads), format(int(total_reads), ',')))
    print('  the rest is browser listeners, single-document reads and security-rule lookups.')

    # 5 ── what is stored
    recent = now - datetime.timedelta(days=2)
    def latest(metric, group=()):
        out = {}
        for l, s in series(metric, recent, now, 86400, group, aligner='ALIGN_MEAN'):
            if s:
                out[l[0] if l else ''] = sorted(s)[-1][1]
        return out
    fs = latest('firestore.googleapis.com/storage/data_and_index_storage_bytes')
    st = latest('storage.googleapis.com/storage/v2/total_bytes', ('resource.labels.bucket_name',))
    gib = 1024.0 ** 3
    print('\nStored:')
    for v in fs.values():
        print('  Firestore data and indexes   %6.2f GiB   (1 GiB free, then $0.18 per GiB a month)' % (v / gib))
    for name, v in sorted(st.items(), key=lambda kv: -kv[1])[:3]:
        print('  bucket %-32s %6.2f GiB%s' % (name[:32], v / gib, '   (5 GiB free, then $0.02 per GiB a month)' if name.endswith('firebasestorage.app') else ''))

    if '--hourly' in argv:
        print('\nFirestore reads per hour, lab time, the last 48 h:')
        cut = now - datetime.timedelta(hours=48)
        rows = sorted((t, v) for t, v in ops['read'][0] if t >= cut)
        top = max((v for _, v in rows), default=1) or 1
        for t, v in rows:
            print('  %s  %10s  %s' % (t.astimezone(LAB_TZ).strftime('%a %m-%d %H:00'), format(int(v), ','), '#' * int(50 * v / top)))

    print()
    if warnings:
        for w in warnings:
            print('WARNING: ' + w)
        print('What to do: CodeLog/Architecture/FIREBASE_COST.md §9 (when the bill spikes).')
    else:
        print('No warnings: usage is inside the lines set at the top of this script.')
    return 1 if (warnings and '--check' in argv) else 0


if __name__ == '__main__':
    sys.exit(main(sys.argv[1:]))
