#!/usr/bin/env python3
"""Jam Tab helper service: a narrow, token-authenticated API (stdlib only).

Endpoints (all need `Authorization: Bearer <token>`; anything else gets a bare 403):
  GET  /v1/me                      who am I + which engines are configured
  PUT  /v1/backup                  upload a library zip (versioned, last N kept)
  GET  /v1/backup                  list backups
  GET  /v1/backup/<name>           download one
  POST /v1/jobs?kind=K             upload audio/text (K: transcribe | stems | text2tex)
  GET  /v1/jobs                    list my jobs
  GET  /v1/jobs/<id>               job status
  GET  /v1/jobs/<id>/result        job result file
  GET  /app/...                    optional static web player (token via ?token= sets an HttpOnly cookie)

Admin CLI:  python jamtab_server.py token add NAME [--role user|admin] | token list | token revoke NAME
Engines are external commands (env TRANSCRIBE_CMD / STEMS_CMD / TEXT2TEX_CMD), run with `{in}` and `{out}`
placeholders inside a subprocess with a timeout. No engine configured => the job fails cleanly.
"""
import argparse, hashlib, hmac, http.server, json, os, re, secrets, shutil, socketserver, ssl, subprocess, sys, threading, time, urllib.parse
from pathlib import Path

DATA = Path(os.environ.get('JAMTAB_DATA', './data')).resolve()
TOKENS = DATA / 'tokens.json'
LOG = DATA / 'access.log'
WEB_ROOT = Path(os.environ.get('JAMTAB_WEB', '')).resolve() if os.environ.get('JAMTAB_WEB') else None
MAX_UPLOAD = int(os.environ.get('MAX_UPLOAD_MB', '200')) * 1024 * 1024
MAX_BACKUP = int(os.environ.get('MAX_BACKUP_MB', '500')) * 1024 * 1024
USER_QUOTA = int(os.environ.get('USER_QUOTA_MB', '2000')) * 1024 * 1024
KEEP_BACKUPS = int(os.environ.get('KEEP_BACKUPS', '10'))
RATE = int(os.environ.get('RATE_PER_MIN', '120'))
LOCK_AFTER, LOCK_SECS = 8, 300
JOB_TIMEOUT = int(os.environ.get('JOB_TIMEOUT_S', '1800'))
ENGINES = {'transcribe': os.environ.get('TRANSCRIBE_CMD'), 'stems': os.environ.get('STEMS_CMD'), 'text2tex': os.environ.get('TEXT2TEX_CMD')}
AUDIO_EXT = {'.wav', '.mp3', '.flac', '.m4a', '.ogg', '.opus', '.aac'}
RESULT_NAME = {'transcribe': 'result.gp', 'stems': 'stems.zip', 'text2tex': 'result.tex'}

lock = threading.Lock()
hits, fails = {}, {}   # rate limiting / lockout by (ip) and token-id
jobs_q = []
cv = threading.Condition()


def log(**kw):
    kw['t'] = time.strftime('%Y-%m-%dT%H:%M:%S')
    with lock, open(LOG, 'a') as f:
        f.write(json.dumps(kw) + '\n')


def hash_token(t): return hashlib.sha256(t.encode()).hexdigest()
def load_tokens():
    try: return json.loads(TOKENS.read_text())
    except Exception: return {}
def save_tokens(t):
    TOKENS.write_text(json.dumps(t, indent=1)); os.chmod(TOKENS, 0o600)
def safe_user(u): return re.sub(r'[^A-Za-z0-9_.-]', '_', u)[:40] or 'x'
def user_dir(u, sub):
    d = DATA / 'users' / safe_user(u) / sub; d.mkdir(parents=True, exist_ok=True); return d
def dir_size(p): return sum(f.stat().st_size for f in p.rglob('*') if f.is_file())


def authenticate(token):
    if not token: return None
    h = hash_token(token)
    for name, rec in load_tokens().items():
        if hmac.compare_digest(rec['hash'], h) and not rec.get('revoked'):
            return {'user': name, 'role': rec.get('role', 'user')}
    return None


class Handler(http.server.BaseHTTPRequestHandler):
    server_version = 'JamTab'
    sys_version = ''

    def log_message(self, *a): pass

    def end_headers(self):  # token auth (no cookies on the API) so a wildcard origin is safe
        self.send_header('Access-Control-Allow-Origin', '*')
        super().end_headers()

    def do_OPTIONS(self):
        self.send_response(204); self.send_header('Access-Control-Allow-Headers', 'Authorization, Content-Type, X-Filename')
        self.send_header('Access-Control-Allow-Methods', 'GET, PUT, POST'); self.send_header('Content-Length', '0'); self.end_headers()

    # --- helpers
    def deny(self, code=403):
        self.send_response(code); self.send_header('Content-Length', '0'); self.send_header('Connection', 'close'); self.end_headers()
    def send_json(self, obj, code=200):
        b = json.dumps(obj).encode()
        self.send_response(code); self.send_header('Content-Type', 'application/json'); self.send_header('Content-Length', str(len(b)))
        self.send_header('X-Content-Type-Options', 'nosniff'); self.end_headers(); self.wfile.write(b)
    def ip(self): return self.client_address[0]

    def gate(self):
        """Rate limit + lockout + auth. Returns identity or None (response already sent)."""
        now = time.time(); ip = self.ip()
        f = fails.get(ip, (0, 0))
        if f[0] >= LOCK_AFTER and now - f[1] < LOCK_SECS: self.deny(429); return None
        w = [t for t in hits.get(ip, []) if now - t < 60]; w.append(now); hits[ip] = w
        if len(w) > RATE: log(ev='ratelimit', ip=ip); self.deny(429); return None
        tok = ''
        a = self.headers.get('Authorization', '')
        if a.startswith('Bearer '): tok = a[7:].strip()
        else:
            m = re.search(r'jt_token=([^;]+)', self.headers.get('Cookie', ''))
            if m and self.path.startswith('/app'): tok = m.group(1)
        me = authenticate(tok)
        if not me:
            fails[ip] = (f[0] + 1 if now - f[1] < LOCK_SECS else 1, now)
            log(ev='unknown-credential', ip=ip, path=self.path.split('?')[0]); self.deny(403); return None
        fails.pop(ip, None); return me

    # --- routing
    def do_GET(self): self.route('GET')
    def do_PUT(self): self.route('PUT')
    def do_POST(self): self.route('POST')

    def route(self, method):
        u = urllib.parse.urlparse(self.path); q = urllib.parse.parse_qs(u.query); path = u.path
        if path.startswith('/app') and method == 'GET' and WEB_ROOT and 'token' in q:   # bootstrap cookie for the web player
            if not authenticate(q['token'][0]): fails[self.ip()] = (fails.get(self.ip(), (0, 0))[0] + 1, time.time()); return self.deny()
            self.send_response(302); self.send_header('Set-Cookie', f'jt_token={q["token"][0]}; HttpOnly; Secure; SameSite=Strict; Path=/app')
            self.send_header('Location', path); self.send_header('Content-Length', '0'); self.end_headers(); return
        me = self.gate()
        if not me: return
        log(ev='req', user=me['user'], ip=self.ip(), m=method, path=path)
        try:
            if path == '/v1/me' and method == 'GET':
                return self.send_json({'user': me['user'], 'role': me['role'], 'features': {'backup': True, **{k: bool(v) for k, v in ENGINES.items()}}})
            if path == '/v1/backup':
                if method == 'PUT': return self.put_backup(me)
                if method == 'GET': return self.list_backups(me)
            m = re.fullmatch(r'/v1/backup/([\w.-]+\.zip)', path)
            if m and method == 'GET': return self.get_backup(me, m.group(1))
            if path == '/v1/jobs':
                if method == 'POST': return self.post_job(me, q)
                if method == 'GET': return self.list_jobs(me)
            m = re.fullmatch(r'/v1/jobs/([0-9a-f]{16})(/result)?', path)
            if m and method == 'GET': return self.get_job(me, m.group(1), bool(m.group(2)))
            if path.startswith('/app') and method == 'GET' and WEB_ROOT: return self.static(path[4:] or '/')
        except Exception as e:
            log(ev='error', user=me['user'], err=repr(e)); return self.deny(500)
        self.deny(404)

    # --- body reading with a hard cap
    def read_body(self, cap, dest: Path):
        n = int(self.headers.get('Content-Length', '0'))
        if n <= 0 or n > cap: self.deny(413); return None
        with open(dest, 'wb') as f:
            left = n
            while left:
                chunk = self.rfile.read(min(65536, left))
                if not chunk: break
                f.write(chunk); left -= len(chunk)
        if left: dest.unlink(missing_ok=True); self.deny(400); return None
        return n

    def put_backup(self, me):
        d = user_dir(me['user'], 'backups')
        if dir_size(user_dir(me['user'], '.')) + int(self.headers.get('Content-Length', '0')) > USER_QUOTA: return self.deny(507)
        name = time.strftime('%Y%m%d-%H%M%S') + '.zip'; tmp = d / (name + '.part')
        n = self.read_body(MAX_BACKUP, tmp)
        if n is None: return
        with open(tmp, 'rb') as f: magic = f.read(2)
        if magic != b'PK': tmp.unlink(); return self.deny(415)
        tmp.rename(d / name)
        for old in sorted(d.glob('*.zip'))[:-KEEP_BACKUPS]: old.unlink()
        self.send_json({'name': name, 'size': n})
    def list_backups(self, me):
        d = user_dir(me['user'], 'backups')
        self.send_json([{'name': f.name, 'size': f.stat().st_size, 'ts': int(f.stat().st_mtime)} for f in sorted(d.glob('*.zip'), reverse=True)])
    def get_backup(self, me, name):
        f = user_dir(me['user'], 'backups') / name
        if not f.is_file(): return self.deny(404)
        self.send_file(f, 'application/zip', name)

    def send_file(self, f: Path, ctype, name):
        self.send_response(200); self.send_header('Content-Type', ctype); self.send_header('Content-Length', str(f.stat().st_size))
        self.send_header('X-Filename', urllib.parse.quote(name)); self.send_header('Access-Control-Expose-Headers', 'X-Filename'); self.end_headers()
        with open(f, 'rb') as fh: shutil.copyfileobj(fh, self.wfile)

    def post_job(self, me, q):
        kind = (q.get('kind') or [''])[0]
        if kind not in ENGINES: return self.deny(400)
        fn = urllib.parse.unquote(self.headers.get('X-Filename', 'upload'))
        ext = Path(fn).suffix.lower()
        if kind in ('transcribe', 'stems') and ext not in AUDIO_EXT: return self.deny(415)
        if kind == 'text2tex' and ext not in ('.txt', '.cho', '.crd', '.pro', '.chordpro'): return self.deny(415)
        if dir_size(user_dir(me['user'], '.')) + int(self.headers.get('Content-Length', '0')) > USER_QUOTA: return self.deny(507)
        active = [j for j in list_jobs_of(me['user']) if j['status'] in ('queued', 'running')]
        if len(active) >= 3: return self.deny(429)
        jid = secrets.token_hex(8); jd = user_dir(me['user'], 'jobs') / jid; jd.mkdir()
        n = self.read_body(MAX_UPLOAD, jd / ('input' + ext))
        if n is None: shutil.rmtree(jd, ignore_errors=True); return
        meta = {'id': jid, 'kind': kind, 'filename': Path(fn).name[:120], 'status': 'queued', 'created': int(time.time()), 'input': 'input' + ext}
        (jd / 'job.json').write_text(json.dumps(meta))
        with cv: jobs_q.append((me['user'], jid)); cv.notify()
        self.send_json({'id': jid}, 202)

    def list_jobs(self, me): self.send_json(sorted(list_jobs_of(me['user']), key=lambda j: -j['created'])[:50])
    def get_job(self, me, jid, result):
        jd = user_dir(me['user'], 'jobs') / jid
        if not (jd / 'job.json').exists(): return self.deny(404)
        meta = json.loads((jd / 'job.json').read_text())
        if not result: return self.send_json(meta)
        if meta['status'] != 'done': return self.deny(409)
        out = jd / meta['output']; stem = Path(meta['filename']).stem
        self.send_file(out, 'application/octet-stream', stem + out.suffix)

    def static(self, rel):
        f = (WEB_ROOT / rel.lstrip('/')).resolve() if rel not in ('', '/') else WEB_ROOT / 'index.html'
        if WEB_ROOT not in f.parents and f != WEB_ROOT: return self.deny(404)
        if f.is_dir(): f = f / 'index.html'
        if not f.is_file(): return self.deny(404)
        ct = {'.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.svg': 'image/svg+xml', '.woff2': 'font/woff2', '.woff': 'font/woff', '.sf2': 'application/octet-stream', '.webmanifest': 'application/manifest+json'}.get(f.suffix, 'application/octet-stream')
        self.send_file(f, ct, f.name)


def list_jobs_of(user):
    out = []
    for p in user_dir(user, 'jobs').glob('*/job.json'):
        try: out.append(json.loads(p.read_text()))
        except Exception: pass
    return out


def worker():
    while True:
        with cv:
            while not jobs_q: cv.wait()
            user, jid = jobs_q.pop(0)
        jd = user_dir(user, 'jobs') / jid; meta = json.loads((jd / 'job.json').read_text())
        def upd(**kw): meta.update(kw); (jd / 'job.json').write_text(json.dumps(meta))
        cmd = ENGINES.get(meta['kind'])
        if not cmd: upd(status='failed', error='no engine configured on this server'); continue
        upd(status='running'); out = jd / RESULT_NAME[meta['kind']]
        try:
            argv = [a.replace('{in}', str(jd / meta['input'])).replace('{out}', str(out)) for a in cmd.split()]
            r = subprocess.run(argv, capture_output=True, timeout=JOB_TIMEOUT, cwd=jd, env={'PATH': os.environ.get('PATH', ''), 'HOME': str(jd)})
            if r.returncode == 0 and out.exists(): upd(status='done', output=out.name)
            else: upd(status='failed', error=(r.stderr.decode(errors='replace')[-200:] or 'engine failed'))
        except subprocess.TimeoutExpired: upd(status='failed', error='timeout')
        except Exception as e: upd(status='failed', error=repr(e)[:200])
        log(ev='job', user=user, id=jid, status=meta['status'])


class Server(socketserver.ThreadingMixIn, http.server.HTTPServer):
    daemon_threads = True
    request_queue_size = 32


def main():
    ap = argparse.ArgumentParser(); sub = ap.add_subparsers(dest='cmd')
    t = sub.add_parser('token'); t.add_argument('action', choices=['add', 'list', 'revoke']); t.add_argument('name', nargs='?'); t.add_argument('--role', default='user', choices=['user', 'admin'])
    s = sub.add_parser('serve'); s.add_argument('--bind', default=os.environ.get('BIND', '127.0.0.1')); s.add_argument('--port', type=int, default=int(os.environ.get('PORT', '8443')))
    s.add_argument('--cert'); s.add_argument('--key'); s.add_argument('--client-ca', help='require client certificates signed by this CA (mTLS)')
    a = ap.parse_args(); DATA.mkdir(parents=True, exist_ok=True)
    if a.cmd == 'token':
        toks = load_tokens()
        if a.action == 'add':
            tok = secrets.token_urlsafe(32); toks[a.name] = {'hash': hash_token(tok), 'role': a.role, 'created': int(time.time())}; save_tokens(toks)
            print(f'Token for {a.name} (shown once):\n{tok}')
        elif a.action == 'revoke': toks[a.name]['revoked'] = True; save_tokens(toks); print('revoked')
        else:
            for n, r in toks.items(): print(n, r['role'], 'REVOKED' if r.get('revoked') else 'active')
        return
    if a.bind in ('0.0.0.0', '::'): print('WARNING: binding to all interfaces; bind to the LAN address and firewall the port.', file=sys.stderr)
    threading.Thread(target=worker, daemon=True).start()
    srv = Server((a.bind, a.port), Handler)
    if a.cert:
        ctx = ssl.SSLContext(ssl.PROTOCOL_TLS_SERVER); ctx.minimum_version = ssl.TLSVersion.TLSv1_2; ctx.load_cert_chain(a.cert, a.key)
        if a.client_ca: ctx.verify_mode = ssl.CERT_REQUIRED; ctx.load_verify_locations(a.client_ca)
        srv.socket = ctx.wrap_socket(srv.socket, server_side=True)
    else: print('WARNING: no TLS configured (use --cert/--key, or terminate TLS in the reverse proxy)', file=sys.stderr)
    print(f'Jam Tab server on {a.bind}:{a.port}, data in {DATA}', flush=True)
    srv.serve_forever()


if __name__ == '__main__':
    main()
