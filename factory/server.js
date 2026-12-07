#!/usr/bin/env node
'use strict';
// AURA 2.0 · Content Creation Factory — Video Studio Server
// zero dependencies · Node built-ins only · bind 0.0.0.0
const http = require('http');
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const { spawn } = require('child_process');

const Store = require('./lib/store');
const gen = require('./lib/gen');
const media = require('./lib/media');
const zipMod = require('./lib/zip');
const renderMod = require('./lib/render');
const asrMod = require('./lib/asr');
const renderJobs = {};

const ROOT = __dirname;
const PUB = path.join(ROOT, 'public');
const DATA = path.join(ROOT, 'data');
const CFG_FILE = path.join(ROOT, 'cfg.json');

function loadCfg() { return JSON.parse(fs.readFileSync(CFG_FILE, 'utf8')); }
let CFG = loadCfg();
const store = new Store(DATA);

const PORT = parseInt(process.env.FACTORY_PORT || CFG.port || 8787, 10);
const HOST = process.env.FACTORY_HOST || '0.0.0.0';

const MIME = {
  '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8',
  '.json': 'application/json', '.svg': 'image/svg+xml', '.png': 'image/png', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg',
  '.webp': 'image/webp', '.gif': 'image/gif', '.mp3': 'audio/mpeg', '.wav': 'audio/wav', '.ogg': 'audio/ogg',
  '.mp4': 'video/mp4', '.txt': 'text/plain; charset=utf-8', '.sh': 'text/plain; charset=utf-8', '.ico': 'image/x-icon'
};

// ---------- helpers ----------
function json(res, code, obj) {
  const b = JSON.stringify(obj);
  res.writeHead(code, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' });
  res.end(b);
}
function readBody(req, limit) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    let size = 0;
    req.on('data', (c) => {
      size += c.length;
      if (size > limit) { reject(new Error('Datei zu groß')); req.destroy(); return; }
      chunks.push(c);
    });
    req.on('end', () => resolve(Buffer.concat(chunks)));
    req.on('error', reject);
  });
}
async function readJSON(req) {
  const b = await readBody(req, 8 * 1024 * 1024);
  try { return JSON.parse(b.toString('utf8') || '{}'); } catch (e) { throw new Error('Ungültiges JSON'); }
}
function getAuth(req, url) {
  const h = req.headers['authorization'] || '';
  const tok = h.startsWith('Bearer ') ? h.slice(7) : (url.searchParams.get('token') || '');
  return store.auth(tok);
}
// Media-Board: jede Generierung wird protokolliert (pro Projekt)
function logMedia(proj, entry) {
  proj.mediaLog = proj.mediaLog || [];
  proj.mediaLog.push(Object.assign({ at: Date.now() }, entry));
  if (proj.mediaLog.length > 120) proj.mediaLog = proj.mediaLog.slice(-120);
}
function sendFile(res, filePath) {
  const ext = path.extname(filePath).toLowerCase();
  fs.stat(filePath, (err, st) => {
    if (err || !st.isFile()) { json(res, 404, { error: 'nicht gefunden' }); return; }
    res.writeHead(200, { 'Content-Type': MIME[ext] || 'application/octet-stream', 'Content-Length': st.size, 'Cache-Control': 'no-store, no-cache, must-revalidate, max-age=0', 'Pragma': 'no-cache', 'Expires': '0' });
    fs.createReadStream(filePath).pipe(res);
  });
}

// ---------- API ----------
const routes = [];
function route(method, pattern, handler) { routes.push({ method, pattern, handler }); }

route('GET', /^\/api\/factory\/cfg$/, async (req, res) => {
  CFG = loadCfg();
  json(res, 200, CFG);
});

route('PUT', /^\/api\/factory\/cfg$/, async (req, res, m, url, auth) => {
  if (!auth) return json(res, 401, { error: 'login nötig' });
  const body = await readJSON(req);
  // Merge pro Schlüssel — Teil-PUTs überschreiben nie die übrige Konfiguration
  if (body.providers) CFG.providers = Object.assign({}, CFG.providers, body.providers);
  if (body.styles) CFG.styles = body.styles;
  if (body.camera) CFG.camera = body.camera;
  if (body.posting) CFG.posting = Object.assign({}, CFG.posting, body.posting);
  if (body.brand_kit) CFG.brand_kit = Object.assign({}, CFG.brand_kit, body.brand_kit);
  if (body.bindings) CFG.bindings = Object.assign({}, CFG.bindings, body.bindings);
  if (body.auth) CFG.auth = Object.assign({}, CFG.auth, body.auth);
  fs.writeFileSync(CFG_FILE, JSON.stringify(CFG, null, 2));
  json(res, 200, { ok: true, cfg: CFG });
});

async function registerHandler(req, res, m, url) {
  const b = req.method === 'POST' ? await readJSON(req) : Object.fromEntries((url && url.searchParams) || []);
  const r = store.register(b.user, b.pass);
  if (b.invite) {
    const j = store.joinTeam(r.user, b.invite);
    if (j.team) r.team = { name: j.team.name, invite: j.team.invite };
  }
  json(res, 200, r);
}
route('POST', /^\/api\/factory\/register$/, registerHandler);
route('GET', /^\/api\/factory\/register$/, registerHandler);
async function loginHandler(req, res, m, url) {
  const b = req.method === 'POST' ? await readJSON(req) : Object.fromEntries((url && url.searchParams) || []);
  json(res, 200, store.login(b.user, b.pass));
}
route('POST', /^\/api\/factory\/login$/, loginHandler);
route('GET', /^\/api\/factory\/login$/, loginHandler);
// Browser-Selbst-Diagnose: Client-Fehler landen in data/client.log (GET+POST, damit Proxy-POST-Probleme sichtbar bleiben)
async function clientLog(req, res, m, url) {
  try {
    let b = {};
    if (req.method === 'POST') b = await readJSON(req);
    else b = Object.fromEntries(url.searchParams || []);
    const dir = path.join(__dirname, 'data');
    fs.mkdirSync(dir, { recursive: true });
    fs.appendFileSync(path.join(dir, 'client.log'), JSON.stringify(Object.assign({ t: new Date().toISOString() }, b)) + '\n');
  } catch (e) { /* egal */ }
  json(res, 200, { ok: true });
}
route('GET', /^\/api\/factory\/client-log$/, clientLog);
route('POST', /^\/api\/factory\/client-log$/, clientLog);
route('GET', /^\/api\/factory\/me$/, async (req, res, m, url, auth) => {
  if (!auth) return json(res, 401, { error: 'login nötig' });
  const acc = store.getAccount(auth.user) || {};
  json(res, 200, { user: auth.user, autopush: !!acc.autopush, sources: store.listSources(auth.user).length });
});

// ---------- Social-Login (OAuth): Google · GitHub · Microsoft · Apple ----------
// Easy-Bind-In: Client-ID/Secret in ⚙️ → „Social-Login (OAuth)" hinterlegen, Buttons werden sofort aktiv.
const OAUTH_PROVIDERS = {
  google: { label: 'Google', auth: 'https://accounts.google.com/o/oauth2/v2/auth', token: 'https://oauth2.googleapis.com/token', user: 'https://openidconnect.googleapis.com/v1/userinfo', scope: 'openid email profile', extra: { prompt: 'select_account' } },
  github: { label: 'GitHub', auth: 'https://github.com/login/oauth/authorize', token: 'https://github.com/login/oauth/access_token', user: 'https://api.github.com/user', scope: 'read:user user:email' },
  microsoft: { label: 'Microsoft', auth: 'https://login.microsoftonline.com/common/oauth2/v2.0/authorize', token: 'https://login.microsoftonline.com/common/oauth2/v2.0/token', user: 'https://graph.microsoft.com/oidc/userinfo', scope: 'openid email profile' },
  apple: { label: 'Apple', auth: 'https://appleid.apple.com/auth/authorize', token: 'https://appleid.apple.com/auth/token', user: '', scope: 'name email' },
};
const oauthStates = new Map(); // state → {provider, created}
function oauthBase(req) {
  const proto = req.headers['x-forwarded-proto'] || 'http';
  return proto + '://' + (req.headers.host || 'localhost:8787');
}
function oauthNameFrom(profile, provider) {
  const raw = String(profile.email || (provider === 'github' && profile.login ? 'gh_' + profile.login : '') || (provider + '_' + (profile.sub || profile.id || Date.now()))).toLowerCase();
  return raw.replace(/[^a-z0-9._@\-]/g, '_').slice(0, 64) || ('user_' + Date.now().toString(36));
}
route('GET', /^\/api\/factory\/auth\/oauth\/providers$/, async (req, res) => {
  CFG = loadCfg();
  const list = Object.entries(OAUTH_PROVIDERS).map(([id, p]) => {
    const cfgO = ((CFG.auth && CFG.auth.oauth) || {})[id] || {};
    return { id, label: p.label, configured: !!cfgO.client_id };
  });
  json(res, 200, { ok: true, providers: list, redirect_uri: oauthBase(req) + '/api/factory/auth/oauth/callback' });
});
route('GET', /^\/api\/factory\/auth\/oauth\/start$/, async (req, res, m, url) => {
  CFG = loadCfg();
  const id = url.searchParams.get('provider') || '';
  const p = OAUTH_PROVIDERS[id];
  const cfgO = ((CFG.auth && CFG.auth.oauth) || {})[id] || {};
  if (!p || !cfgO.client_id) {
    res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
    res.end('<meta charset="utf-8"><body style="font-family:sans-serif;background:#111;color:#eee;padding:40px;max-width:640px"><h3>🔐 ' + (p ? p.label : id || '?') + '-Login ist noch nicht eingerichtet</h3><p>Der Button funktioniert sofort, sobald du <b>einmalig</b> eine kostenlose OAuth-Client-ID anlegst (dein Google/GitHub/Microsoft/Apple-Account):</p><ol style="line-height:1.9"><li><b>Google:</b> <a style="color:#d4af37" href="https://console.cloud.google.com/apis/credentials" target="_blank">console.cloud.google.com/apis/credentials</a> öffnen (GitHub: github.com/settings/developers → OAuth Apps).</li><li>Erstelle eine <b>OAuth-Client-ID</b> vom Typ Webanwendung.</li><li>Trage als <b>authorisierte Weiterleitungs-URI</b> genau die URI ein, die ⚙️ Einstellungen → Social-Login (OAuth) anzeigt (endet auf <code>/api/factory/auth/oauth/callback</code>).</li><li>Kopiere <b>Client-ID</b> und <b>Client-Secret</b> und trage beide in ⚙️ Einstellungen → Social-Login (OAuth) ein.</li></ol><p>Danach klappt der Login-Knopf sofort.</p><p><a style="color:#d4af37" href="/">← zurück</a></p></body>');
    return;
  }
  const state = crypto.randomBytes(16).toString('hex');
  oauthStates.set(state, { provider: id, created: Date.now() });
  for (const [k, v] of oauthStates) if (Date.now() - v.created > 10 * 60000) oauthStates.delete(k);
  const redirectUri = oauthBase(req) + '/api/factory/auth/oauth/callback';
  const u = new URL(p.auth);
  u.searchParams.set('client_id', cfgO.client_id);
  u.searchParams.set('redirect_uri', redirectUri);
  u.searchParams.set('response_type', 'code');
  u.searchParams.set('scope', p.scope);
  u.searchParams.set('state', state);
  Object.entries(p.extra || {}).forEach(([k, v]) => u.searchParams.set(k, v));
  res.writeHead(302, { Location: u.toString() });
  res.end();
});
route('GET', /^\/api\/factory\/auth\/oauth\/callback$/, async (req, res, m, url) => {
  CFG = loadCfg();
  const fail = (msg) => {
    res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
    res.end('<meta charset="utf-8"><body style="font-family:sans-serif;background:#111;color:#eee;padding:40px"><h3>Login fehlgeschlagen</h3><p>' + String(msg).replace(/[<>]/g, '') + '</p><p><a style="color:#d4af37" href="/">← zurück zum Login</a></p></body>');
  };
  const code = url.searchParams.get('code') || '';
  const state = url.searchParams.get('state') || '';
  const st = oauthStates.get(state);
  if (!st) return fail('Ungültiger oder abgelaufener Login-Vorgang — bitte neu einloggen.');
  oauthStates.delete(state);
  const id = st.provider;
  const p = OAUTH_PROVIDERS[id];
  const cfgO = ((CFG.auth && CFG.auth.oauth) || {})[id] || {};
  if (!p || !cfgO.client_id) return fail('Provider nicht konfiguriert.');
  try {
    const redirectUri = oauthBase(req) + '/api/factory/auth/oauth/callback';
    const tr = await fetch(p.token, {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded', 'Accept': 'application/json' },
      body: new URLSearchParams({
        grant_type: 'authorization_code', code,
        redirect_uri: redirectUri, client_id: cfgO.client_id,
        client_secret: cfgO.client_secret || '',
      }).toString(),
      signal: AbortSignal.timeout(30000),
    });
    const tj = await tr.json().catch(() => ({}));
    if (!tr.ok || !tj.access_token) return fail('Token-Tausch fehlgeschlagen (' + (tj.error_description || tj.error || ('HTTP ' + tr.status)) + '). Client-ID/Secret prüfen.');
    let profile = {};
    if (id === 'apple') {
      // Apple liefert das Profil im id_token (JWT) — Payload dekodieren (kam TLS-gesichert direkt von Apple)
      const parts = String(tj.id_token || '').split('.');
      if (parts.length >= 2) profile = JSON.parse(Buffer.from(parts[1], 'base64url').toString('utf8'));
    } else {
      const pr = await fetch(p.user, {
        headers: { 'Authorization': 'Bearer ' + tj.access_token, 'Accept': 'application/json', 'User-Agent': 'CREEDSTREETSTUDIO47' },
        signal: AbortSignal.timeout(20000),
      });
      profile = await pr.json().catch(() => ({}));
      if (!pr.ok) return fail('Profil konnte nicht geladen werden (HTTP ' + pr.status + ').');
    }
    const name = oauthNameFrom(profile, id);
    let session;
    if (store.getAccount(name)) {
      session = store.createSession(name);
    } else {
      session = store.register(name, 'oauth_' + crypto.randomBytes(12).toString('hex'));
      store.setUserMeta(session.user, { oauth: id, oauthEmail: String(profile.email || '').slice(0, 120) });
    }
    res.writeHead(302, { Location: '/#oauth=' + session.token });
    res.end();
  } catch (e) {
    fail('OAuth fehlgeschlagen: ' + e.message);
  }
});

// ---------- Auto-Transkript (Spracherkennung: lokal Open-Source oder Whisper-Endpoint) ----------
route('GET', /^\/api\/factory\/asr-probe$/, async (req, res, m, url, auth) => {
  if (!auth) return json(res, 401, { error: 'login nötig' });
  CFG = loadCfg();
  json(res, 200, await asrMod.probe(CFG));
});
route('POST', /^\/api\/factory\/projects\/([\w-]+)\/transcribe$/, async (req, res, m, url, auth) => {
  if (!auth) return json(res, 401, { error: 'login nötig' });
  CFG = loadCfg();
  const proj = store.loadProject(auth.user, m[1]);
  if (!proj) return json(res, 404, { error: 'Projekt nicht gefunden' });
  const audioRel = (proj.audio && proj.audio.file) || '';
  const audioFile = audioRel ? path.join(store.projFileDir(auth.user, proj.id), audioRel) : '';
  if (!audioFile || !fs.existsSync(audioFile)) return json(res, 400, { error: 'Zuerst eine Audio-Datei hochladen („Audio — Song / Sprache“).' });
  try {
    const out = await asrMod.transcribeAny(CFG, audioFile);
    // Segmente zeitscharf auf die Szenen legen
    const scenes = proj.scenes || [];
    let t = 0;
    scenes.forEach((s) => {
      const t0 = t;
      t += (s.duration || 0);
      const parts = (out.segments || [])
        .filter((sg) => sg.start >= t0 - 0.25 && sg.start < t - 0.05)
        .map((sg) => sg.text.trim())
        .filter(Boolean);
      if (parts.length) {
        s.lipsync = s.lipsync || {};
        s.lipsync.text = (s.lipsync.text ? s.lipsync.text + ' ' : '') + parts.join(' ');
      }
    });
    store.saveProject(auth.user, proj);
    json(res, 200, { ok: true, engine: out.engine, segments: out.segments, project: proj });
  } catch (e) {
    json(res, 400, { error: e.message });
  }
});

// ---------- Versionen (letzte 5 Stände) ----------
route('GET', /^\/api\/factory\/projects\/([\w-]+)\/versions$/, async (req, res, m, url, auth) => {
  if (!auth) return json(res, 401, { error: 'login nötig' });
  json(res, 200, { versions: store.listVersions(auth.user, m[1]) });
});
route('POST', /^\/api\/factory\/projects\/([\w-]+)\/restore$/, async (req, res, m, url, auth) => {
  if (!auth) return json(res, 401, { error: 'login nötig' });
  const b = await readJSON(req);
  const p = store.restoreVersion(auth.user, m[1], Number(b.idx));
  if (!p) return json(res, 404, { error: 'Version nicht gefunden' });
  json(res, 200, { ok: true, project: p });
});

// ---------- Content-Quellen + Scraper + Auto-Push ----------
route('GET', /^\/api\/factory\/sources$/, async (req, res, m, url, auth) => {
  if (!auth) return json(res, 401, { error: 'login nötig' });
  json(res, 200, { sources: store.listSources(auth.user) });
});
route('POST', /^\/api\/factory\/sources$/, async (req, res, m, url, auth) => {
  if (!auth) return json(res, 401, { error: 'login nötig' });
  const b = await readJSON(req);
  const list = store.listSources(auth.user);
  if (b.remove !== undefined) {
    list.splice(Number(b.remove), 1);
  } else {
    list.push({ name: String(b.name || 'Quelle').slice(0, 60), url: String(b.url || '').slice(0, 400), note: String(b.note || '').slice(0, 200), content: '', at: Date.now() });
  }
  json(res, 200, { sources: store.saveSources(auth.user, list) });
});
route('POST', /^\/api\/factory\/sources\/fetch$/, async (req, res, m, url, auth) => {
  if (!auth) return json(res, 401, { error: 'login nötig' });
  CFG = loadCfg();
  const b = await readJSON(req);
  const list = store.listSources(auth.user);
  const src = list[Number(b.idx)];
  if (!src) return json(res, 404, { error: 'Quelle nicht gefunden' });
  const scraper = (CFG.bindings && CFG.bindings.scraper) || {};
  if (!scraper.endpoint) return json(res, 400, { error: 'Kein Scraper-Endpoint gebunden (⚙️ → Bindings → scraper). Content manuell in die Notiz einfügen.' });
  try {
    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), 15000);
    const headers = { 'Content-Type': 'application/json' };
    if (scraper.token) headers['Authorization'] = 'Bearer ' + scraper.token;
    const r = await fetch(scraper.endpoint, { method: 'POST', headers, body: JSON.stringify({ url: src.url }), signal: ctrl.signal });
    clearTimeout(timer);
    const j = await r.json().catch(() => ({}));
    if (!r.ok) return json(res, 402, { error: 'Scraper: HTTP ' + r.status });
    src.content = String(j.text || j.content || '').slice(0, 4000);
    src.at = Date.now();
    store.saveSources(auth.user, list);
    json(res, 200, { ok: true, source: src });
  } catch (e) {
    json(res, 400, { error: 'Scraper nicht erreichbar: ' + e.message });
  }
});
route('POST', /^\/api\/factory\/autopush$/, async (req, res, m, url, auth) => {
  if (!auth) return json(res, 401, { error: 'login nötig' });
  const b = await readJSON(req);
  store.setUserMeta(auth.user, { autopush: !!b.on });
  json(res, 200, { ok: true, autopush: !!b.on });
});

route('GET', /^\/api\/factory\/projects$/, async (req, res, m, url, auth) => {
  if (!auth) return json(res, 401, { error: 'login nötig' });
  json(res, 200, { projects: store.listProjects(auth.user) });
});
route('POST', /^\/api\/factory\/projects$/, async (req, res, m, url, auth) => {
  if (!auth) return json(res, 401, { error: 'login nötig' });
  const b = await readJSON(req);
  json(res, 200, store.newProject(auth.user, b.name));
});
route('GET', /^\/api\/factory\/projects\/([\w-]+)$/, async (req, res, m, url, auth) => {
  if (!auth) return json(res, 401, { error: 'login nötig' });
  const p = store.loadProject(auth.user, m[1]);
  if (!p) return json(res, 404, { error: 'Projekt nicht gefunden' });
  json(res, 200, p);
});
route('PUT', /^\/api\/factory\/projects\/([\w-]+)$/, async (req, res, m, url, auth) => {
  if (!auth) return json(res, 401, { error: 'login nötig' });
  const p = await readJSON(req);
  if (p.id !== m[1]) return json(res, 400, { error: 'ID passt nicht' });
  json(res, 200, store.saveProject(auth.user, p));
});

// upload: raw body + X-File-Name header (kind: kulisse|ref|audio)
route('POST', /^\/api\/factory\/projects\/([\w-]+)\/upload$/, async (req, res, m, url, auth) => {
  if (!auth) return json(res, 401, { error: 'login nötig' });
  const proj = store.loadProject(auth.user, m[1]);
  if (!proj) return json(res, 404, { error: 'Projekt nicht gefunden' });
  const kind = url.searchParams.get('kind') || 'ref';
  const name = String(req.headers['x-file-name'] || ('upload_' + Date.now())).replace(/[^\w.\- ]/g, '_').slice(0, 120);
  const buf = await readBody(req, 220 * 1024 * 1024);
  const dir = store.projFileDir(auth.user, m[1]);
  const sub = kind === 'kulisse' ? 'kulisse' : (kind === 'audio' ? 'audio' : (kind === 'face' ? 'face' : (kind === 'scene' ? 'scene' : 'refs')));
  const subDir = path.join(dir, sub);
  fs.mkdirSync(subDir, { recursive: true });
  const fname = Date.now().toString(36) + '_' + name;
  fs.writeFileSync(path.join(subDir, fname), buf);

  const entry = { name, file: sub + '/' + fname, kind: media.kindOf(name), size: buf.length, uploaded: Date.now() };
  proj.uploads = proj.uploads || { kulisse: [], refs: [], audio: [] };
  if (kind === 'kulisse') proj.uploads.kulisse = [entry];
  else if (kind === 'audio') { proj.uploads.audio = [entry]; proj.audio = proj.audio || {}; proj.audio.file = entry.file; }
  else if (kind === 'face') { proj.uploads.face = proj.uploads.face || []; proj.uploads.face.push(entry); }
  else if (kind === 'scene') { proj.uploads.scene = proj.uploads.scene || []; proj.uploads.scene.push(entry); }
  else {
    const max = CFG.refs_max || 20;
    if (proj.uploads.refs.length >= max) throw new Error('Max. ' + max + ' Referenzdateien');
    proj.uploads.refs.push(entry);
  }
  store.saveProject(auth.user, proj);
  json(res, 200, { ok: true, entry, project: proj });
});

// delete one upload entry (file stays on disk — nichts wird gelöscht)
route('POST', /^\/api\/factory\/projects\/([\w-]+)\/unpin$/, async (req, res, m, url, auth) => {
  if (!auth) return json(res, 401, { error: 'login nötig' });
  const proj = store.loadProject(auth.user, m[1]);
  if (!proj) return json(res, 404, { error: 'Projekt nicht gefunden' });
  const b = await readJSON(req);
  const kind = b.kind === 'kulisse' ? 'kulisse' : (b.kind === 'audio' ? 'audio' : 'refs');
  proj.uploads[kind] = (proj.uploads[kind] || []).filter((e) => e.file !== b.file);
  if (kind === 'audio') proj.audio.file = '';
  store.saveProject(auth.user, proj);
  json(res, 200, { ok: true, project: proj });
});

// generate pics for all scenes (2 pro Szene, ab 15s 3)
route('POST', /^\/api\/factory\/projects\/([\w-]+)\/generate-pics$/, async (req, res, m, url, auth) => {
  if (!auth) return json(res, 401, { error: 'login nötig' });
  const proj = store.loadProject(auth.user, m[1]);
  if (!proj) return json(res, 404, { error: 'Projekt nicht gefunden' });
  if (!(proj.scenes || []).length) return json(res, 400, { error: 'Keine Szenen angelegt' });
  const dir = store.projFileDir(auth.user, m[1]);
  const opts = {
    variant: url.searchParams.get('variant') === 'B' ? 'B' : 'A',
    styleB: url.searchParams.get('styleB') || '',
    video: url.searchParams.get('video') === '1'
  };
  const out = await gen.generatePics(proj, dir, CFG, opts);
  logMedia(proj, {
    type: opts.variant === 'B' ? 'picsB' : 'pics',
    label: (out.made || 0) + ' Bilder generiert (Variante ' + opts.variant + ')' + (out.madeVids ? ' · ' + out.madeVids + ' Video-Clips (Video-KI)' : ''),
    count: out.made || 0,
  });
  store.saveProject(auth.user, proj);
  json(res, 200, { ok: true, made: out.made, madeVids: out.madeVids || 0, variant: opts.variant, project: proj });
});

// Voice-Over-Queue: Texte pro Szene → Voice-Endpoint (TTS) oder Queue-Placeholder
route('POST', /^\/api\/factory\/projects\/([\w-]+)\/voice-queue$/, async (req, res, m, url, auth) => {
  if (!auth) return json(res, 401, { error: 'login nötig' });
  CFG = loadCfg();
  const proj = store.loadProject(auth.user, m[1]);
  if (!proj) return json(res, 404, { error: 'Projekt nicht gefunden' });
  const dir = store.projFileDir(auth.user, m[1]);
  const voiceCfg = (CFG.providers && CFG.providers.voice) || {};
  const vdir = path.join(dir, 'voice');
  fs.mkdirSync(vdir, { recursive: true });
  const items = [];
  (proj.scenes || []).forEach((sc, i) => {
    const text = (sc.lipsync && sc.lipsync.text) || sc.what || '';
    if (text) items.push({ scene: i + 1, id: sc.id, duration: sc.duration || 0, text, voice: (proj.lipsync && proj.lipsync.voice) || voiceCfg.voice || 'default' });
  });
  for (const q of items) {
    q.status = 'Queue bereit (kein Voice-Endpoint gesetzt)';
    if (voiceCfg.endpoint) {
      try {
        const vHeaders = { 'Content-Type': 'application/json' };
        if (voiceCfg.token) vHeaders['Authorization'] = 'Bearer ' + voiceCfg.token;
        const r = await fetch(voiceCfg.endpoint, {
          method: 'POST',
          headers: vHeaders,
          body: JSON.stringify({ text: q.text, voice: q.voice, scene: q.id, duration: q.duration })
        });
        if (r.ok) {
          const ct = r.headers.get('content-type') || '';
          if (ct.startsWith('audio/') || ct === 'application/octet-stream') {
            fs.writeFileSync(path.join(vdir, q.id + '.mp3'), Buffer.from(await r.arrayBuffer()));
            q.file = 'voice/' + q.id + '.mp3';
            q.status = 'Audio gespeichert ✓';
          } else {
            fs.writeFileSync(path.join(vdir, q.id + '.json'), await r.text());
            q.file = 'voice/' + q.id + '.json';
            q.status = 'Antwort gespeichert ✓';
          }
        } else {
          q.status = 'Voice-Endpoint meldet HTTP ' + r.status;
        }
      } catch (e) {
        q.status = 'Voice-Endpoint nicht erreichbar (' + e.message + ')';
      }
    }
  }
  fs.writeFileSync(path.join(dir, 'voice_queue.json'), JSON.stringify({ created: Date.now(), items }, null, 2));
  proj.voiceQueue = items;
  store.saveProject(auth.user, proj);
  json(res, 200, { ok: true, items, endpoint: voiceCfg.endpoint || null });
});

// Google-Import: Bridge-Endpoint liefert {files:[{name,url}]} → Dateien als Referenzen/Vorlagen-Material
route('POST', /^\/api\/factory\/projects\/([\w-]+)\/google-import$/, async (req, res, m, url, auth) => {
  if (!auth) return json(res, 401, { error: 'login nötig' });
  CFG = loadCfg();
  const proj = store.loadProject(auth.user, m[1]);
  if (!proj) return json(res, 404, { error: 'Projekt nicht gefunden' });
  const dir = store.projFileDir(auth.user, m[1]);
  const b = (CFG.bindings || {}).google_drive || {};
  if (!b.endpoint) return json(res, 400, { error: 'Kein Google-Bridge-Endpoint gesetzt — Startseite → „Google Drive / Galerie" binden.' });
  const headers = {};
  if (b.token) headers['Authorization'] = 'Bearer ' + b.token;
  const r = await fetch(b.endpoint, { method: 'GET', headers });
  if (!r.ok) return json(res, 502, { error: 'Google-Bridge meldet HTTP ' + r.status });
  const data = await r.json();
  const files = Array.isArray(data) ? data : (data.files || []);
  const subDir = path.join(dir, 'refs');
  fs.mkdirSync(subDir, { recursive: true });
  proj.uploads = proj.uploads || { kulisse: [], refs: [], audio: [] };
  proj.uploads.refs = proj.uploads.refs || [];
  const imported = [];
  for (const f of files.slice(0, 20)) {
    if (!f || !f.url) continue;
    try {
      const fr = await fetch(f.url, { headers: f.token ? { Authorization: 'Bearer ' + f.token } : {} });
      if (!fr.ok) continue;
      const buf = Buffer.from(await fr.arrayBuffer());
      const name = String(f.name || ('import_' + Date.now())).replace(/[^\w.\- ]/g, '_').slice(0, 100);
      const fname = Date.now().toString(36) + '_' + name;
      fs.writeFileSync(path.join(subDir, fname), buf);
      const entry = { name, file: 'refs/' + fname, kind: media.kindOf(name), size: buf.length, uploaded: Date.now(), source: 'google' };
      if (proj.uploads.refs.length < (CFG.refs_max || 20)) {
        proj.uploads.refs.push(entry);
        imported.push(entry);
      }
    } catch (e) { /* Datei überspringen */ }
  }
  store.saveProject(auth.user, proj);
  json(res, 200, { ok: true, imported: imported.length, files: imported, project: proj });
});

// ---- Vorlagen (Templates) ----
route('GET', /^\/api\/factory\/templates$/, async (req, res, m, url, auth) => {
  if (!auth) return json(res, 401, { error: 'login nötig' });
  json(res, 200, { templates: store.listTemplates(auth.user) });
});
route('POST', /^\/api\/factory\/templates$/, async (req, res, m, url, auth) => {
  if (!auth) return json(res, 401, { error: 'login nötig' });
  const b = await readJSON(req);
  json(res, 200, store.createTemplate(auth.user, b));
});

// generate long video: everything automatic from the generated pics
route('POST', /^\/api\/factory\/projects\/([\w-]+)\/generate-video$/, async (req, res, m, url, auth) => {
  if (!auth) return json(res, 401, { error: 'login nötig' });
  const proj = store.loadProject(auth.user, m[1]);
  if (!proj) return json(res, 404, { error: 'Projekt nicht gefunden' });
  const dir = store.projFileDir(auth.user, m[1]);
  try {
    const out = gen.buildVideo(proj, dir, CFG);
    logMedia(proj, { type: 'video', label: 'Video-Kette gebaut: ' + (out.edl || []).length + ' Clips · ' + out.total + 's (Manifest + Storyboard + render.sh)' });
    store.saveProject(auth.user, proj);
    json(res, 200, { ok: true, ...out, project: proj });
  } catch (e) { json(res, 400, { error: e.message }); }
});

// audio analysis (wav exact / mp3 estimated), optional whisper endpoint
route('POST', /^\/api\/factory\/projects\/([\w-]+)\/analyze-audio$/, async (req, res, m, url, auth) => {
  if (!auth) return json(res, 401, { error: 'login nötig' });
  const proj = store.loadProject(auth.user, m[1]);
  if (!proj) return json(res, 404, { error: 'Projekt nicht gefunden' });
  const dir = store.projFileDir(auth.user, m[1]);
  const rel = proj.audio && proj.audio.file;
  if (!rel) return json(res, 400, { error: 'Erst Audio hochladen' });
  const buf = fs.readFileSync(path.join(dir, rel));
  const analysis = media.analyze(buf, rel);
  proj.audio.analysis = analysis;
  store.saveProject(auth.user, proj);
  json(res, 200, { ok: true, analysis, project: proj });
});

// ---- Personas (account-gebundene Charaktere/Künstler: gleiches Gesicht, gleiche Stimme) ----
route('GET', /^\/api\/factory\/personas$/, async (req, res, m, url, auth) => {
  if (!auth) return json(res, 401, { error: 'login nötig' });
  json(res, 200, { personas: store.listPersonas(auth.user) });
});
route('POST', /^\/api\/factory\/personas$/, async (req, res, m, url, auth) => {
  if (!auth) return json(res, 401, { error: 'login nötig' });
  const b = await readJSON(req);
  json(res, 200, store.createPersona(auth.user, b));
});
route('PUT', /^\/api\/factory\/personas\/([\w-]+)$/, async (req, res, m, url, auth) => {
  if (!auth) return json(res, 401, { error: 'login nötig' });
  const b = await readJSON(req);
  if (b.id !== m[1]) return json(res, 400, { error: 'ID passt nicht' });
  json(res, 200, store.updatePersona(auth.user, b));
});
route('POST', /^\/api\/factory\/personas\/([\w-]+)\/upload$/, async (req, res, m, url, auth) => {
  if (!auth) return json(res, 401, { error: 'login nötig' });
  const kind = url.searchParams.get('kind') || 'face'; // face | voice | avatar
  const name = String(req.headers['x-file-name'] || ('f_' + Date.now())).replace(/[^\w.\- ]/g, '_').slice(0, 100);
  const buf = await readBody(req, 60 * 1024 * 1024);
  const dir = store.personaDir(auth.user, m[1]);
  const subDir = path.join(dir, kind);
  fs.mkdirSync(subDir, { recursive: true });
  const fname = Date.now().toString(36) + '_' + name;
  fs.writeFileSync(path.join(subDir, fname), buf);
  const list = store.listPersonas(auth.user);
  const p = list.find((x) => x.id === m[1]);
  if (!p) return json(res, 404, { error: 'Persona nicht gefunden' });
  p.assets = p.assets || {};
  p.assets[kind] = kind + '/' + fname;
  if (kind === 'voice') {
    p.voice = p.voice || {};
    p.voice.sample = kind + '/' + fname;
  }
  store.updatePersona(auth.user, p);
  json(res, 200, { ok: true, persona: p });
});
route('GET', /^\/api\/factory\/persona-files\/([\w-]+)\/(.+)$/, async (req, res, m, url, auth) => {
  if (!auth) return json(res, 401, { error: 'login nötig' });
  const dir = store.personaDir(auth.user, m[1]);
  const rel = path.normalize(m[2]).replace(/^([.][.][/\\])+/, '');
  const full = path.join(dir, rel);
  if (!full.startsWith(dir)) return json(res, 403, { error: 'pfad verboten' });
  sendFile(res, full);
});

// ---- Easy Bind-In: Pipes & Tokens — Preflight verhindert Fehler/Abbrüche ----
async function probeBinding(id) {
  if (id === 'ffmpeg') {
    const r = await renderMod.probeFFmpeg(CFG);
    return { id, ok: r.ok, detail: r.info };
  }
  if (id === 'svg2png') {
    const tool = path.join(__dirname, 'tools', 'svg2png.js');
    const ok = fs.existsSync(tool);
    return { id, ok, detail: ok ? 'SVG→PNG-Werkzeug (resvg) bereit' : 'tools/svg2png.js fehlt' };
  }
  const meta = (CFG.bindings || {})[id] || {};
  const target = meta.endpoint;
  if (!target) return { id, ok: false, detail: 'kein Endpoint gesetzt' };
  const t0 = Date.now();
  try {
    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), 5000);
    const headers = {};
    if (meta.token) headers['Authorization'] = 'Bearer ' + meta.token;
    const r = await fetch(target, { method: 'GET', headers, signal: ctrl.signal });
    clearTimeout(timer);
    return { id, ok: r.ok, status: r.status, ms: Date.now() - t0, detail: r.ok ? 'erreichbar' : 'HTTP ' + r.status };
  } catch (e) {
    return { id, ok: false, ms: Date.now() - t0, detail: 'nicht erreichbar (' + (e.name === 'AbortError' ? 'Timeout' : e.message) + ')' };
  }
}

route('GET', /^\/api\/factory\/bindings$/, async (req, res, m, url, auth) => {
  if (!auth) return json(res, 401, { error: 'login nötig' });
  CFG = loadCfg();
  json(res, 200, { bindings: CFG.bindings || {}, suites: CFG.suites || [] });
});
route('PUT', /^\/api\/factory\/bindings$/, async (req, res, m, url, auth) => {
  if (!auth) return json(res, 401, { error: 'login nötig' });
  const b = await readJSON(req);
  CFG = loadCfg();
  CFG.bindings = Object.assign({}, CFG.bindings || {}, b.bindings || b);
  fs.writeFileSync(CFG_FILE, JSON.stringify(CFG, null, 2));
  json(res, 200, { ok: true, bindings: CFG.bindings });
});
route('POST', /^\/api\/factory\/bindings\/([\w-]+)\/check$/, async (req, res, m, url, auth) => {
  if (!auth) return json(res, 401, { error: 'login nötig' });
  CFG = loadCfg();
  json(res, 200, await probeBinding(m[1]));
});
route('POST', /^\/api\/factory\/preflight$/, async (req, res, m, url, auth) => {
  if (!auth) return json(res, 401, { error: 'login nötig' });
  CFG = loadCfg();
  const ids = Object.keys(CFG.bindings || {}).filter((k) => (CFG.bindings[k] || {}).endpoint);
  const results = [];
  for (const id of ids) results.push(await probeBinding(id));
  const imgType = (CFG.providers && CFG.providers.image && CFG.providers.image.type) || 'placeholder';
  results.push({
    id: 'image_provider',
    ok: imgType === 'placeholder' || !!(CFG.providers.image && CFG.providers.image.endpoint),
    detail: imgType === 'placeholder'
      ? 'Placeholder-Generator (offline — kein Token nötig, kein Abbruch möglich)'
      : 'Provider ' + imgType + (CFG.providers.image && CFG.providers.image.endpoint ? '' : ' — KEIN Endpoint gesetzt!')
  });
  json(res, 200, { results, ok: results.every((r) => r.ok) });
});

// thumbnail: native Funktion (Poster pro Format)
route('POST', /^\/api\/factory\/projects\/([\w-]+)\/thumbnail$/, async (req, res, m, url, auth) => {
  if (!auth) return json(res, 401, { error: 'login nötig' });
  const proj = store.loadProject(auth.user, m[1]);
  if (!proj) return json(res, 404, { error: 'Projekt nicht gefunden' });
  const dir = store.projFileDir(auth.user, m[1]);
  fs.writeFileSync(path.join(dir, 'thumb.svg'), gen.makeThumbSVG(proj, CFG));
  proj.thumb = 'thumb.svg';
  logMedia(proj, { type: 'thumb', label: 'Thumbnail generiert', file: 'thumb.svg' });
  store.saveProject(auth.user, proj);
  json(res, 200, { ok: true, thumb: 'thumb.svg', project: proj });
});

// ---------- Studio-Tools: Shorts-Serie · KI-Drehbuch · Cloud-Export · SRT-Übersetzung ----------
route('POST', /^\/api\/factory\/projects\/([\w-]+)\/shorts-series$/, async (req, res, m, url, auth) => {
  if (!auth) return json(res, 401, { error: 'login nötig' });
  const proj = store.loadProject(auth.user, m[1]);
  if (!proj) return json(res, 404, { error: 'Projekt nicht gefunden' });
  const b = await readJSON(req);
  const scenes = proj.scenes || [];
  if (!scenes.length) return json(res, 400, { error: 'Keine Szenen vorhanden.' });
  const per = Math.max(1, Math.min(4, Number(b.per) || 2));
  const count = Math.max(1, Math.min(20, Number(b.count) || 5));
  const made = [];
  for (let s = 0; s < count; s++) {
    const slice = scenes.slice(s * per, s * per + per);
    if (!slice.length) break;
    const np = store.newProject(auth.user, 'Short ' + (s + 1) + ' — ' + String(proj.name || '').slice(0, 40));
    np.format = 'tiktok';
    np.style = JSON.parse(JSON.stringify(proj.style || {}));
    np.camera = JSON.parse(JSON.stringify(proj.camera || {}));
    np.cameraPreset = proj.cameraPreset || '';
    np.vibe = proj.vibe || '';
    np.cast = JSON.parse(JSON.stringify(proj.cast || []));
    np.enhance = proj.enhance;
    np.fade = { in: 0.4, out: 1.2, color: (proj.fade && proj.fade.color) || '#000000' };
    np.lipsync = JSON.parse(JSON.stringify(proj.lipsync || {}));
    np.scenes = JSON.parse(JSON.stringify(slice)).map((sc, i) => {
      sc.id = 's' + (i + 1);
      sc.pics = [];
      sc.picsB = [];
      sc.files = [];
      return sc;
    });
    store.saveProject(auth.user, np);
    made.push({ id: np.id, name: np.name, scenes: np.scenes.length });
  }
  logMedia(proj, { type: 'shorts', label: made.length + ' Shorts-Projekt(e) abgeleitet (Auto-Shorts-Serie)' });
  store.saveProject(auth.user, proj);
  json(res, 200, { ok: true, shorts: made });
});

route('POST', /^\/api\/factory\/projects\/([\w-]+)\/script-writer$/, async (req, res, m, url, auth) => {
  if (!auth) return json(res, 401, { error: 'login nötig' });
  CFG = loadCfg();
  const b = await readJSON(req);
  const topic = String(b.topic || '').slice(0, 200);
  const n = Math.max(3, Math.min(15, Number(b.count) || 6));
  if (!topic) return json(res, 400, { error: 'Thema eingeben.' });
  let text = '';
  let source = 'offline';
  const llm = (CFG.providers && CFG.providers.llm) || {};
  if (llm.endpoint) {
    try {
      const headers = { 'Content-Type': 'application/json' };
      if (llm.token) headers['Authorization'] = 'Bearer ' + llm.token;
      const r = await fetch(llm.endpoint, {
        method: 'POST', headers, signal: AbortSignal.timeout(45000),
        body: JSON.stringify({
          model: llm.model || undefined,
          prompt: 'Schreibe ein Drehbuch für ein kurzes Video zum Thema: ' + topic + '. Genau ' + n + ' Szenen, jede mit den Zeilen: Was: / Wann: / Wo: / Look: / Dauer: (Sekunden 4-12) / Kamera: (Bewegung Winkel Objektiv Licht). Nur das Drehbuch ausgeben.',
          max_tokens: 1200
        })
      });
      const j = await r.json().catch(() => ({}));
      text = j.text || j.response || (j.choices && j.choices[0] && (j.choices[0].text || (j.choices[0].message && j.choices[0].message.content))) || '';
      if (text) source = 'llm';
    } catch (e) { /* Offline-Generator */ }
  }
  if (!text) {
    const times = ['Nacht', 'Morgenlicht', 'Mittag', 'Golden Hour', 'Abend', 'Dämmerung'];
    const places = ['Studio', 'Straße', 'Dachkante', 'Backstage', 'Innenstadt', 'Natur'];
    const moods = ['dunkel, kontrastreich', 'warm, einladend', 'kalt, modern', 'bunt, energetisch', 'ruhig, episch', 'roh, authentisch'];
    const cams = ['push-in low 35mm hard', 'orbit eye-level 35mm golden-hour', 'handheld eye-level 24mm studio', 'dolly low 50mm neon', 'statisch eye-level 85mm softbox', 'pull-out high 35mm golden-hour'];
    const parts = [];
    for (let i = 0; i < n; i++) {
      parts.push([
        'Was: ' + (i === 0 ? 'Hook — ' + topic : (i === n - 1 ? 'Finale & Call-to-Action: ' + topic : 'Kernaspekt ' + i + ': ' + topic)),
        'Wann: ' + times[i % times.length],
        'Wo: ' + places[i % places.length],
        'Look: ' + moods[i % moods.length],
        'Dauer: ' + (i === 0 ? 4 : 8),
        'Kamera: ' + cams[i % cams.length]
      ].join('\n'));
    }
    text = '# Drehbuch: ' + topic + '\n\n' + parts.join('\n\n');
  }
  json(res, 200, { ok: true, text: String(text).trim(), source });
});

route('POST', /^\/api\/factory\/projects\/([\w-]+)\/cloud-export$/, async (req, res, m, url, auth) => {
  if (!auth) return json(res, 401, { error: 'login nötig' });
  CFG = loadCfg();
  const proj = store.loadProject(auth.user, m[1]);
  if (!proj) return json(res, 404, { error: 'Projekt nicht gefunden' });
  const bridge = (CFG.bindings && CFG.bindings.cloud_export) || {};
  if (!bridge.endpoint) return json(res, 400, { error: 'Kein Cloud-Export-Endpoint gebunden (⚙️ → Bindings → cloud_export). Erwartet POST {filename, data(base64)} — z. B. Dropbox-/Drive-Proxy oder n8n-Webhook.' });
  const exportDir = path.join(store.projFileDir(auth.user, proj.id), 'export');
  const mp4 = fs.existsSync(exportDir) ? fs.readdirSync(exportDir).find((f) => f.endsWith('_video.mp4')) : null;
  if (!mp4) return json(res, 400, { error: 'Keine MP4 vorhanden — zuerst „Als MP4 rendern".' });
  try {
    const buf = fs.readFileSync(path.join(exportDir, mp4));
    const headers = { 'Content-Type': 'application/json' };
    if (bridge.token) headers['Authorization'] = 'Bearer ' + bridge.token;
    const r = await fetch(bridge.endpoint, {
      method: 'POST', headers, signal: AbortSignal.timeout(120000),
      body: JSON.stringify({ action: 'upload', filename: mp4, project: proj.name, data: buf.toString('base64') })
    });
    if (!r.ok) return json(res, 402, { error: 'Cloud-Export: HTTP ' + r.status });
    logMedia(proj, { type: 'cloud-export', label: 'MP4 in die Cloud exportiert (' + mp4 + ')' });
    store.saveProject(auth.user, proj);
    json(res, 200, { ok: true, file: mp4 });
  } catch (e) {
    json(res, 400, { error: 'Cloud-Export fehlgeschlagen: ' + e.message });
  }
});

route('POST', /^\/api\/factory\/projects\/([\w-]+)\/translate-srt$/, async (req, res, m, url, auth) => {
  if (!auth) return json(res, 401, { error: 'login nötig' });
  CFG = loadCfg();
  const proj = store.loadProject(auth.user, m[1]);
  if (!proj) return json(res, 404, { error: 'Projekt nicht gefunden' });
  const b = await readJSON(req);
  const lang = String(b.lang || 'en').slice(0, 12);
  const srtPath = path.join(store.projFileDir(auth.user, proj.id), 'export', 'captions.srt');
  if (!fs.existsSync(srtPath) || !fs.statSync(srtPath).size) return json(res, 400, { error: 'Keine captions.srt vorhanden — Szenen-Texte füllen und rendern.' });
  const tr = (CFG.providers && (CFG.providers.translate || CFG.providers.llm)) || {};
  if (!tr.endpoint) return json(res, 400, { error: 'Kein Übersetzungs-Endpoint gebunden (⚙️ → Provider → KI-Text/LLM).' });
  try {
    const srt = fs.readFileSync(srtPath, 'utf8');
    const headers = { 'Content-Type': 'application/json' };
    if (tr.token) headers['Authorization'] = 'Bearer ' + tr.token;
    const r = await fetch(tr.endpoint, {
      method: 'POST', headers, signal: AbortSignal.timeout(60000),
      body: JSON.stringify({
        model: tr.model || undefined,
        prompt: 'Übersetze diese SRT-Untertitel nach ' + lang + '. Format exakt beibehalten (Nummern, Zeiten). Nur die übersetzte SRT ausgeben:\n\n' + srt.slice(0, 12000),
        max_tokens: 3000
      })
    });
    const j = await r.json().catch(() => ({}));
    let out = j.text || j.response || (j.choices && j.choices[0] && (j.choices[0].text || (j.choices[0].message && j.choices[0].message.content))) || '';
    out = String(out).replace(/```srt|```/g, '').trim();
    if (!out) return json(res, 402, { error: 'Übersetzung lieferte keinen Text.' });
    const outName = 'export/captions_' + lang + '.srt';
    fs.writeFileSync(path.join(store.projFileDir(auth.user, proj.id), outName), out, 'utf8');
    logMedia(proj, { type: 'translate', label: 'Untertitel übersetzt → ' + outName, file: outName });
    store.saveProject(auth.user, proj);
    json(res, 200, { ok: true, file: outName });
  } catch (e) {
    json(res, 400, { error: 'Übersetzung fehlgeschlagen: ' + e.message });
  }
});

// ---------- Studio-Tools 2.0: Atomisierung · Dub · Thumb-A/B · Brand-Render · Stock · Serie · Analytics · Import ----------
async function llmText(prompt, maxTokens) {
  const llm = (CFG.providers && (CFG.providers.translate || CFG.providers.llm)) || {};
  if (!llm.endpoint) return '';
  const headers = { 'Content-Type': 'application/json' };
  if (llm.token) headers['Authorization'] = 'Bearer ' + llm.token;
  const r = await fetch(llm.endpoint, {
    method: 'POST', headers, signal: AbortSignal.timeout(60000),
    body: JSON.stringify({ model: llm.model || undefined, prompt, max_tokens: maxTokens || 1500 })
  });
  const j = await r.json().catch(() => ({}));
  return String(j.text || j.response || (j.choices && j.choices[0] && (j.choices[0].text || (j.choices[0].message && j.choices[0].message.content))) || '').trim();
}

// 🧩 Content-Atomisierung: ein Projekt → Titel, Description, Hashtags, Blog, Thread, Newsletter
route('POST', /^\/api\/factory\/projects\/([\w-]+)\/atomize$/, async (req, res, m, url, auth) => {
  if (!auth) return json(res, 401, { error: 'login nötig' });
  CFG = loadCfg();
  const proj = store.loadProject(auth.user, m[1]);
  if (!proj) return json(res, 404, { error: 'Projekt nicht gefunden' });
  const topic = proj.name || 'Projekt';
  const story = String(proj.drehbuch || (proj.scenes || []).map((s) => s.what).filter(Boolean).join(' · ')).slice(0, 3000);
  let atom = null;
  const raw = await llmText('Erstelle Social-Media-Assets zum Video-Thema "' + topic + '". Grundlage: ' + (story || 'kein Drehbuch') + '. Antworte NUR als JSON: {"titles":["5 Varianten"],"description":"2-3 Sätze","hashtags":["8 Stück mit #"],"blog":"3 Absätze","thread":["4 kurze X-Posts"],"newsletter":"Absatz mit Betreffzeile"}.', 1800).catch(() => '');
  if (raw) {
    try {
      const j = JSON.parse(raw.replace(/^```json|```$/g, '').trim());
      if (j && (j.titles || j.description)) atom = j;
    } catch (e) { /* Offline-Fallback */ }
  }
  if (!atom) {
    atom = {
      titles: [topic + ' — so wird\'s gemacht', 'Behind the Scenes: ' + topic, topic + ' in 60 Sekunden', 'Warum ' + topic + ' gerade jetzt zählt', topic + ' | Creator Case Study'],
      description: 'Ein Video aus der CREEDSTREETSTUDIO47 Content Creation Factory: ' + topic + '. Mehr davon — volle Serie im Kanal.',
      hashtags: ['#' + topic.replace(/[^\w]/g, '').slice(0, 20), '#creator', '#contentcreation', '#video', '#shorts', '#behindthescenes', '#storytelling', '#creedstreetstudio47'],
      blog: '## ' + topic + '\n\nIn diesem Video nehmen wir uns ' + topic + ' vor — visuell verdichtet, klar erzählt.\n\nEntstanden in der AURA Content Creation Factory: Szenen, Bilder, Voice und Schnitt aus einem Workflow.\n\nDer vollständige Clip steht im Kanal — Feedback willkommen.',
      thread: [topic + ' — der Clip ist live. 🧵', 'Szenen, Bilder, Voice: alles aus einem Factory-Workflow — kein Tool-Chaos.', 'Was würdest du als Nächstes drehen?', 'Mehr Cases & Factory-Insights: CREEDSTREETSTUDIO47'],
      newsletter: 'Betreff: ' + topic + ' — neues Video & wie es entstanden ist\n\nHallo!\n\nUnser neues Video zum Thema ' + topic + ' ist online. Entstanden ist es komplett in der Content Creation Factory — von der Szene bis zum Export.\n\nViel Freude damit!\n'
    };
  }
  proj.atom = atom;
  logMedia(proj, { type: 'atomize', label: 'Content-Assets erzeugt (Titel, Description, Hashtags, Blog, Thread, Newsletter)' });
  store.saveProject(auth.user, proj);
  json(res, 200, { ok: true, atom, source: raw ? 'llm' : 'offline' });
});

// 🌍 Multi-Language-Dub: Szenen-Texte übersetzen + Voice-Endpoint spricht die Spur ein
route('POST', /^\/api\/factory\/projects\/([\w-]+)\/dub$/, async (req, res, m, url, auth) => {
  if (!auth) return json(res, 401, { error: 'login nötig' });
  CFG = loadCfg();
  const proj = store.loadProject(auth.user, m[1]);
  if (!proj) return json(res, 404, { error: 'Projekt nicht gefunden' });
  const b = await readJSON(req);
  const lang = String(b.lang || 'en').slice(0, 12);
  const voiceCfg = (CFG.providers && CFG.providers.voice) || {};
  if (!voiceCfg.endpoint) return json(res, 400, { error: 'Kein Voice-Endpoint gebunden (⚙️ → Provider → Voice). Ohne TTS-Endpoint kann kein Dub erzeugt werden.' });
  const texts = (proj.scenes || []).map((s) => (s.lipsync && s.lipsync.text) || s.what || '').filter(Boolean);
  if (!texts.length) return json(res, 400, { error: 'Keine Szenen-Texte vorhanden (Lipsync-Texte / Was:) — zuerst Drehbuch/Texte füllen.' });
  const joined = texts.join('\n');
  let spoken = joined;
  const tr = (CFG.providers && (CFG.providers.translate || CFG.providers.llm)) || {};
  if (tr.endpoint) {
    const out = await llmText('Übersetze diese Erzähltexte nach ' + lang + '. Nur die Übersetzung ausgeben, Zeilenstruktur beibehalten:\n\n' + joined.slice(0, 4000), 1500).catch(() => '');
    if (out) spoken = out;
  }
  try {
    const headers = { 'Content-Type': 'application/json' };
    if (voiceCfg.token) headers['Authorization'] = 'Bearer ' + voiceCfg.token;
    const r = await fetch(voiceCfg.endpoint, {
      method: 'POST', headers, signal: AbortSignal.timeout(180000),
      body: JSON.stringify({ text: spoken.slice(0, 5000), voice: (proj.lipsync && proj.lipsync.voice) || voiceCfg.voice || 'default', language: lang })
    });
    if (!r.ok) return json(res, 402, { error: 'Voice-Endpoint meldet HTTP ' + r.status });
    const ct = r.headers.get('content-type') || '';
    if (!(ct.startsWith('audio/') || ct === 'application/octet-stream')) return json(res, 402, { error: 'Voice-Endpoint liefert kein Audio (Content-Type: ' + ct + ')' });
    const dir = store.projFileDir(auth.user, proj.id);
    const outRel = 'export/voice_' + lang + '.mp3';
    fs.mkdirSync(path.join(dir, 'export'), { recursive: true });
    fs.writeFileSync(path.join(dir, outRel), Buffer.from(await r.arrayBuffer()));
    proj.audio = proj.audio || {};
    proj.audio.dubs = Object.assign({}, proj.audio.dubs, { [lang]: outRel });
    logMedia(proj, { type: 'dub', label: 'Sprachfassung (' + lang + ') eingesprochen', file: outRel });
    store.saveProject(auth.user, proj);
    json(res, 200, { ok: true, file: outRel, lang });
  } catch (e) {
    json(res, 400, { error: 'Dub fehlgeschlagen: ' + e.message });
  }
});

// 🖼 Thumbnail A/B: drei Varianten (Layout-Stil, Brand-Kit-Farben)
route('POST', /^\/api\/factory\/projects\/([\w-]+)\/thumb-ab$/, async (req, res, m, url, auth) => {
  if (!auth) return json(res, 401, { error: 'login nötig' });
  CFG = loadCfg();
  const proj = store.loadProject(auth.user, m[1]);
  if (!proj) return json(res, 404, { error: 'Projekt nicht gefunden' });
  const dir = store.projFileDir(auth.user, proj.id);
  const exportDir = path.join(dir, 'export');
  fs.mkdirSync(exportDir, { recursive: true });
  const conv = renderMod.resolveConverter(CFG);
  const w = 1280;
  const files = [];
  for (const v of [0, 1, 2]) {
    const name = ['thumb_a', 'thumb_b', 'thumb_c'][v];
    const svg = path.join(exportDir, name + '.svg');
    const png = path.join(exportDir, name + '.png');
    fs.writeFileSync(svg, gen.makeThumbSVG(proj, CFG, v));
    await renderMod.convertOne(conv, svg, png, w);
    files.push('export/' + name + '.png');
  }
  logMedia(proj, { type: 'thumbs', label: '3 Thumbnail-Varianten erzeugt (A/B/C)', count: 3 });
  store.saveProject(auth.user, proj);
  json(res, 200, { ok: true, files });
});

// 🎬 Brand-Render: Intro/Outro-Karten + Logo-Wasserzeichen aus dem Brand-Kit
route('POST', /^\/api\/factory\/projects\/([\w-]+)\/brand-render$/, async (req, res, m, url, auth) => {
  if (!auth) return json(res, 401, { error: 'login nötig' });
  CFG = loadCfg();
  const proj = store.loadProject(auth.user, m[1]);
  if (!proj) return json(res, 404, { error: 'Projekt nicht gefunden' });
  const dir = store.projFileDir(auth.user, proj.id);
  const r = await renderMod.renderVideo(proj, CFG, auth.user, dir, null, { branding: true, logo: true, outSuffix: 'branded', burn: !!(proj.schnitt && proj.schnitt.capBurn) });
  if (r.status !== 'done') return json(res, 400, { error: r.error || 'Brand-Render fehlgeschlagen' });
  logMedia(proj, { type: 'render', label: 'Brand-Video gerendert (Intro/Outro + Logo)', file: r.file });
  store.saveProject(auth.user, proj);
  json(res, 200, { ok: true, file: r.file, total: r.total });
});

// 🎞 Stock-B-Roll: Pexels/Pixabay Suche (⚙️ → Bindings → stock)
route('POST', /^\/api\/factory\/projects\/([\w-]+)\/stock-search$/, async (req, res, m, url, auth) => {
  if (!auth) return json(res, 401, { error: 'login nötig' });
  CFG = loadCfg();
  const b = await readJSON(req);
  const q = String(b.query || '').slice(0, 120);
  const n = Math.max(1, Math.min(12, Number(b.count) || 6));
  const stock = (CFG.bindings && CFG.bindings.stock) || {};
  if (!stock.token) return json(res, 400, { error: 'Kein Stock-Token gebunden (⚙️ → Bindings → stock, Pexels- oder Pixabay-Key).' });
  if (!q) return json(res, 400, { error: 'Suchbegriff eingeben.' });
  try {
    let items = [];
    if (stock.provider === 'pixabay') {
      const r = await fetch('https://pixabay.com/api/videos/?key=' + encodeURIComponent(stock.token) + '&q=' + encodeURIComponent(q) + '&per_page=' + n, { signal: AbortSignal.timeout(30000) });
      const j = await r.json().catch(() => ({}));
      items = (j.hits || []).map((h) => ({
        poster: (h.videos && h.videos.tiny && h.videos.tiny.thumbnail) || h.userImageURL || '',
        url: (h.videos && h.videos.medium && h.videos.medium.url) || (h.videos && h.videos.large && h.videos.large.url) || '',
        duration: h.duration, source: 'pixabay'
      }));
    } else {
      const r = await fetch('https://api.pexels.com/videos/search?query=' + encodeURIComponent(q) + '&per_page=' + n, {
        headers: { 'Authorization': stock.token }, signal: AbortSignal.timeout(30000)
      });
      const j = await r.json().catch(() => ({}));
      items = (j.videos || []).map((v) => {
        const files = (v.video_files || []).slice().sort((a, b2) => Math.abs((a.width || 0) - 1280) - Math.abs((b2.width || 0) - 1280));
        return { poster: v.image || '', url: (files[0] && files[0].link) || '', duration: v.duration, source: 'pexels' };
      }).filter((x) => x.url);
    }
    json(res, 200, { ok: true, items });
  } catch (e) {
    json(res, 400, { error: 'Stock-Suche fehlgeschlagen: ' + e.message + ' — Token/Netz prüfen (auf dem eigenen Rechner erreichbar).' });
  }
});

route('POST', /^\/api\/factory\/projects\/([\w-]+)\/stock-add$/, async (req, res, m, url, auth) => {
  if (!auth) return json(res, 401, { error: 'login nötig' });
  const proj = store.loadProject(auth.user, m[1]);
  if (!proj) return json(res, 404, { error: 'Projekt nicht gefunden' });
  const b = await readJSON(req);
  const dir = store.projFileDir(auth.user, proj.id);
  try {
    const target = resolveCloudUrl(b.url);
    const r = await fetch(target, { signal: AbortSignal.timeout(90000) });
    if (!r.ok) throw new Error('HTTP ' + r.status);
    const buf = Buffer.from(await r.arrayBuffer());
    const name = String(b.name || 'stock_' + Date.now()).replace(/[^\w.\- ]/g, '_').slice(0, 100);
    const fname = Date.now().toString(36) + '_' + name;
    fs.mkdirSync(path.join(dir, 'refs'), { recursive: true });
    fs.writeFileSync(path.join(dir, 'refs', fname), buf);
    const entry = { name, file: 'refs/' + fname, kind: media.kindOf(name), size: buf.length, uploaded: Date.now(), sourceUrl: String(b.url || '').slice(0, 300) };
    proj.uploads = proj.uploads || { kulisse: [], refs: [], audio: [] };
    proj.uploads.refs = proj.uploads.refs || [];
    proj.uploads.refs.push(entry);
    logMedia(proj, { type: 'stock', label: 'Stock-B-Roll importiert: ' + name, file: entry.file });
    store.saveProject(auth.user, proj);
    json(res, 200, { ok: true, entry, project: proj });
  } catch (e) {
    json(res, 400, { error: 'Download fehlgeschlagen: ' + e.message });
  }
});

// 📅 Serien-Planung: wiederkehrende Postings in den Kalender
route('POST', /^\/api\/factory\/projects\/([\w-]+)\/series-plan$/, async (req, res, m, url, auth) => {
  if (!auth) return json(res, 401, { error: 'login nötig' });
  const proj = store.loadProject(auth.user, m[1]);
  if (!proj) return json(res, 404, { error: 'Projekt nicht gefunden' });
  const b = await readJSON(req);
  const start = new Date(b.start || Date.now());
  if (isNaN(start.getTime())) return json(res, 400, { error: 'Ungültiges Startdatum' });
  const count = Math.max(1, Math.min(60, Number(b.count) || 7));
  const every = Math.max(1, Math.min(30, Number(b.everyDays) || 1));
  const platform = String(b.platform || 'instagram');
  const note = String(b.note || proj.name || '').slice(0, 120);
  proj.schedule = proj.schedule || [];
  for (let i = 0; i < count; i++) {
    const at = new Date(start.getTime() + i * every * 86400000);
    proj.schedule.push({ platform, at: at.toISOString().slice(0, 16), note, status: 'geplant', series: true });
  }
  logMedia(proj, { type: 'plan', label: 'Serie eingeplant: ' + count + '× ' + platform + ' (alle ' + every + ' Tag(e))' });
  store.saveProject(auth.user, proj);
  json(res, 200, { ok: true, added: count, project: proj });
});

// 📈 Analytics: manuelle Views/Likes → Insights-Empfehlungen
route('POST', /^\/api\/factory\/projects\/([\w-]+)\/analytics$/, async (req, res, m, url, auth) => {
  if (!auth) return json(res, 401, { error: 'login nötig' });
  const proj = store.loadProject(auth.user, m[1]);
  if (!proj) return json(res, 404, { error: 'Projekt nicht gefunden' });
  const b = await readJSON(req);
  const entries = (Array.isArray(b.entries) ? b.entries : [b]).map((e) => ({
    platform: String(e.platform || 'sonstige').slice(0, 30),
    at: String(e.at || new Date().toISOString().slice(0, 10)).slice(0, 16),
    views: Math.max(0, Number(e.views) || 0),
    likes: Math.max(0, Number(e.likes) || 0),
    ab: e.ab ? String(e.ab).slice(0, 1) : '',
  })).slice(0, 100);
  proj.analytics = (proj.analytics || []).concat(entries).slice(-500);
  logMedia(proj, { type: 'analytics', label: entries.length + ' Analytics-Eintrag/Entries gespeichert' });
  store.saveProject(auth.user, proj);
  json(res, 200, { ok: true, count: proj.analytics.length, analytics: proj.analytics });
});

// 💾 Projekt-Import: AURA-Backup-ZIP → neues Projekt (Portabilität)
route('POST', /^\/api\/factory\/projects\/import$/, async (req, res, m, url, auth) => {
  if (!auth) return json(res, 401, { error: 'login nötig' });
  const buf = await readBody(req, 220 * 1024 * 1024);
  if (!buf.length) return json(res, 400, { error: 'Keine ZIP-Daten erhalten — AURA-Backup (.zip) senden.' });
  let entries;
  try { entries = zipMod.unzip(buf); } catch (e) { return json(res, 400, { error: 'ZIP unlesbar: ' + e.message }); }
  const pjEntry = entries.find((e) => e.name === 'project.json');
  if (!pjEntry) return json(res, 400, { error: 'Keine project.json im ZIP — das ist kein AURA-Projekt-Backup.' });
  let proj;
  try { proj = JSON.parse(pjEntry.data.toString('utf8')); } catch (e) { return json(res, 400, { error: 'project.json defekt' }); }
  if (!proj || typeof proj !== 'object') return json(res, 400, { error: 'project.json defekt' });
  const existing = store.loadProject(auth.user, proj.id);
  if (existing) {
    proj.id = 'p' + Date.now().toString(36) + crypto.randomBytes(3).toString('hex');
    proj.name = String(proj.name || 'Import') + ' (Import)';
  }
  proj.imported = Date.now();
  const dir = store.projFileDir(auth.user, proj.id);
  for (const e of entries) {
    if (e.name === 'project.json') continue;
    if (e.name.includes('..') || e.name.startsWith('/') || e.name.includes('\\')) continue;
    const full = path.join(dir, e.name);
    fs.mkdirSync(path.dirname(full), { recursive: true });
    fs.writeFileSync(full, e.data);
  }
  logMedia(proj, { type: 'import', label: 'Projekt-Backup importiert (' + entries.length + ' Dateien)' });
  store.saveProject(auth.user, proj);
  json(res, 200, { ok: true, id: proj.id, name: proj.name });
});

// 💬 Team-Rollen: admin / editor / viewer
route('POST', /^\/api\/factory\/team\/role$/, async (req, res, m, url, auth) => {
  if (!auth) return json(res, 401, { error: 'login nötig' });
  const b = await readJSON(req);
  const r = store.setTeamRole(auth.user, String(b.user || ''), String(b.role || 'editor'));
  if (r.error) return json(res, 400, { error: r.error });
  json(res, 200, { ok: true, team: r.team });
});

// ---------- Next Level 3.0: Schnitt-Assistent · Stems · Global · SEO · A/B · Trends · Queue · Assets · Sheet · Tokens · Credits ----------
async function notifyHook(event, payload) {
  const n = (CFG.bindings && CFG.bindings.notify) || {};
  if (!n.endpoint) return;
  try {
    const headers = { 'Content-Type': 'application/json' };
    if (n.token) headers['Authorization'] = 'Bearer ' + n.token;
    await fetch(n.endpoint, { method: 'POST', headers, signal: AbortSignal.timeout(15000), body: JSON.stringify(Object.assign({ event }, payload)) });
  } catch (e) { /* nie abbrechen */ }
}

// ✂️ KI-Schnitt-Assistent: Transkript + Pacing → konkrete Verbesserungsvorschläge
route('POST', /^\/api\/factory\/projects\/([\w-]+)\/edit-suggest$/, async (req, res, m, url, auth) => {
  if (!auth) return json(res, 401, { error: 'login nötig' });
  CFG = loadCfg();
  const proj = store.loadProject(auth.user, m[1]);
  if (!proj) return json(res, 404, { error: 'Projekt nicht gefunden' });
  const scenes = proj.scenes || [];
  if (!scenes.length) return json(res, 400, { error: 'Keine Szenen vorhanden' });
  const sugg = [];
  scenes.forEach((sc, i) => {
    const words = String((sc.lipsync && sc.lipsync.text) || sc.what || '').split(/\s+/).filter(Boolean).length;
    const dur = sc.duration || 0;
    const hasVisual = (sc.pics && sc.pics.length) || sc.vid;
    if (i === 0 && dur > 5) sugg.push({ scene: sc.id, nr: i + 1, kind: 'Hook', text: 'Der Hook ist ' + dur + ' s lang — kurze Hooks (3–4 s) halten die Zuschauer. Auf 4 s kürzen.', newDuration: 4 });
    if (words > 14 && dur < 8) sugg.push({ scene: sc.id, nr: i + 1, kind: 'längern', text: words + ' Wörter in nur ' + dur + ' s — hektisch. Auf ~' + Math.min(15, Math.round(words * 0.55)) + ' s strecken.', newDuration: Math.min(15, Math.round(words * 0.55)) });
    if (words > 0 && words < 4 && dur > 6) sugg.push({ scene: sc.id, nr: i + 1, kind: 'kürzen', text: 'Kaum Inhalt (' + words + ' Wörter) bei ' + dur + ' s — auf 4 s straffen.', newDuration: 4 });
    if (!hasVisual) sugg.push({ scene: sc.id, nr: i + 1, kind: 'B-Roll', text: 'Keine Bilder/Clips in dieser Szene — GENERATE PICS ausführen oder B-Roll (🎞 Stock) ergänzen.' });
    if (!words) sugg.push({ scene: sc.id, nr: i + 1, kind: 'Inhalt', text: 'Weder Sprechtext noch Was: — Szeneninhalt fehlt komplett.' });
  });
  const total = scenes.reduce((a, s) => a + (s.duration || 0), 0);
  if (total > 90 && (proj.format || '').indexOf('tiktok') === 0) sugg.push({ scene: null, nr: 0, kind: 'Format', text: 'Gesamtlänge ' + Math.round(total) + ' s — für Shorts/TikTok besser in 30–60 s packen (Auto-Shorts-Serie in den Studio-Tools).' });
  // LLM-Feinschliff (optional)
  let source = 'offline';
  const llm = (CFG.providers && CFG.providers.llm) || {};
  if (llm.endpoint) {
    try {
      const outline = scenes.map((sc, i) => (i + 1) + '. ' + (sc.what || '') + ' | ' + ((sc.lipsync && sc.lipsync.text) || '') + ' | ' + (sc.duration || 0) + 's').join('\n');
      const raw = await llmText('Du bist Video-Editor. Analysiere dieses Storyboard und gib NUR JSON als {"suggestions":[{"nr":1,"kind":"kürzen|längern|Hook|B-Roll|Reihenfolge","text":"...","newDuration":5}]} (max 8 Vorschläge):\n' + outline.slice(0, 3000), 1200);
      const j = JSON.parse(raw.replace(/^```json|```$/g, '').trim());
      if (j && Array.isArray(j.suggestions) && j.suggestions.length) {
        j.suggestions.slice(0, 8).forEach((s) => {
          const sc = scenes[Math.max(0, (Number(s.nr) || 1) - 1)];
          sugg.push({ scene: sc ? sc.id : null, nr: Number(s.nr) || 0, kind: String(s.kind || 'Tipp').slice(0, 20), text: String(s.text || '').slice(0, 240), newDuration: Number(s.newDuration) || undefined });
        });
        source = 'llm';
      }
    } catch (e) { /* Offline-Vorschläge bleiben */ }
  }
  json(res, 200, { ok: true, suggestions: sugg, source, total });
});

// 🎛 Stem-Export: Voice / Musik / SFX als einzelne WAV-Spuren
route('POST', /^\/api\/factory\/projects\/([\w-]+)\/stem-export$/, async (req, res, m, url, auth) => {
  if (!auth) return json(res, 401, { error: 'login nötig' });
  CFG = loadCfg();
  const proj = store.loadProject(auth.user, m[1]);
  if (!proj) return json(res, 404, { error: 'Projekt nicht gefunden' });
  const dir = store.projFileDir(auth.user, proj.id);
  let plan;
  try { plan = renderMod.buildPlan(proj, CFG, auth.user, dir, {}); } catch (e) { return json(res, 400, { error: e.message }); }
  const bin = renderMod.ffmpegBin(CFG);
  const exportDir = path.join(dir, 'export');
  const files = [];
  const stem = (input, outName) => new Promise((resolve) => {
    const outFile = path.join(exportDir, outName);
    const p = spawn(bin, ['-i', input, '-t', plan.total.toFixed(3), '-ar', '48000', '-ac', '2', '-c:a', 'pcm_s16le', '-y', outFile], { windowsHide: true });
    p.on('error', () => resolve(false));
    p.on('close', (code) => resolve(code === 0));
  });
  const audioFile = proj.audio && proj.audio.file ? path.join(dir, proj.audio.file) : '';
  if (audioFile && fs.existsSync(audioFile) && await stem(audioFile, 'stem_voice.wav')) files.push('export/stem_voice.wav');
  const musicFile = proj.music && proj.music.file ? path.join(dir, proj.music.file) : '';
  if (musicFile && fs.existsSync(musicFile) && await stem(musicFile, 'stem_music.wav')) files.push('export/stem_music.wav');
  const sfxCfg = proj.sfx || {};
  if (sfxCfg.enabled) {
    const sfxFile = renderMod.ensureSfxTrackSync(bin, exportDir, sfxCfg.type || 'whoosh', plan.sfxOffsets || [], plan.total);
    if (sfxFile) {
      fs.copyFileSync(sfxFile, path.join(exportDir, 'stem_sfx.wav'));
      files.push('export/stem_sfx.wav');
    }
  }
  if (!files.length) return json(res, 400, { error: 'Keine Spuren vorhanden — Voice/Musik hochladen oder SFX aktivieren.' });
  logMedia(proj, { type: 'stems', label: files.length + ' Einzelspuren exportiert (WAV)', count: files.length });
  store.saveProject(auth.user, proj);
  json(res, 200, { ok: true, files });
});

// 🌍 Global-Paket: alle Sprachen auf einmal (SRT + Dub + Meta)
route('POST', /^\/api\/factory\/projects\/([\w-]+)\/global-pack$/, async (req, res, m, url, auth) => {
  if (!auth) return json(res, 401, { error: 'login nötig' });
  CFG = loadCfg();
  const proj = store.loadProject(auth.user, m[1]);
  if (!proj) return json(res, 404, { error: 'Projekt nicht gefunden' });
  const b = await readJSON(req);
  const langs = (Array.isArray(b.langs) ? b.langs : ['en']).map((l) => String(l).slice(0, 12)).slice(0, 8);
  const dir = store.projFileDir(auth.user, proj.id);
  const voiceCfg = (CFG.providers && CFG.providers.voice) || {};
  const tr = (CFG.providers && (CFG.providers.translate || CFG.providers.llm)) || {};
  const srtPath = path.join(dir, 'export', 'captions.srt');
  const srt = fs.existsSync(srtPath) ? fs.readFileSync(srtPath, 'utf8') : '';
  const texts = (proj.scenes || []).map((s) => (s.lipsync && s.lipsync.text) || s.what || '').filter(Boolean).join('\n');
  const results = [];
  proj.globals = proj.globals || {};
  for (const lang of langs) {
    const r = { lang, srt: null, voice: null, meta: null, error: null };
    try {
      if (srt && tr.endpoint) {
        const out = await llmText('Übersetze diese SRT-Untertitel nach ' + lang + '. Format exakt beibehalten. Nur die SRT ausgeben:\n\n' + srt.slice(0, 10000), 3000);
        if (out) {
          r.srt = 'export/captions_' + lang + '.srt';
          fs.writeFileSync(path.join(dir, r.srt), out.replace(/```srt|```/g, '').trim(), 'utf8');
        }
      }
      if (texts && voiceCfg.endpoint) {
        let spoken = texts;
        if (tr.endpoint) {
          const t = await llmText('Übersetze diese Erzähltexte nach ' + lang + '. Nur die Übersetzung:\n\n' + texts.slice(0, 3500), 1400).catch(() => '');
          if (t) spoken = t;
        }
        const headers = { 'Content-Type': 'application/json' };
        if (voiceCfg.token) headers['Authorization'] = 'Bearer ' + voiceCfg.token;
        const vr = await fetch(voiceCfg.endpoint, {
          method: 'POST', headers, signal: AbortSignal.timeout(180000),
          body: JSON.stringify({ text: spoken.slice(0, 5000), voice: (proj.lipsync && proj.lipsync.voice) || voiceCfg.voice || 'default', language: lang })
        });
        const ct = vr.headers.get('content-type') || '';
        if (vr.ok && (ct.startsWith('audio/') || ct === 'application/octet-stream')) {
          fs.mkdirSync(path.join(dir, 'export'), { recursive: true });
          r.voice = 'export/voice_' + lang + '.mp3';
          fs.writeFileSync(path.join(dir, r.voice), Buffer.from(await vr.arrayBuffer()));
        }
      }
      if (tr.endpoint) {
        const meta = await llmText('Erstelle für ' + lang + ': 3 Titel-Varianten und 5 Hashtags zum Thema "' + (proj.name || '') + '". NUR JSON: {"titles":[],"hashtags":[]}', 600).catch(() => '');
        if (meta) {
          try { r.meta = JSON.parse(meta.replace(/^```json|```$/g, '').trim()); } catch (e) { /* egal */ }
        }
      }
      if (!r.srt && !r.voice && !r.meta) r.error = 'Keine Endpoints gebunden (⚙️ → Übersetzungs-KI + Voice) — nichts zu tun.';
    } catch (e) {
      r.error = e.message;
    }
    proj.globals[lang] = r;
    results.push(r);
  }
  logMedia(proj, { type: 'global', label: 'Global-Paket: ' + langs.length + ' Sprache(n) verarbeitet', count: langs.length });
  store.saveProject(auth.user, proj);
  json(res, 200, { ok: true, results });
});

// 🏷 Plattform-SEO-Paket: Titel, Description (mit Kapiteln), Tags, Pinned Comment
route('POST', /^\/api\/factory\/projects\/([\w-]+)\/seo-pack$/, async (req, res, m, url, auth) => {
  if (!auth) return json(res, 401, { error: 'login nötig' });
  CFG = loadCfg();
  const proj = store.loadProject(auth.user, m[1]);
  if (!proj) return json(res, 404, { error: 'Projekt nicht gefunden' });
  const b = await readJSON(req);
  const platform = String(b.platform || 'youtube').slice(0, 20);
  // Kapitel aus Szenen (Startzeiten)
  let t = 0;
  const chapters = (proj.scenes || []).map((sc, i) => {
    const mm = Math.floor(t / 60), ss = Math.round(t % 60);
    t += sc.duration || 0;
    return (mm + ':' + String(ss).padStart(2, '0')) + ' ' + (sc.what || ('Szene ' + (i + 1)));
  });
  let seo = null;
  const raw = await llmText('Erstelle ein ' + platform + '-SEO-Paket zum Video "' + (proj.name || '') + '". Kapitel: ' + chapters.join(' | ') + '. NUR JSON: {"title":"","description":"","tags":["..."],"pinned":""}', 1000).catch(() => '');
  if (raw) {
    try { seo = JSON.parse(raw.replace(/^```json|```$/g, '').trim()); } catch (e) { /* Offline */ }
  }
  if (!seo) {
    const title = String(proj.name || 'Neues Video');
    const hashtags = ['#' + title.replace(/[^\w]/g, '').slice(0, 20), '#creator', '#creedstreetstudio47'].filter(Boolean);
    seo = {
      title: title + (platform === 'youtube' ? ' | Offizielles Video' : ''),
      description: title + '\n\n' + (chapters.length ? 'Kapitel:\n' + chapters.join('\n') + '\n\n' : '') + 'Erstellt in der CREEDSTREETSTUDIO47 Content Creation Factory.',
      tags: platform === 'youtube' ? ['content creation', 'video production', title.toLowerCase().slice(0, 30)] : hashtags,
      pinned: 'Mehr dazu: ' + title + ' — Feedback in die Kommentare! 💬',
    };
  }
  proj.seo = proj.seo || {};
  proj.seo[platform] = seo;
  logMedia(proj, { type: 'seo', label: 'SEO-Paket erstellt (' + platform + ')' });
  store.saveProject(auth.user, proj);
  json(res, 200, { ok: true, seo, platform });
});

// 🧪 A/B-Posting-Experiment: zwei Varianten planen, Analytics krönt den Sieger
route('POST', /^\/api\/factory\/projects\/([\w-]+)\/ab-experiment$/, async (req, res, m, url, auth) => {
  if (!auth) return json(res, 401, { error: 'login nötig' });
  const proj = store.loadProject(auth.user, m[1]);
  if (!proj) return json(res, 404, { error: 'Projekt nicht gefunden' });
  const b = await readJSON(req);
  const platform = String(b.platform || 'instagram').slice(0, 20);
  const at = String(b.at || new Date().toISOString().slice(0, 16));
  const exp = {
    id: 'ab' + Date.now().toString(36),
    platform, at,
    noteA: String(b.noteA || 'Variante A').slice(0, 120),
    noteB: String(b.noteB || 'Variante B').slice(0, 120),
    created: Date.now(),
  };
  proj.schedule = proj.schedule || [];
  proj.schedule.push({ platform, at, note: exp.noteA, status: 'geplant', ab: 'A', exp: exp.id });
  proj.schedule.push({ platform, at, note: exp.noteB, status: 'geplant', ab: 'B', exp: exp.id });
  proj.experiments = proj.experiments || [];
  proj.experiments.push(exp);
  logMedia(proj, { type: 'ab', label: 'A/B-Experiment geplant (' + platform + ')' });
  store.saveProject(auth.user, proj);
  json(res, 200, { ok: true, experiment: exp, project: proj });
});

// 📈 Trend-Hooks: Trend-Thema → Hook-Vorschläge (manuell eingespeist, regelkonform)
route('POST', /^\/api\/factory\/projects\/([\w-]+)\/trend-hooks$/, async (req, res, m, url, auth) => {
  if (!auth) return json(res, 401, { error: 'login nötig' });
  CFG = loadCfg();
  const b = await readJSON(req);
  const trend = String(b.trend || '').slice(0, 160);
  if (!trend) return json(res, 400, { error: 'Trend-Thema eingeben.' });
  let out = null;
  const raw = await llmText('Erstelle 5 kurze Video-Hooks und 3 Story-Winkel zum Trend-Thema "' + trend + '". NUR JSON: {"hooks":["..."],"angles":["..."]}', 700).catch(() => '');
  if (raw) {
    try { out = JSON.parse(raw.replace(/^```json|```$/g, '').trim()); } catch (e) { /* Offline */ }
  }
  if (!out) {
    out = {
      hooks: [
        'Warum ' + trend + ' gerade ALLES verändert',
        trend + ' — die Wahrheit hinter dem Hype',
        'Ich habe ' + trend + ' 7 Tage getestet',
        '3 Fehler, die alle bei ' + trend + ' machen',
        trend + ' in 60 Sekunden erklärt',
      ],
      angles: [
        'Persönlicher Test mit Fazit — ehrlich, roh, direkt',
        'Erklärt-Stück: Was ist dran am Hype?',
        'Do/Don\'t — so machst du es richtig',
      ],
    };
  }
  json(res, 200, { ok: true, hooks: (out.hooks || []).slice(0, 6), angles: (out.angles || []).slice(0, 4), source: raw ? 'llm' : 'offline' });
});

// 🗂 Render-Queue: Projekte nacheinander rendern + Fertig-Webhook (⚙️ → Bindings → notify)
const renderQueue = [];
let queueBusy = false;
async function queueWorker() {
  if (queueBusy) return;
  queueBusy = true;
  try {
    while (renderQueue.some((q) => q.status === 'queued')) {
      const item = renderQueue.find((q) => q.status === 'queued');
      item.status = 'running';
      item.progress = 0;
      try {
        const proj = store.loadProject(item.user, item.projectId);
        if (!proj) throw new Error('Projekt nicht gefunden');
        const dir = store.projFileDir(item.user, item.projectId);
        const r = await renderMod.renderVideo(proj, CFG, item.user, dir, (j) => {
          item.progress = j.progress || 0;
          item.phase = j.phase || '';
        }, item.opts || {});
        if (r.status === 'done') {
          item.status = 'done';
          item.file = r.file;
          const fresh = store.loadProject(item.user, item.projectId);
          if (fresh) {
            fresh.production = fresh.production || {};
            fresh.production.lastRender = Date.now();
            fresh.videoDone = true;
            logMedia(fresh, { type: 'render', label: 'Render-Queue: MP4 fertig', file: r.file });
            store.saveProject(item.user, fresh);
          }
          await notifyHook('render_done', { project: item.projectId, name: proj.name, file: r.file });
        } else {
          item.status = 'error';
          item.error = r.error || 'Render fehlgeschlagen';
          await notifyHook('render_error', { project: item.projectId, error: item.error });
        }
      } catch (e) {
        item.status = 'error';
        item.error = e.message;
      }
    }
  } finally {
    queueBusy = false;
  }
}
route('POST', /^\/api\/factory\/render-queue$/, async (req, res, m, url, auth) => {
  if (!auth) return json(res, 401, { error: 'login nötig' });
  CFG = loadCfg();
  const b = await readJSON(req);
  const ids = (Array.isArray(b.projectIds) ? b.projectIds : []).slice(0, 20);
  if (!ids.length) return json(res, 400, { error: 'Keine Projekte angegeben' });
  const added = [];
  for (const id of ids) {
    const proj = store.loadProject(auth.user, id);
    if (!proj) continue;
    const item = {
      qid: 'q' + Date.now().toString(36) + Math.random().toString(36).slice(2, 6),
      user: auth.user, projectId: id, name: proj.name,
      opts: { burn: !!b.burn, branding: !!b.branding, logo: !!b.branding, outSuffix: b.branding ? 'branded' : undefined },
      status: 'queued', progress: 0, added: Date.now(),
    };
    renderQueue.push(item);
    added.push(item);
  }
  if (renderQueue.length > 60) renderQueue.splice(0, renderQueue.length - 60);
  queueWorker();
  json(res, 200, { ok: true, added: added.length, items: added });
});
route('GET', /^\/api\/factory\/render-queue$/, async (req, res, m, url, auth) => {
  if (!auth) return json(res, 401, { error: 'login nötig' });
  json(res, 200, { ok: true, items: renderQueue.filter((q) => q.user === auth.user) });
});

// 📚 Globale Asset-Bibliothek (Musik/SFX/Logos — projektübergreifend)
route('GET', /^\/api\/factory\/assets$/, async (req, res, m, url, auth) => {
  if (!auth) return json(res, 401, { error: 'login nötig' });
  json(res, 200, { ok: true, assets: store.listAssets(auth.user) });
});
route('POST', /^\/api\/factory\/assets\/upload$/, async (req, res, m, url, auth) => {
  if (!auth) return json(res, 401, { error: 'login nötig' });
  const kind = url.searchParams.get('kind') || 'music'; // music | sfx | logo
  const name = String(req.headers['x-file-name'] || ('asset_' + Date.now())).replace(/[^\w.\- ]/g, '_').slice(0, 100);
  const buf = await readBody(req, 80 * 1024 * 1024);
  const dir = store.assetsDir(auth.user);
  const fname = Date.now().toString(36) + '_' + name;
  fs.writeFileSync(path.join(dir, fname), buf);
  const asset = store.createAsset(auth.user, { name, kind: ['music', 'sfx', 'logo'].includes(kind) ? kind : 'music', file: 'assets/' + fname, size: buf.length });
  json(res, 200, { ok: true, asset });
});
route('POST', /^\/api\/factory\/projects\/([\w-]+)\/use-asset$/, async (req, res, m, url, auth) => {
  if (!auth) return json(res, 401, { error: 'login nötig' });
  const proj = store.loadProject(auth.user, m[1]);
  if (!proj) return json(res, 404, { error: 'Projekt nicht gefunden' });
  const b = await readJSON(req);
  const asset = store.listAssets(auth.user).find((a) => a.id === b.assetId);
  if (!asset) return json(res, 404, { error: 'Asset nicht gefunden' });
  const src = path.join(store.userDir(auth.user), asset.file);
  if (!fs.existsSync(src)) return json(res, 404, { error: 'Asset-Datei fehlt auf dem Datenträger' });
  const dir = store.projFileDir(auth.user, proj.id);
  const fname = Date.now().toString(36) + '_' + asset.name.replace(/[^\w.\- ]/g, '_');
  if (asset.kind === 'music') {
    fs.mkdirSync(path.join(dir, 'music'), { recursive: true });
    fs.writeFileSync(path.join(dir, 'music', fname), fs.readFileSync(src));
    proj.music = Object.assign({}, proj.music, { file: 'music/' + fname });
    logMedia(proj, { type: 'music', label: 'Musik aus Bibliothek: ' + asset.name, file: 'music/' + fname });
  } else {
    fs.mkdirSync(path.join(dir, 'refs'), { recursive: true });
    fs.writeFileSync(path.join(dir, 'refs', fname), fs.readFileSync(src));
    proj.uploads = proj.uploads || { kulisse: [], refs: [], audio: [] };
    proj.uploads.refs = proj.uploads.refs || [];
    proj.uploads.refs.push({ name: asset.name, file: 'refs/' + fname, kind: media.kindOf(asset.name), size: asset.size, uploaded: Date.now() });
    logMedia(proj, { type: 'asset', label: 'Asset übernommen: ' + asset.name, file: 'refs/' + fname });
  }
  store.saveProject(auth.user, proj);
  json(res, 200, { ok: true, project: proj, asset });
});

// 🖨 Kontaktbogen: alle Szenen als druckfertiges Storyboard-Sheet
route('POST', /^\/api\/factory\/projects\/([\w-]+)\/contact-sheet$/, async (req, res, m, url, auth) => {
  if (!auth) return json(res, 401, { error: 'login nötig' });
  CFG = loadCfg();
  const proj = store.loadProject(auth.user, m[1]);
  if (!proj) return json(res, 404, { error: 'Projekt nicht gefunden' });
  const dir = store.projFileDir(auth.user, proj.id);
  const scenes = (proj.scenes || []).slice(0, 36);
  if (!scenes.length) return json(res, 400, { error: 'Keine Szenen vorhanden' });
  const conv = renderMod.resolveConverter(CFG);
  const cells = [];
  for (let i = 0; i < scenes.length; i++) {
    const sc = scenes[i];
    const pic = (sc.pics && sc.pics[0]) || (sc.picsB && sc.picsB[0]) || null;
    let img = '';
    if (pic) {
      const svg = path.join(dir, 'pics', pic);
      const png = path.join(dir, 'export', 'sheet_' + i + '.png');
      try {
        await renderMod.convertOne(conv, svg, png, 480);
        img = 'data:image/png;base64,' + fs.readFileSync(png).toString('base64');
      } catch (e) { /* Zelle bleibt leer */ }
    }
    cells.push({ img, label: sc.what || sc.id, duration: sc.duration || 0 });
  }
  const sheetSvg = path.join(dir, 'export', 'contact_sheet.svg');
  const sheetPng = path.join(dir, 'export', 'contact_sheet.png');
  fs.mkdirSync(path.join(dir, 'export'), { recursive: true });
  fs.writeFileSync(sheetSvg, gen.makeContactSheetSVG(cells, CFG, proj));
  try {
    await renderMod.convertOne(conv, sheetSvg, sheetPng, 1920);
  } catch (e) {
    return json(res, 400, { error: 'Sheet-Render fehlgeschlagen: ' + e.message });
  }
  logMedia(proj, { type: 'sheet', label: 'Kontaktbogen erzeugt (' + cells.length + ' Szenen)', file: 'export/contact_sheet.png' });
  store.saveProject(auth.user, proj);
  json(res, 200, { ok: true, file: 'export/contact_sheet.png' });
});

// 🔑 API-Tokens (für eigene Tools — nur Hash wird gespeichert)
route('GET', /^\/api\/factory\/api-tokens$/, async (req, res, m, url, auth) => {
  if (!auth) return json(res, 401, { error: 'login nötig' });
  json(res, 200, { ok: true, tokens: store.listApiTokens(auth.user) });
});
route('POST', /^\/api\/factory\/api-tokens$/, async (req, res, m, url, auth) => {
  if (!auth) return json(res, 401, { error: 'login nötig' });
  const b = await readJSON(req);
  const t = store.addApiToken(auth.user, b.name);
  json(res, 200, { ok: true, token: t.token, id: t.id, name: t.name, note: 'Token jetzt kopieren — er wird nicht erneut angezeigt. Als Authorization: Bearer senden.' });
});
route('POST', /^\/api\/factory\/api-tokens\/revoke$/, async (req, res, m, url, auth) => {
  if (!auth) return json(res, 401, { error: 'login nötig' });
  const b = await readJSON(req);
  json(res, 200, { ok: store.revokeApiToken(auth.user, b.id) });
});

// 📄 Credits/Rechte-Report: welche Medien woher — sauber dokumentiert
route('POST', /^\/api\/factory\/projects\/([\w-]+)\/credits-report$/, async (req, res, m, url, auth) => {
  if (!auth) return json(res, 401, { error: 'login nötig' });
  const proj = store.loadProject(auth.user, m[1]);
  if (!proj) return json(res, 404, { error: 'Projekt nicht gefunden' });
  const dir = store.projFileDir(auth.user, proj.id);
  const rows = [];
  const up = proj.uploads || {};
  ['kulisse', 'refs', 'audio', 'face', 'scene'].forEach((k) => {
    (Array.isArray(up[k]) ? up[k] : (up[k] ? [up[k]] : [])).forEach((e) => {
      rows.push({ file: e.name, typ: k, quelle: e.sourceUrl || 'eigener Upload', hinweis: e.sourceUrl ? 'externe Quelle — Lizenz prüfen' : 'Eigenes Material' });
    });
  });
  if (proj.music && proj.music.file) rows.push({ file: proj.music.file, typ: 'Musik', quelle: proj.music.sourceUrl || 'Upload/Bibliothek', hinweis: 'Musiklizenz im Zweifel beim Provider prüfen' });
  (proj.mediaLog || []).filter((l) => l.type === 'stock' || l.type === 'cloud-import').forEach((l) => {
    rows.push({ file: l.file || '—', typ: l.type === 'stock' ? 'Stock-B-Roll' : 'Cloud-Import', quelle: l.label, hinweis: l.type === 'stock' ? 'Pexels/Pixabay-Lizenz (kostenlos, Attribution nicht Pflicht, aber willkommen)' : 'Quelle siehe Link' });
  });
  const lines = [
    '# Credits & Rechte — ' + (proj.name || proj.id),
    '',
    'Erstellt: ' + new Date().toISOString(),
    'Marke: ' + ((CFG.brand_kit && CFG.brand_kit.logo) || 'AURA 2.0'),
    '',
    '| Datei | Typ | Quelle | Hinweis |',
    '|---|---|---|---|',
  ].concat(rows.map((r) => '| ' + String(r.file).replace(/\|/g, '/') + ' | ' + r.typ + ' | ' + String(r.quelle).replace(/\|/g, '/') + ' | ' + r.hinweis + ' |'));
  lines.push('', '## Standard-Lizenzen', '- Pexels: kostenlose Lizenz, Bearbeitung erlaubt, keine Pflicht-Attribution (https://www.pexels.com/license/)', '- Pixabay: Pixabay Content License (https://pixabay.com/service/license-summary/)', '- Eigene Uploads: verantwortlich ist der/die Nutzer:in.', '');
  fs.mkdirSync(path.join(dir, 'export'), { recursive: true });
  fs.writeFileSync(path.join(dir, 'export', 'credits.md'), lines.join('\n'), 'utf8');
  logMedia(proj, { type: 'credits', label: 'Credits/Rechte-Report erzeugt (' + rows.length + ' Einträge)', file: 'export/credits.md' });
  store.saveProject(auth.user, proj);
  json(res, 200, { ok: true, file: 'export/credits.md', count: rows.length });
});

// ---------- Cloud-Import: Referenzen aus Dropbox / Drive / OneDrive / direkten Links ----------
function resolveCloudUrl(u) {
  u = String(u || '').trim();
  if (!u) return '';
  try {
    const url = new URL(u);
    const h = url.hostname.replace(/^www\./, '');
    if (h === 'dropbox.com' || h === 'dropboxusercontent.com') {
      // Share-Link → Direktdownload
      url.searchParams.set('dl', '1');
      return url.toString();
    }
    if (h === '1drv.ms' || h === 'onedrive.live.com' || h.endsWith('sharepoint.com')) {
      url.searchParams.set('download', '1');
      return url.toString();
    }
    if (h === 'drive.google.com') {
      const m = u.match(/\/d\/([\w-]+)/) || u.match(/[?&]id=([\w-]+)/);
      if (m) return 'https://drive.google.com/uc?export=download&id=' + m[1];
    }
    if (h === 'we.tl' || h === 'wetransfer.com') return url.toString(); // Redirect wird gefolgt
    if (h === 'mediafire.com') return u.replace('/file/', '/file/'); // Direktlink im Share
    return url.toString();
  } catch (e) {
    return u;
  }
}
function nameFromUrl(u, cd) {
  if (cd) {
    const m = /filename\*?=(?:UTF-8'')?"?([^";]+)"?/i.exec(cd);
    if (m) { try { return decodeURIComponent(m[1]); } catch (e) { return m[1]; } }
  }
  try {
    const p = new URL(u).pathname.split('/').filter(Boolean).pop() || 'cloud_file';
    return decodeURIComponent(p.split('?')[0]).slice(0, 120);
  } catch (e) { return 'cloud_file'; }
}
route('POST', /^\/api\/factory\/projects\/([\w-]+)\/cloud-import$/, async (req, res, m, url, auth) => {
  if (!auth) return json(res, 401, { error: 'login nötig' });
  CFG = loadCfg();
  const proj = store.loadProject(auth.user, m[1]);
  if (!proj) return json(res, 404, { error: 'Projekt nicht gefunden' });
  const b = await readJSON(req);
  let urls = Array.isArray(b.urls) ? b.urls : [];
  urls = urls.map(resolveCloudUrl).filter(Boolean).slice(0, 20);
  if (!urls.length) return json(res, 400, { error: 'Keine Links erkannt — Share-Links von Dropbox/Drive/OneDrive oder Direkt-URLs einfügen.' });

  // Optionale Cloud-Bridge (z. B. eigener Proxy/Scraper) — {files:[{name,url}]}
  const bridge = (CFG.bindings && CFG.bindings.cloud_import) || {};
  let files = [];
  if (bridge.endpoint) {
    try {
      const headers = { 'Content-Type': 'application/json' };
      if (bridge.token) headers['Authorization'] = 'Bearer ' + bridge.token;
      const ctrl = new AbortController();
      const t = setTimeout(() => ctrl.abort(), 15000);
      const r = await fetch(bridge.endpoint, { method: 'POST', headers, body: JSON.stringify({ provider: 'cloud', urls }), signal: ctrl.signal });
      clearTimeout(t);
      const j = await r.json().catch(() => ({}));
      if (r.ok && Array.isArray(j.files)) files = j.files;
    } catch (e) { /* Fallback: Direktdownload */ }
  }
  if (!files.length) files = urls.map((u) => ({ name: nameFromUrl(u), url: u }));

  const dir = store.projFileDir(auth.user, proj.id);
  const sub = 'refs';
  const subDir = path.join(dir, sub);
  fs.mkdirSync(subDir, { recursive: true });
  proj.uploads = proj.uploads || { kulisse: [], refs: [], audio: [] };
  const max = CFG.refs_max || 20;
  const added = [];
  const errors = [];
  for (const f of files) {
    if (proj.uploads.refs.length >= max) { errors.push('Maximum ' + max + ' Referenzen erreicht'); break; }
    try {
      const ctrl = new AbortController();
      const t = setTimeout(() => ctrl.abort(), 20000);
      const r = await fetch(f.url, { redirect: 'follow', signal: ctrl.signal });
      clearTimeout(t);
      if (!r.ok) { errors.push((f.name || f.url) + ': HTTP ' + r.status); continue; }
      const buf = Buffer.from(await r.arrayBuffer());
      if (buf.length > 120 * 1024 * 1024) { errors.push((f.name || f.url) + ': zu groß (max. 120 MB)'); continue; }
      const name = String(f.name || nameFromUrl(f.url, r.headers.get('content-disposition'))).replace(/[^\w.\- ]/g, '_').slice(0, 120);
      const fname = Date.now().toString(36) + '_' + name;
      fs.writeFileSync(path.join(subDir, fname), buf);
      const entry = { name, file: sub + '/' + fname, kind: media.kindOf(name), size: buf.length, uploaded: Date.now(), cloud: true, sourceUrl: String(f.url || '').slice(0, 300) };
      proj.uploads.refs.push(entry);
      added.push(entry);
    } catch (e) {
      errors.push((f.name || f.url) + ': ' + String(e.message).slice(0, 60) + ' — Link prüfen oder Cloud-Bridge binden (⚙️ → Bindings → cloud_import)');
    }
  }
  if (added.length) {
    logMedia(proj, { type: 'cloud-import', label: added.length + ' Cloud-Datei(en) als Referenz importiert', count: added.length });
    store.saveProject(auth.user, proj);
  }
  json(res, 200, { ok: true, added, errors, project: proj });
});

// ---------- Media Board: alle generierten Inhalte eines Projekts ----------
route('GET', /^\/api\/factory\/projects\/([\w-]+)\/media$/, async (req, res, m, url, auth) => {
  if (!auth) return json(res, 401, { error: 'login nötig' });
  const proj = store.loadProject(auth.user, m[1]);
  if (!proj) return json(res, 404, { error: 'Projekt nicht gefunden' });
  const dir = store.projFileDir(auth.user, proj.id);
  const list = (sub, re) => {
    const d = sub ? path.join(dir, sub) : dir;
    if (!fs.existsSync(d)) return [];
    return fs.readdirSync(d)
      .filter((f) => re.test(f))
      .map((f) => {
        const st = fs.statSync(path.join(d, f));
        return { file: (sub ? sub + '/' : '') + f, name: f, size: st.size, at: Math.round(st.mtimeMs) };
      })
      .sort((a, b) => b.at - a.at);
  };
  const sceneOf = {};
  (proj.scenes || []).forEach((s) => (s.pics || []).forEach((p) => { sceneOf[p] = s.id; }));
  const sceneOfB = {};
  (proj.scenes || []).forEach((s) => (s.picsB || []).forEach((p) => { sceneOfB[p] = s.id; }));
  json(res, 200, {
    items: {
      pics: list('pics', /\.svg$/).map((x) => Object.assign(x, { scene: sceneOf[x.name] || '' })),
      picsB: list('picsB', /\.svg$/).map((x) => Object.assign(x, { scene: sceneOfB[x.name] || '' })),
      renders: list('export', /\.(mp4|srt)$/),
      audio: list('audio', /.+/),
      voice: list('voice', /.+/),
      refs: list('refs', /.+/),
      thumbs: list('', /^thumb\./),
    },
    log: (proj.mediaLog || []).slice(-120).reverse(),
  });
});

// export: komplettes Projekt-Paket als ZIP (Download-Button)
route('GET', /^\/api\/factory\/projects\/([\w-]+)\/export\.zip$/, async (req, res, m, url, auth) => {
  if (!auth) return json(res, 401, { error: 'login nötig' });
  const proj = store.loadProject(auth.user, m[1]);
  if (!proj) return json(res, 404, { error: 'Projekt nicht gefunden' });
  const dir = store.projFileDir(auth.user, m[1]);
  const entries = [{ name: 'project.json', data: Buffer.from(JSON.stringify(proj, null, 2)) }];
  const walk = (sub) => {
    const d = path.join(dir, sub);
    if (!fs.existsSync(d)) return;
    for (const f of fs.readdirSync(d)) {
      const full = path.join(d, f);
      const st = fs.statSync(full);
      if (st.isDirectory()) walk(path.join(sub, f));
      else entries.push({ name: (sub ? sub + '/' : '') + f, data: fs.readFileSync(full) });
    }
  };
  walk('');
  const buf = zipMod.zip(entries);
  res.writeHead(200, {
    'Content-Type': 'application/zip',
    'Content-Disposition': `attachment; filename="aura-${proj.id}.zip"`,
    'Content-Length': buf.length
  });
  res.end(buf);
});

// ---------- echtes MP4-Rendering (ffmpeg-Bind) ----------
route('GET', /^\/api\/factory\/ffmpeg-probe$/, async (req, res, m, url, auth) => {
  if (!auth) return json(res, 401, { error: 'login nötig' });
  CFG = loadCfg();
  json(res, 200, await renderMod.probeFFmpeg(CFG));
});
route('POST', /^\/api\/factory\/projects\/([\w-]+)\/export-video$/, async (req, res, m, url, auth) => {
  if (!auth) return json(res, 401, { error: 'login nötig' });
  CFG = loadCfg();
  const proj = store.loadProject(auth.user, m[1]);
  if (!proj) return json(res, 404, { error: 'Projekt nicht gefunden' });
  const jobKey = auth.user + ':' + proj.id;
  if (renderJobs[jobKey] && renderJobs[jobKey].status === 'running') return json(res, 202, renderJobs[jobKey]);
  const dir = store.projFileDir(auth.user, proj.id);
  try { gen.buildVideo(proj, dir, CFG); store.saveProject(auth.user, proj); } catch (e) { /* manifest optional */ }
  renderJobs[jobKey] = { status: 'running', progress: 0, phase: 'frames' };
  renderMod.renderVideo(proj, CFG, auth.user, dir, (j) => {
    renderJobs[jobKey] = Object.assign({}, j);
    if (j.status !== 'running') {
      try {
        const fresh = store.loadProject(auth.user, proj.id);
        if (fresh) {
          fresh.production = fresh.production || {};
          fresh.production.render = { status: j.status, file: j.file || '', error: j.error || '', at: Date.now() };
          if (j.status === 'done') {
            fresh.production.videoDone = true;
            logMedia(fresh, { type: 'render', label: 'MP4 gerendert (Endprodukt)', file: j.file || '' });
          } else if (j.status === 'error') {
            logMedia(fresh, { type: 'render-error', label: 'Render fehlgeschlagen: ' + (j.error || '').slice(0, 80) });
          }
          store.saveProject(auth.user, fresh);
        }
      } catch (e) { /* egal */ }
    }
  }, { burn: url.searchParams.get('burn') === '1' });
  json(res, 202, { ok: true, status: 'running' });
});
route('GET', /^\/api\/factory\/projects\/([\w-]+)\/export-status$/, async (req, res, m, url, auth) => {
  if (!auth) return json(res, 401, { error: 'login nötig' });
  json(res, 200, renderJobs[auth.user + ':' + m[1]] || { status: 'idle' });
});
route('POST', /^\/api\/factory\/projects\/([\w-]+)\/burn-subs$/, async (req, res, m, url, auth) => {
  if (!auth) return json(res, 401, { error: 'login nötig' });
  CFG = loadCfg();
  const proj = store.loadProject(auth.user, m[1]);
  if (!proj) return json(res, 404, { error: 'Projekt nicht gefunden' });
  json(res, 200, await renderMod.burnSubs(proj, CFG, store.projFileDir(auth.user, proj.id)));
});

// ---------- Projekte löschen / duplizieren ----------
route('DELETE', /^\/api\/factory\/projects\/([\w-]+)$/, async (req, res, m, url, auth) => {
  if (!auth) return json(res, 401, { error: 'login nötig' });
  json(res, 200, { ok: store.deleteProject(auth.user, m[1]) });
});
route('POST', /^\/api\/factory\/projects\/([\w-]+)\/duplicate$/, async (req, res, m, url, auth) => {
  if (!auth) return json(res, 401, { error: 'login nötig' });
  const p = store.duplicateProject(auth.user, m[1]);
  if (!p) return json(res, 404, { error: 'Projekt nicht gefunden' });
  json(res, 200, p);
});

// ---------- Teams ----------
route('GET', /^\/api\/factory\/team$/, async (req, res, m, url, auth) => {
  if (!auth) return json(res, 401, { error: 'login nötig' });
  const team = store.teamOf(auth.user);
  if (!team) return json(res, 200, { team: null, members: [], shared: [] });
  const members = team.members.map((u) => ({ user: u, role: u === team.owner ? 'owner' : ((team.roles && team.roles[u]) || 'member'), projects: store.listProjects(u).length }));
  const shared = [];
  for (const u of team.members) {
    if (u === auth.user) continue;
    for (const p of store.listProjects(u)) {
      if (p.shared) shared.push(Object.assign({}, p, { owner: u }));
    }
  }
  json(res, 200, { team, members, shared });
});
route('POST', /^\/api\/factory\/team\/create$/, async (req, res, m, url, auth) => {
  if (!auth) return json(res, 401, { error: 'login nötig' });
  const b = await readJSON(req);
  json(res, 200, { team: store.createTeam(auth.user, b.name) });
});
route('POST', /^\/api\/factory\/team\/join$/, async (req, res, m, url, auth) => {
  if (!auth) return json(res, 401, { error: 'login nötig' });
  const b = await readJSON(req);
  json(res, 200, store.joinTeam(auth.user, b.invite));
});
route('POST', /^\/api\/factory\/team\/share$/, async (req, res, m, url, auth) => {
  if (!auth) return json(res, 401, { error: 'login nötig' });
  const b = await readJSON(req);
  const proj = store.loadProject(auth.user, b.projectId);
  if (!proj) return json(res, 404, { error: 'Projekt nicht gefunden' });
  proj.shared = !!b.shared;
  store.saveProject(auth.user, proj);
  json(res, 200, { ok: true, shared: proj.shared });
});
route('POST', /^\/api\/factory\/team\/copy-project$/, async (req, res, m, url, auth) => {
  if (!auth) return json(res, 401, { error: 'login nötig' });
  const b = await readJSON(req);
  const src = store.loadProject(b.owner, b.projectId);
  if (!src || !src.shared) return json(res, 404, { error: 'Projekt nicht gefunden oder nicht geteilt' });
  const copy = JSON.parse(JSON.stringify(src));
  copy.id = 'p' + Date.now().toString(36) + crypto.randomBytes(3).toString('hex');
  copy.name = src.name + ' (Team-Kopie)';
  copy.shared = false;
  (copy.scenes || []).forEach((s) => { s.pics = []; s.picsB = []; });
  copy.production = { picsDone: false, videoDone: false };
  json(res, 200, store.saveProject(auth.user, copy));
});

// files (pics, uploads, storyboard) — auth via header or ?token=
route('GET', /^\/api\/factory\/files\/([\w-]+)\/(.+)$/, async (req, res, m, url, auth) => {
  if (!auth) return json(res, 401, { error: 'login nötig' });
  const dir = store.projFileDir(auth.user, m[1]);
  const rel = path.normalize(m[2]).replace(/^([.][.][/\\])+/, '');
  const full = path.join(dir, rel);
  if (!full.startsWith(dir)) return json(res, 403, { error: 'pfad verboten' });
  sendFile(res, full);
});

// ---------- static ----------
function serveStatic(req, res, url) {
  let rel = decodeURIComponent(url.pathname);
  if (rel === '/') rel = '/index.html';
  const full = path.normalize(path.join(PUB, rel));
  if (!full.startsWith(PUB)) { json(res, 403, { error: 'pfad verboten' }); return; }
  sendFile(res, full);
}

// ---------- server ----------
const server = http.createServer(async (req, res) => {
  const url = new URL(req.url, 'http://localhost');
  const auth = getAuth(req, url);
  try {
    if (url.pathname.startsWith('/api/factory')) {
      for (const r of routes) {
        if (r.method !== req.method) continue;
        const m = url.pathname.match(r.pattern);
        if (m) { await r.handler(req, res, m, url, auth); return; }
      }
      json(res, 404, { error: 'route unbekannt' });
      return;
    }
    serveStatic(req, res, url);
  } catch (e) {
    json(res, 400, { error: e.message || 'fehler' });
  }
});

server.listen(PORT, HOST, () => {
  console.log(`AURA 2.0 · Content Creation Factory — Video Studio`);
  console.log(`http://${HOST}:${PORT}  (Provider: Bild=${CFG.providers.image.type}, Video=${CFG.providers.video.type})`);
});

// ---------- Auto-Push: fällige geplante Postings automatisch senden ----------
setInterval(() => {
  (async () => {
    try {
      CFG = loadCfg();
      const accounts = Object.keys(store._users || {});
      for (const u of accounts) {
        const acc = store._users[u];
        if (!acc || !acc.autopush) continue;
        for (const meta of store.listProjects(u)) {
          const p = store.loadProject(u, meta.id);
          if (!p || !(p.schedule || []).length) continue;
          let changed = false;
          for (const item of p.schedule || []) {
            if (item.status !== 'open' || !item.at) continue;
            const when = new Date(item.at).getTime();
            if (!when || when > Date.now()) continue;
            const post = (CFG.posting || []).find((x) => x.id === item.platform && x.endpoint);
            try {
              if (post && post.endpoint) {
                const ctrl = new AbortController();
                const timer = setTimeout(() => ctrl.abort(), 8000);
                await fetch(post.endpoint, {
                  method: 'POST',
                  headers: { 'Content-Type': 'application/json' },
                  body: JSON.stringify({ type: 'scheduled-post', platform: item.platform, note: item.note || '', at: item.at, project: p.name, project_id: p.id }),
                  signal: ctrl.signal
                });
                clearTimeout(timer);
                item.status = 'sent';
              } else {
                item.status = 'due · kein Endpoint';
              }
            } catch (e) {
              item.status = 'fehlgeschlagen: ' + String(e.message).slice(0, 60);
            }
            changed = true;
          }
          if (changed) store.saveProject(u, p);
        }
      }
    } catch (e) { /* Scheduler nie crashen */ }
  })();
}, 60000);
