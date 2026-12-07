/* AURA 2.0 · Content Creation Factory — Video Studio · app.js */
'use strict';

const $ = (s) => document.querySelector(s);
const $$ = (s) => Array.from(document.querySelectorAll(s));
const API = '/api/factory';

const state = {
  token: localStorage.getItem('aura2_token') || '',
  user: null,
  cfg: null,
  projects: [],
  project: null,
  saveTimer: null,
  player: { segs: [], total: 0, t: 0, playing: false, last: -1, raf: 0, fade: null }
};

// ---------------- api ----------------
async function api(path, opts = {}) {
  const headers = Object.assign({}, opts.headers || {});
  if (state.token) headers['Authorization'] = 'Bearer ' + state.token;
  if (opts.body && typeof opts.body !== 'string' && !(opts.body instanceof Blob) && !(opts.body instanceof File)) {
    headers['Content-Type'] = 'application/json';
    opts.body = JSON.stringify(opts.body);
  }
  let reqUrl = API + path;
  if (state.token) reqUrl += (reqUrl.includes('?') ? '&' : '?') + 'token=' + encodeURIComponent(state.token);
  const r = await fetch(reqUrl, Object.assign({}, opts, { headers }));
  const j = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error(j.error || ('HTTP ' + r.status));
  return j;
}
// Browser-Diagnose: kleine Beacons an den Server (GET = proxy-sicher), landen in data/client.log
function report(kind, msg) {
  try {
    fetch('/api/factory/client-log?k=' + encodeURIComponent(kind) + '&m=' + encodeURIComponent(String(msg).slice(0, 400))).catch(() => {});
  } catch (e) { /* egal */ }
}
function fileUrl(rel) {
  return `${API}/files/${state.project.id}/${rel}?token=${encodeURIComponent(state.token)}`;
}

// ---------------- auth ----------------
async function doAuth(register) {
  const user = (($('#loginUser') && $('#loginUser').value) || '').trim().toLowerCase();
  const pass = ($('#loginPass') && $('#loginPass').value) || '';
  const invite = ($('#inviteCode') && $('#inviteCode').value.trim()) || '';
  const msg = (t, ok) => {
    const m = $('#loginMsg');
    if (m) { m.textContent = t; m.className = 'msg ' + (ok ? 'ok' : 'err'); }
  };
  if (!user || !pass) return msg('Bitte Account-Name UND Passwort eingeben. Tipp: die Schaltflaeche mit dem Reagenzglas fuellt die Test-Zugangsdaten ein.');
  const btn = $(register ? '#btnRegister' : '#btnLogin');
  if (btn) btn.disabled = true;
  msg('\uD83D\uDD10 ' + (register ? 'Account wird erstellt' : 'Pruefe Zugang') + ' \u2026');
  report('login', (register ? 'register' : 'login') + ' startet fuer ' + user);
  const path = register ? '/register' : '/login';
  try {
    let r = null;
    try {
      r = await api(path, { method: 'POST', body: { user, pass, invite }, signal: (typeof AbortSignal !== 'undefined' && AbortSignal.timeout) ? AbortSignal.timeout(12000) : undefined });
    } catch (e1) {
      // Notfall: POST evtl. durch Proxy blockiert/haengt -> GET mit Query-Parametern
      report('login', 'POST-Fehler: ' + (e1 && e1.message ? e1.message : e1) + ' -> GET-Fallback');
      r = await api(path + '?user=' + encodeURIComponent(user) + '&pass=' + encodeURIComponent(pass) + '&invite=' + encodeURIComponent(invite), { method: 'GET' });
    }
    if (!r || !r.token) throw new Error('Kein Token erhalten');
    state.token = r.token;
    state.user = r.user;
    localStorage.setItem('aura2_token', r.token);
    report('login', 'Erfolg als ' + user + ' -> starte Studio');
    await enterStudio();
  } catch (e) {
    report('login', 'FEHLER: ' + (e && e.message ? e.message : e));
    const lv = $('#loginView');
    if (lv) lv.hidden = false;
    msg((e.message || 'Login fehlgeschlagen') + ' \u2014 versucht fuer \u201E' + user + '\u201C. Pruefe Schreibweise/Passwort oder nutze den Test-Zugang.' + (!register ? ' Noch kein Account? Dann \u201ERegistrieren\u201C.' : ''));
  } finally {
    if (btn) btn.disabled = false;
  }
}
async function doGuest() {
  const u = 'gast-' + Math.random().toString(36).slice(2, 8);
  const p = Math.random().toString(36).slice(2, 10) + 'A1';
  const btn = $('#btnGuest');
  if (btn) btn.disabled = true;
  report('guest', 'Gast-Zugang wird erstellt');
  try {
    let r = null;
    try {
      r = await api('/register', { method: 'POST', body: { user: u, pass: p, invite: '' }, signal: (typeof AbortSignal !== 'undefined' && AbortSignal.timeout) ? AbortSignal.timeout(12000) : undefined });
    } catch (e1) {
      report('guest', 'POST-Fehler: ' + (e1 && e1.message ? e1.message : e1) + ' -> GET-Fallback');
      r = await api('/register?user=' + encodeURIComponent(u) + '&pass=' + encodeURIComponent(p), { method: 'GET' });
    }
    if (!r || !r.token) throw new Error('Kein Token erhalten');
    state.token = r.token;
    state.user = r.user;
    localStorage.setItem('aura2_token', r.token);
    report('guest', 'Gast ' + u + ' startet Studio');
    await enterStudio();
  } catch (e) {
    report('guest', 'FEHLER: ' + (e && e.message ? e.message : e));
    const m = $('#loginMsg');
    if (m) { m.textContent = 'Gast-Start fehlgeschlagen: ' + (e && e.message ? e.message : e); m.className = 'msg err'; }
  } finally {
    if (btn) btn.disabled = false;
  }
}
async function enterStudio() {
  $('#loginView').hidden = true;
  $('#btnHome').hidden = false;
  $('#btnSettings').hidden = false;
  $('#btnLogout').hidden = false;
  $('#userChip').textContent = '\uD83D\uDC64 ' + state.user;
  // Jeder Schritt einzeln abgesichert: das Studio kommt IMMER hoch, auch wenn eine Anfrage scheitert
  const steps = [['cfg', loadCfg], ['personas', loadPersonas], ['templates', loadTemplates], ['projects', loadProjects]];
  for (const st of steps) {
    try { await st[1](); } catch (e) { report('enter', st[0] + ': ' + (e && e.message ? e.message : e)); }
  }
  try {
    const me = await api('/me');
    state.me = me;
    const ap = $('#autoPushToggle');
    if (ap) ap.checked = !!me.autopush;
    const sb = $('#setBatch');
    if (sb) sb.checked = batchOn();
  } catch (e) { report('enter', 'me: ' + (e && e.message ? e.message : e)); }
  try { loadSources(); } catch (e) { report('enter', 'sources: ' + (e && e.message ? e.message : e)); }
  showHome();
}
function showHome() {
  $('#homeView').hidden = false;
  $('#studioView').hidden = true;
  $('#projDashboard').hidden = true;
  $('#projBar').hidden = true;
  renderHome();
}
function showStudio() {
  $('#homeView').hidden = true;
  $('#studioView').hidden = false;
  $('#projDashboard').hidden = true;
  $('#projBar').hidden = false;
}
function showProjectsDash() {
  $('#homeView').hidden = true;
  $('#studioView').hidden = true;
  $('#projDashboard').hidden = false;
  $('#projBar').hidden = false;
  $('#btnBatchRun').hidden = !batchOn();
  renderProjDashboard();
}
function logout() {
  localStorage.removeItem('aura2_token');
  location.reload();
}

// ---------------- cfg ----------------
async function loadCfg() {
  state.cfg = await api('/cfg');
  const c = state.cfg;
  const chipsHtml = (c.styles || []).map((s) => `<button class="chip" data-style="${s.id}">${s.label}</button>`).join('');
  $('#styleChips').innerHTML = chipsHtml;
  const sqb = $('#styleQuickBar');
  if (sqb) sqb.innerHTML = chipsHtml;
  const fill = (sel, arr) => { sel.innerHTML = arr.map((v) => `<option value="${v}">${v}</option>`).join(''); };
  fill($('#camMovement'), c.camera.movement);
  fill($('#camAngle'), c.camera.angle);
  fill($('#camLens'), c.camera.lens);
  fill($('#camLight'), c.camera.light);
  $('#camPresetSel').innerHTML = '<option value="">— einzelne Werte —</option>' + (c.camera_presets || []).map((p) => `<option value="${p.id}">${p.label}</option>`).join('');
  $('#transDefault').innerHTML = c.transitions.map((t) => `<option value="${t.id}">${t.label}</option>`).join('');
  $('#formatSel').innerHTML = (c.formats || []).map((f) => `<option value="${f.id}">${f.label} — ${f.ratio}</option>`).join('');
  $('#postingEndpoints').innerHTML = Object.entries(c.posting || {}).map(([k, v]) =>
    `<label>${v.label} <input data-postep="${k}" value="${attr(v.endpoint || '')}" placeholder="${v.open ? 'Endpoint — sonst öffnet: ' + v.open : 'Webhook-/Upload-Endpoint (z. B. n8n)'}"></label>`
  ).join('');
  $('#styleBSel').innerHTML = (c.styles || []).map((s) => `<option value="${s.id}">${s.label}</option>`).join('');
  $('#planPlatform').innerHTML = Object.entries(c.posting || {}).map(([k, v]) => `<option value="${k}">${v.label}</option>`).join('');
  $('#epWhisper').value = c.providers.whisper.endpoint || '';
  $('#epVoice').value = c.providers.voice.endpoint || '';
  $('#epLipsync').value = c.providers.lipsync.endpoint || '';
  $('#epHF').value = c.providers.image.endpoint || '';
  $('#credHF').value = c.providers.image.token || '';
  $('#credWhisper').value = c.providers.whisper.token || '';
  $('#credVoice').value = c.providers.voice.token || '';
  $('#credLipsync').value = c.providers.lipsync.token || '';
  if (c.providers.llm) {
    $('#epLLM').value = c.providers.llm.endpoint || '';
    $('#epLLMModel').value = c.providers.llm.model || '';
  }
  if (c.providers.video) {
    $('#epVideo').value = c.providers.video.endpoint || '';
    $('#epVideoModel').value = c.providers.video.model || '';
  }
  if (c.providers.translate) $('#epTranslate').value = c.providers.translate.endpoint || '';
  const st = (c.bindings && c.bindings.stock) || {};
  $('#stockToken').value = st.token || '';
  $('#stockProvider').value = st.provider || 'pexels';
  const oa = (c.auth && c.auth.oauth) || {};
  ['google', 'github', 'microsoft', 'apple'].forEach((k) => {
    const idIn = $('#oa_' + k + '_id'), secIn = $('#oa_' + k + '_secret');
    if (idIn) idIn.value = (oa[k] && oa[k].client_id) || '';
    if (secIn) secIn.value = (oa[k] && oa[k].client_secret) || '';
  });
  const ruEl = $('#oauthRedirectUri');
  if (ruEl) ruEl.textContent = location.origin + '/api/factory/auth/oauth/callback';
  const nt = (c.bindings && c.bindings.notify) || {};
  if ($('#epNotify')) $('#epNotify').value = nt.endpoint || '';
  if ($('#epNotifyToken')) $('#epNotifyToken').value = nt.token || '';
  if ($('#lookSel')) $('#lookSel').innerHTML = (c.looks || []).map((l) => `<option value="${l.id}">${l.label}</option>`).join('');
  if ($('#profSel')) $('#profSel').innerHTML = '<option value="">— keins —</option>' + (c.profiles || []).map((p) => `<option value="${p.id}">${p.label}</option>`).join('');
  if ($('#sfxType')) $('#sfxType').innerHTML = (c.sfx_types || []).map((s) => `<option value="${s.id}">${s.label}</option>`).join('');
  const bk = c.brand_kit || {};
  $('#brandColor').value = bk.color || '#d4af37';
  $('#brandColor2').value = bk.color2 || '#0b0b0b';
  $('#brandLogo').value = bk.logo || '';
  $('#brandSlogan').value = bk.slogan || '';
}
async function saveCfg() {
  const p = state.cfg.providers;
  p.whisper.endpoint = $('#epWhisper').value.trim();
  p.voice.endpoint = $('#epVoice').value.trim();
  p.lipsync.endpoint = $('#epLipsync').value.trim();
  p.image.endpoint = $('#epHF').value.trim();
  p.image.token = $('#credHF').value.trim();
  p.whisper.token = $('#credWhisper').value.trim();
  p.voice.token = $('#credVoice').value.trim();
  p.lipsync.token = $('#credLipsync').value.trim();
  p.llm = p.llm || {};
  p.llm.endpoint = $('#epLLM').value.trim();
  p.llm.model = $('#epLLMModel').value.trim();
  p.video = p.video || {};
  p.video.endpoint = $('#epVideo').value.trim();
  p.video.model = $('#epVideoModel').value.trim();
  p.translate = p.translate || {};
  p.translate.endpoint = $('#epTranslate').value.trim();
  state.cfg.bindings = Object.assign({}, state.cfg.bindings, {
    stock: { provider: $('#stockProvider').value, token: $('#stockToken').value.trim() },
    notify: { endpoint: ($('#epNotify') && $('#epNotify').value.trim()) || '', token: ($('#epNotifyToken') && $('#epNotifyToken').value.trim()) || '' },
  });
  const oauth = {};
  ['google', 'github', 'microsoft', 'apple'].forEach((k) => {
    const idIn = $('#oa_' + k + '_id'), secIn = $('#oa_' + k + '_secret');
    oauth[k] = {
      label: { google: 'Google', github: 'GitHub', microsoft: 'Microsoft', apple: 'Apple' }[k],
      client_id: (idIn && idIn.value.trim()) || '',
      client_secret: (secIn && secIn.value.trim()) || '',
    };
  });
  state.cfg.auth = Object.assign({}, state.cfg.auth, { oauth });
  const brand_kit = {
    color: $('#brandColor').value,
    color2: $('#brandColor2').value,
    logo: $('#brandLogo').value.trim(),
    slogan: $('#brandSlogan').value.trim(),
  };
  state.cfg.brand_kit = brand_kit;
  Object.entries(state.cfg.posting || {}).forEach(([k, v]) => {
    const inp = document.querySelector(`[data-postep="${k}"]`);
    if (inp) v.endpoint = inp.value.trim();
  });
  try {
    await api('/cfg', { method: 'PUT', body: { providers: p, posting: state.cfg.posting, brand_kit, bindings: state.cfg.bindings, auth: state.cfg.auth } });
    $('#cfgInfo').textContent = 'Endpoints gespeichert ✓';
    $('#cfgInfo').style.color = 'var(--ok)';
  } catch (e) {
    $('#cfgInfo').textContent = e.message;
    $('#cfgInfo').style.color = 'var(--err)';
  }
}

// ---------------- projects ----------------
async function loadProjects() {
  const r = await api('/projects');
  state.projects = r.projects;
  const sel = $('#projSelect');
  sel.innerHTML = state.projects.map((p) =>
    `<option value="${p.id}">${p.name} · ${p.scenes} Szenen${p.videoDone ? ' · 🎬' : ''}</option>`
  ).join('') || '<option value="">— kein Projekt —</option>';
  const last = localStorage.getItem('aura2_last');
  if (state.projects.length === 0) {
    await newProject('Mein erstes Projekt');
    return;
  }
  const pick = state.projects.find((p) => p.id === last) || state.projects[0];
  await openProject(pick.id);
}
async function newProject(name) {
  name = name || prompt('Projektname:', 'Mein Video-Projekt');
  if (!name) return;
  const p = await api('/projects', { method: 'POST', body: { name } });
  await loadProjects();
  await openProject(p.id);
}
async function openProject(id) {
  state.project = await api('/projects/' + id);
  localStorage.setItem('aura2_last', id);
  $('#projSelect').value = id;
  renderAll();
}
function touch(immediate) {
  const dot = $('#saveDot');
  dot.className = 'dot dirty';
  clearTimeout(state.saveTimer);
  const save = async () => {
    try {
      await api('/projects/' + state.project.id, { method: 'PUT', body: state.project });
      dot.className = 'dot';
    } catch (e) {
      dot.className = 'dot error';
      dot.title = e.message;
    }
  };
  if (immediate) save();
  else state.saveTimer = setTimeout(save, 700);
}

// ---------------- render ----------------
function renderAll() {
  renderStyle();
  renderCamera();
  renderVibeCast();
  renderFormat();
  renderSchnitt();
  renderUploads();
  renderScenes();
  renderLipsync();
  renderProduction();
  renderPlanList();
  renderMusic();
}

function renderStyle() {
  const st = state.project.style || {};
  $$('#styleChips .chip, #styleQuickBar .chip').forEach((b) => b.classList.toggle('active', b.dataset.style === st.preset));
  $('#styleCustom').value = st.custom || '';
  $('#resSel').value = st.resolution || '1280x720';
  $('#fpsSel').value = String(st.fps || 24);
  if ($('#lookSel')) $('#lookSel').value = st.look || '';
  if ($('#profSel')) $('#profSel').value = state.project.exportProfile || '';
}
function renderCamera() {
  const cam = state.project.camera || {};
  $('#camMovement').value = cam.movement || 'dolly';
  $('#camAngle').value = cam.angle || 'eye-level';
  $('#camLens').value = cam.lens || '35mm';
  $('#camLight').value = cam.light || 'golden-hour';
  const pid = state.project.cameraPreset || '';
  $('#camPresetSel').value = pid;
  const preset = (state.cfg.camera_presets || []).find((p) => p.id === pid);
  $('#camPresetInfo').textContent = preset ? preset.desc : 'Werte einzeln einstellbar — oder Preset wählen.';
}
function effCam(sc) {
  const base = Object.assign({}, state.project.camera || {});
  const pid = (sc && sc.cameraPreset) || state.project.cameraPreset;
  const preset = (state.cfg.camera_presets || []).find((p) => p.id === pid);
  return Object.assign(base, preset ? preset.camera : {}, (sc && sc.camera) || {});
}
function renderSchnitt() {
  $('#transDefault').value = state.project.transitionDefault || 'crossfade';
  const fx = state.project.fxGlobal || [];
  $('#fxChips').innerHTML = (state.cfg.effects || []).map((e) =>
    `<button class="chip${fx.includes(e.id) ? ' active' : ''}" data-fx="${e.id}">${e.label}</button>`
  ).join('');
  const f = state.project.fade || {};
  $('#fadeIn').value = f.in != null ? f.in : 1.2;
  $('#fadeOut').value = f.out != null ? f.out : 2.5;
  $('#fadeColor').value = f.color || '#000000';
  $('#brollSel').value = String(state.project.broll || 0);
  $('#capBurn').checked = !!(state.project.captions && state.project.captions.burn);
  $('#enhanceToggle').checked = state.project.enhance !== false;
  const shBtn = $('#btnShare');
  if (shBtn) {
    shBtn.textContent = state.project.shared ? '👥 Im Team geteilt — klicken zum Aufheben' : '👥 Mit Team teilen';
    $('#shareState').textContent = state.project.shared ? 'sichtbar für dein Team' : '';
  }
}

function renderUploads() {
  const up = state.project.uploads || { kulisse: [], refs: [], audio: [] };
  $('#drehbuch').value = state.project.drehbuch || '';
  $('#refsCount').textContent = (up.refs.length) + '/' + (state.cfg.refs_max || 20);
  const items = [];
  const icon = (e) => e.kind === 'image'
    ? `<img src="${fileUrl(e.file)}" alt="">`
    : `<span>${e.kind === 'audio' ? '🎵' : '📄'}</span>`;
  (up.kulisse || []).forEach((e) => items.push(refItem(e, icon(e), 'kulisse')));
  (up.audio || []).forEach((e) => items.push(refItem(e, icon(e), 'audio')));
  (up.refs || []).forEach((e) => items.push(refItem(e, icon(e), 'refs')));
  $('#refsGrid').innerHTML = items.join('') || '<span class="mini">Noch keine Dateien — Kulisse, Fotos, Audio hochladen.</span>';
}
function refItem(e, ic, kind) {
  return `<div class="ref-item">${ic}<span class="nm" title="${e.name}">${e.name}</span><span class="x" data-unpin="${e.file}" data-kind="${kind}" title="entfernen">✕</span></div>`;
}

function transOpt(v) {
  return (state.cfg.transitions || []).map((t) =>
    `<option value="${t.id}"${t.id === v ? ' selected' : ''}>${t.label}</option>`).join('');
}
function fxOpt(v) {
  return `<option value="">kein Effekt</option>` + (state.cfg.effects || []).map((e) =>
    `<option value="${e.id}"${e.id === v ? ' selected' : ''}>${e.label}</option>`).join('');
}
function lookOpt(v) {
  return (state.cfg.looks || []).map((l) =>
    `<option value="${l.id}"${l.id === v ? ' selected' : ''}>${l.label}</option>`).join('');
}

function resolvedPhotos(sc) {
  if (sc.photoCount === 0) return 0;
  if (sc.photoCount) return Math.max(1, Math.min(3, sc.photoCount));
  return (sc.duration || 1) >= (state.cfg.scene_sec.long_at || 15) ? 3 : 2;
}
function fmtTime(sec) {
  const x = Math.max(0, Math.round(sec));
  return String(Math.floor(x / 60)).padStart(2, '0') + ':' + String(x % 60).padStart(2, '0');
}
function sceneStart(i) {
  let t = 0;
  const scs = state.project.scenes || [];
  for (let k = 0; k < i && k < scs.length; k++) t += scs[k].duration || 0;
  return t;
}
function sceneCard(sc, i) {
  const pc = resolvedPhotos(sc);
  const t0 = sceneStart(i);
  const t1 = t0 + (sc.duration || 6);
  const cams = state.cfg.camera;
  const ecam = effCam(sc);
  const opt = (arr, v) => arr.map((x) => `<option value="${x}"${x === v ? ' selected' : ''}>${x}</option>`).join('');
  const pics = (sc.pics || []).map((p) => `<img src="${fileUrl('pics/' + p)}" data-pic="${p}" title="klicken zum Öffnen">`).join('');
  const picsB = (sc.picsB || []).map((p) => `<img class="bvar" src="${fileUrl('picsB/' + p)}" title="Variante B">`).join('');
  const sfiles = (sc.files || []).map((f) => f.kind === 'image'
    ? `<img src="${fileUrl(f.file)}" title="${attr(f.name)}">`
    : `<a class="link" href="${fileUrl(f.file)}" target="_blank" title="${attr(f.name)}">📎 ${attr(f.name.slice(0, 16))}</a>`).join('');
  const imgRefs = (sc.files || []).filter((f) => f.kind === 'image').length;
  const empty = (sc.pics && sc.pics.length) ? '' : `<div class="no-pic">${pc ? 'Foto ' + pc + '× — auf GENERATE PICS' : '0 Fotos gewählt — nur Video/Text'}</div>`;
  return `
<div class="scene-card" data-scene="${sc.id}" draggable="true">
  <div class="scene-head">
    <div class="scene-num">${i + 1}</div>
    <span class="scene-time badge gold" title="Position im Film">${fmtTime(t0)}–${fmtTime(t1)}</span>
    <div class="dur-wrap">
      <span class="mini">Dauer</span>
      <input type="range" min="1" max="15" step="1" value="${sc.duration || 6}" data-field="duration" style="flex:1">
      <span class="badge gold"><b class="dur-out">${sc.duration || 6}</b> s</span>
    </div>
    <select data-field="photoCount" style="width:118px" title="Fotos pro Szene — auto: 2, ab 15 s 3">
      <option value=""${sc.photoCount == null ? ' selected' : ''}>Fotos: auto</option>
      <option value="0"${sc.photoCount === 0 ? ' selected' : ''}>0 Fotos</option>
      <option value="2"${sc.photoCount === 2 ? ' selected' : ''}>2 Fotos</option>
      <option value="3"${sc.photoCount === 3 ? ' selected' : ''}>3 Fotos</option>
    </select>
    <span class="badge">${pc} Fotos</span>
    <button class="rm" data-remove="${sc.id}" title="Szene entfernen">✕</button>
  </div>
  <div class="scene-castline">
    <label>👤 Personen<span class="help" data-tip="Wer ist in der Szene — z. B. „Max, Lena“. Die Regie-Analyse erkennt das automatisch aus dem Drehbuch.">?</span><input data-field="persons" value="${attr(sc.persons || '')}" placeholder="Personen in der Szene…"></label>
    <label>🎭 Artist<span class="help" data-tip="Künstler/Persona der Szene (Musik-Artist, News-Sprecher …) — für Face-Lock und Auftritt.">?</span><input data-field="artist" value="${attr(sc.artist || '')}" placeholder="Artist / Persona…"></label>
  </div>
  <label class="scene-text">Szenentext (Drehbuch)<span class="help" data-tip="Ganz normaler Drehbuch-Text der Szene (0–15 s). Die Analyse füllt daraus automatisch alle Details unten (Winkel, Effekte, Tag/Ort …).">?</span>
    <textarea data-field="text" rows="3" placeholder="Was passiert in der Szene — ganz normales Drehbuch…">${attr(sc.text || sc.what || '')}</textarea>
  </label>
  <details class="scene-details"><summary>⚙️ Details — werden von der Analyse automatisch gefüllt</summary>
    <div class="scene-grid">
      <label>Was (Kurzform)<span class="help" data-tip="Kurzform der Handlung — fließt direkt in den Bild-Prompt.">?</span><input data-field="what" value="${attr(sc.what)}" placeholder="Kurzform der Handlung…"></label>
      <label>Wann<span class="help" data-tip="Tageszeit, Epoche oder Timing — z. B. „Nacht“, „80er“, „im Finale“.">?</span><input data-field="when" value="${attr(sc.when)}" placeholder="Tageszeit, Epoche, Timing…"></label>
      <label>Wo<span class="help" data-tip="Ort oder Kulisse der Szene — z. B. „Bühne“, „Dachkante“, „Studio“.">?</span><input data-field="where" value="${attr(sc.where)}" placeholder="Ort, Kulisse…"></label>
      <label>Look / Bildsprache<span class="help" data-tip="Bildsprache + Stimmung — z. B. „neon, hart, kontrastreich“. Wird direkt in den Bild-Prompt übernommen.">?</span><input data-field="look" value="${attr(sc.look)}" placeholder="Bildsprache, Stimmung…"></label>
    </div>
    <label>Kamera-Preset (überschreibt Global)<span class="help" data-tip="Setzt Bewegung+Winkel+Objektiv+Licht für NUR diese Szene. „(Global)“ = Einstellung aus der Seitenleiste gilt.">?</span>
      <select data-field="camPreset">
        <option value="">(Global${state.project.cameraPreset ? ' — ' + attr(((state.cfg.camera_presets || []).find((p) => p.id === state.project.cameraPreset) || {}).label || '') : ''})</option>
        ${(state.cfg.camera_presets || []).map((p) => `<option value="${p.id}"${sc.cameraPreset === p.id ? ' selected' : ''}>${p.label}</option>`).join('')}
      </select>
    </label>
    <div class="scene-cams">
      <label>Kamera-Bewegung<select data-field="cam.movement">${opt(cams.movement, ecam.movement)}</select></label>
      <label>Winkel<select data-field="cam.angle">${opt(cams.angle, ecam.angle)}</select></label>
      <label>Objektiv<select data-field="cam.lens">${opt(cams.lens, ecam.lens)}</select></label>
      <label>Licht<select data-field="cam.light">${opt(cams.light, ecam.light)}</select></label>
    </div>
    <div class="scene-cams" style="grid-template-columns:1fr 1fr 1fr">
      <label>Übergang (in diese Szene)<span class="help" data-tip="Wie von der VORHERIGEN in DIESE Szene geschnitten wird — pro Szene einzeln einstellbar.">?</span><select data-field="transition">${transOpt(sc.transition || 'crossfade')}</select></label>
      <label>Effekt<span class="help" data-tip="Bild-Look nur für diese Szene — z. B. Filmkorn, Glitch, Zeitlupe.">?</span><select data-field="effect">${fxOpt(sc.effect || '')}</select></label>
      <label>🎬 Film-Look<span class="help" data-tip="Color-Grading nur für diese Szene — z. B. Warm, Teal &amp; Orange, Vintage. Leer = globaler Look aus der Style-Seite.">?</span><select data-field="lookPreset"><option value="">Global</option>${lookOpt(sc.lookPreset || '')}</select></label>
    </div>
    <div class="cast-row"><span class="mini">Cast:</span>${(state.project.cast || []).map((c) => `<button class="chip${(sc.cast || []).includes(c.id) ? ' active' : ''}" data-scenecast="${c.id}">${attr(c.name)}</button>`).join('') || '<span class="mini">— (Cast in 1b anlegen)</span>'}</div>
    <label style="margin-top:8px">Lipsync-Text für diese Szene<span class="help" data-tip="Sprechtext dieser Szene — Basis für Untertitel, Voice-Over und Lippen-Sync. Bei Musikvideo = Songtext-Passage.">?</span>
      <input data-field="lipsync.text" value="${attr((sc.lipsync || {}).text)}" placeholder="Sprechertext dieser Szene (für News oder Musikvideo)…">
    </label>
  </details>
  <div class="scene-pics">${pics}${empty}${sfiles}<button class="ghost" data-scenelink="${sc.id}" title="Referenz-Datei zu dieser Szene — max. 3 Bilder pro Szene">＋ Referenz</button><span class="mini">${imgRefs}/3 Referenzen</span></div>
  ${picsB ? `<div class="mini" style="margin-top:6px">Variante B (Style-Test):</div><div class="scene-pics">${picsB}</div>` : ''}
  <div class="scene-comments">${((state.project.comments || []).filter((c) => c.scene === sc.id)).map((c) => `<span class="comment-chip" title="${attr(c.by + ' · ' + new Date(c.at).toLocaleString())}">💬 ${attr(c.text)}</span>`).join('')}<button class="ghost mini" data-scenecomment="${sc.id}" title="Kommentar zu dieser Szene (Team-Review)">💬</button></div>
</div>`;
}
function attr(s) {
  return String(s == null ? '' : s).replace(/&/g, '&amp;').replace(/"/g, '&quot;').replace(/</g, '&lt;');
}

function renderScenes() {
  const scenes = state.project.scenes || [];
  $('#sceneList').innerHTML = scenes.map(sceneCard).join('');
  updateTotals();
  renderTimeline();
}
function renderTimeline() {
  const el = $('#tlScenes');
  if (!el) return;
  const scenes = state.project.scenes || [];
  const total = scenes.reduce((a, s) => a + (s.duration || 0), 0) || 1;
  el.innerHTML = scenes.map((s, i) => {
    const w = Math.max(2, ((s.duration || 0) / total) * 100);
    return `<div class="tl-block" style="flex:0 0 ${w}%" title="${attr((i + 1) + ' · ' + (s.what || '') + ' · ' + (s.duration || 0) + 's')}" data-tl="${s.id}">${i + 1}</div>`;
  }).join('');
}
function relTime(t) {
  if (!t) return '';
  const d = Date.now() - t;
  if (d < 60000) return 'gerade eben';
  if (d < 3600000) return 'vor ' + Math.round(d / 60000) + ' Min';
  if (d < 86400000) return 'vor ' + Math.round(d / 3600000) + ' h';
  return 'vor ' + Math.round(d / 86400000) + ' T';
}
function renderInsights() {
  const box = $('#insightsBox');
  if (!box) return;
  const items = allPlanItems();
  const sent = items.filter((i) => i.status === 'sent').length;
  const due = items.filter((i) => String(i.status || '').startsWith('due')).length;
  const failed = items.filter((i) => String(i.status || '').startsWith('fehlgeschlagen')).length;
  const projs = state.projects || [];
  const pics = projs.reduce((a, p) => a + (p.scenes || 0), 0);
  const done = projs.filter((p) => p.videoDone).length;
  const byDay = {};
  items.forEach((i) => {
    if (!i.at) return;
    const d = new Date(i.at);
    const day = ['So', 'Mo', 'Di', 'Mi', 'Do', 'Fr', 'Sa'][d.getDay()];
    byDay[day] = (byDay[day] || 0) + 1;
  });
  const bestDay = Object.entries(byDay).sort((a, b) => b[1] - a[1])[0];
  // 📈 Analytics-Empfehlungen (manuell gespeiste Views/Likes)
  const an = (state.project && state.project.analytics) || [];
  let anLine = '';
  if (an.length) {
    const byPlat = {};
    const byHour = {};
    an.forEach((e) => {
      byPlat[e.platform] = byPlat[e.platform] || { v: 0, n: 0 };
      byPlat[e.platform].v += e.views || 0;
      byPlat[e.platform].n++;
      const d = new Date(e.at);
      if (!isNaN(d.getTime())) {
        const day = ['So', 'Mo', 'Di', 'Mi', 'Do', 'Fr', 'Sa'][d.getDay()];
        byHour[day] = byHour[day] || { v: 0, n: 0 };
        byHour[day].v += e.views || 0;
        byHour[day].n++;
      }
    });
    const bestPlat = Object.entries(byPlat).sort((a, b) => (b[1].v / b[1].n) - (a[1].v / a[1].n))[0];
    const bestA = Object.entries(byHour).sort((a, b) => (b[1].v / b[1].n) - (a[1].v / a[1].n))[0];
    anLine = '📈 Analytics (' + an.length + ' Posts): beste Plattform ' + (bestPlat ? bestPlat[0] + ' (~' + Math.round(bestPlat[1].v / bestPlat[1].n) + ' Views)' : '—') + (bestA ? ' · bester Tag ' + bestA[0] + ' (~' + Math.round(bestA[1].v / bestA[1].n) + ' Views)' : '');
  }
  // 🧪 A/B-Sieger aus Analytics (Einträge mit A/B-Marker)
  const exps = (state.project && state.project.experiments) || [];
  let expLine = '';
  if (exps.length && an.length) {
    const e = exps[exps.length - 1];
    const va = an.filter((x) => x.ab === 'A').reduce((a, x) => a + (x.views || 0), 0);
    const vb = an.filter((x) => x.ab === 'B').reduce((a, x) => a + (x.views || 0), 0);
    if (va || vb) expLine = '🧪 A/B-Experiment (' + e.platform + '): A ' + va + ' vs B ' + vb + ' Views → ' + (va === vb ? 'noch offen' : (va > vb ? 'A führt — Variante A als Standard nehmen' : 'B führt — Variante B als Standard nehmen'));
  }
  box.innerHTML = [
    '📁 ' + projs.length + ' Projekte · ' + done + ' mit fertigem Video · ' + pics + ' Szenen gesamt',
    '📅 Planung: ' + items.length + ' Postings · ' + sent + ' gesendet · ' + due + ' fällig · ' + failed + ' fehlgeschlagen',
    bestDay ? '⭐ Dein stärkster Posting-Tag: ' + bestDay[0] + ' (' + bestDay[1] + ' Postings)' : '⭐ Noch keine Posting-Muster — Plane ein paar Termine, dann erscheinen Empfehlungen.',
    anLine || '📈 Noch keine Analytics — Views/Likes unten eintragen, dann werden Zeiten & Plattformen empfohlen.',
    expLine,
    (state.cfg && state.cfg.providers && state.cfg.providers.image && state.cfg.providers.image.endpoint) ? '🖼 Bild-KI: aktiv (echte Fotos)' : '🖼 Bild-KI: Placeholder — unter ⚙️ Provider binden für echte Fotos',
    (state.cfg && state.cfg.providers && state.cfg.providers.video && state.cfg.providers.video.endpoint) ? '🎬 Video-KI: aktiv (echte Bewegungs-Clips)' : '🎬 Video-KI: Foto-Clips mit Ken-Burns — unter ⚙️ Provider binden',
  ].filter(Boolean).map((l) => '<div>' + l + '</div>').join('');
}
function renderMusic() {
  const m = (state.project && state.project.music) || {};
  if ($('#musicInfo')) $('#musicInfo').textContent = m.file ? '🎵 Aktiv: ' + m.file + ' · Lautstärke ' + Math.round((m.volume != null ? m.volume : 0.25) * 100) + '%' + (m.duck !== false ? ' · Ducking an' : '') : 'Keine Musik gesetzt — läuft beim Rendern unter die Stimme.';
  if ($('#musicVol')) $('#musicVol').value = m.volume != null ? m.volume : 0.25;
  if ($('#musicDuck')) $('#musicDuck').checked = m.duck !== false;
  const sx = (state.project && state.project.sfx) || {};
  if ($('#sfxOn')) $('#sfxOn').checked = !!sx.enabled;
  if ($('#sfxType')) $('#sfxType').value = sx.type || 'whoosh';
  if ($('#sfxVol')) $('#sfxVol').value = sx.volume != null ? sx.volume : 0.6;
}
function profileCheck() {
  const out = [];
  const p = (state.cfg.profiles || []).find((x) => x.id === state.project.exportProfile);
  if (!p) {
    out.push({ ok: false, msg: 'Kein Plattform-Profil gewählt — Sidebar → Style → Plattform-Profil.' });
    return out;
  }
  const res = (state.project.style && state.project.style.resolution) || '1280x720';
  out.push({ ok: res === p.w + 'x' + p.h, msg: 'Auflösung ' + res + ' (Profil ' + p.label + ')' });
  const fps = (state.project.style && state.project.style.fps) || 24;
  out.push({ ok: fps === p.fps, msg: 'FPS ' + fps + ' (Profil: ' + p.fps + ')' });
  const total = (state.project.scenes || []).reduce((a, s) => a + (s.duration || 0), 0);
  out.push({ ok: total <= p.maxDur, msg: 'Dauer ' + Math.round(total) + ' s (Limit ' + p.platform + ': ' + p.maxDur + ' s)' });
  out.push({ ok: (state.project.scenes || []).length > 0, msg: 'Szenen vorhanden' });
  return out;
}
// 🔁 n8n Flow-Vorlagen (Export-JSON zum Import in n8n)
const FLOWS = {
  autopush: {
    name: 'AURA · AutoPush → Plattformen',
    nodes: [
      { parameters: { path: 'aura-autopush', responseMode: 'onReceived' }, name: 'Webhook (AURA AutoPush)', type: 'n8n-nodes-base.webhook', typeVersion: 1, position: [0, 0] },
      { parameters: { content: '## AURA AutoPush\\nPost-Daten von der Content Creation Factory weiterleiten (YouTube/TikTok/Instagram via deiner Nodes).', height: 200, width: 360 }, name: 'Hinweis', type: 'n8n-nodes-base.stickyNote', typeVersion: 1, position: [-220, -120] },
      { parameters: { respondWith: 'json', responseBody: '{\"ok\":true}' }, name: 'OK an AURA', type: 'n8n-nodes-base.respondToWebhook', typeVersion: 1, position: [240, 0] }
    ],
    connections: { 'Webhook (AURA AutoPush)': { main: [[{ node: 'OK an AURA', type: 'main', index: 0 }]] } }
  },
  scrape: {
    name: 'AURA · Quellen-Scraper-Bridge',
    nodes: [
      { parameters: { path: 'aura-sources', responseMode: 'lastNode' }, name: 'Webhook (/sources/fetch Bridge)', type: 'n8n-nodes-base.webhook', typeVersion: 1, position: [0, 0] },
      { parameters: { content: '## Scraper-Bridge\\nAntwortet {\\\"items\\\":[{\\\"title\\\",\\\"url\\\",\\\"note\\\"}]} an AURA (⚙️ → Bindings → scraper).', height: 200, width: 360 }, name: 'Hinweis', type: 'n8n-nodes-base.stickyNote', typeVersion: 1, position: [-220, -120] },
      { parameters: { jsCode: 'return [{ json: { items: [] } }];' }, name: 'Sammeln', type: 'n8n-nodes-base.code', typeVersion: 2, position: [240, 0] }
    ],
    connections: { 'Webhook (/sources/fetch Bridge)': { main: [[{ node: 'Sammeln', type: 'main', index: 0 }]] } }
  },
  cloud: {
    name: 'AURA · Cloud-Export-Bridge (Dropbox/Drive)',
    nodes: [
      { parameters: { path: 'aura-cloud', responseMode: 'lastNode' }, name: 'Webhook (/cloud-export Bridge)', type: 'n8n-nodes-base.webhook', typeVersion: 1, position: [0, 0] },
      { parameters: { content: '## Cloud-Export\\nEmpfängt {filename, data(base64)} und legt es in Dropbox/Drive ab (⚙️ → Bindings → cloud_export).', height: 200, width: 360 }, name: 'Hinweis', type: 'n8n-nodes-base.stickyNote', typeVersion: 1, position: [-220, -120] },
      { parameters: { respondWith: 'json', responseBody: '{\"ok\":true}' }, name: 'OK an AURA', type: 'n8n-nodes-base.respondToWebhook', typeVersion: 1, position: [240, 0] }
    ],
    connections: { 'Webhook (/cloud-export Bridge)': { main: [[{ node: 'OK an AURA', type: 'main', index: 0 }]] } }
  }
};
function updateTotals() {
  const scenes = state.project.scenes || [];
  const total = scenes.reduce((a, s) => a + (parseInt(s.duration, 10) || 0), 0);
  $('#totalInfo').textContent = `${scenes.length} Szenen · Gesamt ${fmt(total)} (${total}s) — keine Grenze`;
}
function fmt(sec) {
  sec = Math.round(sec);
  return Math.floor(sec / 60) + ':' + String(sec % 60).padStart(2, '0');
}

function renderLipsync() {
  const l = state.project.lipsync || {};
  $('#lipsyncText').value = l.text || '';
  $$('#lipsyncMode .chip').forEach((b) => b.classList.toggle('active', b.dataset.mode === (l.mode || 'news')));
  const a = state.project.audio || {};
  $('#bpmInput').value = a.bpm || 120;
  $('#audioInfo').textContent = a.analysis
    ? `Analyse: ${a.analysis.kind} · ${a.analysis.duration ? a.analysis.duration + ' s' + (a.analysis.exact ? '' : ' (Schätzung)') : 'Dauer unbekannt'}`
    : (a.file ? 'Audio geladen — „Audio analysieren" drücken.' : '');
}

function renderProduction() {
  const p = state.project.production || {};
  if (p.videoDone && p.edl) {
    buildPlayer(p.edl, p.total);
    $('#playerBox').hidden = false;
    $('#storyboardLink').href = fileUrl('storyboard.html');
    $('#manifestLink').href = fileUrl('manifest.json');
    $('#renderLink').href = fileUrl('render.sh');
    $('#prodStatus').textContent = `Film bereit: ${fmt(p.total)} · Clips 1–15 s nahtlos verkettet, Fade-In/Out aktiv.`;
    $('#prodStatus').style.color = 'var(--ok)';
  }
}

// ---------------- Vibe · Cast · Personas ----------------
function faceSeed(id) {
  let h = 2166136261 >>> 0;
  const s = String(id || '');
  for (let i = 0; i < s.length; i++) { h ^= s.charCodeAt(i); h = Math.imul(h, 16777619); }
  return (h >>> 0).toString(16).padStart(8, '0');
}
async function loadPersonas() {
  const r = await api('/personas');
  state.personas = r.personas || [];
}
function personaFileUrl(pid, rel) {
  return `${API}/persona-files/${pid}/${rel}?token=${encodeURIComponent(state.token)}`;
}
function currentVibe() {
  return (state.cfg.vibes || []).find((v) => v.id === state.project.vibe) || null;
}
function renderVibeCast() {
  const v = state.project.vibe;
  const chip = (x) => `<button class="chip${v === x.id ? ' active' : ''}" data-vibe="${x.id}">${x.label}</button>`;
  const musik = state.cfg.vibes.filter((x) => x.kind === 'musik');
  const faceless = state.cfg.vibes.filter((x) => x.kind === 'faceless');
  $('#vibeChips').innerHTML =
    `<div class="vibe-group"><div class="mini">🎵 Musikvideo-Genre</div><div class="chips">${musik.map(chip).join('')}</div></div>` +
    `<div class="vibe-group"><div class="mini">🎬 Faceless-Format</div><div class="chips">${faceless.map(chip).join('')}</div></div>`;
  const vv = currentVibe();
  $('#vibeInfo').textContent = vv
    ? `Vibe „${vv.label}" aktiv · empfohlene Szenenlänge ~${vv.pace} s${vv.beat ? ' · Schnitte auf Beat („an BPM koppeln")' : ''} · ${vv.hint}`
    : 'Kein Vibe gewählt — Style + Kamera regeln den Look.';

  const cast = state.project.cast || [];
  $('#castList').innerHTML = cast.map((c) => `
<div class="persona-card" data-castcard="${c.id}">
  <div class="p-head">
    <span class="p-dot" style="background:${attr(c.color || '#7b5cff')}"></span>
    <input data-cfield="name" value="${attr(c.name)}" style="width:150px" title="Name — z. B. Artist 1">
    <span class="badge">FACE LOCK ${faceSeed(c.id)}</span>
    ${c.faceFile ? `<img class="p-thumb" src="${fileUrl(c.faceFile)}" alt="">` : ''}
    <button class="rm" data-crm="${c.id}" title="entfernen">✕</button>
  </div>
  <input data-cfield="face" value="${attr(c.face || '')}" placeholder="Gesicht — strikte Beschreibung (wird in JEDER Generierung beibehalten)">
  <input data-cfield="outfit" value="${attr(c.outfit || '')}" placeholder="Outfit / Style">
  <input data-cfield="voiceDesc" value="${attr(c.voiceDesc || '')}" placeholder="Stimme — Beschreibung für gleiche Qualität überall">
  <div class="row" style="margin:2px 0 0">
    <button class="ghost" data-cface="${c.id}">📷 Gesicht-Referenz</button>
    <button class="ghost" data-csave="${c.id}">🔒 als Persona sichern</button>
  </div>
</div>`).join('') || '<span class="mini">Noch kein Cast — „+ Artist" fügt agierende Personen hinzu (Artist 1, Artist 2, Artist 3 …). Gesichter werden strikt beibehalten.</span>';

  $('#personaList').innerHTML = state.personas.map((p) => `
<div class="persona-card" data-pid="${p.id}">
  <div class="p-head">
    ${p.assets && p.assets.avatar ? `<img class="p-thumb" src="${personaFileUrl(p.id, p.assets.avatar)}" alt="">` : `<span class="p-dot" style="background:${attr(p.color || '#7b5cff')}"></span>`}
    <input data-pfield="name" value="${attr(p.name)}" style="width:150px">
    <span class="badge gold">${attr(p.typ)}</span>
    <span class="badge">LOCK ${p.faceSeed || faceSeed(p.id)}</span>
    <button class="rm" data-padd="${p.id}" title="in Cast übernehmen">→ Cast</button>
  </div>
  <input data-pfield="face" value="${attr(p.face || '')}" placeholder="Gesicht — strikte Beschreibung">
  <input data-pfield="outfit" value="${attr(p.outfit || '')}" placeholder="Outfit / Style">
  <input data-pfield="voice.desc" value="${attr((p.voice && p.voice.desc) || '')}" placeholder="Stimme — Beschreibung">
  <div class="row" style="margin:2px 0 0">
    <button class="ghost" data-pface="${p.id}">📷 Gesicht-Ref</button>
    <button class="ghost" data-pvoice="${p.id}">🎙️ Stimmen-Sample</button>
    ${(p.assets && p.assets.face) ? `<img class="p-thumb" src="${personaFileUrl(p.id, p.assets.face)}" alt="">` : ''}
    ${(p.voice && p.voice.sample) ? '<span class="mini">🎙️ Sample gespeichert</span>' : ''}
  </div>
</div>`).join('') || '<span class="mini">Bibliothek leer — Personas sind account-gebunden und bleiben langfristig gespeichert: gleiches Gesicht, gleiche Stimme, gleiche Qualität.</span>';
}
function applyVibe(id) {
  state.project.vibe = id;
  const vv = currentVibe();
  if (vv) {
    if (vv.camera) state.project.camera = Object.assign({}, state.project.camera, vv.camera);
    if (vv.transition) state.project.transitionDefault = vv.transition;
    if (vv.effect) (state.project.scenes || []).forEach((s) => { if (!s.effect) s.effect = vv.effect; });
  }
  touch();
  renderCamera();
  renderSchnitt();
  renderVibeCast();
}
function bpmSync() {
  const bpm = parseInt($('#bpmInput').value, 10) || 120;
  const beat = 60 / bpm;
  (state.project.scenes || []).forEach((s) => {
    const beats = Math.max(1, Math.round((s.duration || 6) / beat));
    s.duration = Math.max(1, Math.min(15, Math.round(beats * beat)));
  });
  touch();
  renderScenes();
  $('#prodStatus').textContent = `Szenen an ${bpm} BPM gekoppelt ✓`;
  $('#prodStatus').style.color = 'var(--ok)';
}
function ensureCast(name) {
  const cast = state.project.cast = state.project.cast || [];
  let c = cast.find((x) => x.name.toLowerCase() === String(name).toLowerCase());
  if (!c) {
    c = {
      id: 'c' + Date.now().toString(36) + Math.random().toString(36).slice(2, 6),
      name: String(name).slice(0, 60), face: '', outfit: '', voiceDesc: '', faceFile: '',
      color: '#' + ((Math.random() * 0xffffff) | 0).toString(16).padStart(6, '0')
    };
    cast.push(c);
  }
  return c;
}

// ---------------- Content-Analyse (1–10 Sterne + „was fehlt") ----------------
function analyzeContent() {
  const p = state.project;
  const missing = [];
  let score = 10;
  const scenes = p.scenes || [];
  const total = scenes.reduce((a, s) => a + (s.duration || 0), 0);
  const fmt = (state.cfg.formats || []).find((f) => f.id === p.format) || {};
  const vibe = (state.cfg.vibes || []).find((v) => v.id === p.vibe);
  const deduct = (pts, msg) => { score -= pts; missing.push(msg); };

  if (!scenes.length) deduct(5, 'Keine Szenen — Szenen anlegen oder Drehbuch importieren.');
  if (scenes.length && total === 0) deduct(3, 'Szenen haben keine Dauer.');
  const noWhat = scenes.filter((s) => !(s.what || '').trim()).length;
  if (noWhat) deduct(Math.min(2, noWhat * 0.5), noWhat + '× „Was passiert" fehlt — je konkreter, desto besser die Bilder.');
  const noLook = scenes.filter((s) => !(s.look || '').trim()).length;
  if (noLook && scenes.length) deduct(Math.min(1, noLook * 0.25), '„Wie die Szene aussehen soll" in ' + noLook + ' Szene(n) ausfüllen.');
  if (!p.vibe) deduct(1, 'Kein Vibe/Genre gewählt — setzt Kamera, Schnitt + Bildstimmung.');
  if (!p.format) deduct(0.5, 'Output-Format wählen (YouTube/TikTok/Reels).');
  const cast = p.cast || [];
  if (cast.length && cast.some((c) => !(c.face || '').trim())) deduct(1, 'Cast: Gesichter beschreiben — sonst kein strikter Face-Lock.');
  const withText = scenes.filter((s) => ((s.lipsync && s.lipsync.text) || '').trim()).length;
  if (scenes.length && p.lipsync && (p.lipsync.mode === 'musik' || p.lipsync.mode === 'news') && withText / scenes.length < 0.5) {
    deduct(1, 'Sprechtexte (Lipsync) fehlen — wichtig für Untertitel + Voice-Over.');
  }
  const up = p.uploads || {};
  if (!(up.refs || []).length && !(up.kulisse || []).length) deduct(0.5, 'Keine Referenzen/Kulisse — Vorlagen-Material macht die Bilder besser.');
  if (vibe && vibe.beat && !p.audio.bpm) deduct(0.5, 'BPM für Beat-Schnitt setzen („Audio analysieren").');
  if (fmt.max && total > fmt.max + 0.5) deduct(1, 'Laufzeit ' + total + 's > ' + fmt.label + '-Max (' + fmt.max + 's) — kürzen oder „Als Short ableiten".');
  if (!p.fade || (!p.fade.in && !p.fade.out)) deduct(0.5, 'Fade-Out aktivieren — Film endet sonst hart.');

  score = Math.max(1, Math.min(10, Math.round(score)));
  return { score, missing };
}

function renderAnalysis(mode) {
  const { score, missing } = analyzeContent();
  const el = $('#analysisBox');
  el.hidden = false;
  const stars = Array.from({ length: 10 }, (_, i) => `<span class="${i < score ? '' : 'off'}">★</span>`).join('');
  el.innerHTML = `
    <div class="row" style="margin:0">
      <b>Content-Analyse</b>
      <span class="stars">${stars}</span>
      <b>${score}/10</b>
      <span class="spacer"></span>
      ${missing.length ? '' : '<span class="mini" style="color:var(--ok)">✔ Alles bereit — Top-Output wahrscheinlich.</span>'}
    </div>
    ${missing.length ? '<ul>' + missing.map((m) => '<li>⚠ ' + attr(m) + '</li>').join('') + '</ul>' : ''}
    <div class="row" style="margin:6px 0 0">
      ${mode === 'confirm' && score < 8 ? '<button class="primary" id="btnAnalyzeGo">▶ Trotzdem generieren</button><button class="ghost" id="btnAnalyzeCancel">Abbrechen</button>' : ''}
      <label class="mini" style="display:flex;gap:6px;align-items:center">
        <input type="checkbox" id="analyzeDontShow" style="width:auto" ${localStorage.getItem('aura2_noAnalysis') === '1' ? 'checked' : ''}> Nicht mehr anzeigen
      </label>
    </div>`;
  const dn = $('#analyzeDontShow');
  if (dn) dn.addEventListener('change', (e) => {
    localStorage.setItem('aura2_noAnalysis', e.target.checked ? '1' : '0');
    const setA = $('#setAnalysis');
    if (setA) setA.checked = !e.target.checked;
  });
  el.scrollIntoView({ behavior: 'smooth', block: 'center' });
  return score;
}

function preGenCheck() {
  return new Promise((resolve) => {
    if (localStorage.getItem('aura2_noAnalysis') === '1') { resolve(true); return; }
    const score = renderAnalysis('confirm');
    if (score >= 8) { resolve(true); return; }
    const go = $('#btnAnalyzeGo');
    const cancel = $('#btnAnalyzeCancel');
    if (go) go.addEventListener('click', () => { $('#analysisBox').hidden = true; resolve(true); });
    if (cancel) cancel.addEventListener('click', () => {
      $('#prodStatus').textContent = 'Generierung abgebrochen — die Analyse zeigt, was den Output noch besser macht.';
      $('#prodStatus').style.color = 'var(--warn)';
      resolve(false);
    });
  });
}

// ---------------- Media Board (alle generierten Inhalte pro Projekt) ----------------
function fileUrlFor(pid, rel) {
  return `${API}/files/${pid}/${rel}?token=${encodeURIComponent(state.token)}`;
}
let _mediaState = { pid: null, r: null, q: '' };
function paintMediaBoard() {
  const { pid, r, q } = _mediaState;
  if (!r) return;
  const ql = String(q || '').toLowerCase();
  const hit = (x) => !ql || JSON.stringify(x).toLowerCase().indexOf(ql) >= 0;
  const it = r.items || {};
  const fmtSize = (n) => n > 1048576 ? (n / 1048576).toFixed(1) + ' MB' : n > 1024 ? Math.round(n / 1024) + ' KB' : n + ' B';
  const when = (t) => new Date(t).toLocaleString('de-DE', { day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' });
  const group = (title, items, render) => {
    const f = (items || []).filter(hit);
    return f.length
      ? `<h3 class="media-h">${title} <small>(${f.length})</small></h3><div class="media-grid">${f.map(render).join('')}</div>`
      : '';
  };
  const img = (x) => `<div class="media-cell"><img src="${fileUrlFor(pid, x.file)}" loading="lazy"><div class="mini">${attr(x.scene || '—')} · ${when(x.at)}</div></div>`;
  const file = (x, icon) => `<div class="media-cell file"><a class="link" href="${fileUrlFor(pid, x.file)}" target="_blank">${icon} ${attr(x.name.slice(0, 22))}</a><div class="mini">${fmtSize(x.size)} · ${when(x.at)}</div></div>`;
  const log = (r.log || []).filter(hit);
  $('#mediaBody').innerHTML =
    group('📸 Fotos (generiert)', it.pics, img) +
    group('🧪 Varianten B (Style-Test)', it.picsB, img) +
    group('🎬 Endprodukte & Untertitel', it.renders, (x) => file(x, x.name.endsWith('.mp4') ? '🎬' : '🔤')) +
    group('🎵 Audio & Voice-Over', (it.audio || []).concat(it.voice || []), (x) => file(x, '🎵')) +
    group('🖼 Thumbnail', it.thumbs, (x) => file(x, '🖼')) +
    group('📎 Referenzen', it.refs, (x) => file(x, '📎')) +
    '<h3 class="media-h">🕘 Verlauf — jede Generierung</h3>' +
    (log.map((l) => `<div class="member-row"><span>${attr(l.label || l.type)}</span><span class="mini">${when(l.at)}${l.file ? ' · ' + attr(l.file) : ''}</span></div>`).join('') ||
      '<div class="mini">Keine Treffer' + (ql ? ' für „' + attr(q) + '"' : ' — noch keine Generierungen protokolliert') + '.</div>');
}
async function openMediaBoard(projectId, name) {
  const pid = projectId || state.project.id;
  $('#mediaModal').hidden = false;
  $('#mediaProjName').textContent = name || state.project.name || '';
  $('#mediaBody').innerHTML = '<div class="mini">Lade Medien …</div>';
  try {
    const r = await api('/projects/' + pid + '/media');
    _mediaState = { pid, r, q: ($('#mediaFilter') && $('#mediaFilter').value) || '' };
    paintMediaBoard();
  } catch (e) {
    $('#mediaBody').innerHTML = '<div class="mini">' + attr(e.message) + '</div>';
  }
}

// ---------------- Kalender · Content-Quellen · Auto-Push ----------------
let calDate = new Date();
function allPlanItems() {
  const items = [];
  (state.projects || []).forEach((p) => (p._full && p._full.schedule ? p._full.schedule : []).forEach((s) => items.push(Object.assign({}, s, { proj: p.name }))));
  return items;
}
async function refreshPlanCache() {
  for (const p of state.projects || []) {
    try { p._full = await api('/projects/' + p.id); } catch (e) { /* egal */ }
  }
}
function renderCalendar() {
  const y = calDate.getFullYear(), m = calDate.getMonth();
  $('#calTitle').textContent = calDate.toLocaleString('de-DE', { month: 'long', year: 'numeric' });
  const startDow = (new Date(y, m, 1).getDay() + 6) % 7;
  const days = new Date(y, m + 1, 0).getDate();
  const items = allPlanItems();
  let cells = ['Mo', 'Di', 'Mi', 'Do', 'Fr', 'Sa', 'So'].map((d) => `<div class="cal-dow">${d}</div>`).join('');
  for (let i = 0; i < startDow; i++) cells += '<div class="cal-day empty"></div>';
  for (let d = 1; d <= days; d++) {
    const ds = y + '-' + String(m + 1).padStart(2, '0') + '-' + String(d).padStart(2, '0');
    const dayItems = items.filter((it) => String(it.at || '').slice(0, 10) === ds);
    cells += `<div class="cal-day${dayItems.length ? ' has' : ''}" data-calday="${ds}"><b>${d}</b>` +
      dayItems.map((it) => `<span class="cal-dot" title="${attr(it.note || '')}">• ${attr((it.note || it.platform || '').slice(0, 14))}</span>`).join('') + '</div>';
  }
  $('#calGrid').innerHTML = cells;
}
function renderDayItems(ds) {
  const items = allPlanItems().filter((it) => String(it.at || '').slice(0, 10) === ds);
  $('#calDay').innerHTML = items.length
    ? '<b>' + ds + '</b>' + items.map((it) => `<div class="member-row"><span>${attr(it.proj)} · ${attr(it.platform)} · ${String(it.at || '').slice(11, 16)}</span><span class="mini">${attr(it.note || '')} · ${attr(it.status || 'open')}</span></div>`).join('')
    : '<b>' + ds + '</b> — keine Postings geplant.';
}
function renderSources(list) {
  $('#srcList').innerHTML = (list || []).map((s, i) => `
    <div class="member-row">
      <b>${attr(s.name)}</b>
      <span class="mini">${attr(s.url)}${s.content ? ' · „' + attr(s.content.slice(0, 50)) + '…"' : ''}</span>
      <button class="ghost" data-srcfetch="${i}">Abrufen</button>
      <button class="ghost" data-srcdel="${i}" title="entfernen">✕</button>
    </div>`).join('') || '<div class="mini">Noch keine Quellen — URL + Name manuell eintragen oder Scraper-Endpoint in ⚙️ → Bindings („scraper“) binden.</div>';
}
async function loadSources() {
  try { const r = await api('/sources'); renderSources(r.sources); } catch (e) { /* egal */ }
}
function batchOn() { return localStorage.getItem('aura2_batch') === '1'; }

// ---------------- Format · Posting · Drehbuch-Analyse ----------------
function renderFormat() {
  const f = (state.cfg.formats || []).find((x) => x.id === state.project.format) || (state.cfg.formats || [])[0];
  if (!f) return;
  $('#formatSel').value = f.id;
  $('#formatInfo').textContent = `${f.ratio} · ${f.w}×${f.h}${f.max ? ' · max ' + f.max + ' s' : ''} · ${f.hint}`;
  const pw = $('#playerWrap');
  if (pw) pw.style.aspectRatio = `${f.w} / ${f.h}`;
}
function applyFormat(id) {
  const f = (state.cfg.formats || []).find((x) => x.id === id);
  if (!f) return;
  state.project.format = id;
  state.project.style.resolution = f.w + 'x' + f.h;
  touch();
  renderFormat();
}

function analyzeScript() {
  const raw = (($('#textImport').value || '') + '\n' + ($('#drehbuch').value || '')).trim();
  if (!raw) {
    $('#analyzeInfo').style.color = 'var(--err)';
    $('#analyzeInfo').textContent = 'Kein Drehbuch da — Text einfügen oder .txt hochladen.';
    return;
  }
  const has = (w) => new RegExp('(^|[^a-z0-9])' + String(w).replace(/[.*+?^${}()|[\]\\]/g, '\\$&') + '([^a-z0-9]|$)', 'i').test(raw);
  const found = [];

  // Output-Format
  const fmts = state.cfg.formats || [];
  let f = fmts.find((x) => (x.id.length > 2 && has(x.id)) || has(x.label.toLowerCase()));
  if (!f && /(tiktok|short|reel|hochkant|9\s*:\s*16)/i.test(raw)) f = fmts.find((x) => x.id === 'tiktok');
  if (!f && /(youtube|16\s*:\s*9|querformat)/i.test(raw)) f = fmts.find((x) => x.id === 'youtube');
  if (f) { applyFormat(f.id); found.push('Format ' + f.label); }

  // Vibe / Genre (inkl. Aliasse)
  let vibe = (state.cfg.vibes || []).find((x) => has(x.id) || has(x.label.toLowerCase()));
  if (!vibe && /r\s*&\s*b|rythm/i.test(raw)) vibe = (state.cfg.vibes || []).find((x) => x.id === 'rnb');
  if (!vibe && /\bnews\b|nachrichten/i.test(raw)) vibe = (state.cfg.vibes || []).find((x) => x.id === 'nachrichten');
  if (vibe) found.push('Vibe ' + vibe.label);

  // Style
  const s = (state.cfg.styles || []).find((x) => has(x.id) || has(x.label.toLowerCase()));
  if (s) { state.project.style.preset = s.id; found.push('Style ' + s.label); }

  // Effekte
  const fx = (state.cfg.effects || []).filter((x) => has(x.id) || has(x.label.toLowerCase()));
  if (fx.length) {
    state.project.fxGlobal = [...new Set([...(state.project.fxGlobal || []), ...fx.map((x) => x.id)])];
    found.push('FX ' + fx.map((x) => x.label).join('/'));
  }

  // Übergang
  const tr = (state.cfg.transitions || []).find((x) => has(x.id) || has(x.label.toLowerCase()));
  if (tr) { state.project.transitionDefault = tr.id; found.push('Übergang ' + tr.label); }

  // BPM
  const bpm = raw.match(/(\d{2,3})\s*bpm/i);
  if (bpm) { state.project.audio.bpm = parseInt(bpm[1], 10); found.push('BPM ' + bpm[1]); }

  // Fade
  if (/fade[\s-]?out|ausblenden/i.test(raw)) { found.push('Fade-Out'); }
  if (/fade[\s-]?in|einblenden/i.test(raw)) { found.push('Fade-In'); }

  // Titel
  const title = raw.match(/(?:titel|title|name)\s*:\s*(.+)/i);
  if (title) { state.project.name = title[1].trim().slice(0, 120); found.push('Titel „' + state.project.name + '“'); }

  // Szenen aus Text erzeugen, falls noch leer
  if (!(state.project.scenes || []).length) {
    const scenes = parseTextToScenes(raw, 6);
    scenes.forEach((sc) => {
      if (sc._castNames && sc._castNames.length) {
        sc.cast = sc._castNames.map((n) => ensureCast(n).id);
        delete sc._castNames;
      }
    });
    if (scenes.length) {
      state.project.scenes = scenes;
      found.push(scenes.length + ' Szenen (' + fmt(scenes.reduce((a, x) => a + (x.duration || 0), 0)) + ')');
    }
  }

  // Regie-Analyse: pro Szene ALLE leeren Felder aus dem Szenentext setzen (Winkel, Effekte, Tag/Ort, Personen …)
  let filled = 0;
  (state.project.scenes || []).forEach((sc) => {
    const before = JSON.stringify([sc.what, sc.when, sc.where, sc.look, sc.persons, sc.artist, sc.camera, sc.effect, sc.transition, (sc.lipsync || {}).text]);
    const o = { camera: {}, lipsync: { text: '' } };
    extractSceneBits(o, sc.text || sc.what || '');
    ['what', 'when', 'where', 'look', 'persons', 'artist', 'effect'].forEach((k) => {
      if (!sc[k] && o[k]) sc[k] = o[k];
    });
    if (!sc.cameraPreset && o.cameraPreset) sc.cameraPreset = o.cameraPreset;
    if (o.camera && Object.keys(o.camera).length) sc.camera = Object.assign({}, o.camera, sc.camera || {});
    if (!(sc.lipsync || {}).text && o.lipsync.text) sc.lipsync = { text: o.lipsync.text };
    if (o._castNames && !(sc.cast || []).length) sc.cast = o._castNames.map((n) => ensureCast(n).id);
    if (JSON.stringify([sc.what, sc.when, sc.where, sc.look, sc.persons, sc.artist, sc.camera, sc.effect, sc.transition, (sc.lipsync || {}).text]) !== before) filled++;
  });
  if (filled) found.push(filled + ' Szenen automatisch gefüllt (Kamera, Personen, Effekte, Tag/Ort …)');

  // Vibe zuletzt anwenden (setzt Kamera/Übergang/Effekt-Defaults auf die Szenen)
  if (vibe) applyVibe(vibe.id);

  touch(true);
  renderAll();
  $('#analyzeInfo').style.color = 'var(--ok)';
  $('#analyzeInfo').textContent = found.length
    ? '✓ Auto-Setup: ' + found.join(' · ') + ' — jetzt nur noch GENERATE PICS → ansehen → GENERATE LONG VIDEO.'
    : 'Keine Specs gefunden — Settings bleiben. Szenen prüfen, dann GENERATE PICS.';
}

async function doPost(key) {
  const p = (state.cfg.posting || {})[key];
  if (!p) return;
  const st = $('#prodStatus');
  if (p.endpoint) {
    st.textContent = 'Sende an ' + p.label + ' …';
    st.style.color = 'var(--dim)';
    try {
      const r = await fetch(p.endpoint, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          project: state.project.name,
          format: state.project.format,
          duration: (state.project.production && state.project.production.total) || 0,
          manifest: location.origin + fileUrl('manifest.json'),
          storyboard: location.origin + fileUrl('storyboard.html'),
          zip: location.origin + `${API}/projects/${state.project.id}/export.zip?token=${encodeURIComponent(state.token)}`
        })
      });
      st.textContent = r.ok ? 'Gesendet an ' + p.label + ' ✓ — Post läuft über deinen Account/Endpoint.' : 'Endpoint meldet HTTP ' + r.status;
      st.style.color = r.ok ? 'var(--ok)' : 'var(--err)';
    } catch (e) {
      st.textContent = 'Endpoint nicht erreichbar (CORS/Netz) — öffne ' + p.label + ' stattdessen.';
      st.style.color = 'var(--err)';
      if (p.open) window.open(p.open, '_blank');
    }
  } else {
    if (p.open) window.open(p.open, '_blank');
    st.textContent = p.label + ' geöffnet — dort hochladen. Fürs Direkt-Posten Endpoint eintragen (Seitenleiste).';
    st.style.color = 'var(--dim)';
  }
}

// ---------------- Startseite · Use Cases · Suiten · Easy Bind-In ----------------
function renderHome() {
  $('#usecaseGrid').innerHTML = (state.cfg.usecases || []).map((u) => `
<div class="home-card">
  <h4>${u.label}</h4>
  <div class="desc">${u.desc || ''}</div>
  <div class="row"><button class="primary" data-usecase="${u.id}">Öffnen</button></div>
</div>`).join('');

  const bnd = state.cfg.bindings || {};
  const bindCard = (s) => {
    const b = bnd[s.bind] || {};
    const on = !!b.endpoint;
    return `
<div class="home-card">
  <h4>${attr(s.label)} <span class="meta">${attr(s.meta || '')}</span></h4>
  <div class="desc">${attr(s.usecase || '')}</div>
  <div class="chain">Kette: ${attr(s.chain || '')}</div>
  <div class="row">
    <span class="status-dot ${on ? 'ok' : ''}" data-binddot="${attr(s.bind)}"></span>
    <span class="mini" data-bindmsg="${attr(s.bind)}">${on ? 'verbunden' : 'noch nicht eingerichtet — optional'}</span>
    <span class="spacer"></span>
    ${s.repo ? `<a class="link" href="${attr(s.repo)}" target="_blank">Repo ↗</a>` : ''}
  </div>
  <div class="row"><button class="ghost" data-bindtoggle="${attr(s.bind)}">${on ? 'Ändern' : 'Einrichten'}</button></div>
  <div class="bind-fields" data-bindfields="${attr(s.bind)}" hidden>
    <input data-bindep="${attr(s.bind)}" value="${attr(b.endpoint || '')}" placeholder="API-Endpunkt — z. B. ${attr(s.api_hint || '')}">
    <input data-bindtok="${attr(s.bind)}" value="${attr(b.token || '')}" placeholder="Token (optional)" type="password">
    <div class="row"><button class="ghost" data-bindcheck="${attr(s.bind)}">Bind &amp; Prüfen</button></div>
  </div>
</div>`;
  };
  $('#suiteGrid').innerHTML = (state.cfg.suites || []).map(bindCard).join('');
  $('#gpuGrid').innerHTML = (state.cfg.gpus || []).map(bindCard).join('');
}

function applyUseCase(id) {
  const u = (state.cfg.usecases || []).find((x) => x.id === id);
  if (!u) return;
  const p = u.preset || {};
  showStudio();
  if (p.format) applyFormat(p.format);
  if (p.vibe) applyVibe(p.vibe);
  if (p.lipsync) { state.project.lipsync.mode = p.lipsync; touch(); renderLipsync(); }
  if (p.focus === 'text') { const el = $('#textImport'); if (el) el.scrollIntoView({ behavior: 'smooth', block: 'center' }); }
  if (p.focus === 'cast') { const el = $('#castList'); if (el) el.scrollIntoView({ behavior: 'smooth', block: 'center' }); }
  $('#prodStatus').textContent = 'Use Case „' + u.label.replace(/^[^ ]+ /, '') + '" geladen — Settings stehen.';
  $('#prodStatus').style.color = 'var(--ok)';
}

async function bindAndCheck(bindId) {
  const ep = document.querySelector(`[data-bindep="${bindId}"]`);
  const tok = document.querySelector(`[data-bindtok="${bindId}"]`);
  const msg = document.querySelector(`[data-bindmsg="${bindId}"]`);
  const dot = document.querySelector(`[data-binddot="${bindId}"]`);
  const payload = { bindings: {} };
  payload.bindings[bindId] = { endpoint: (ep && ep.value.trim()) || '', token: (tok && tok.value.trim()) || '' };
  await api('/bindings', { method: 'PUT', body: payload });
  state.cfg.bindings = Object.assign({}, state.cfg.bindings, payload.bindings);
  if (!payload.bindings[bindId].endpoint) {
    if (dot) dot.className = 'status-dot warn';
    if (msg) msg.textContent = 'Endpoint leer — Platzhalter.';
    return;
  }
  if (msg) msg.textContent = 'prüfe …';
  const r = await api('/bindings/' + bindId + '/check', { method: 'POST' });
  if (dot) dot.className = 'status-dot ' + (r.ok ? 'ok' : 'err');
  if (msg) msg.textContent = r.detail + (r.ms ? ' · ' + r.ms + ' ms' : '');
}

async function preflightAll(target) {
  const r = await api('/preflight', { method: 'POST' });
  if (target) {
    if (r.ok) {
      target.textContent = 'Preflight ✓ — alle gesetzten Pipes/Tokens erreichbar, keine Abbruchgefahr.';
      target.style.color = 'var(--ok)';
    } else {
      const bad = r.results.filter((x) => !x.ok);
      target.textContent = 'Preflight-Warnungen (' + bad.length + '): ' + bad.map((x) => x.id + ' — ' + x.detail).join(' · ');
      target.style.color = 'var(--warn)';
    }
  }
  return r;
}

// ---------------- Native Funktionen: SRT · Post-Metadaten · Shorts-Ableitung ----------------
function downloadText(text, fname) {
  const a = document.createElement('a');
  a.href = URL.createObjectURL(new Blob([text], { type: 'text/plain;charset=utf-8' }));
  a.download = fname;
  a.click();
}
function srtTime(sec) {
  const ms = Math.round((sec % 1) * 1000);
  const s = Math.floor(sec) % 60, m = Math.floor(sec / 60) % 60, h = Math.floor(sec / 3600);
  return `${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')},${String(ms).padStart(3, '0')}`;
}
function genSRT() {
  const p = state.project;
  const edl = p.production && p.production.edl;
  if (!edl || !edl.length) {
    $('#prodStatus').textContent = 'Erst GENERATE LONG VIDEO — dann gibt die EDL die Zeiten vor.';
    $('#prodStatus').style.color = 'var(--err)';
    return;
  }
  let out = '', n = 1;
  edl.forEach((s) => {
    const text = (s.lipsync && s.lipsync.text) || s.what || '';
    if (!text) return;
    const parts = text.match(/[^.!?]+[.!?]*/g) || [text];
    const per = s.duration / parts.length;
    parts.forEach((t, i) => {
      out += n + '\n' + srtTime(s.start + i * per) + ' --> ' + srtTime(s.start + (i + 1) * per) + '\n' + t.trim() + '\n\n';
      n++;
    });
  });
  if (!out) {
    $('#prodStatus').textContent = 'Keine Texte in den Szenen — Lipsync-Text oder „Was passiert" ausfüllen.';
    $('#prodStatus').style.color = 'var(--err)';
    return;
  }
  downloadText(out, (p.name || 'untertitel').replace(/\s+/g, '_') + '.srt');
  $('#prodStatus').textContent = `SRT-Untertitel exportiert ✓ (${n - 1} Einträge)`;
  $('#prodStatus').style.color = 'var(--ok)';
}

function genMeta() {
  const p = state.project;
  const fmt = (state.cfg.formats || []).find((f) => f.id === p.format) || {};
  const vibe = (state.cfg.vibes || []).find((v) => v.id === p.vibe);
  const scenes = p.scenes || [];
  const topic = scenes.map((s) => s.what).filter(Boolean).slice(0, 3).join(' — ');
  const title = p.name || topic.slice(0, 60) || 'Neues Video';
  const cast = (p.cast || []).map((c) => c.name);
  const stop = new Set(['der', 'die', 'das', 'und', 'ein', 'eine', 'ist', 'im', 'in', 'den', 'dem', 'zu', 'mit', 'auf', 'fur', 'für', 'von', 'aus', 'an', 'am', 'als', 'wie', 'bei', 'nicht', 'auch', 'noch', 'uber', 'über', 'nach', 'vor', 'durch', 'um', 'bis', 'dass', 'sich', 'noch', 'wird', 'einem', 'einen']);
  const words = (scenes.map((s) => [s.what, s.look, s.where].join(' ')).join(' ').toLowerCase().match(/[a-zäöüß]{4,}/g) || []);
  const freq = {};
  words.forEach((w) => { if (!stop.has(w)) freq[w] = (freq[w] || 0) + 1; });
  const tags = Object.keys(freq).sort((a, b) => freq[b] - freq[a]).slice(0, 5);
  const base = ['#creedstreetstudio47', vibe ? '#' + vibe.id : '', fmt.id ? '#' + fmt.id : '', p.style ? '#' + p.style.preset : ''].filter(Boolean);
  const hashtags = [...new Set([...base, ...cast.map((c) => '#' + c.toLowerCase().replace(/\s+/g, '')), ...tags.map((t) => '#' + t)])].slice(0, 12).join(' ');
  const hooks = [
    `Was passiert, wenn ${topic || 'alles anders läuft'}?`,
    topic || 'Die nächsten 30 Sekunden verändern alles.',
    `${scenes.length} Szenen${vibe ? ' · ' + vibe.label : ''}${fmt.label ? ' · ' + fmt.label : ''} — volle Länge jetzt.`
  ];
  const box = `TITEL:\n${title}\n\nHOOKS:\n1) ${hooks[0]}\n2) ${hooks[1]}\n3) ${hooks[2]}\n\nCAPTION:\n${title}\n${topic ? topic + '.' : ''}${vibe ? '\nVibe: ' + vibe.label + '.' : ''}${cast.length ? '\nMit: ' + cast.join(', ') : ''}\n\nHASHTAGS:\n${hashtags}`;
  $('#metaBox').hidden = false;
  $('#metaBox').value = box;
  $('#metaBox').scrollIntoView({ behavior: 'smooth', block: 'center' });
  $('#prodStatus').textContent = 'Post-Metadaten erzeugt ✓ — Text markieren, kopieren, posten.';
  $('#prodStatus').style.color = 'var(--ok)';
}

async function shortDeriv() {
  const p = state.project;
  const target = (state.cfg.formats || []).find((f) => f.id === 'tiktok') || { w: 1080, h: 1920, max: 60 };
  const max = target.max || 60;
  const scenes = p.scenes || [];
  if (!scenes.length) {
    $('#prodStatus').textContent = 'Erst Szenen anlegen — dann kann abgeleitet werden.';
    $('#prodStatus').style.color = 'var(--err)';
    return;
  }
  const keep = [];
  let sum = 0;
  for (const s of scenes) {
    if (sum + (s.duration || 0) > max) break;
    keep.push(s);
    sum += s.duration || 0;
  }
  try {
    const np = await api('/projects', { method: 'POST', body: { name: p.name + ' [SHORT]' } });
    np.format = 'tiktok';
    np.style = Object.assign({}, p.style, { resolution: target.w + 'x' + target.h });
    np.vibe = p.vibe;
    np.cast = JSON.parse(JSON.stringify(p.cast || []));
    np.camera = Object.assign({}, p.camera);
    np.fade = Object.assign({}, p.fade);
    np.fxGlobal = (p.fxGlobal || []).slice();
    np.drehbuch = p.drehbuch;
    np.lipsync = Object.assign({}, p.lipsync);
    np.scenes = JSON.parse(JSON.stringify(keep)).map((s) => Object.assign({}, s, { pics: [] }));
    await api('/projects/' + np.id, { method: 'PUT', body: np });
    await loadProjects();
    await openProject(np.id);
    showStudio();
    $('#prodStatus').textContent = `Short-Ableitung ✓ — ${keep.length} Szenen (${sum}s) → TikTok 9:16. Jetzt GENERATE PICS.`;
    $('#prodStatus').style.color = 'var(--ok)';
  } catch (e) {
    $('#prodStatus').textContent = e.message;
    $('#prodStatus').style.color = 'var(--err)';
  }
}

// ---------------- Vorlagen · Google-Import · Voice-Queue · A/B · Planer ----------------
async function loadTemplates() {
  try {
    const r = await api('/templates');
    state.templates = r.templates || [];
    renderTplSelect();
  } catch (e) { state.templates = []; }
}
function renderTplSelect() {
  const cur = $('#tplSelect') ? $('#tplSelect').value : '';
  $('#tplSelect').innerHTML = '<option value="">— keine —</option>' + (state.templates || []).map((t) => `<option value="${t.id}">${attr(t.name)}</option>`).join('');
  if (cur) $('#tplSelect').value = cur;
}
function applyTemplate() {
  const t = (state.templates || []).find((x) => x.id === $('#tplSelect').value);
  if (!t) return;
  const p = state.project;
  if (t.vibe) applyVibe(t.vibe);
  if (t.format) applyFormat(t.format);
  if (t.style) p.style = Object.assign({}, p.style, t.style);
  if (t.camera) p.camera = Object.assign({}, p.camera, t.camera);
  if (t.fxGlobal) p.fxGlobal = t.fxGlobal.slice();
  if (t.fade) p.fade = Object.assign({}, t.fade);
  if (t.transitionDefault) p.transitionDefault = t.transitionDefault;
  if (t.scenes && t.scenes.length) {
    p.scenes = JSON.parse(JSON.stringify(t.scenes)).map((s) => Object.assign(emptyScene(s.duration || 6), s, { id: newSceneId(), pics: [] }));
  }
  touch(true);
  renderAll();
  $('#prodStatus').textContent = 'Vorlage „' + t.name + '" angewendet ✓';
  $('#prodStatus').style.color = 'var(--ok)';
}
async function saveTemplate() {
  const p = state.project;
  const name = prompt('Name der Vorlage:', p.name + '-Vorlage');
  if (!name) return;
  const t = await api('/templates', {
    method: 'POST',
    body: {
      name,
      desc: 'gesichert aus ' + p.name,
      vibe: p.vibe, format: p.format,
      style: p.style, camera: p.camera, fxGlobal: p.fxGlobal, fade: p.fade,
      transitionDefault: p.transitionDefault,
      scenes: (p.scenes || []).map((s) => ({ duration: s.duration, what: s.what, when: s.when, where: s.where, look: s.look, camera: s.camera, transition: s.transition, effect: s.effect, lipsync: s.lipsync }))
    }
  });
  state.templates = (state.templates || []).concat([t]);
  renderTplSelect();
  $('#tplSelect').value = t.id;
  $('#prodStatus').textContent = 'Als Vorlage gesichert ✓ — bleibt dauerhaft in deiner Bibliothek.';
  $('#prodStatus').style.color = 'var(--ok)';
}
async function googleImport() {
  try {
    $('#prodStatus').textContent = 'Google-Import läuft (Drive/Galerie → Referenzen) …';
    $('#prodStatus').style.color = 'var(--dim)';
    const r = await api(`/projects/${state.project.id}/google-import`, { method: 'POST' });
    state.project = r.project;
    renderUploads();
    $('#prodStatus').textContent = `Google-Import ✓ — ${r.imported} Dateien als Vorlagen-Material übernommen.`;
    $('#prodStatus').style.color = 'var(--ok)';
  } catch (e) {
    $('#prodStatus').textContent = e.message;
    $('#prodStatus').style.color = 'var(--err)';
  }
}
async function voiceQueue() {
  try {
    $('#prodStatus').textContent = 'Voice-Over-Queue wird gebaut …';
    $('#prodStatus').style.color = 'var(--dim)';
    const r = await api(`/projects/${state.project.id}/voice-queue`, { method: 'POST' });
    state.project = r.project;
    const done = r.items.filter((i) => /✓/.test(i.status)).length;
    $('#prodStatus').textContent = r.items.length
      ? `Voice-Over-Queue: ${r.items.length} Szenen · ${done} verarbeitet · ${r.endpoint ? 'Endpoint ' + r.endpoint : 'kein Endpoint — Queue bereit (voice_queue.json)'}`
      : 'Keine Sprechtexte in den Szenen.';
    $('#prodStatus').style.color = 'var(--ok)';
  } catch (e) {
    $('#prodStatus').textContent = e.message;
    $('#prodStatus').style.color = 'var(--err)';
  }
}
async function genPicsB() {
  const styleB = $('#styleBSel').value;
  try {
    $('#prodStatus').textContent = 'Variante B wird generiert (Style-Vergleich) …';
    $('#prodStatus').style.color = 'var(--dim)';
    const r = await api(`/projects/${state.project.id}/generate-pics?variant=B&styleB=${encodeURIComponent(styleB)}`, { method: 'POST' });
    state.project = r.project;
    renderScenes();
    touch(true);
    $('#prodStatus').textContent = `Variante B fertig ✓ (${r.made} Frames in „${styleB}") — A/B in den Szenen vergleichen.`;
    $('#prodStatus').style.color = 'var(--ok)';
  } catch (e) {
    $('#prodStatus').textContent = e.message;
    $('#prodStatus').style.color = 'var(--err)';
  }
}
function takeB() {
  const styleB = $('#styleBSel').value;
  state.project.style.preset = styleB;
  touch(true);
  renderStyle();
  genPics();
}
function renderPlanList() {
  const list = state.project.schedule || [];
  $('#planList').innerHTML = list.length
    ? list.map((s, i) => `<div class="mini">${i + 1}. ${attr(s.platform)} · ${attr(s.at)} · ${attr(s.note || '')} · ${attr(s.status || 'geplant')} <span data-planrm="${i}" style="cursor:pointer">✕</span></div>`).join('')
    : '<span class="mini">Noch nichts vorgemerkt.</span>';
}
function planAdd() {
  const at = $('#planAt').value;
  if (!at) {
    $('#prodStatus').textContent = 'Bitte Datum/Zeit wählen.';
    $('#prodStatus').style.color = 'var(--err)';
    return;
  }
  state.project.schedule = (state.project.schedule || []).concat([{
    platform: $('#planPlatform').value, at, note: $('#planNote').value.trim(), status: 'geplant'
  }]);
  touch();
  renderPlanList();
}
async function planSend() {
  const list = state.project.schedule || [];
  if (!list.length) {
    $('#prodStatus').textContent = 'Keine Einträge im Plan.';
    $('#prodStatus').style.color = 'var(--err)';
    return;
  }
  const platform = list[list.length - 1].platform;
  const p = (state.cfg.posting || {})[platform] || {};
  if (!p.endpoint) {
    $('#prodStatus').textContent = 'Kein Endpoint für ' + platform + ' — unter „Posting & Teilen" eintragen (z. B. n8n-Webhook).';
    $('#prodStatus').style.color = 'var(--warn)';
    return;
  }
  try {
    const r = await fetch(p.endpoint, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        project: state.project.name,
        schedule: list,
        format: state.project.format,
        zip: location.origin + `${API}/projects/${state.project.id}/export.zip?token=${encodeURIComponent(state.token)}`
      })
    });
    state.project.schedule = list.map((s) => Object.assign({}, s, { status: r.ok ? 'gesendet ✓' : 'HTTP ' + r.status }));
    touch();
    renderPlanList();
    $('#prodStatus').textContent = r.ok ? 'Plan an ' + p.label + ' gesendet ✓' : 'Endpoint meldet HTTP ' + r.status;
    $('#prodStatus').style.color = r.ok ? 'var(--ok)' : 'var(--err)';
  } catch (e) {
    $('#prodStatus').textContent = 'Endpoint nicht erreichbar: ' + e.message;
    $('#prodStatus').style.color = 'var(--err)';
  }
}

// ---------------- scenes ops ----------------
function newSceneId() {
  return 's' + Date.now().toString(36) + Math.random().toString(36).slice(2, 6);
}
function emptyScene(duration) {
  return {
    id: newSceneId(),
    duration: duration || 6,
    what: '', when: '', where: '', look: '',
    camera: {},
    lipsync: { text: '' },
    transition: (state.project && state.project.transitionDefault) || 'crossfade',
    effect: '',
    persons: '', artist: '', text: '',
    pics: []
  };
}
function addScene(n) {
  for (let k = 0; k < (n || 1); k++) (state.project.scenes = state.project.scenes || []).push(emptyScene(6));
  touch();
  renderScenes();
  const cards = $$('#sceneList .scene-card');
  const last = cards[cards.length - 1];
  if (last) {
    last.scrollIntoView({ behavior: 'smooth', block: 'center' });
    const inp = last.querySelector('[data-field="what"]');
    if (inp) inp.focus();
  }
}
function plan3() {
  const scenes = state.project.scenes || [];
  const need = Math.max(0, 30 - scenes.length);
  if (need) addScene(need);
  (state.project.scenes || []).forEach((s) => { s.duration = 6; });
  touch();
  renderScenes();
}

// ---- Text → Szenen (reine Textdateien) ----
function extractSceneBits(o, blockText) {
  const b = String(blockText || '');
  o.camera = o.camera || {};
  o.lipsync = o.lipsync || { text: '' };
  const cams = (state.cfg && state.cfg.camera) || {};
  const lo = (arr) => (arr || []).map((x) => String(x).toLowerCase());
  const camFrom = (v) => {
    const vlow = String(v).toLowerCase();
    const preset = ((state.cfg && state.cfg.camera_presets) || []).find((x) =>
      vlow.includes(x.id) || vlow.includes(x.label.toLowerCase().replace(/[^a-z0-9äöüß ]/g, ''))
    );
    if (preset) { o.cameraPreset = preset.id; o.camera = Object.assign({}, preset.camera); return; }
    vlow.split(/[\s,/()]+/).filter(Boolean).forEach((t) => {
      if (lo(cams.movement).includes(t)) o.camera.movement = t;
      else if (lo(cams.angle).includes(t)) o.camera.angle = t;
      else if (lo(cams.lens).includes(t)) o.camera.lens = t;
      else if (lo(cams.light).includes(t)) o.camera.light = t;
    });
  };
  const personsSet = new Set();
  const dial = [];
  const action = [];
  let artist = '';
  const lines = b.split('\n');
  for (let li = 0; li < lines.length; li++) {
    let ln = lines[li].trim();
    if (!ln) continue;
    let m;
    // Szene-Überschrift: SZENE 3 – INT. ORT – ZEIT
    const DAYRE = /\b(bei Nacht|nachts|Nacht|Morgen|Abend|Dämmerung|Dämmerlicht|Sonnenuntergang|Tag|mittags|NIGHT|DAY|MORNING|EVENING|DUSK|SUNSET)\b/i;
    const parseHead = (headIn) => {
      let head = String(headIn || '');
      const dm = head.match(/[\(\[]\s*(\d{1,2})\s*(?:s|sek|sek\.|sec)/i);
      if (dm && !o.duration) o.duration = Math.max(1, Math.min(15, parseInt(dm[1], 10)));
      head = head.replace(/[\(\[]\s*\d{1,2}\s*(?:s|sek|sek\.|sec)[^)\]]*[\)\]]/ig, '').trim();
      const wm = head.match(DAYRE);
      if (wm && !o.when) o.when = wm[1];
      const h2 = head.replace(/^(INT\.?|EXT\.?|INT\/EXT\.?)\s*/i, '');
      const parts = h2.split(/\s*[–—\-|]\s*/);
      if (parts[1] && parts[1].trim() && !o.when) {
        const wm2 = parts[1].match(DAYRE);
        if (wm2) o.when = wm2[1]; else o.when = parts[1].trim();
      }
      let w = (parts[0] || '').replace(DAYRE, '').replace(/\s+/g, ' ').trim();
      if (w && !o.where) o.where = w;
    };
    m = ln.match(/^(SZENE|SCENE|TEIL|PART)\s*\d+\s*[:.\-–—]?\s*(.*)$/i);
    if (m) { parseHead(m[2]); continue; }
    m = ln.match(/^(INT\.?|EXT\.?|INT\/EXT\.?)\s+(.*)$/i);
    if (m) { parseHead(m[2]); continue; }
    // Dauer: (8 s) [8s] Dauer: 8
    if (/^[-–—=_*#]+$/.test(ln)) continue;
    m = ln.match(/(?:\(|\[)\s*(\d{1,2})\s*(?:s|sek|sek\.|sec)[^)\]]*(?:\)|\])/i) || ln.match(/(?:Dauer|DUR|Duration)\s*[:=]\s*(\d{1,2})[^,;)]*/i);
    if (m) { o.duration = Math.max(1, Math.min(15, parseInt(m[1], 10))); ln = ln.replace(m[0], ' ').trim(); }
    m = ln.match(/[\(\[]\s*([0-3])\s*(?:Foto|Fotos|Pics?|Bilder?)[^)\]]*(?:\)|\])/i);
    if (m) { o.photoCount = parseInt(m[1], 10); ln = ln.replace(m[0], ' ').trim(); }
    ln = ln.replace(/[\(\[,;]+\s*[\)\],;]*$/g, '').replace(/\(\s*\)/g, '').replace(/\s{2,}/g, ' ').trim();
    if (!ln) continue;
    // Personen / Cast
    m = ln.match(/^(Personen|Cast|Besetzung|Mit|Darsteller|Actors?)\s*:\s*(.+)$/i);
    if (m) { m[2].split(/[,;/&+]| und /i).map((x) => x.trim()).filter(Boolean).forEach((n) => personsSet.add(n)); continue; }
    m = ln.match(/^(Artist|Persona|Künstler|Kuenstler|Sprecher)\s*:\s*(.+)$/i);
    if (m) { artist = m[2].trim(); continue; }
    // Kamera: Kamera: … oder Klammer am Satzende (dolly, low, 35mm, neon)
    m = ln.match(/^\(?\s*(?:Kamera|Camera|Kamerafahrt|Schwenk|Shot)\s*:\s*(.+?)\)?$/i);
    if (m) { camFrom(m[1]); continue; }
    m = ln.match(/\(([^()]{3,60})\)\s*$/);
    if (m && /dolly|orbit|handheld|statisch|zoom|pan|tilt|crane|low|high|dutch|eye|24mm|35mm|50mm|85mm|200mm|neon|golden|mond|studio|close|weit|fahrt/i.test(m[1])) {
      camFrom(m[1]);
      ln = ln.replace(/\s*\([^()]{3,60}\)\s*$/, '').trim();
      if (!ln) continue;
    }
    // Look
    m = ln.match(/^(Look|Stil|Style|Farbwelt|Bildsprache)\s*:\s*(.+)$/i);
    if (m) { if (!o.look) o.look = m[2].trim(); continue; }
    // Effekt
    m = ln.match(/^(Effekt|FX|Effect)\s*:\s*(.+)$/i);
    if (m) {
      const known = ((state.cfg && state.cfg.effects) || []).map((e) => e.id);
      const hit = m[2].toLowerCase().split(/[\s,/]+/).find((x) => known.includes(x));
      if (hit) o.effect = hit;
      continue;
    }
    // Übergang
    m = ln.match(/^(Übergang|Uebergang|Transition|Blend|Schnitt)\s*:\s*(.+)$/i);
    if (m) {
      const vlow = m[2].toLowerCase();
      const knownT = (state.cfg && state.cfg.transitions) || [];
      const hit = knownT.find((t) => vlow.includes(t.id) || vlow.includes(t.label.toLowerCase().split(' ')[0]));
      if (hit) o.transition = hit.id;
      else if (/crossfade|überblend|ueberblend|dissolve/i.test(vlow)) o.transition = 'crossfade';
      continue;
    }
    if (/^(CUT TO|CUT:|HARTER SCHNITT)/i.test(ln)) { const t = ((state.cfg && state.cfg.transitions) || []).find((x) => x.id !== 'crossfade'); if (t) o.transition = t.id; continue; }
    if (/^(FADE (IN|OUT|TO)|DISSOLVE|ÜBERBLENDUNG|UEBERBLENDUNG|CROSSFADE|BLEND)/i.test(ln)) { o.transition = 'crossfade'; continue; }
    // Sprecher (GROSSBUCHSTABEN) — Dialog in der Folgezeile
    if (/^[A-ZÄÖÜ][A-ZÄÖÜ .'-]{1,26}$/.test(ln) && ln === ln.toUpperCase() && !/^(INT|EXT|SZENE|SCENE|CUT|FADE|DISSOLVE|LOOK|KAMERA)/.test(ln)) {
      personsSet.add(ln.trim());
      const nxt = (lines[li + 1] || '').trim();
      if (nxt && !/^(SZENE|SCENE|INT|EXT|\(|\[|[A-ZÄÖÜ][A-ZÄÖÜ .'-]{1,26}$)/.test(nxt) && nxt.length < 200) { dial.push(nxt); li++; }
      continue;
    }
    m = ln.match(/^(Spricht|Text|Lipsync|Dialog|Sagt)\s*:\s*(.+)$/i);
    if (m) { dial.push(m[2].trim()); continue; }
    action.push(ln);
  }
  if (personsSet.size) {
    const merged = new Set([...(o.persons || '').split(',').map((x) => x.trim()).filter(Boolean), ...personsSet]);
    o.persons = [...merged].join(', ');
  }
  if (artist) o.artist = o.artist || artist;
  const act = action.join(' ').replace(/\s+/g, ' ').trim();
  if (act) {
    if (!o.text) o.text = act;
    if (!o.what) o.what = act.slice(0, 160);
    if (!o.look) {
      const lm = act.match(/(?:Look|Stil|Bildsprache)\s*:\s*([^,.;]+)/i);
      if (lm) o.look = lm[1].trim();
    }
    const wm = act.match(/\b(bei Nacht|nachts|Nacht|Morgen|Abend|Dämmerung|Dämmerlicht|Tag|mittags|Sonnenuntergang|NIGHT|DAY|MORNING|EVENING|DUSK|SUNSET)\b/i);
    if (wm && !o.when) o.when = wm[1];
  }
  if (dial.length && !(o.lipsync.text || '').trim()) o.lipsync.text = dial.join(' ');
  if (!o.text && dial.length) {
    o.text = dial.join(' ');
    if (!o.what) o.what = o.text.slice(0, 160);
  }
  const names = (o.persons || '').split(',').map((x) => x.trim()).filter(Boolean);
  if (names.length) o._castNames = names;
  return o;
}
function parseTextToScenes(raw, defaultSec) {
  const text = String(raw || '').replace(/\r/g, '').trim();
  if (!text) return [];
  const structured = /(^|\n)\s*(Was|Wann|Wo|Look|Dauer|Kamera|Effekt|Übergang|Text|Lipsync|Cast)\s*:/im.test(text);
  const scenes = [];
  const mk = (o) => Object.assign(emptyScene(defaultSec), o);

  // Regie-Drehbuch: Szenen über Überschriften (SZENE n / INT./EXT. / ---) teilen
  const hasHeadings = /^\s*(SZENE|SCENE)\s*\d+/im.test(text) || /^\s*(INT\.?|EXT\.?)\s+\S/im.test(text) || /\n\s*-{3,}\s*\n/.test('\n' + text);
  if (hasHeadings) {
    let blocks = text.split(/(?=^\s*(?:SZENE|SCENE)\s*\d+)/im);
    if (blocks.length <= 1) blocks = text.split(/\n\s*-{3,}\s*\n/);
    if (blocks.length <= 1) blocks = text.split(/(?=^\s*(?:INT\.?|EXT\.?)\s+\S)/im);
    blocks.map((b2) => b2.trim()).filter(Boolean).forEach((b2) => {
      if (/^(PROJEKT|TITEL|TITLE|PROJECT|FORMAT|GENRE|LOG ?LINE)\s*:/i.test(b2)) return;
      const o = { camera: {}, lipsync: { text: '' } };
      extractSceneBits(o, b2);
      if (o.text || o.what || o.where || o.persons) scenes.push(mk(o));
    });
  }
  if (!scenes.length && structured) {
    text.split(/\n\s*\n+/).forEach((b) => {
      const o = { camera: {}, lipsync: { text: '' } };
      b.split('\n').forEach((ln) => {
        const m = ln.match(/^\s*(Was|Wann|Wo|Look|Dauer|Kamera|Effekt|Übergang|Text|Lipsync|Cast)\s*:\s*(.*)$/i);
        if (!m) return;
        const k = m[1].toLowerCase().replace('ü', 'u');
        const v = m[2].trim();
        if (k === 'was') o.what = v;
        else if (k === 'wann') o.when = v;
        else if (k === 'wo') o.where = v;
        else if (k === 'look') o.look = v;
        else if (k === 'dauer') o.duration = Math.max(1, Math.min(15, parseInt(v, 10) || defaultSec));
        else if (k === 'kamera') {
          const vlow = v.toLowerCase();
          const preset = (state.cfg.camera_presets || []).find((x) =>
            vlow.includes(x.id) || vlow.includes(x.label.toLowerCase().replace(/[^a-z0-9äöüß ]/g, ''))
          );
          if (preset) {
            o.cameraPreset = preset.id;
            o.camera = Object.assign({}, preset.camera);
          } else {
            const toks = vlow.split(/[\s,/]+/).filter(Boolean);
            const c = state.cfg.camera;
            const lo = (arr) => arr.map((x) => x.toLowerCase());
            toks.forEach((t) => {
              if (lo(c.movement).includes(t)) o.camera.movement = t;
              else if (lo(c.angle).includes(t)) o.camera.angle = t;
              else if (lo(c.lens).includes(t)) o.camera.lens = t;
              else if (lo(c.light).includes(t)) o.camera.light = t;
            });
          }
        } else if (k === 'effekt') {
          const known = state.cfg.effects.map((e) => e.id);
          const hit = v.toLowerCase().split(/[\s,/]+/).find((i) => known.includes(i));
          if (hit) o.effect = hit;
        } else if (k === 'ubergang') {
          const knownT = state.cfg.transitions.map((t) => t.id);
          const hit = v.toLowerCase().split(/[\s,/]+/).find((i) => knownT.includes(i));
          if (hit) o.transition = hit;
        } else if (k === 'text' || k === 'lipsync') o.lipsync.text = v;
        else if (k === 'cast') o._castNames = v.split(',').map((x) => x.trim()).filter(Boolean);
      });
      if (o.what || o.look || o.where || o.lipsync.text) scenes.push(mk(o));
    });
  }

  if (!scenes.length) {
    text.split(/\n\s*\n+/).map((p) => p.trim()).filter(Boolean).forEach((p) => {
      const words = p.split(/\s+/).length;
      const push = (txt, w) => scenes.push(mk({
        duration: Math.max(1, Math.min(15, Math.round(w / 2.5) || defaultSec)),
        what: txt.trim()
      }));
      if (words <= defaultSec * 3) {
        push(p, words);
      } else {
        const sentences = p.match(/[^.!?]+[.!?]*/g) || [p];
        const limit = Math.max(8, defaultSec * 2.5);
        let cur = [], w = 0;
        sentences.forEach((s) => {
          const sw = s.trim().split(/\s+/).filter(Boolean).length;
          if (w + sw > limit && cur.length) { push(cur.join(''), w); cur = []; w = 0; }
          cur.push(s); w += sw;
        });
        if (cur.length) push(cur.join(''), w);
      }
    });
  }
  return scenes;
}
function textToScenes(replace) {
  const raw = $('#textImport').value;
  const sec = Math.max(1, Math.min(15, parseInt($('#secPerScene').value, 10) || 6));
  const scenes = parseTextToScenes(raw, sec);
  scenes.forEach((s) => {
    if (s._castNames && s._castNames.length) {
      s.cast = s._castNames.map((n) => ensureCast(n).id);
      delete s._castNames;
    }
  });
  if (!scenes.length) {
    $('#prodStatus').textContent = 'Kein Text da — zuerst Text einfügen oder .txt hochladen.';
    $('#prodStatus').style.color = 'var(--err)';
    return;
  }
  if (replace) state.project.scenes = scenes;
  else state.project.scenes = (state.project.scenes || []).concat(scenes);
  touch();
  renderScenes();
  $('#prodStatus').textContent = `${scenes.length} Szenen aus Text erzeugt (${replace ? 'ersetzt' : 'hinzugefügt'}) — jetzt GENERATE PICS → GENERATE LONG VIDEO.`;
  $('#prodStatus').style.color = 'var(--ok)';
  $('#sceneList').scrollIntoView({ behavior: 'smooth', block: 'start' });
}

// delegated scene inputs
function bindSceneEvents() {
  $('#sceneList').addEventListener('input', (e) => {
    const card = e.target.closest('.scene-card');
    if (!card) return;
    const sc = (state.project.scenes || []).find((s) => s.id === card.dataset.scene);
    if (!sc) return;
    const f = e.target.dataset.field;
    if (!f) return;
    if (f === 'duration') {
      sc.duration = parseInt(e.target.value, 10);
      card.querySelector('.dur-out').textContent = sc.duration;
      card.querySelector('.badge:not(.gold)').textContent = resolvedPhotos(sc) + ' Fotos';
      updateTotals();
    } else if (f === 'photoCount') {
      const v2 = e.target.value;
      if (v2 === '') delete sc.photoCount;
      else sc.photoCount = parseInt(v2, 10) || 0;
      renderScenes();
    } else if (f === 'camPreset') {
      sc.cameraPreset = e.target.value;
      const preset = (state.cfg.camera_presets || []).find((x) => x.id === e.target.value);
      sc.camera = preset ? Object.assign({}, preset.camera) : {};
      touch();
      renderScenes();
    } else if (f.includes('.')) {
      const [a, b] = f.split('.');
      sc[a] = sc[a] || {};
      sc[a][b] = e.target.value;
      if (a === 'camera') sc.cameraPreset = '';
    } else {
      sc[f] = e.target.value;
    }
    touch();
  });
  $('#sceneList').addEventListener('click', (e) => {
    const sl = e.target.dataset.scenelink;
    if (sl) {
      state.sceneFileTarget = sl;
      $('#sceneFileInput').click();
      return;
    }
    const castId = e.target.dataset.scenecast;
    if (castId) {
      const card = e.target.closest('.scene-card');
      const sc = card && (state.project.scenes || []).find((s) => s.id === card.dataset.scene);
      if (sc) {
        sc.cast = sc.cast || [];
        const i = sc.cast.indexOf(castId);
        if (i >= 0) sc.cast.splice(i, 1); else sc.cast.push(castId);
        e.target.classList.toggle('active');
        touch();
      }
      return;
    }
    const rm = e.target.dataset.remove;
    if (rm) {
      state.project.scenes = (state.project.scenes || []).filter((s) => s.id !== rm);
      touch();
      renderScenes();
      return;
    }
    const pic = e.target.dataset.pic;
    if (pic) window.open(fileUrl('pics/' + pic), '_blank');
  });
}

// ---------------- uploads ----------------
async function uploadFile(file, kind) {
  try {
    $('#prodStatus').textContent = 'Upload: ' + file.name + ' …';
    const r = await api(`/projects/${state.project.id}/upload?kind=${kind}`, {
      method: 'POST',
      body: file,
      headers: { 'X-File-Name': encodeURIComponent(file.name) }
    });
    state.project = await api('/projects/' + state.project.id);
    renderUploads();
    renderLipsync();
    $('#prodStatus').textContent = 'Upload fertig ✓';
    $('#prodStatus').style.color = 'var(--ok)';
    return r;
  } catch (e) {
    $('#prodStatus').textContent = 'Upload-Fehler: ' + e.message;
    $('#prodStatus').style.color = 'var(--err)';
    throw e;
  }
}
function bindUploads() {
  const wire = (zone, input, kind, multi) => {
    zone.addEventListener('click', () => input.click());
    input.addEventListener('change', () => {
      Array.from(input.files || []).slice(0, multi ? 20 : 1).forEach((f) => uploadFile(f, kind));
      input.value = '';
    });
    zone.addEventListener('dragover', (e) => { e.preventDefault(); zone.classList.add('over'); });
    zone.addEventListener('dragleave', () => zone.classList.remove('over'));
    zone.addEventListener('drop', (e) => {
      e.preventDefault();
      zone.classList.remove('over');
      Array.from(e.dataTransfer.files).slice(0, multi ? 20 : 1).forEach((f) => uploadFile(f, kind));
    });
  };
  wire($('#kulisseDrop'), $('#kulisseInput'), 'kulisse', false);
  wire($('#audioDrop2'), $('#audioInput2'), 'audio', false);
  wire($('#audioBox'), $('#audioInput'), 'audio', false);
  $('#btnRefUpload').addEventListener('click', () => $('#refInput').click());
  $('#refInput').addEventListener('change', () => {
    const max = state.cfg.refs_max || 20;
    const cur = (state.project.uploads.refs || []).length;
    Array.from($('#refInput').files || []).slice(0, Math.max(0, max - cur)).forEach((f) => uploadFile(f, 'refs'));
    $('#refInput').value = '';
  });
  $('#refsGrid').addEventListener('click', async (e) => {
    const f = e.target.dataset.unpin;
    if (!f) return;
    const p = await api(`/projects/${state.project.id}/unpin`, { method: 'POST', body: { kind: e.target.dataset.kind, file: f } });
    state.project = p.project;
    renderUploads();
    renderLipsync();
  });
  // reine Textdatei → Textfeld
  $('#btnTxtUpload').addEventListener('click', () => $('#txtInput').click());
  $('#txtInput').addEventListener('change', () => {
    const f = $('#txtInput').files && $('#txtInput').files[0];
    if (!f) return;
    const rd = new FileReader();
    rd.onload = () => { $('#textImport').value = rd.result; };
    rd.readAsText(f);
    $('#txtInput').value = '';
  });
}

// ---------------- generate ----------------
async function genPics() {
  if (!(await preGenCheck())) return;
  const btn = $('#btnGenPics');
  btn.disabled = true;
  try { await preflightAll($('#prodStatus')); } catch (e) { /* Preflight darf nie blockieren */ }
  $('#prodStatus').textContent = 'Text→Bild: Fotos werden entwickelt — 2 pro Szene, ab 15 s 3 …';
  $('#prodStatus').style.color = 'var(--dim)';
  try {
    const r = await api(`/projects/${state.project.id}/generate-pics${($('#vidMode') && $('#vidMode').checked) ? '?video=1' : ''}`, { method: 'POST' });
    state.project = r.project;
    renderScenes();
    touch(true);
    $('#prodStatus').textContent = `${r.made} Fotos entwickelt ✓ (Style „${state.project.style.preset}" + Vorlagen + Kamera)`;
    $('#prodStatus').style.color = 'var(--ok)';
  } catch (e) {
    $('#prodStatus').textContent = e.message;
    $('#prodStatus').style.color = 'var(--err)';
  }
  btn.disabled = false;
}
async function genVideo() {
  if (!(await preGenCheck())) return;
  const btn = $('#btnGenVideo');
  btn.disabled = true;
  try { await preflightAll($('#prodStatus')); } catch (e) { /* Preflight darf nie blockieren */ }
  $('#prodStatus').textContent = 'Bild→Video: Clips 1–15 s werden nahtlos verkettet (Übergänge + Fade) …';
  $('#prodStatus').style.color = 'var(--dim)';
  try {
    const r = await api(`/projects/${state.project.id}/generate-video`, { method: 'POST' });
    state.project = r.project;
    renderProduction();
    touch(true);
    $('#playerBox').hidden = false;
    play();
  } catch (e) {
    $('#prodStatus').textContent = e.message;
    $('#prodStatus').style.color = 'var(--err)';
  }
  btn.disabled = false;
}

// ---------------- player (Übergänge · Effekte · Fade) ----------------
const TRANS_DUR = {
  cut: 0.001, crossfade: 0.5, dissolve: 1.0, 'fade-black': 0.8, 'fade-white': 0.8,
  zoom: 0.7, slide: 0.6, flash: 0.35, wipe: 0.6, glitch: 0.4
};

function buildPlayer(edl, total) {
  const segs = [];
  edl.forEach((s, si) => {
    const per = s.duration / s.pics.length;
    s.pics.forEach((p, i) => {
      segs.push({
        src: fileUrl('pics/' + p),
        start: s.start + i * per,
        end: s.start + (i + 1) * per,
        label: `Szene ${s.scene} · ${s.what || s.where || ''}`,
        transition: i === 0 ? (s.transition || (si === 0 ? 'cut' : 'crossfade')) : 'crossfade',
        effects: s.effects || [],
        caption: (s.pic_captions && s.pic_captions[i]) || ''
      });
    });
  });
  const P = state.player;
  P.segs = segs;
  P.total = total;
  P.t = 0;
  P.last = -1;
  P.fade = state.project.fade || { in: 1.2, out: 2.5, color: '#000000' };
  $('#player').innerHTML = segs.map((s) => `<img src="${s.src}" alt="">`).join('');
  $('#timeInfo').textContent = `0:00 / ${fmt(total)}`;
}
function segCaption(seg) {
  return seg && seg.caption ? seg.caption : '';
}

function applyEffects(list) {
  const wrap = $('#playerWrap');
  const pl = $('#player');
  const has = (x) => list.includes(x);
  wrap.style.transform = '';
  pl.style.filter = '';
  $('#fxGrain').style.opacity = has('filmkorn') ? 0.15 : 0;
  $('#fxVignette').style.opacity = (has('vignette') || has('bokeh')) ? 1 : 0;
  $('#fxLetterbox').style.opacity = has('letterbox') ? 1 : 0;
  $('#fxLeak').style.opacity = has('lightleak') ? 0.5 : 0;
  let f = '';
  if (has('bloom')) f = 'brightness(1.12) contrast(1.06) saturate(1.28)';
  if (has('chroma')) f += ' contrast(1.15) saturate(1.4) hue-rotate(-6deg)';
  if (has('ueberbelichtet')) f += ' brightness(1.3)';
  if (has('glitch') && Math.random() < 0.07) {
    wrap.style.transform = `translate(${((Math.random() - 0.5) * 12).toFixed(1)}px, ${((Math.random() - 0.5) * 6).toFixed(1)}px)`;
    f += ` hue-rotate(${(Math.random() * 90).toFixed(0)}deg)`;
  }
  if (has('shake')) wrap.style.transform = `translate(${((Math.random() - 0.5) * 7).toFixed(1)}px, ${((Math.random() - 0.5) * 5).toFixed(1)}px)`;
  pl.style.filter = f.trim();
}

function drawFrame() {
  const P = state.player;
  const imgs = $$('#player img');
  if (!imgs.length || !P.segs.length) return;
  let idx = P.segs.findIndex((s) => P.t >= s.start && P.t < s.end);
  if (idx < 0) idx = P.t >= P.total ? P.segs.length - 1 : 0;
  const seg = P.segs[idx];
  const next = P.segs[idx + 1] || null;
  const edge = next ? seg.end - P.t : Infinity;
  const tr = next ? (next.transition || 'crossfade') : 'cut';
  const td = TRANS_DUR[tr] || 0.5;
  const inTrans = next && edge < td && tr !== 'cut';

  // Frame-Reset
  imgs.forEach((im) => { im.style.opacity = 0; im.style.transform = ''; im.style.filter = ''; im.style.clipPath = ''; im.style.zIndex = 1; });
  $('#fxFlash').style.opacity = 0;

  if (idx !== P.last) {
    imgs.forEach((im) => im.classList.remove('kb1', 'kb2'));
    $('#sceneLabel').textContent = seg.label;
    P.last = idx;
  }
  const capEl = $('#capText');
  if (capEl) capEl.textContent = seg.caption || '';

  const imA = imgs[idx];
  const imB = imgs[idx + 1];

  if (inTrans && imB) {
    const p = 1 - edge / td;
    switch (tr) {
      case 'slide':
        imA.style.opacity = 1; imA.style.transform = `translateX(${(-100 * p).toFixed(1)}%)`;
        imB.style.opacity = 1; imB.style.zIndex = 2; imB.style.transform = `translateX(${(100 * (1 - p)).toFixed(1)}%)`;
        break;
      case 'wipe':
        imA.style.opacity = 1;
        imB.style.opacity = 1; imB.style.zIndex = 2; imB.style.clipPath = `inset(0 ${(100 * (1 - p)).toFixed(1)}% 0 0)`;
        break;
      case 'zoom':
        imA.style.opacity = 1 - p;
        imB.style.opacity = p; imB.style.zIndex = 2; imB.style.transform = `scale(${(1.35 - 0.35 * p).toFixed(3)})`;
        break;
      case 'fade-black':
      case 'fade-white': {
        const dip = p < 0.5 ? p * 2 : (1 - p) * 2;
        $('#fxFlash').style.background = tr === 'fade-white' ? '#fff' : '#000';
        $('#fxFlash').style.opacity = Math.min(1, dip).toFixed(3);
        imA.style.opacity = p < 0.5 ? 1 : 0;
        imB.style.opacity = p < 0.5 ? 0 : 1; imB.style.zIndex = 2;
        break;
      }
      case 'flash':
        imA.style.opacity = 1 - p;
        imB.style.opacity = p; imB.style.zIndex = 2;
        if (p > 0.65) {
          $('#fxFlash').style.background = '#fff';
          $('#fxFlash').style.opacity = Math.min(1, (p - 0.65) * 2.2).toFixed(3);
        }
        break;
      case 'glitch':
        imA.style.opacity = Math.random() > 0.35 ? 1 : 0.25;
        imA.style.filter = `hue-rotate(${(Math.random() * 120 - 60).toFixed(0)}deg) contrast(1.3)`;
        imB.style.opacity = p > 0.85 ? 1 : 0; imB.style.zIndex = 2;
        break;
      case 'dissolve':
        imA.style.opacity = 1 - p; imA.style.filter = `blur(${(p * 6).toFixed(1)}px)`;
        imB.style.opacity = p; imB.style.zIndex = 2; imB.style.filter = `blur(${((1 - p) * 6).toFixed(1)}px)`;
        break;
      default: // crossfade = nahtlos
        imA.style.opacity = 1;
        imB.style.opacity = p.toFixed(3); imB.style.zIndex = 2;
    }
  } else {
    imA.style.opacity = 1;
    if (!imA.classList.contains('kb1') && !imA.classList.contains('kb2')) {
      void imA.offsetWidth;
      imA.classList.add(idx % 2 ? 'kb2' : 'kb1');
      imA.style.animationDuration = Math.max(1, seg.end - seg.start) + 's';
    }
  }

  applyEffects(seg.effects || []);

  // perfektes Fade-In / Fade-Out (smoothstep)
  const f = P.fade || { in: 0, out: 0, color: '#000000' };
  const fEl = $('#fxFade');
  fEl.style.background = f.color || '#000';
  let op = 0;
  const fin = f.in || 0, fout = f.out || 0;
  if (fin > 0 && P.t < fin) op = 1 - P.t / fin;
  if (fout > 0 && P.t > P.total - fout) op = Math.max(op, (P.t - (P.total - fout)) / fout);
  op = Math.max(0, Math.min(1, op));
  fEl.style.opacity = (op * op * (3 - 2 * op)).toFixed(3);

  $('#tlProgress').style.width = (100 * P.t / Math.max(0.01, P.total)) + '%';
  $('#timeInfo').textContent = `${fmt(P.t)} / ${fmt(P.total)}`;
}

function tick() {
  const P = state.player;
  if (!P.playing) return;
  const seg = P.segs.find((s) => P.t >= s.start && P.t < s.end) || P.segs[P.segs.length - 1];
  let rate = 1;
  const eff = seg.effects || [];
  if (eff.includes('zeitlupe')) rate = 0.55;
  if (eff.includes('speedramp')) {
    const local = Math.max(0, Math.min(1, (P.t - seg.start) / Math.max(0.01, seg.end - seg.start)));
    rate = 0.55 + 1.35 * Math.sin(Math.PI * local);
  }
  P.t += rate / 60;
  if (P.t >= P.total) {
    P.t = P.total;
    P.playing = false;
    $('#btnPlay').textContent = '▶ Play';
  }
  drawFrame();
  if (P.playing) P.raf = requestAnimationFrame(tick);
}
function play() {
  const P = state.player;
  if (P.t >= P.total) P.t = 0;
  P.playing = true;
  $('#btnPlay').textContent = '⏸ Pause';
  cancelAnimationFrame(P.raf);
  P.raf = requestAnimationFrame(tick);
}
function pause() {
  state.player.playing = false;
  $('#btnPlay').textContent = '▶ Play';
}

// ---------------- lipsync / audio ----------------
function distributeText() {
  const text = $('#lipsyncText').value.trim();
  const scenes = state.project.scenes || [];
  if (!text || !scenes.length) {
    $('#prodStatus').textContent = 'Text + Szenen braucht das Verteilen.';
    return;
  }
  const parts = text.match(/[^.!?\n]+[.!?\n]*/g) || [text];
  const total = scenes.reduce((a, s) => a + (s.duration || 0), 0) || 1;
  let acc = 0, k = 0;
  scenes.forEach((s) => {
    acc += s.duration || 0;
    const upto = Math.max(1, Math.round(parts.length * acc / total));
    const chunk = parts.slice(k, upto).join('').trim();
    k = upto;
    s.lipsync = s.lipsync || {};
    s.lipsync.text = chunk;
  });
  touch();
  renderScenes();
  $('#prodStatus').textContent = 'Text auf Szenen verteilt ✓';
  $('#prodStatus').style.color = 'var(--ok)';
}
async function analyzeAudio() {
  try {
    $('#prodStatus').textContent = 'Audio-Analyse läuft …';
    const r = await api(`/projects/${state.project.id}/analyze-audio`, { method: 'POST' });
    state.project = r.project;
    renderLipsync();
    $('#prodStatus').textContent = `Audio analysiert ✓ ${r.analysis.duration ? r.analysis.duration + ' s' : ''}`;
    $('#prodStatus').style.color = 'var(--ok)';
  } catch (e) {
    $('#prodStatus').textContent = e.message;
    $('#prodStatus').style.color = 'var(--err)';
  }
}

// ---------------- boot ----------------
// ---------------- Projekte-Dashboard (Vorschau-Kacheln) ----------------
function thumbUrlFor(p) {
  return p.thumb ? `${API}/files/${p.id}/${p.thumb}?token=${encodeURIComponent(state.token)}` : '';
}
function projTile(p, owner) {
  const t = owner ? '' : thumbUrlFor(p);
  return `
  <div class="proj-tile">
    <div class="proj-thumb" ${owner ? '' : `data-open="${p.id}"`}>
      ${t ? `<img src="${t}">` : `<div class="ph">${attr((p.name || '?').slice(0, 1))}</div>`}
      ${p.videoDone ? '<span class="badge">🎬 fertig</span>' : (p.picsDone ? '<span class="badge">📸 Bilder</span>' : '')}
    </div>
    <b>${attr(p.name)}</b>
    <div class="mini">${p.scenes || 0} Szenen · ${Math.round(p.duration || 0)}s${p.format ? ' · ' + attr(p.format) : ''}${owner ? ' · von ' + attr(owner) : ''}${p.updated ? ' · ' + relTime(p.updated) : ''}${p.lastEditBy && p.lastEditBy !== state.user ? ' · ' + attr(p.lastEditBy) : ''}</div>
    <div class="row" style="margin-top:8px">
      ${owner
        ? `<button class="ghost" data-copy="${p.id}" data-owner="${attr(owner)}">Als Kopie öffnen</button>`
        : `<button class="primary" data-open="${p.id}">Öffnen</button>
         <button class="ghost" data-dup="${p.id}" title="Projekt duplizieren">Duplizieren</button>
         <button class="ghost" data-del="${p.id}" title="Projekt löschen">Löschen</button>
         ${batchOn() ? `<label class="mini" style="margin-left:6px"><input type="checkbox" data-batch="${p.id}"> Queue</label>` : ''}
         <button class="ghost" data-media="${p.id}" data-name="${attr(p.name)}" title="Media Board">🗂</button>`}
    </div>
  </div>`;
}
async function renderProjDashboard() {
  try {
    const j = await api('/projects');
    state.projects = j.projects || [];
    $('#projTiles').innerHTML = state.projects.map((p) => projTile(p, null)).join('') || '<div class="mini">Noch keine Projekte — „+ Neues Projekt".</div>';
    const t = await api('/team').catch(() => ({ shared: [] }));
    $('#teamTiles').innerHTML = (t.shared || []).map((p) => projTile(p, p.owner)).join('') ||
      '<div class="mini">Keine geteilten Team-Projekte. Im Studio über „👥 Mit Team teilen" freigeben.</div>';
    refreshPlanCache().then(() => { renderCalendar(); renderInsights(); }).catch(() => {});
  } catch (e) {
    $('#projTiles').innerHTML = '<div class="mini">Fehler: ' + attr(e.message) + '</div>';
  }
}

// ---------------- Team ----------------
async function renderTeamPanel() {
  const box = $('#teamInfo');
  try {
    const t = await api('/team');
    if (t.team) {
      box.innerHTML = `<b>${attr(t.team.name)}</b> · Team-Code: <code>${attr(t.team.invite)}</code> <button class="ghost" id="btnCopyInvite">Kopieren</button>`;
      $('#teamSetup').style.display = 'none';
      $('#teamJoinRow').style.display = 'none';
      const isOwner = t.team.owner === state.user;
      const roleLabel = { owner: '👑 Inhaber', admin: '⭐ Admin', editor: '✏️ Editor', viewer: '👁 Betrachter' };
      $('#teamMembers').innerHTML = (t.members || []).map((m) => `<div class="member-row"><b>${attr(m.user)}</b><span class="mini">${roleLabel[m.role] || 'Mitglied'} · ${m.projects} Projekte</span>${isOwner && m.role !== 'owner' ? `<select data-roleuser="${attr(m.user)}"><option value="admin"${m.role === 'admin' ? ' selected' : ''}>Admin</option><option value="editor"${m.role === 'editor' ? ' selected' : ''}>Editor</option><option value="viewer"${m.role === 'viewer' ? ' selected' : ''}>Betrachter</option></select>` : ''}</div>`).join('');
      $('#teamMembers').querySelectorAll('[data-roleuser]').forEach((sel) => sel.addEventListener('change', async () => {
        try {
          await api('/team/role', { method: 'POST', body: { user: sel.dataset.roleuser, role: sel.value } });
          renderTeamPanel();
        } catch (e) { alert(e.message); }
      }));
      const ci = $('#btnCopyInvite');
      if (ci) ci.addEventListener('click', () => { try { navigator.clipboard.writeText(t.team.invite); ci.textContent = 'Kopiert ✓'; } catch (e) { /* egal */ } });
    } else {
      box.textContent = 'Kein Team — erstellen oder per Code beitreten.';
    }
  } catch (e) {
    box.textContent = 'Team-Info nicht erreichbar.';
  }
}

// ---------------- echtes MP4-Rendering ----------------
function pollRender() {
  if (state._renderTimer) clearInterval(state._renderTimer);
  state._renderTimer = setInterval(async () => {
    try {
      const s = await api(`/projects/${state.project.id}/export-status`);
      const wrap = $('#renderBarWrap');
      if (s.status === 'running') {
        wrap.style.display = 'block';
        $('#renderBar').style.width = Math.round((s.progress || 0) * 100) + '%';
        $('#renderProgress').style.color = '';
        $('#renderProgress').textContent = 'Rendere MP4 … ' + Math.round((s.progress || 0) * 100) + '%' +
          (s.phase === 'frames' ? ' (Frames)' : s.phase === 'encode' ? ' (Encoding)' : '');
      } else if (s.status === 'done') {
        clearInterval(state._renderTimer);
        wrap.style.display = 'block';
        $('#renderBar').style.width = '100%';
        $('#renderProgress').style.color = 'var(--ok)';
        $('#renderProgress').textContent = 'MP4 fertig ✓';
        $('#renderDownload').innerHTML = `<a class="link" href="${fileUrl(s.file)}" target="_blank">🎬 ${attr(s.file)} herunterladen</a>`;
      } else if (s.status === 'error') {
        clearInterval(state._renderTimer);
        $('#renderProgress').style.color = 'var(--err)';
        $('#renderProgress').textContent = 'Render-Fehler: ' + attr(s.error || 'unbekannt');
      }
    } catch (e) { /* nächste Runde */ }
  }, 1000);
}
async function startRender(burn) {
  const st = $('#renderProgress');
  st.style.color = '';
  st.textContent = 'Render startet … (SVG→PNG + ffmpeg)';
  $('#renderDownload').innerHTML = '';
  try {
    await api(`/projects/${state.project.id}/export-video` + (burn ? '?burn=1' : ''), { method: 'POST' });
    pollRender();
  } catch (e) {
    st.style.color = 'var(--err)';
    st.textContent = e.message;
  }
}

function bind() {
  $('#btnLogin').addEventListener('click', () => doAuth(false));
  $('#btnRegister').addEventListener('click', () => doAuth(true));
  $('#loginPass').addEventListener('keydown', (e) => { if (e.key === 'Enter') doAuth(false); });
  $('#btnLogout').addEventListener('click', logout);
  // Login-Hilfen: Gast-Start + Passwort zeigen
  const guestBtn = $('#btnGuest');
  if (guestBtn) guestBtn.addEventListener('click', () => { doGuest(); });
  const showPass = $('#btnShowPass');
  if (showPass) showPass.addEventListener('click', () => {
    const inp = $('#loginPass');
    inp.type = inp.type === 'password' ? 'text' : 'password';
    showPass.textContent = inp.type === 'password' ? '👁 Passwort zeigen' : '🙈 Passwort verbergen';
  });
  // Social-Login (Google/GitHub/Microsoft/Apple)
  document.addEventListener('click', async (e) => {
    const b = e.target.closest('[data-oauth]');
    if (!b) return;
    try {
      const r = await api('/auth/oauth/providers');
      const p = (r.providers || []).find((x) => x.id === b.dataset.oauth);
      if (!p || !p.configured) {
        const m = $('#loginMsg');
        if (m) {
          m.textContent = '🔐 ' + (p ? p.label : b.dataset.oauth) + '-Login ist noch nicht eingerichtet — Client-ID/Secret unter ⚙️ → „Social-Login (OAuth)" hinterlegen (Redirect-URI steht dort auch).';
          m.className = 'msg err';
        }
        return;
      }
      location.href = API + '/auth/oauth/start?provider=' + b.dataset.oauth;
    } catch (err) {
      const m = $('#loginMsg');
      if (m) { m.textContent = err.message; m.className = 'msg err'; }
    }
  });

  $('#projSelect').addEventListener('change', (e) => openProject(e.target.value));
  $('#btnNewProj').addEventListener('click', () => newProject());

  const stylePick = (e) => {
    const id = e.target.dataset.style;
    if (!id) return;
    state.project.style.preset = id;
    touch();
    renderStyle();
  };
  $('#styleChips').addEventListener('click', stylePick);
  const sqb2 = $('#styleQuickBar');
  if (sqb2) sqb2.addEventListener('click', stylePick);
  $('#styleCustom').addEventListener('input', (e) => { state.project.style.custom = e.target.value; touch(); });
  $('#resSel').addEventListener('change', (e) => { state.project.style.resolution = e.target.value; touch(); });
  $('#fpsSel').addEventListener('change', (e) => { state.project.style.fps = parseInt(e.target.value, 10); touch(); });
  $('#lookSel').addEventListener('change', (e) => { state.project.style.look = e.target.value; touch(); });
  $('#profSel').addEventListener('change', (e) => {
    state.project.exportProfile = e.target.value;
    const p = (state.cfg.profiles || []).find((x) => x.id === e.target.value);
    if (p) {
      state.project.style = state.project.style || {};
      state.project.style.resolution = p.w + 'x' + p.h;
      if (p.fps) state.project.style.fps = p.fps;
      renderStyle();
    }
    touch();
  });

  const camBind = (sel, key) => $(sel).addEventListener('change', (e) => {
    state.project.camera[key] = e.target.value;
    state.project.cameraPreset = '';
    touch();
    renderCamera();
  });
  $('#camPresetSel').addEventListener('change', (e) => {
    const pid = e.target.value;
    state.project.cameraPreset = pid;
    const preset = (state.cfg.camera_presets || []).find((x) => x.id === pid);
    if (preset) state.project.camera = Object.assign({}, state.project.camera, preset.camera);
    touch();
    renderCamera();
  });
  camBind('#camMovement', 'movement');
  camBind('#camAngle', 'angle');
  camBind('#camLens', 'lens');
  camBind('#camLight', 'light');

  // Schnitt: Übergänge, Effekte, Fade
  $('#transDefault').addEventListener('change', (e) => { state.project.transitionDefault = e.target.value; touch(); });
  $('#fxChips').addEventListener('click', (e) => {
    const fx = e.target.dataset.fx;
    if (!fx) return;
    const arr = state.project.fxGlobal = state.project.fxGlobal || [];
    const i = arr.indexOf(fx);
    if (i >= 0) arr.splice(i, 1); else arr.push(fx);
    touch();
    renderSchnitt();
  });
  const fadeBind = () => {
    state.project.fade = {
      in: parseFloat($('#fadeIn').value) || 0,
      out: parseFloat($('#fadeOut').value) || 0,
      color: $('#fadeColor').value
    };
    state.player.fade = state.project.fade;
    touch();
  };
  $('#fadeIn').addEventListener('change', fadeBind);
  $('#fadeOut').addEventListener('change', fadeBind);
  $('#fadeColor').addEventListener('change', fadeBind);

  $('#drehbuch').addEventListener('input', (e) => { state.project.drehbuch = e.target.value; touch(); });

  $('#btnAddScene').addEventListener('click', () => addScene(1));
  $('#btnAdd10').addEventListener('click', () => addScene(10));
  $('#btnAddN').addEventListener('click', () => addScene(Math.max(1, Math.min(500, parseInt($('#addCount').value, 10) || 1))));
  $('#btnPlan3').addEventListener('click', plan3);

  // Vibe · Cast · Personas
  $('#vibeChips').addEventListener('click', (e) => {
    const id = e.target.dataset.vibe;
    if (id) applyVibe(id);
  });
  $('#btnBpmSync').addEventListener('click', bpmSync);
  $('#btnAddCast').addEventListener('click', () => {
    const n = (state.project.cast || []).length + 1;
    const c = {
      id: 'c' + Date.now().toString(36) + Math.random().toString(36).slice(2, 6),
      name: 'Artist ' + n, face: '', outfit: '', voiceDesc: '', faceFile: '',
      color: '#' + ((Math.random() * 0xffffff) | 0).toString(16).padStart(6, '0')
    };
    (state.project.cast = state.project.cast || []).push(c);
    touch();
    renderVibeCast();
  });
  $('#btnAddPersona').addEventListener('click', async () => {
    await api('/personas', { method: 'POST', body: { name: 'Persona ' + (state.personas.length + 1), typ: 'kuenstler' } });
    await loadPersonas();
    renderVibeCast();
  });
  $('#castList').addEventListener('input', (e) => {
    const card = e.target.closest('.persona-card');
    const f = e.target.dataset.cfield;
    if (!card || !f) return;
    const c = (state.project.cast || []).find((x) => x.id === card.dataset.castcard);
    if (!c) return;
    c[f] = e.target.value;
    touch();
  });
  $('#castList').addEventListener('click', async (e) => {
    const rm = e.target.dataset.crm;
    if (rm) {
      state.project.cast = (state.project.cast || []).filter((x) => x.id !== rm);
      (state.project.scenes || []).forEach((s) => { if (s.cast) s.cast = s.cast.filter((id) => id !== rm); });
      touch();
      renderVibeCast();
      renderScenes();
      return;
    }
    if (e.target.dataset.cface) {
      state.castFileTarget = e.target.dataset.cface;
      $('#castFileInput').click();
      return;
    }
    const cs = e.target.dataset.csave;
    if (cs) {
      const c = (state.project.cast || []).find((x) => x.id === cs);
      if (!c) return;
      await api('/personas', { method: 'POST', body: { name: c.name, typ: 'kuenstler', face: c.face, outfit: c.outfit, voiceDesc: c.voiceDesc, color: c.color, faceSeed: faceSeed(c.id) } });
      await loadPersonas();
      renderVibeCast();
      $('#prodStatus').textContent = 'Persona gesichert ✓ — langfristig in deiner Bibliothek (gleiches Gesicht, gleiche Stimme).';
      $('#prodStatus').style.color = 'var(--ok)';
    }
  });
  $('#castFileInput').addEventListener('change', async () => {
    const f = $('#castFileInput').files && $('#castFileInput').files[0];
    const target = state.castFileTarget;
    $('#castFileInput').value = '';
    if (!f || !target) return;
    try {
      await api(`/projects/${state.project.id}/upload?kind=face`, { method: 'POST', body: f, headers: { 'X-File-Name': encodeURIComponent(f.name) } });
      state.project = await api('/projects/' + state.project.id);
      const up = state.project.uploads.face || [];
      const entry = up[up.length - 1];
      const c = (state.project.cast || []).find((x) => x.id === target);
      if (c && entry) c.faceFile = entry.file;
      touch();
      renderVibeCast();
    } catch (e) {
      $('#prodStatus').textContent = e.message;
      $('#prodStatus').style.color = 'var(--err)';
    }
  });
  $('#personaList').addEventListener('input', (e) => {
    const f = e.target.dataset.pfield;
    const card = e.target.closest('.persona-card');
    if (!f || !card || !card.dataset.pid) return;
    const p = state.personas.find((x) => x.id === card.dataset.pid);
    if (!p) return;
    if (f.includes('.')) {
      const [a, b] = f.split('.');
      p[a] = p[a] || {};
      p[a][b] = e.target.value;
    } else p[f] = e.target.value;
    clearTimeout(state.personaTimer);
    state.personaTimer = setTimeout(() => {
      api('/personas/' + p.id, { method: 'PUT', body: p }).then(() => {
        $('#prodStatus').textContent = 'Persona gespeichert ✓';
        $('#prodStatus').style.color = 'var(--ok)';
      }).catch((er) => {
        $('#prodStatus').textContent = er.message;
        $('#prodStatus').style.color = 'var(--err)';
      });
    }, 700);
  });
  $('#personaList').addEventListener('click', async (e) => {
    const card = e.target.closest('.persona-card');
    const pid = card && card.dataset.pid;
    const add = e.target.dataset.padd;
    if (add) {
      const p = state.personas.find((x) => x.id === add);
      if (p) {
        const c = ensureCast(p.name);
        c.face = c.face || p.face;
        c.outfit = c.outfit || p.outfit;
        c.voiceDesc = c.voiceDesc || ((p.voice && p.voice.desc) || '');
        c.color = p.color || c.color;
        c.personaId = p.id;
        touch();
        renderVibeCast();
        renderScenes();
      }
      return;
    }
    if (e.target.dataset.pface || e.target.dataset.pvoice) {
      state.personaFileTarget = { id: pid, kind: e.target.dataset.pface ? 'face' : 'voice' };
      $('#personaFileInput').click();
    }
  });
  $('#personaFileInput').addEventListener('change', async () => {
    const f = $('#personaFileInput').files && $('#personaFileInput').files[0];
    const t = state.personaFileTarget;
    $('#personaFileInput').value = '';
    if (!f || !t) return;
    try {
      await api(`/personas/${t.id}/upload?kind=${t.kind}`, { method: 'POST', body: f, headers: { 'X-File-Name': encodeURIComponent(f.name) } });
      await loadPersonas();
      renderVibeCast();
    } catch (e) {
      $('#prodStatus').textContent = e.message;
      $('#prodStatus').style.color = 'var(--err)';
    }
  });
  $('#btnTextToScenes').addEventListener('click', () => textToScenes(false));
  $('#btnTxtReplace').addEventListener('click', () => textToScenes(true));
  bindSceneEvents();
  bindUploads();

  $('#btnAnalyzeScript').addEventListener('click', analyzeScript);
  $('#formatSel').addEventListener('change', (e) => applyFormat(e.target.value));
  $('#btnDownloadZip').addEventListener('click', () => {
    window.open(`${API}/projects/${state.project.id}/export.zip?token=${encodeURIComponent(state.token)}`, '_blank');
    $('#prodStatus').textContent = 'Download-Paket (.zip) wird geladen ✓';
    $('#prodStatus').style.color = 'var(--ok)';
  });
  $('#postButtons').addEventListener('click', (e) => {
    const key = e.target.dataset.post;
    if (!key) return;
    try {
      const warns = profileCheck().filter((w) => !w.ok);
      if (warns.length) {
        $('#profBox').innerHTML = warns.map((w) => '<div>⚠️ ' + attr(w.msg) + '</div>').join('');
        $('#prodStatus').textContent = '⚠️ Profil-Hinweis: ' + warns[0].msg + ' — Details in den Studio-Tools (Profil-Check).';
        $('#prodStatus').style.color = '#d4af37';
      }
    } catch (err) { /* egal */ }
    doPost(key);
  });

  // Startseite · Bind-In
  $('#btnHome').addEventListener('click', showHome);
  $('#btnOpenStudio').addEventListener('click', showStudio);
  $('#btnPreflightAll').addEventListener('click', () => preflightAll($('#preflightInfo')));
  const heroProj = $('#btnHeroProjects');
  if (heroProj) heroProj.addEventListener('click', showProjectsDash);
  document.addEventListener('click', (e) => {
    const j = e.target.closest && e.target.closest('[data-jump]');
    if (j) {
      const t = document.getElementById(j.getAttribute('data-jump'));
      if (t) t.scrollIntoView({ behavior: 'smooth', block: 'start' });
    }
  });
  $('#usecaseGrid').addEventListener('click', (e) => {
    const id = e.target.dataset.usecase;
    if (id) applyUseCase(id);
  });
  const bindClick = (e) => {
    const tg = e.target.dataset.bindtoggle;
    if (tg) {
      const box = document.querySelector(`[data-bindfields="${tg}"]`);
      if (box) {
        if (!e.target.dataset.orig) e.target.dataset.orig = e.target.textContent;
        box.hidden = !box.hidden;
        e.target.textContent = box.hidden ? e.target.dataset.orig : 'Fertig';
      }
      return;
    }
    const id = e.target.dataset.bindcheck;
    if (id) {
      bindAndCheck(id).catch((er) => {
        const msg = document.querySelector(`[data-bindmsg="${id}"]`);
        if (msg) msg.textContent = er.message;
      });
    }
  };
  $('#suiteGrid').addEventListener('click', bindClick);
  $('#gpuGrid').addEventListener('click', bindClick);
  $('#btnContentAnalyze').addEventListener('click', () => renderAnalysis('view'));
  $('#btnDrehbuchUpload').addEventListener('click', () => $('#drehbuchInput').click());
  $('#drehbuchInput').addEventListener('change', () => {
    const f = $('#drehbuchInput').files && $('#drehbuchInput').files[0];
    $('#drehbuchInput').value = '';
    if (!f) return;
    const rd = new FileReader();
    rd.onload = () => {
      $('#drehbuch').value = rd.result;
      state.project.drehbuch = rd.result;
      touch();
      $('#prodStatus').textContent = 'Drehbuch geladen ✓ (' + f.name + ')';
      $('#prodStatus').style.color = 'var(--ok)';
    };
    rd.readAsText(f);
  });
  $('#sceneFileInput').addEventListener('change', async () => {
    const f = $('#sceneFileInput').files && $('#sceneFileInput').files[0];
    const sid = state.sceneFileTarget;
    $('#sceneFileInput').value = '';
    if (!f || !sid) return;
    const scPre = (state.project.scenes || []).find((x) => x.id === sid);
    if (f.type && f.type.indexOf('image/') === 0 && scPre && (scPre.files || []).filter((x) => x.kind === 'image').length >= 3) {
      $('#prodStatus').textContent = 'Max. 3 Referenzbilder pro Szene — erst eines entfernen.';
      $('#prodStatus').style.color = 'var(--err)';
      return;
    }
    try {
      await api(`/projects/${state.project.id}/upload?kind=scene`, { method: 'POST', body: f, headers: { 'X-File-Name': encodeURIComponent(f.name) } });
      state.project = await api('/projects/' + state.project.id);
      const up = state.project.uploads.scene || [];
      const entry = up[up.length - 1];
      const sc = (state.project.scenes || []).find((x) => x.id === sid);
      if (sc && entry) sc.files = (sc.files || []).concat([entry]);
      touch(true);
      renderScenes();
      $('#prodStatus').textContent = 'Datei an Szene gehängt ✓ (' + f.name + ')';
      $('#prodStatus').style.color = 'var(--ok)';
    } catch (e) {
      $('#prodStatus').textContent = e.message;
      $('#prodStatus').style.color = 'var(--err)';
    }
  });
  const setA = $('#setAnalysis');
  if (setA) {
    setA.checked = localStorage.getItem('aura2_noAnalysis') !== '1';
    setA.addEventListener('change', (e) => {
      localStorage.setItem('aura2_noAnalysis', e.target.checked ? '0' : '1');
    });
  }

  // Auto-Transkript (Spracherkennung)
  $('#btnTranscribe').addEventListener('click', async () => {
    const info = $('#asrInfo');
    info.style.color = '';
    info.textContent = 'Erkenne Sprache … (beim ersten Mal ggf. Einrichtung nötig)';
    try {
      const r = await api(`/projects/${state.project.id}/transcribe`, { method: 'POST' });
      state.project = r.project;
      renderAll();
      info.style.color = 'var(--ok)';
      info.textContent = 'Fertig ✓ ' + (r.segments || []).length + ' Segmente · ' + r.engine + ' — Sprechtexte + Untertitel sind gefüllt.';
    } catch (e) {
      info.style.color = 'var(--err)';
      info.textContent = e.message;
    }
  });
  // Auto-Enhance
  $('#enhanceToggle').addEventListener('change', (e) => {
    state.project.enhance = e.target.checked;
    touch();
  });
  // Cloud-Import (Dropbox / Drive / OneDrive / Direkt-Links)
  $('#btnCloudImport').addEventListener('click', async () => {
    const raw = ($('#cloudUrls').value || '').trim();
    const urls = raw.split(/[\s,;]+/).filter((u) => /^https?:\/\//i.test(u));
    const info = $('#cloudInfo');
    if (!urls.length) {
      info.style.color = 'var(--warn)';
      info.textContent = 'Zuerst Share-Links einfügen — z. B. Dropbox-Link, Google-Drive-Link oder Direkt-URL.';
      return;
    }
    info.style.color = '';
    info.textContent = 'Importiere ' + urls.length + ' Link(s) …';
    try {
      const r = await api(`/projects/${state.project.id}/cloud-import`, { method: 'POST', body: { urls } });
      state.project = r.project;
      renderUploads();
      info.style.color = 'var(--ok)';
      info.textContent = (r.added || []).length + ' Datei(en) als Referenz importiert ✓' +
        ((r.errors || []).length ? ' · Probleme: ' + r.errors.join(' | ').slice(0, 200) : '');
      if ((r.added || []).length) $('#cloudUrls').value = '';
    } catch (e) {
      info.style.color = 'var(--err)';
      info.textContent = e.message;
    }
  });
  // Studio-Tools: KI-Drehbuch · Shorts-Serie · Übersetzung · Cloud-Export · Insights
  $('#btnScriptWriter').addEventListener('click', async () => {
    const info = $('#scriptInfo');
    info.style.color = '';
    info.textContent = 'Schreibe Drehbuch …';
    try {
      const r = await api(`/projects/${state.project.id}/script-writer`, {
        method: 'POST',
        body: { topic: $('#topicInput').value, count: Number($('#topicCount').value) },
      });
      $('#drehbuch').value = r.text;
      state.project.drehbuch = r.text;
      touch(true);
      info.style.color = 'var(--ok)';
      info.textContent = 'Drehbuch fertig (' + (r.source === 'llm' ? 'KI-Endpoint' : 'Offline-Generator') + ') — liegt im Drehbuch-Feld, jetzt „Drehbuch analysieren & Auto-Setup" drücken.';
    } catch (e) {
      info.style.color = 'var(--err)';
      info.textContent = e.message;
    }
  });
  $('#btnShortsSeries').addEventListener('click', async () => {
    const info = $('#shortsInfo');
    info.style.color = '';
    info.textContent = 'Erzeuge Shorts-Serie …';
    try {
      const r = await api(`/projects/${state.project.id}/shorts-series`, {
        method: 'POST',
        body: { count: Number($('#shortsCount').value), per: Number($('#shortsPer').value) },
      });
      info.style.color = 'var(--ok)';
      info.textContent = (r.shorts || []).length + ' Shorts-Projekte angelegt ✓ — im 🗂 Projekte-Dashboard öffnen.';
      loadProjects();
    } catch (e) {
      info.style.color = 'var(--err)';
      info.textContent = e.message;
    }
  });
  $('#btnTranslateSrt').addEventListener('click', async () => {
    const info = $('#toolInfo');
    info.style.color = '';
    info.textContent = 'Übersetze Untertitel …';
    try {
      const r = await api(`/projects/${state.project.id}/translate-srt`, {
        method: 'POST',
        body: { lang: $('#srtLang').value },
      });
      info.style.color = 'var(--ok)';
      info.innerHTML = 'Übersetzt ✓ → <a class="link" href="' + fileUrl(r.file) + '" target="_blank">' + attr(r.file) + '</a>';
    } catch (e) {
      info.style.color = 'var(--err)';
      info.textContent = e.message;
    }
  });
  $('#btnCloudExport').addEventListener('click', async () => {
    const info = $('#toolInfo');
    info.style.color = '';
    info.textContent = 'Lade MP4 in die Cloud …';
    try {
      const r = await api(`/projects/${state.project.id}/cloud-export`, { method: 'POST' });
      info.style.color = 'var(--ok)';
      info.textContent = '☁️ ' + r.file + ' wurde in die Cloud gelegt ✓';
    } catch (e) {
      info.style.color = 'var(--err)';
      info.textContent = e.message;
    }
  });
  // Drag & Drop: Szenen-Reihenfolge
  let dragSceneId = null;
  $('#sceneList').addEventListener('dragstart', (e) => {
    const card = e.target.closest('[data-scene]');
    if (!card) return;
    dragSceneId = card.dataset.scene;
    card.classList.add('dragging');
    e.dataTransfer.effectAllowed = 'move';
  });
  $('#sceneList').addEventListener('dragend', (e) => {
    const card = e.target.closest('[data-scene]');
    if (card) card.classList.remove('dragging');
    document.querySelectorAll('.drop-target').forEach((el) => el.classList.remove('drop-target'));
  });
  $('#sceneList').addEventListener('dragover', (e) => {
    e.preventDefault();
    const card = e.target.closest('[data-scene]');
    document.querySelectorAll('.drop-target').forEach((el) => el.classList.remove('drop-target'));
    if (card && card.dataset.scene !== dragSceneId) card.classList.add('drop-target');
  });
  $('#sceneList').addEventListener('drop', (e) => {
    e.preventDefault();
    const card = e.target.closest('[data-scene]');
    if (!card || !dragSceneId) return;
    const from = (state.project.scenes || []).findIndex((s) => s.id === dragSceneId);
    const to = (state.project.scenes || []).findIndex((s) => s.id === card.dataset.scene);
    if (from < 0 || to < 0 || from === to) return;
    const [moved] = state.project.scenes.splice(from, 1);
    state.project.scenes.splice(to, 0, moved);
    dragSceneId = null;
    touch(true);
    renderScenes();
  });
  // Timeline: Klick springt zur Szene
  $('#tlScenes').addEventListener('click', (e) => {
    const id = e.target.dataset && e.target.dataset.tl;
    if (!id) return;
    const card = document.querySelector('[data-scene="' + id + '"]');
    if (card) card.scrollIntoView({ behavior: 'smooth', block: 'center' });
  });
  // ---- Studio-Tools 2.0: Atom · Dub · Thumb · Brand · Stock · Serie · Analytics · Backup · Musik · Kommentare ----
  $('#btnAtomize').addEventListener('click', async () => {
    const box = $('#atomBox');
    box.style.color = '';
    box.textContent = 'Erzeuge Content-Assets …';
    try {
      const r = await api(`/projects/${state.project.id}/atomize`, { method: 'POST' });
      const a = r.atom || {};
      box.style.color = 'var(--ok)';
      box.innerHTML =
        '<div><b>Titel:</b> ' + (a.titles || []).map(attr).join(' · ') + '</div>' +
        '<div><b>Description:</b> ' + attr(a.description || '') + '</div>' +
        '<div><b>Hashtags:</b> ' + attr((a.hashtags || []).join(' ')) + '</div>' +
        '<div><b>Blog:</b> ' + attr(String(a.blog || '').slice(0, 220)) + '…</div>' +
        '<div><b>Thread:</b> ' + (a.thread || []).map(attr).join(' | ') + '</div>' +
        '<div><b>Newsletter:</b> ' + attr(String(a.newsletter || '').slice(0, 180)) + '…</div>' +
        '<button class="ghost" id="btnAtomCopy">📋 Alles kopieren</button> <span class="mini">' + (r.source === 'llm' ? '(KI-Endpoint)' : '(Offline-Vorlage)') + '</span>';
      const cp = $('#btnAtomCopy');
      if (cp) cp.addEventListener('click', () => {
        const txt = JSON.stringify(a, null, 2);
        navigator.clipboard && navigator.clipboard.writeText(txt);
        cp.textContent = 'kopiert ✓';
      });
    } catch (e) {
      box.style.color = 'var(--err)';
      box.textContent = e.message;
    }
  });
  $('#btnDub').addEventListener('click', async () => {
    const info = $('#dubInfo');
    info.style.color = '';
    info.textContent = 'Übersetze & spreche ein …';
    try {
      const r = await api(`/projects/${state.project.id}/dub`, { method: 'POST', body: { lang: $('#dubLang').value } });
      info.style.color = 'var(--ok)';
      info.innerHTML = 'Dub fertig ✓ → <a class="link" href="' + fileUrl(r.file) + '" target="_blank">' + attr(r.file) + '</a> — mit „als Tonspur übernehmen" aktivieren.';
    } catch (e) {
      info.style.color = 'var(--err)';
      info.textContent = e.message;
    }
  });
  $('#btnDubUse').addEventListener('click', () => {
    const lang = $('#dubLang').value;
    const f = 'export/voice_' + lang + '.mp3';
    if (!confirm('Dub (' + lang + ') als Haupt-Tonspur für dieses Projekt übernehmen?')) return;
    state.project.audio = state.project.audio || {};
    state.project.audio.file = f;
    touch(true);
    $('#dubInfo').style.color = 'var(--ok)';
    $('#dubInfo').textContent = '✓ ' + f + ' ist jetzt die Tonspur — beim nächsten Render enthalten.';
  });
  $('#btnThumbAB').addEventListener('click', async () => {
    const box = $('#thumbABBox');
    box.hidden = false;
    box.innerHTML = 'erzeuge 3 Varianten …';
    try {
      const r = await api(`/projects/${state.project.id}/thumb-ab`, { method: 'POST' });
      box.innerHTML = (r.files || []).map((f, i) =>
        '<figure><img src="' + fileUrl(f) + '" alt="Thumb ' + 'ABC'[i] + '"><figcaption>Variante ' + 'ABC'[i] + '</figcaption></figure>').join('');
    } catch (e) {
      box.innerHTML = '<span class="mini" style="color:var(--err)">' + attr(e.message) + '</span>';
    }
  });
  $('#btnBrandRender').addEventListener('click', async () => {
    const info = $('#brandInfo');
    info.style.color = '';
    info.textContent = '🎬 Brand-Video wird gerendert (Intro/Outro + Logo) … das dauert so lange wie der normale Render.';
    try {
      const r = await api(`/projects/${state.project.id}/brand-render`, { method: 'POST' });
      info.style.color = 'var(--ok)';
      info.innerHTML = '🎬 Brand-Video fertig ✓ → <a class="link" href="' + fileUrl(r.file) + '" target="_blank">' + attr(r.file) + '</a>';
    } catch (e) {
      info.style.color = 'var(--err)';
      info.textContent = e.message;
    }
  });
  $('#btnStockSearch').addEventListener('click', async () => {
    const box = $('#stockBox');
    box.innerHTML = 'suche …';
    try {
      const r = await api(`/projects/${state.project.id}/stock-search`, { method: 'POST', body: { query: $('#stockQuery').value } });
      box.innerHTML = (r.items || []).map((it) =>
        '<figure class="stock-item" data-stockurl="' + attr(it.url) + '"><img src="' + attr(it.poster) + '" alt=""><figcaption>▶ übernehmen (' + (it.duration || '?') + 's)</figcaption></figure>').join('') || 'nichts gefunden';
    } catch (e) {
      box.innerHTML = '<span class="mini" style="color:var(--err)">' + attr(e.message) + '</span>';
    }
  });
  $('#stockBox').addEventListener('click', async (e) => {
    const fig = e.target.closest('[data-stockurl]');
    if (!fig) return;
    fig.style.opacity = 0.4;
    try {
      await api(`/projects/${state.project.id}/stock-add`, { method: 'POST', body: { url: fig.dataset.stockurl, name: 'broll_' + Date.now() + '.mp4' } });
      fig.querySelector('figcaption').textContent = '✓ als Referenz übernommen';
      fig.style.opacity = 1;
    } catch (err) {
      fig.style.opacity = 1;
      fig.querySelector('figcaption').textContent = '✗ ' + err.message.slice(0, 60);
    }
  });
  $('#btnBackup').addEventListener('click', () => {
    window.open(`${API}/projects/${state.project.id}/export.zip?token=${encodeURIComponent(state.token)}`, '_blank');
    $('#importInfo').textContent = '💾 Backup wird heruntergeladen (export.zip = vollständiges Projekt-Backup).';
  });
  $('#btnImport').addEventListener('click', () => $('#importFile').click());
  $('#importFile').addEventListener('change', async (e) => {
    const f = e.target.files && e.target.files[0];
    if (!f) return;
    const info = $('#importInfo');
    info.style.color = '';
    info.textContent = 'Importiere Backup …';
    try {
      const headers = { 'Content-Type': 'application/zip' };
      if (state.token) headers['Authorization'] = 'Bearer ' + state.token;
      const r = await fetch(API + '/projects/import', { method: 'POST', headers, body: f });
      const j = await r.json().catch(() => ({}));
      if (!r.ok) throw new Error(j.error || ('HTTP ' + r.status));
      info.style.color = 'var(--ok)';
      info.textContent = '📦 Projekt importiert ✓: ' + j.name + ' — im Projekte-Dashboard öffnen.';
      loadProjects();
    } catch (err) {
      info.style.color = 'var(--err)';
      info.textContent = err.message;
    }
    e.target.value = '';
  });
  $('#btnAnalytics').addEventListener('click', async () => {
    try {
      await api(`/projects/${state.project.id}/analytics`, {
        method: 'POST',
        body: { entries: [{ platform: $('#anPlat').value, at: $('#anDate').value || new Date().toISOString().slice(0, 10), views: Number($('#anViews').value) || 0, likes: Number($('#anLikes').value) || 0, ab: ($('#anAb') && $('#anAb').value) || '' }] }
      });
      renderInsights();
      $('#anViews').value = ''; $('#anLikes').value = '';
    } catch (e) {
      alert(e.message);
    }
  });
  $('#btnSeriesPlan').addEventListener('click', async () => {
    const info = $('#seriesInfo');
    try {
      const r = await api(`/projects/${state.project.id}/series-plan`, {
        method: 'POST',
        body: {
          start: $('#seriesStart').value,
          count: Number($('#seriesCount').value),
          everyDays: Number($('#seriesEvery').value),
          platform: ($('#planPlatform') && $('#planPlatform').value) || 'instagram',
          note: ($('#planNote') && $('#planNote').value) || state.project.name,
        }
      });
      info.style.color = 'var(--ok)';
      info.textContent = '📅 ' + r.added + ' Termine eingeplant ✓ — im Kalender sichtbar.';
      renderPlanList();
      renderCalendar();
    } catch (e) {
      info.style.color = 'var(--err)';
      info.textContent = e.message;
    }
  });
  document.addEventListener('click', (e) => {
    const f = e.target.closest('[data-flow]');
    if (!f) return;
    const tpl = FLOWS[f.dataset.flow];
    if (!tpl) return;
    const blob = new Blob([JSON.stringify(tpl, null, 2)], { type: 'application/json' });
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = 'aura-flow-' + f.dataset.flow + '.json';
    a.click();
    URL.revokeObjectURL(a.href);
  });
  // Sounddesign
  $('#btnMusicUpload').addEventListener('click', () => $('#musicFileInput').click());
  $('#musicFileInput').addEventListener('change', async (e) => {
    const f = e.target.files && e.target.files[0];
    if (!f) return;
    try {
      const r = await uploadFile(f, 'ref');
      state.project.music = Object.assign({}, state.project.music, { file: r.entry.file });
      touch(true);
      renderMusic();
    } catch (err) {
      $('#musicInfo').style.color = 'var(--err)';
      $('#musicInfo').textContent = err.message;
    }
    e.target.value = '';
  });
  $('#musicVol').addEventListener('input', () => {
    state.project.music = Object.assign({}, state.project.music, { file: (state.project.music || {}).file || '', volume: Number($('#musicVol').value) });
    touch(true);
    renderMusic();
  });
  $('#musicDuck').addEventListener('change', () => {
    state.project.music = Object.assign({}, state.project.music, { file: (state.project.music || {}).file || '', duck: $('#musicDuck').checked });
    touch(true);
    renderMusic();
  });
  $('#btnMusicClear').addEventListener('click', () => {
    delete state.project.music;
    touch(true);
    renderMusic();
  });
  // Szenen-Kommentare (Team-Review)
  $('#sceneList').addEventListener('click', (e) => {
    const b = e.target.closest('[data-scenecomment]');
    if (!b) return;
    const t = prompt('Kommentar zu dieser Szene:');
    if (!t) return;
    (state.project.comments = state.project.comments || []).push({ id: 'c' + Date.now(), scene: b.dataset.scenecomment, text: t.slice(0, 200), by: state.user || 'ich', at: Date.now() });
    touch(true);
    renderScenes();
  });
  // ---- Studio-Tools 3.0: Schnitt · Stems · Global · SEO · A/B · Trends · Queue · Assets · Sheet · Tokens · Credits ----
  $('#sfxOn').addEventListener('change', () => { state.project.sfx = Object.assign({}, state.project.sfx, { enabled: $('#sfxOn').checked }); touch(true); renderMusic(); });
  $('#sfxType').addEventListener('change', () => { state.project.sfx = Object.assign({}, state.project.sfx, { type: $('#sfxType').value }); touch(true); });
  $('#sfxVol').addEventListener('input', () => { state.project.sfx = Object.assign({}, state.project.sfx, { volume: Number($('#sfxVol').value) }); touch(true); });
  $('#btnStems').addEventListener('click', async () => {
    $('#stemLinks').style.color = '';
    $('#stemLinks').textContent = 'erzeuge Spuren …';
    try {
      const r = await api(`/projects/${state.project.id}/stem-export`, { method: 'POST' });
      $('#stemLinks').innerHTML = (r.files || []).map((f) => '<a class="link" href="' + fileUrl(f) + '" target="_blank">' + attr(f.split('/').pop()) + '</a>').join(' · ');
    } catch (e) {
      $('#stemLinks').style.color = 'var(--err)';
      $('#stemLinks').textContent = e.message;
    }
  });
  async function renderAssets() {
    try {
      const r = await api('/assets');
      $('#assetList').innerHTML = (r.assets || []).length
        ? r.assets.map((a) => `<div class="member-row"><span>${a.kind === 'music' ? '🎵' : a.kind === 'sfx' ? '🎚' : '🖼'} ${attr(a.name)}</span><button class="ghost mini" data-useasset="${a.id}">→ ins Projekt</button></div>`).join('')
        : '<span class="mini">Noch keine Assets — Musik/Logos hier hochladen und in jedem Projekt wiederverwenden.</span>';
    } catch (e) { $('#assetList').textContent = e.message; }
  }
  $('#btnAssetUpload').addEventListener('click', () => $('#assetFileInput').click());
  $('#assetFileInput').addEventListener('change', async (e) => {
    const f = e.target.files && e.target.files[0];
    if (!f) return;
    try {
      const headers = { 'Content-Type': 'application/octet-stream', 'X-File-Name': encodeURIComponent(f.name) };
      if (state.token) headers['Authorization'] = 'Bearer ' + state.token;
      await fetch(API + '/assets/upload?kind=' + $('#assetKind').value, { method: 'POST', headers, body: f });
      renderAssets();
    } catch (err) { $('#assetList').textContent = err.message; }
    e.target.value = '';
  });
  $('#assetList').addEventListener('click', async (e) => {
    const b = e.target.closest('[data-useasset]');
    if (!b) return;
    try {
      const r = await api(`/projects/${state.project.id}/use-asset`, { method: 'POST', body: { assetId: b.dataset.useasset } });
      state.project = r.project;
      renderMusic();
      renderUploads();
      b.textContent = '✓ übernommen';
    } catch (err) { alert(err.message); }
  });
  renderAssets();
  let lastSuggestions = [];
  $('#btnEditSuggest').addEventListener('click', async () => {
    $('#editBox').style.color = '';
    $('#editBox').textContent = 'analysiere …';
    try {
      const r = await api(`/projects/${state.project.id}/edit-suggest`, { method: 'POST' });
      lastSuggestions = r.suggestions || [];
      $('#editBox').innerHTML = (lastSuggestions.length
        ? lastSuggestions.map((s) => '<div>[' + attr(s.kind) + (s.nr ? ' · Szene ' + s.nr : '') + '] ' + attr(s.text) + '</div>').join('')
        : '<div>✅ Alles gut — keine Auffälligkeiten gefunden.</div>') + '<div class="mini">' + (r.source === 'llm' ? '(KI-Analyse)' : '(regelbasierte Analyse)') + '</div>';
    } catch (e) {
      $('#editBox').style.color = 'var(--err)';
      $('#editBox').textContent = e.message;
    }
  });
  $('#btnEditApply').addEventListener('click', () => {
    let n = 0;
    lastSuggestions.forEach((s) => {
      if (!s.scene || !s.newDuration) return;
      const sc = (state.project.scenes || []).find((x) => x.id === s.scene);
      if (sc && sc.duration !== s.newDuration) { sc.duration = s.newDuration; n++; }
    });
    touch(true);
    renderScenes();
    $('#editBox').insertAdjacentHTML('afterbegin', '<div style="color:var(--ok)">✓ ' + n + ' Dauer-Anpassung(en) übernommen.</div>');
  });
  $('#btnProfCheck').addEventListener('click', () => {
    const warns = profileCheck();
    $('#profBox').innerHTML = warns.map((w) => '<div>' + (w.ok ? '✅' : '⚠️') + ' ' + attr(w.msg) + '</div>').join('');
  });
  $('#btnGlobalPack').addEventListener('click', async () => {
    const langs = Array.from(document.querySelectorAll('.globLang:checked')).map((x) => x.value);
    if (!langs.length) { $('#globalBox').textContent = 'Sprache(n) auswählen.'; return; }
    $('#globalBox').style.color = '';
    $('#globalBox').textContent = '🌍 Erzeuge Paket für ' + langs.join(', ') + ' … (je nach Sprachanzahl etwas Geduld)';
    try {
      const r = await api(`/projects/${state.project.id}/global-pack`, { method: 'POST', body: { langs } });
      $('#globalBox').style.color = 'var(--ok)';
      $('#globalBox').innerHTML = (r.results || []).map((x) =>
        '<div>' + (x.error ? '⚠️ ' + attr(x.lang) + ': ' + attr(x.error) : '✅ ' + attr(x.lang) + [x.srt ? ' · SRT' : '', x.voice ? ' · Voice' : '', x.meta ? ' · Meta' : ''].join('')) + '</div>').join('');
    } catch (e) {
      $('#globalBox').style.color = 'var(--err)';
      $('#globalBox').textContent = e.message;
    }
  });
  let lastSeo = null;
  $('#btnSeo').addEventListener('click', async () => {
    try {
      const r = await api(`/projects/${state.project.id}/seo-pack`, { method: 'POST', body: { platform: $('#seoPlat').value } });
      lastSeo = r.seo;
      $('#seoBox').innerHTML = '<div><b>' + attr(r.seo.title) + '</b></div><div>' + attr(String(r.seo.description).slice(0, 200)) + '…</div><div class="mini">' + attr((r.seo.tags || []).join(' ')) + '</div>';
    } catch (e) {
      $('#seoBox').style.color = 'var(--err)';
      $('#seoBox').textContent = e.message;
    }
  });
  $('#btnSeoCopy').addEventListener('click', () => {
    if (!lastSeo) return;
    if (navigator.clipboard) navigator.clipboard.writeText(JSON.stringify(lastSeo, null, 2));
    $('#btnSeoCopy').textContent = 'kopiert ✓';
  });
  $('#btnAb').addEventListener('click', async () => {
    try {
      await api(`/projects/${state.project.id}/ab-experiment`, {
        method: 'POST',
        body: { platform: $('#abPlat').value, at: $('#abAt').value, noteA: $('#abA').value, noteB: $('#abB').value },
      });
      $('#abBox').style.color = 'var(--ok)';
      $('#abBox').textContent = '🧪 Experiment geplant — 2 Termine im Post-Planer. Views in die Analytics eintragen, dann küren die Insights den Sieger.';
      renderPlanList();
    } catch (e) {
      $('#abBox').style.color = 'var(--err)';
      $('#abBox').textContent = e.message;
    }
  });
  $('#btnTrend').addEventListener('click', async () => {
    try {
      const r = await api(`/projects/${state.project.id}/trend-hooks`, { method: 'POST', body: { trend: $('#trendInput').value } });
      $('#trendBox')._hooks = r.hooks || [];
      $('#trendBox').innerHTML = (r.hooks || []).map((h, i) => '<div><button class="ghost mini" data-hook="' + i + '">→ Szene 1</button> ' + attr(h) + '</div>').join('') +
        (r.angles || []).map((a) => '<div class="mini">Winkel: ' + attr(a) + '</div>').join('');
    } catch (e) {
      $('#trendBox').style.color = 'var(--err)';
      $('#trendBox').textContent = e.message;
    }
  });
  $('#trendBox').addEventListener('click', (e) => {
    const b = e.target.closest('[data-hook]');
    if (!b) return;
    const hook = ($('#trendBox')._hooks || [])[parseInt(b.dataset.hook, 10)];
    const sc = (state.project.scenes || [])[0];
    if (!hook || !sc) return;
    sc.what = hook;
    sc.lipsync = Object.assign({}, sc.lipsync, { text: hook });
    touch(true);
    renderScenes();
    b.textContent = '✓';
  });
  async function renderQueueBox() {
    try {
      const r = await api('/render-queue');
      const items = (r.items || []).slice(-8).reverse();
      $('#queueBox').innerHTML = items.length
        ? items.map((q) => '<div class="member-row"><span>' + (q.status === 'done' ? '✅' : q.status === 'running' ? '⏳' : q.status === 'error' ? '❌' : '🕓') + ' ' + attr(q.name || q.projectId) + '</span><span class="mini">' + attr(q.status) + (q.status === 'running' ? ' ' + Math.round((q.progress || 0) * 100) + '%' : q.error ? ' · ' + attr(q.error) : q.file ? ' · ' + attr(q.file) : '') + '</span></div>').join('')
        : '<span class="mini">Queue leer — Projekte einreihen, dann rendert AURA nacheinander durch.</span>';
    } catch (e) { $('#queueBox').textContent = e.message; }
  }
  $('#btnQueueAdd').addEventListener('click', async () => {
    try {
      await api('/render-queue', { method: 'POST', body: { projectIds: [state.project.id], burn: $('#queueBurn').checked, branding: $('#queueBrand').checked } });
      renderQueueBox();
    } catch (e) {
      $('#queueBox').style.color = 'var(--err)';
      $('#queueBox').textContent = e.message;
    }
  });
  $('#btnQueueRefresh').addEventListener('click', renderQueueBox);
  setInterval(renderQueueBox, 8000);
  renderQueueBox();
  $('#btnCredits').addEventListener('click', async () => {
    try {
      const r = await api(`/projects/${state.project.id}/credits-report`, { method: 'POST' });
      $('#creditsInfo').innerHTML = '✓ <a class="link" href="' + fileUrl(r.file) + '" target="_blank">' + attr(r.file) + '</a> (' + r.count + ' Einträge)';
    } catch (e) {
      $('#creditsInfo').style.color = 'var(--err)';
      $('#creditsInfo').textContent = e.message;
    }
  });
  $('#btnSheet').addEventListener('click', async () => {
    $('#sheetLink').hidden = true;
    try {
      const r = await api(`/projects/${state.project.id}/contact-sheet`, { method: 'POST' });
      $('#sheetLink').href = fileUrl(r.file);
      $('#sheetLink').hidden = false;
    } catch (e) { alert(e.message); }
  });
  async function renderApiTokens() {
    try {
      const r = await api('/api-tokens');
      $('#apiTokList').innerHTML = (r.tokens || []).length
        ? r.tokens.map((t) => `<div class="member-row"><span>${attr(t.name)} <span class="mini">${t.revoked ? '(widerrufen)' : t.lastUsed ? 'zuletzt ' + new Date(t.lastUsed).toLocaleDateString('de-DE') : 'nie genutzt'}</span></span>${t.revoked ? '' : `<button class="ghost mini" data-revtok="${t.id}">widerrufen</button>`}</div>`).join('')
        : '<span class="mini">Noch keine Tokens.</span>';
    } catch (e) { $('#apiTokList').textContent = e.message; }
  }
  $('#btnApiTok').addEventListener('click', async () => {
    try {
      const r = await api('/api-tokens', { method: 'POST', body: { name: $('#apiTokName').value } });
      alert('Token (jetzt kopieren — er wird nicht erneut angezeigt):\n\n' + r.token);
      renderApiTokens();
    } catch (e) { alert(e.message); }
  });
  $('#apiTokList').addEventListener('click', async (e) => {
    const b = e.target.closest('[data-revtok]');
    if (!b) return;
    await api('/api-tokens/revoke', { method: 'POST', body: { id: b.dataset.revtok } });
    renderApiTokens();
  });
  renderApiTokens();
  renderMusic();
  renderInsights();
  // Media Board
  $('#btnMediaBoard').addEventListener('click', () => openMediaBoard());
  $('#mediaFilter').addEventListener('input', () => { _mediaState.q = $('#mediaFilter').value; paintMediaBoard(); });
  $('#btnCloseMedia').addEventListener('click', () => { $('#mediaModal').hidden = true; });
  // Versionen
  $('#btnVersions').addEventListener('click', async () => {
    $('#versionsModal').hidden = false;
    try {
      const r = await api(`/projects/${state.project.id}/versions`);
      $('#versionsList').innerHTML = (r.versions || []).map((v) => `
        <div class="member-row">
          <span>🕘 ${new Date(v.at).toLocaleString('de-DE')} · ${v.scenes} Szenen · ${attr(v.name || '')}</span>
          <button class="ghost" data-restore="${v.idx}">Wiederherstellen</button>
        </div>`).join('') || '<div class="mini">Noch keine Sicherungen — Stände werden beim Arbeiten automatisch gespeichert (letzte 5).</div>';
    } catch (e) {
      $('#versionsList').innerHTML = '<div class="mini">' + attr(e.message) + '</div>';
    }
  });
  $('#btnCloseVersions').addEventListener('click', () => { $('#versionsModal').hidden = true; });
  $('#versionsList').addEventListener('click', async (e) => {
    const idx = e.target.dataset.restore;
    if (idx === undefined) return;
    if (!confirm('Diesen Stand wiederherstellen?')) return;
    try {
      const r = await api(`/projects/${state.project.id}/restore`, { method: 'POST', body: { idx: Number(idx) } });
      state.project = r.project;
      renderAll();
      $('#versionsModal').hidden = true;
    } catch (err) { alert(err.message); }
  });
  // Batch-Modus (Render-Queue)
  $('#setBatch').addEventListener('change', (e) => {
    localStorage.setItem('aura2_batch', e.target.checked ? '1' : '0');
  });
  $('#btnBatchRun').addEventListener('click', async () => {
    const ids = Array.from(document.querySelectorAll('[data-batch]:checked')).map((c) => c.dataset.batch);
    if (!ids.length) { alert('Keine Projekte ausgewählt — Häkchen „Queue“ bei den gewünschten Projekten setzen.'); return; }
    const btn = $('#btnBatchRun');
    btn.disabled = true;
    for (let k = 0; k < ids.length; k++) {
      btn.textContent = 'Batch läuft … (' + (k + 1) + '/' + ids.length + ')';
      try {
        await api(`/projects/${ids[k]}/export-video`, { method: 'POST' });
        for (let i = 0; i < 400; i++) {
          const s = await api(`/projects/${ids[k]}/export-status`);
          if (s.status === 'done' || s.status === 'error') break;
          await new Promise((r) => setTimeout(r, 1500));
        }
      } catch (e) { /* nächstes Projekt */ }
    }
    btn.disabled = false;
    btn.textContent = '▶ Batch: Auswahl rendern';
    renderProjDashboard();
  });
  // Kalender + Auto-Push + Content-Quellen
  $('#calPrev').addEventListener('click', () => { calDate = new Date(calDate.getFullYear(), calDate.getMonth() - 1, 1); renderCalendar(); });
  $('#calNext').addEventListener('click', () => { calDate = new Date(calDate.getFullYear(), calDate.getMonth() + 1, 1); renderCalendar(); });
  $('#calGrid').addEventListener('click', (e) => {
    const d = e.target.closest('[data-calday]');
    if (d) renderDayItems(d.dataset.calday);
  });
  $('#autoPushToggle').addEventListener('change', async (e) => {
    try { await api('/autopush', { method: 'POST', body: { on: e.target.checked } }); } catch (err) { alert(err.message); }
  });
  $('#btnSrcAdd').addEventListener('click', async () => {
    try {
      const r = await api('/sources', { method: 'POST', body: { name: $('#srcName').value, url: $('#srcUrl').value } });
      $('#srcName').value = '';
      $('#srcUrl').value = '';
      renderSources(r.sources);
    } catch (e) { alert(e.message); }
  });
  $('#srcList').addEventListener('click', async (e) => {
    const f = e.target.dataset.srcfetch, d = e.target.dataset.srcdel;
    try {
      if (f !== undefined) {
        await api('/sources/fetch', { method: 'POST', body: { idx: Number(f) } });
        loadSources();
      } else if (d !== undefined) {
        const r = await api('/sources', { method: 'POST', body: { remove: Number(d) } });
        renderSources(r.sources);
      }
    } catch (err) { alert(err.message); }
  });
  // Beat-Schnitt: Szenen auf das Beat-Grid legen
  $('#btnBpmSync').addEventListener('click', () => {
    const bpm = Number($('#bpmInput').value) || 120;
    const beat = 60 / bpm;
    (state.project.scenes || []).forEach((s) => {
      s.duration = +Math.min(15, Math.max(1, Math.round((s.duration || 5) / beat) * beat)).toFixed(2);
    });
    touch(true);
    renderScenes();
    const ai = $('#audioInfo');
    if (ai) ai.textContent = 'Beat-Grid: ' + bpm + ' BPM · ' + beat.toFixed(2) + ' s pro Beat — Szenen auf Beats geschnitten ✓';
  });
  $('#btnSRT').addEventListener('click', genSRT);
  $('#btnMeta').addEventListener('click', genMeta);
  $('#btnShort').addEventListener('click', shortDeriv);
  $('#btnTplApply').addEventListener('click', applyTemplate);
  $('#btnTplSave').addEventListener('click', saveTemplate);
  $('#btnGoogleImport').addEventListener('click', googleImport);
  $('#btnVoiceQueue').addEventListener('click', voiceQueue);
  $('#btnGenPicsB').addEventListener('click', genPicsB);
  $('#btnTakeB').addEventListener('click', takeB);
  $('#btnPlanAdd').addEventListener('click', planAdd);
  $('#btnPlanSend').addEventListener('click', planSend);
  $('#planList').addEventListener('click', (e) => {
    const i = e.target.dataset.planrm;
    if (i !== undefined) {
      state.project.schedule.splice(parseInt(i, 10), 1);
      touch();
      renderPlanList();
    }
  });
  $('#brollSel').addEventListener('change', (e) => { state.project.broll = parseInt(e.target.value, 10) || 0; touch(); });
  $('#capBurn').addEventListener('change', (e) => {
    state.project.captions = Object.assign({}, state.project.captions, { burn: e.target.checked });
    touch();
  });
  $('#btnThumb').addEventListener('click', async () => {
    try {
      const r = await api(`/projects/${state.project.id}/thumbnail`, { method: 'POST' });
      state.project = r.project;
      const a = $('#thumbLink');
      a.href = fileUrl(r.thumb);
      a.hidden = false;
      $('#prodStatus').textContent = 'Thumbnail generiert ✓ — Poster im gewählten Format.';
      $('#prodStatus').style.color = 'var(--ok)';
    } catch (e) {
      $('#prodStatus').textContent = e.message;
      $('#prodStatus').style.color = 'var(--err)';
    }
  });

  $('#btnGenPics').addEventListener('click', genPics);
  $('#btnGenVideo').addEventListener('click', genVideo);

  $('#btnPlay').addEventListener('click', () => (state.player.playing ? pause() : play()));
  $('#btnRestart').addEventListener('click', () => { state.player.t = 0; state.player.last = -1; drawFrame(); play(); });
  $('#timeline').addEventListener('click', (e) => {
    const r = e.currentTarget.getBoundingClientRect();
    state.player.t = Math.max(0, Math.min(1, (e.clientX - r.left) / r.width)) * state.player.total;
    state.player.last = -1;
    drawFrame();
  });

  $('#lipsyncMode').addEventListener('click', (e) => {
    const m = e.target.dataset.mode;
    if (!m) return;
    state.project.lipsync.mode = m;
    touch();
    renderLipsync();
  });
  $('#lipsyncText').addEventListener('input', (e) => { state.project.lipsync.text = e.target.value; touch(); });
  $('#btnDistribute').addEventListener('click', distributeText);
  $('#bpmInput').addEventListener('change', (e) => { state.project.audio.bpm = parseInt(e.target.value, 10) || 120; touch(); });
  $('#btnAnalyze').addEventListener('click', analyzeAudio);
  $('#btnSaveCfg').addEventListener('click', saveCfg);
  $('#btnSettings').addEventListener('click', () => { $('#settingsModal').hidden = false; renderTeamPanel(); });
  $('#btnProjects').addEventListener('click', showProjectsDash);
  $('#btnDashStudio').addEventListener('click', showStudio);
  $('#btnDashNew').addEventListener('click', async () => { await newProject(); showStudio(); });
  $('#projDashboard').addEventListener('click', async (e) => {
    const open = e.target.dataset.open, del = e.target.dataset.del, dup = e.target.dataset.dup, copy = e.target.dataset.copy;
    const med = e.target.dataset.media;
    if (med) { openMediaBoard(med, e.target.dataset.name); return; }
    try {
      if (open) { await openProject(open); showStudio(); }
      else if (del) {
        if (confirm('Projekt wirklich löschen? Das kann nicht rückgängig gemacht werden.')) {
          await api('/projects/' + del, { method: 'DELETE' });
          await renderProjDashboard();
          await loadProjects();
        }
      } else if (dup) {
        await api('/projects/' + dup + '/duplicate', { method: 'POST' });
        await renderProjDashboard();
        await loadProjects();
      } else if (copy) {
        await api('/team/copy-project', { method: 'POST', body: { owner: e.target.dataset.owner, projectId: copy } });
        await renderProjDashboard();
        await loadProjects();
      }
    } catch (err) { alert(err.message); }
  });
  $('#btnTeamCreate').addEventListener('click', async () => {
    try {
      await api('/team/create', { method: 'POST', body: { name: $('#teamName').value } });
      renderTeamPanel();
    } catch (e) { alert(e.message); }
  });
  $('#btnTeamJoin').addEventListener('click', async () => {
    try {
      const r = await api('/team/join', { method: 'POST', body: { invite: $('#teamInvite').value } });
      if (r.error) alert(r.error);
      else renderTeamPanel();
    } catch (e) { alert(e.message); }
  });
  $('#btnShare').addEventListener('click', async () => {
    const nv = !state.project.shared;
    state.project.shared = nv;
    touch();
    try { await api('/team/share', { method: 'POST', body: { projectId: state.project.id, shared: nv } }); } catch (e) { /* egal */ }
    renderAll();
  });
  $('#btnRenderMP4').addEventListener('click', () => startRender(false));
  $('#btnRenderBurn').addEventListener('click', () => startRender(true));
  $('#btnBurnSubs').addEventListener('click', async () => {
    const st = $('#renderProgress');
    st.style.color = '';
    st.textContent = 'Brenne Untertitel ein …';
    try {
      const r = await api(`/projects/${state.project.id}/burn-subs`, { method: 'POST' });
      if (r.status === 'done') {
        st.style.color = 'var(--ok)';
        st.textContent = 'Untertitel eingebrannt ✓';
        $('#renderDownload').innerHTML = `<a class="link" href="${fileUrl(r.file)}" target="_blank">🔤 ${attr(r.file)} herunterladen</a>`;
      } else {
        st.style.color = 'var(--err)';
        st.textContent = 'Fehler: ' + attr(r.error || '');
      }
    } catch (e) {
      st.style.color = 'var(--err)';
      st.textContent = e.message;
    }
  });
  $('#btnCloseSettings').addEventListener('click', () => { $('#settingsModal').hidden = true; });
  $('#settingsModal').addEventListener('click', (e) => {
    if (e.target === e.currentTarget) e.currentTarget.hidden = true;
  });
  window.__appBooted = true;
  report('boot', 'bind() komplett');
}

async function boot() {
  report('boot', 'app.js boot gestartet, token=' + (state.token ? 'ja' : 'nein'));
  try {
    // OAuth-Rückkehr: Token aus URL-Fragment übernehmen (…/#oauth=…)
    const hm = /oauth=([\w.\-]+)/.exec(location.hash || '');
    if (hm) {
      state.token = hm[1];
      localStorage.setItem('aura2_token', hm[1]);
      try { history.replaceState(null, '', location.pathname + location.search); } catch (e) { /* egal */ }
    }
    bind();
    if (!state.token) return;
    try {
      const me = await api('/me');
      state.user = me.user;
      await enterStudio();
    } catch (e) {
      localStorage.removeItem('aura2_token');
    }
  } catch (e) {
    // Sichtbarer Fehler statt schwarzem Screen
    try {
      const ld = document.querySelector('#loginView');
      if (ld) ld.hidden = false;
      const m = document.querySelector('#loginMsg');
      if (m) { m.textContent = '⚠️ Startfehler: ' + (e && e.message ? e.message : e); m.className = 'msg err'; }
    } catch (e2) { /* egal */ }
    report('booterr', (e && e.stack ? e.stack : e));
    console.error(e);
  }
}
boot();

// ---- Modal-Härting: Backdrop-Klick + Esc schließen IMMER (kein Festhängen möglich) ----
document.addEventListener('click', (e) => {
  const bd = e.target.closest('.modal-backdrop');
  if (bd && e.target === bd) { bd.hidden = true; return; }
  const closeBtn = e.target.closest('#btnCloseMedia,#btnCloseVersions,#btnCloseSettings,#btnCloseHelp');
  if (closeBtn) {
    const bd2 = closeBtn.closest('.modal-backdrop');
    if (bd2) bd2.hidden = true;
  }
});
document.addEventListener('keydown', (e) => {
  if (e.key === 'Escape') {
    document.querySelectorAll('.modal-backdrop').forEach((m) => { m.hidden = true; });
  }
});
