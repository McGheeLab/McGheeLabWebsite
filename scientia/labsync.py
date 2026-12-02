"""labsync.py — this computer and the lab cloud as one notebook, always (V3.928).

serve.py runs it as a thread for as long as the app's server runs (and the installed app's server runs from login to
shutdown), so nothing has to be started by hand. Once this computer is connected (a key in cloud.json next to the
config — made by pairing from the lab site, or by `scientia-cloud.py --key` before), it runs the lab's own bridge:
vendor/scientia_cloud.py, a copy of rm/scientia/scientia-cloud.py that scripts/scientia_build.py keeps current. That file
is never edited here; this module only paces it and keeps it alive.

Pacing, so a note written here shows on the tablet (the website) and the other way round within a couple of seconds:
  - a change on this computer wakes the loop at once (it waits on the local hub's own long-poll);
  - the cloud is asked every FAST seconds while a window of the app is open here or something changed lately,
    every SLOW seconds otherwise, and every IDLE seconds after half an hour of quiet (the cloud is a paid function).
Offline: it keeps trying (backing off to a minute) and catches up when the connection is back. If this computer's change
history no longer reaches back to the last sync (offline for a very long time), it realigns from the record both sides
agreed on last (shadow.json), three-way, instead of asking which side wins.
"""
import http.client, importlib.util, json, os, ssl, threading, time, urllib.error, urllib.parse

HERE = os.path.dirname(os.path.abspath(__file__))
FAST, SLOW, IDLE = 1.5, 15.0, 60.0
RECENT, QUIET = 120.0, 1800.0          # "changed lately" / "half an hour of quiet"


class HubConn:
    """One kept-open HTTPS connection to the lab cloud. A fresh connection for every request (what urllib does) failed
    to connect about one time in eight on Gabe's network and then hung until its timeout — syncing stalled for up to
    half a minute each time. Kept open: none failed, 0.1 s a request. A request that fails is tried once more on a new
    connection, with a short connect timeout."""
    CONNECT = 6.0

    def __init__(self, base):
        u = urllib.parse.urlsplit(base); self.host, self.prefix = u.netloc, u.path.rstrip('/'); self.conn = None
        self.lock = threading.Lock()

    def request(self, method, path, data=None, headers=None, timeout=60):
        """(status, raw bytes) for `path` (with its query) under the hub's base."""
        with self.lock:
            for attempt in (0, 1):
                try:
                    if self.conn is None:
                        self.conn = http.client.HTTPSConnection(self.host, timeout=self.CONNECT, context=ssl.create_default_context()); self.conn.connect()
                    self.conn.sock.settimeout(timeout)
                    self.conn.request(method, self.prefix + '/' + path.lstrip('/'), body=data, headers=headers or {})
                    r = self.conn.getresponse(); raw = r.read()
                    if r.getheader('Connection', '').lower() == 'close': self.close()
                    return r.status, raw, r.getheader('Content-Type') or 'application/json'
                except (OSError, http.client.HTTPException) as e:
                    self.close()
                    if attempt: raise urllib.error.URLError(e)

    def close(self):
        try:
            if self.conn: self.conn.close()
        except Exception: pass
        self.conn = None


def keep_alive(sc, hub):
    """The bridge's requests to the cloud go through `hub` (a HubConn); its requests to this server stay as they are."""
    orig = sc.Side._req

    def _req(self, method, path, body=None, raw=None, q=None, timeout=60):
        if not self.base.startswith('https://'): return orig(self, method, path, body, raw, q, timeout)
        data = raw if raw is not None else (json.dumps(body).encode('utf-8') if body is not None else None)
        headers = dict(self.headers)
        if raw is not None: headers['Content-Type'] = 'application/octet-stream'
        elif body is not None: headers['Content-Type'] = 'application/json'
        pushing = len(body.get('ops') or []) if path == 'api/sync/push' and isinstance(body, dict) else 0
        if pushing: self.pushing = pushing                      # V4.117: what is being sent, for the app's progress bar
        try: status, out, _ = hub.request(method, path + ('?' + urllib.parse.urlencode(q) if q else ''), data, headers, timeout)
        finally:
            if pushing: self.pushing = 0
        try: j = json.loads(out.decode('utf-8') or '{}')
        except Exception: return status, {'ok': False, 'error': 'HTTP %s' % status}
        if status == 200 and isinstance(j, dict):               # V4.117: where the cloud stands, and where a catch-up started
            if path == 'api/sync/hello' and j.get('seq') is not None: self.head = int(j['seq'])
            elif path == 'api/sync/pull' and not j.get('reset'):
                if j.get('head') is not None: self.head = int(j['head'])
                if j.get('more') or (getattr(self, 'head', None) or 0) > int(j.get('seq') or 0):
                    if getattr(self, 'catch0', None) is None: self.catch0 = int((q or {}).get('since') or 0)
                else: self.catch0 = None
        return status, j
    sc.Side._req = _req


def load_bridge(port, cloud_cfg, hub=None):
    """The lab's bridge module, pointed at this server and this computer's cloud.json (cloud requests through `hub`)."""
    os.environ['SIS_URL'] = 'http://127.0.0.1:%d' % port
    os.environ['SIS_CLOUD_CONFIG'] = cloud_cfg
    spec = importlib.util.spec_from_file_location('scientia_cloud', os.path.join(HERE, 'vendor', 'scientia_cloud.py'))
    m = importlib.util.module_from_spec(spec); spec.loader.exec_module(m)
    if hub is not None: keep_alive(m, hub)
    return m


class LabSync(threading.Thread):
    def __init__(self, port, cloud_cfg, app_active, local_state, hub=None):
        super().__init__(name='labsync', daemon=True)
        self.port, self.cloud_cfg, self.app_active, self.local_state, self.hub = port, cloud_cfg, app_active, local_state, hub
        self.sc = None; self.bridge = None; self.prefer = None
        self.wake = threading.Event(); self.halt = threading.Event()
        self.status = {'state': 'starting', 'message': '', 'lastSync': None, 'lastChange': None, 'choice': None,
                       'fails': 0, 'failSince': None, 'errorKind': None, 'lastError': None}   # V4.117: a failure lasts until a pass succeeds
        self.last_change = 0.0

    # ---- what the app shows ----
    def cfg(self):
        try:
            with open(self.cloud_cfg, encoding='utf-8') as f: return json.load(f)
        except Exception: return {}
    def connected(self): return bool((self.cfg().get('key') or '').startswith('sck_'))
    def local_conn(self): return ((self.cfg().get('sides') or {}).get('local') or {}).get('conn')
    def snapshot(self):
        c = self.cfg(); s = dict(self.status)
        s.update(connected=self.connected(), account=c.get('account') or None, computer=c.get('computer') or None)
        if not s['connected']: s['state'] = 'not-connected'
        s['progress'] = self.progress()
        return s
    def progress(self):
        """V4.117: how far the cloud side has come — {'pull': [done, total]} while catching up, {'pushing': n} while sending."""
        C = getattr(self.bridge, 'C', None) if self.bridge else None
        if C is None: return {}
        out, head, c0, seq = {}, getattr(C, 'head', None), getattr(C, 'catch0', None), int(getattr(C, 'seq', 0) or 0)
        if head is not None and c0 is not None and head > c0: out['pull'] = [max(0, min(seq, head) - c0), head - c0]
        if getattr(C, 'pushing', 0): out['pushing'] = C.pushing
        return out
    def _fail(self, kind, msg):
        """V4.117: kept across the retries ('aligning' again), so the app's dot stays red (or orange) until a pass succeeds."""
        st = self.status; st['fails'] = int(st.get('fails') or 0) + 1; st['errorKind'] = kind; st['lastError'] = msg
        if not st.get('failSince'): st['failSince'] = time.strftime('%Y-%m-%dT%H:%M:%S')
    def _ok(self): self.status.update(fails=0, failSince=None, errorKind=None, lastError=None)
    def _set(self, state, message='', **kw):
        self.status.update(state=state, message=message, **kw)
    def _log(self, *a):
        msg = ' '.join(str(x) for x in a)
        if 'change' in msg or 'media:' in msg or 'replacing' in msg: self.last_change = time.time(); self.status['lastChange'] = time.strftime('%Y-%m-%dT%H:%M:%S')
        self.status['message'] = msg

    # ---- what the app asks ----
    def kick(self): self.wake.set()
    def choose(self, prefer):
        if prefer in ('local', 'cloud'): self.prefer = prefer; self.status['choice'] = None; self.kick()
    def stop(self): self.halt.set(); self.wake.set()

    # ---- the loop ----
    def run(self):
        backoff = 5.0
        while not self.halt.is_set():
            if not self.connected():
                self._set('not-connected', 'This computer is not connected to the lab yet'); self._sleep(5); continue
            try:
                if self.sc is None:
                    self.sc = load_bridge(self.port, self.cloud_cfg, self.hub); self.sc.log = self._log
                b = self.bridge = self.sc.Bridge(self.cfg(), prefer=self.prefer, interval=FAST)
                self.prefer = None
                self._set('aligning', 'Connecting to the lab cloud…')
                b.align(); b.sync_media(); self._ok()
                self._set('syncing', 'In step with the lab cloud', lastSync=time.strftime('%Y-%m-%dT%H:%M:%S'))
                backoff, n = 5.0, 0
                while not self.halt.is_set() and self.connected():
                    c0, l0 = b.C.seq, b.L.seq
                    b.step(); n += 1; self._ok()
                    if b.C.seq != c0 or b.L.seq != l0: self.last_change = time.time()
                    self.status.update(state='syncing', lastSync=time.strftime('%Y-%m-%dT%H:%M:%S'))
                    if n % 240 == 0: b.sync_media()
                    self._pace(b)
            except Exception as e:
                name = type(e).__name__
                if name == 'Realign': continue                                   # a side was replaced: align again
                if isinstance(e, PermissionError):
                    self._set('key-refused', 'The lab no longer accepts this computer\'s key — connect it again from the lab site'); self._fail('error', self.status['message']); self._sleep(60); continue
                if isinstance(e, (urllib.error.URLError, ConnectionError, TimeoutError, OSError)):
                    self._set('offline', 'Waiting for the lab cloud (%s) — changes are kept here meanwhile' % (getattr(e, 'reason', None) or e)); self._fail('offline', self.status['message'])
                    self._sleep(backoff); backoff = min(60.0, backoff * 2); continue
                self._set('error', '%s: %s' % (name, e)); self._fail('error', self.status['message']); self._sleep(backoff); backoff = min(60.0, backoff * 2)
            except SystemExit as e:                                               # the bridge's "decide" and "trimmed" exits
                msg = str(e)
                if 'trimmed' in msg or 'sync memory' in msg:
                    try:
                        self._set('realigning', 'Catching up after a long time apart…'); self.realign(); continue
                    except Exception as x: self._set('error', 'Could not catch up: %s' % x); self._fail('error', self.status['message']); self._sleep(60); continue
                if 'Both this computer' in msg:
                    self._set('needs-choice', msg, choice=msg); self._wait_choice(); continue
                self._set('error', msg); self._fail('error', msg); self._sleep(60)

    def _sleep(self, s):
        self.wake.wait(s); self.wake.clear()
    def _wait_choice(self):
        while not self.halt.is_set() and self.prefer is None: self._sleep(5)
    def _pace(self, b):
        quiet = time.time() - self.last_change
        every = FAST if (self.app_active() or quiet < RECENT) else (SLOW if quiet < QUIET else IDLE)
        t0 = time.time()
        try: b.L.pull(wait=every)                     # returns at once when this computer changed something
        except Exception: self._sleep(every)
        left = every - (time.time() - t0)
        if left > 0.05 and not self.wake.is_set(): time.sleep(min(left, 0.25))   # a local change: go now (debounced)
        self.wake.clear()

    # ---- catching up when this computer's history no longer reaches the last sync ----
    def realign(self):
        """Diff both full records against the last agreed one (shadow.json) and send each side's changes as the bridge's
        step() does (Bridge.exchange: the cloud merges a row both sides changed, a card's text line by line). Only when neither side was replaced (same sids); otherwise align() decides as usual."""
        sc = self.sc; cfg = self.cfg(); b = sc.Bridge(cfg)
        known_l, known_c = cfg['sides']['local'], cfg['sides']['cloud']
        hl, hc = b.L.hello(), b.C.hello()
        if not hl or not hc or hl.get('sid') != known_l.get('sid') or hc.get('sid') != known_c.get('sid'):
            raise RuntimeError('a side was replaced; align() decides')
        anc = b.load_shadow()
        if anc is None: raise RuntimeError('no shadow.json to compare against')
        def rows(state):
            out = {}
            for store, rs in (state.get('stores') or {}).items():
                if store in sc.NOSYNC: continue
                k = sc.KEYS.get(store, 'id')
                for r in rs:
                    if isinstance(r, dict) and r.get(k) is not None: out[sc.key_of(store, r[k])] = r
            return out
        loc, cld = rows(self.local_state()), rows(b.C.state())
        newL, newC = {}, {}
        for k in set(anc) | set(loc) | set(cld):
            a, l, c = anc.get(k), loc.get(k), cld.get(k)
            if l == a and c == a: continue
            if l == c: anc[k] = l; continue
            if l != a: newL[k] = l if l is not None else sc.DEL
            if c != a: newC[k] = c if c is not None else sc.DEL
        b.L.sid, b.C.sid = hl['sid'], hc['sid']
        baseL, baseC = int(known_l.get('seq') or 0), int(known_c.get('seq') or 0)
        b.L.seq, b.C.seq = int(hl.get('seq') or 0), int(hc.get('seq') or 0)
        b.shadow = {k: v for k, v in anc.items() if v is not None}
        b.exchange(newL, newC, baseL, baseC)   # V3.932: the cloud merges rows both changed, as every pass does
        toC = newL
        self.last_change = time.time()
        self._log('caught up: %d change(s) the cloud -> this computer, %d this computer -> the cloud' % (len(newC), len(toC)))
