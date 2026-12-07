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
  player: { segs: [], total: 0, t: 0, playing: false, last: -1, raf: 0 }
};

// ---------------- api ----------------
async function api(path, opts = {}) {
  const headers = Object.assign({}, opts.headers || {});
  if (state.token) headers['Authorization'] = 'Bearer ' + state.token;
  if (opts.body && typeof opts.body !== 'string' && !(opts.body instanceof Blob) && !(opts.body instanceof File)) {
    headers['Content-Type'] = 'application/json';
    opts.body = JSON.stringify(opts.body);
  }
  const r = await fetch(API + path, Object.assign({}, opts, { headers }));
  const j = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error(j.error || ('HTTP ' + r.status));
  return j;
}
function fileUrl(rel) {
  return `${API}/files/${state.project.id}/${rel}?token=${encodeURIComponent(state.token)}`;
}

// ---------------- auth ----------------
async function doAuth(register) {
  const user = $('#loginUser').value.trim();
  const pass = $('#loginPass').value;
  try {
    const r = await api(register ? '/register' : '/login', { method: 'POST', body: { user, pass } });
    state.token = r.token;
    state.user = r.user;
    localStorage.setItem('aura2_token', r.token);
    await enterStudio();
  } catch (e) {
    const m = $('#loginMsg');
    m.textContent = e.message;
    m.className = 'msg err';
  }
}
async function enterStudio() {
  $('#loginView').hidden = true;
  $('#studioView').hidden = false;
  $('#projBar').hidden = false;
  $('#btnLogout').hidden = false;
  $('#userChip').textContent = '👤 ' + state.user;
  await loadCfg();
  await loadProjects();
}
async function logout() {
  localStorage.removeItem('aura2_token');
  location.reload();
}

// ---------------- cfg ----------------
async function loadCfg() {
  state.cfg = await api('/cfg');
  const c = state.cfg;
  // style chips
  $('#styleChips').innerHTML = c.styles.map((s) => `<button class="chip" data-style="${s.id}">${s.label}</button>`).join('');
  // camera selects
  const fill = (sel, arr) => { sel.innerHTML = arr.map((v) => `<option value="${v}">${v}</option>`).join(''); };
  fill($('#camMovement'), c.camera.movement);
  fill($('#camAngle'), c.camera.angle);
  fill($('#camLens'), c.camera.lens);
  fill($('#camLight'), c.camera.light);
  // provider endpoints
  $('#epWhisper').value = c.providers.whisper.endpoint || '';
  $('#epVoice').value = c.providers.voice.endpoint || '';
  $('#epLipsync').value = c.providers.lipsync.endpoint || '';
  $('#epHF').value = c.providers.image.endpoint || '';
}
async function saveCfg() {
  const p = state.cfg.providers;
  p.whisper.endpoint = $('#epWhisper').value.trim();
  p.voice.endpoint = $('#epVoice').value.trim();
  p.lipsync.endpoint = $('#epLipsync').value.trim();
  p.image.endpoint = $('#epHF').value.trim();
  try {
    await api('/cfg', { method: 'PUT', body: { providers: p } });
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
  renderUploads();
  renderScenes();
  renderLipsync();
  renderProduction();
}

function renderStyle() {
  const st = state.project.style || {};
  $$('#styleChips .chip').forEach((b) => b.classList.toggle('active', b.dataset.style === st.preset));
  $('#styleCustom').value = st.custom || '';
  $('#resSel').value = st.resolution || '1280x720';
  $('#fpsSel').value = String(st.fps || 24);
}
function renderCamera() {
  const cam = state.project.camera || {};
  $('#camMovement').value = cam.movement || 'dolly';
  $('#camAngle').value = cam.angle || 'eye-level';
  $('#camLens').value = cam.lens || '35mm';
  $('#camLight').value = cam.light || 'golden-hour';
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

function sceneCard(sc, i) {
  const auto = !sc.photoCount || sc.photoCount === 0;
  const pc = sc.photoCount || ((sc.duration || 1) >= (state.cfg.scene_sec.long_at || 15) ? 3 : 2);
  const cams = state.cfg.camera;
  const opt = (arr, v) => arr.map((x) => `<option value="${x}"${x === v ? ' selected' : ''}>${x}</option>`).join('');
  const pics = (sc.pics || []).map((p) => `<img src="${fileUrl('pics/' + p)}" data-pic="${p}" title="klicken zum Öffnen">`).join('');
  const empty = (sc.pics && sc.pics.length) ? '' : `<div class="no-pic">Foto ${pc}× — auf GENERATE PICS</div>`;
  return `
<div class="scene-card" data-scene="${sc.id}">
  <div class="scene-head">
    <div class="scene-num">${i + 1}</div>
    <div class="dur-wrap">
      <span class="mini">Dauer</span>
      <input type="range" min="1" max="15" step="1" value="${sc.duration || 6}" data-field="duration" style="flex:1">
      <span class="badge gold"><b class="dur-out">${sc.duration || 6}</b> s</span>
    </div>
    <select data-field="photoCount" style="width:130px">
      <option value="0"${auto ? ' selected' : ''}>Fotos: auto</option>
      <option value="2"${sc.photoCount === 2 ? ' selected' : ''}>2 Fotos</option>
      <option value="3"${sc.photoCount === 3 ? ' selected' : ''}>3 Fotos</option>
    </select>
    <span class="badge">${pc} Fotos</span>
    <button class="rm" data-remove="${sc.id}" title="Szene entfernen">✕</button>
  </div>
  <div class="scene-grid">
    <label>Was passiert <input data-field="what" value="${attr(sc.what)}" placeholder="Handlung, Geschehen…"></label>
    <label>Wann <input data-field="when" value="${attr(sc.when)}" placeholder="Tageszeit, Epoche, Timing…"></label>
    <label>Wo <input data-field="where" value="${attr(sc.where)}" placeholder="Ort, Kulisse…"></label>
    <label>Wie die Szene aussehen soll <input data-field="look" value="${attr(sc.look)}" placeholder="Bildsprache, Stimmung…"></label>
  </div>
  <div class="scene-cams">
    <label>Kamera-Bewegung<select data-field="cam.movement">${opt(cams.movement, (sc.camera || {}).movement || state.project.camera.movement)}</select></label>
    <label>Winkel<select data-field="cam.angle">${opt(cams.angle, (sc.camera || {}).angle || state.project.camera.angle)}</select></label>
    <label>Objektiv<select data-field="cam.lens">${opt(cams.lens, (sc.camera || {}).lens || state.project.camera.lens)}</select></label>
    <label>Licht<select data-field="cam.light">${opt(cams.light, (sc.camera || {}).light || state.project.camera.light)}</select></label>
  </div>
  <label style="margin-top:10px">Lipsync-Text für diese Szene
    <input data-field="lipsync.text" value="${attr((sc.lipsync || {}).text)}" placeholder="Sprechertext dieser Szene (für News oder Musikvideo)…">
  </label>
  <div class="scene-pics">${pics}${empty}</div>
</div>`;
}
function attr(s) {
  return String(s == null ? '' : s).replace(/&/g, '&amp;').replace(/"/g, '&quot;').replace(/</g, '&lt;');
}

function renderScenes() {
  const scenes = state.project.scenes || [];
  $('#sceneList').innerHTML = scenes.map(sceneCard).join('');
  updateTotals();
}
function updateTotals() {
  const scenes = state.project.scenes || [];
  const total = scenes.reduce((a, s) => a + (parseInt(s.duration, 10) || 0), 0);
  $('#totalInfo').textContent = `${scenes.length} Szenen · Gesamt ${fmt(total)} (${total}s)`;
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
    $('#prodStatus').textContent = `Film bereit: ${fmt(p.total)} · alles nahtlos hintereinander eingefügt.`;
    $('#prodStatus').style.color = 'var(--ok)';
  }
}

// ---------------- scenes ops ----------------
function newSceneId() {
  return 's' + Date.now().toString(36) + Math.random().toString(36).slice(2, 6);
}
function addScene(n) {
  for (let k = 0; k < (n || 1); k++) {
    (state.project.scenes = state.project.scenes || []).push({
      id: newSceneId(),
      duration: 6,
      what: '', when: '', where: '', look: '',
      camera: {},
      lipsync: { text: '' },
      photoCount: 0,
      pics: []
    });
  }
  touch();
  renderScenes();
  // easy: nächstes Feld erscheint → direkt fokussieren
  const cards = $$('#sceneList .scene-card');
  const last = cards[cards.length - 1];
  if (last) {
    last.scrollIntoView({ behavior: 'smooth', block: 'center' });
    const inp = last.querySelector('[data-field="what"]');
    if (inp) inp.focus();
  }
}
function plan3() {
  // 30 × 6 s = 3 Minuten
  const scenes = state.project.scenes || [];
  const need = Math.max(0, 30 - scenes.length);
  if (need) addScene(need);
  (state.project.scenes || []).forEach((s) => { s.duration = 6; });
  touch();
  renderScenes();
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
      const auto = !sc.photoCount;
      const pc = sc.photoCount || (sc.duration >= (state.cfg.scene_sec.long_at || 15) ? 3 : 2);
      card.querySelector('.badge:not(.gold)').textContent = pc + ' Fotos';
      if (auto) sc.photoCount = 0;
      updateTotals();
    } else if (f === 'photoCount') {
      sc.photoCount = parseInt(e.target.value, 10) || 0;
      renderScenes();
    } else if (f.includes('.')) {
      const [a, b] = f.split('.');
      sc[a] = sc[a] || {};
      sc[a][b] = e.target.value;
    } else {
      sc[f] = e.target.value;
    }
    touch();
  });
  $('#sceneList').addEventListener('click', (e) => {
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
    await api(`/projects/${state.project.id}/upload?kind=${kind}`, {
      method: 'POST',
      body: file,
      headers: { 'X-File-Name': encodeURIComponent(file.name) }
    });
    const p = await api('/projects/' + state.project.id);
    state.project = p;
    renderUploads();
    renderLipsync();
    $('#prodStatus').textContent = 'Upload fertig ✓';
    $('#prodStatus').style.color = 'var(--ok)';
  } catch (e) {
    $('#prodStatus').textContent = 'Upload-Fehler: ' + e.message;
    $('#prodStatus').style.color = 'var(--err)';
  }
}
function bindUploads() {
  const wire = (zone, input, kind, multi) => {
    zone.addEventListener('click', () => input.click());
    input.addEventListener('change', () => {
      const files = Array.from(input.files || []);
      files.slice(0, multi ? 20 : 1).forEach((f) => uploadFile(f, kind));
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
    const kind = e.target.dataset.kind;
    const p = await api(`/projects/${state.project.id}/unpin`, { method: 'POST', body: { kind, file: f } });
    state.project = p.project;
    renderUploads();
    renderLipsync();
  });
}

// ---------------- generate ----------------
async function genPics() {
  const btn = $('#btnGenPics');
  btn.disabled = true;
  $('#prodStatus').textContent = 'Fotos werden entwickelt — 2 pro Szene, ab 15 s 3 …';
  $('#prodStatus').style.color = 'var(--dim)';
  try {
    const r = await api(`/projects/${state.project.id}/generate-pics`, { method: 'POST' });
    state.project = r.project;
    renderScenes();
    touch(true);
    $('#prodStatus').textContent = `${r.made} Fotos entwickelt ✓ (anhand Style „${state.project.style.preset}" + Vorlagen)`;
    $('#prodStatus').style.color = 'var(--ok)';
  } catch (e) {
    $('#prodStatus').textContent = e.message;
    $('#prodStatus').style.color = 'var(--err)';
  }
  btn.disabled = false;
}
async function genVideo() {
  const btn = $('#btnGenVideo');
  btn.disabled = true;
  $('#prodStatus').textContent = 'Long Video wird gefertigt — Clips 1–15 s nahtlos hintereinander …';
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

// ---------------- player ----------------
function buildPlayer(edl, total) {
  const segs = [];
  edl.forEach((s) => {
    const per = s.duration / s.pics.length;
    s.pics.forEach((p, i) => {
      segs.push({
        src: fileUrl('pics/' + p),
        start: s.start + i * per,
        end: s.start + (i + 1) * per,
        label: `Szene ${s.scene} · ${s.what || s.where || ''}`
      });
    });
  });
  const P = state.player;
  P.segs = segs;
  P.total = total;
  P.t = 0;
  P.last = -1;
  $('#player').innerHTML = segs.map((s, i) => `<img src="${s.src}" data-i="${i}" alt="">`).join('');
  $('#timeInfo').textContent = `0:00 / ${fmt(total)}`;
}
function tick() {
  const P = state.player;
  if (!P.playing) return;
  P.t += 1 / 60;
  if (P.t >= P.total) { P.t = P.total; P.playing = false; $('#btnPlay').textContent = '▶ Play'; }
  drawFrame();
  if (P.playing) P.raf = requestAnimationFrame(tick);
}
function drawFrame() {
  const P = state.player;
  const imgs = $$('#player img');
  if (!imgs.length) return;
  let idx = P.segs.findIndex((s) => P.t >= s.start && P.t < s.end);
  if (idx < 0) idx = P.t >= P.total ? P.segs.length - 1 : 0;
  const seg = P.segs[idx];
  const FADE = 0.45;
  imgs.forEach((im, i) => {
    let op = 0;
    if (i === idx) op = 1;
    if (i === idx + 1 && seg.end - P.t < FADE) op = (FADE - (seg.end - P.t)) / FADE;
    im.style.opacity = op;
  });
  if (idx !== P.last) {
    const im = imgs[idx];
    if (im) {
      im.classList.remove('kb1', 'kb2');
      void im.offsetWidth;
      im.classList.add(idx % 2 ? 'kb2' : 'kb1');
      im.style.animationDuration = Math.max(1, seg.end - seg.start) + 's';
    }
    P.last = idx;
    $('#sceneLabel').textContent = seg.label;
  }
  $('#tlProgress').style.width = (100 * P.t / Math.max(0.01, P.total)) + '%';
  $('#timeInfo').textContent = `${fmt(P.t)} / ${fmt(P.total)}`;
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
function bind() {
  $('#btnLogin').addEventListener('click', () => doAuth(false));
  $('#btnRegister').addEventListener('click', () => doAuth(true));
  $('#loginPass').addEventListener('keydown', (e) => { if (e.key === 'Enter') doAuth(false); });
  $('#btnLogout').addEventListener('click', logout);

  $('#projSelect').addEventListener('change', (e) => openProject(e.target.value));
  $('#btnNewProj').addEventListener('click', () => newProject());

  $('#styleChips').addEventListener('click', (e) => {
    const id = e.target.dataset.style;
    if (!id) return;
    state.project.style.preset = id;
    touch();
    renderStyle();
  });
  $('#styleCustom').addEventListener('input', (e) => { state.project.style.custom = e.target.value; touch(); });
  $('#resSel').addEventListener('change', (e) => { state.project.style.resolution = e.target.value; touch(); });
  $('#fpsSel').addEventListener('change', (e) => { state.project.style.fps = parseInt(e.target.value, 10); touch(); });

  const camBind = (sel, key) => $(sel).addEventListener('change', (e) => { state.project.camera[key] = e.target.value; touch(); });
  camBind('#camMovement', 'movement');
  camBind('#camAngle', 'angle');
  camBind('#camLens', 'lens');
  camBind('#camLight', 'light');

  $('#drehbuch').addEventListener('input', (e) => { state.project.drehbuch = e.target.value; touch(); });

  $('#btnAddScene').addEventListener('click', () => addScene(1));
  $('#btnAdd10').addEventListener('click', () => addScene(10));
  $('#btnPlan3').addEventListener('click', plan3);
  bindSceneEvents();
  bindUploads();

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
}

async function boot() {
  bind();
  if (!state.token) return;
  try {
    const me = await api('/me');
    state.user = me.user;
    await enterStudio();
  } catch (e) {
    localStorage.removeItem('aura2_token');
  }
}
boot();
