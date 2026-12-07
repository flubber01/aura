'use strict';
// AURA 2.0 · picture + video pipeline — zero dependencies
// providers: 'placeholder' (SVG film frames, läuft immer) | 'hf' (HF Inference via endpoint+HF_TOKEN) | 'api'
const fs = require('fs');
const path = require('path');

function hash32(s) {
  let h = 2166136261 >>> 0;
  for (let i = 0; i < s.length; i++) { h ^= s.charCodeAt(i); h = Math.imul(h, 16777619); }
  return h >>> 0;
}
function rng(seed) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
const esc = (s) => String(s == null ? '' : s).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));

const ROLES = ['ESTABLISHING SHOT', 'DETAIL / CLOSE', 'ALTERNATE ANGLE'];

function photoCount(scene, cfg) {
  const m = (cfg && cfg.scene_sec) || {};
  if (scene.photoCount === 0) return 0;
  if (scene.photoCount) return Math.max(1, Math.min(3, scene.photoCount));
  return (scene.duration || 1) >= (m.long_at || 15) ? (m.photos_long || 3) : (m.photos || 2);
}

// Caption-Teilstücke pro Foto (fürs Brennen + Player-Untertitel)
function captionParts(sc, n) {
  const text = (sc.lipsync && sc.lipsync.text) || sc.text || sc.what || '';
  if (!text) return [];
  const parts = text.match(/[^.!?]+[.!?]*/g) || [text];
  const out = [];
  for (let k = 0; k < n; k++) {
    out.push(String(parts[Math.min(parts.length - 1, Math.floor(k * parts.length / n))] || '').trim());
  }
  return out;
}

function styleOf(cfg, presetId) {
  const list = (cfg && cfg.styles) || [];
  return list.find((s) => s.id === presetId) || list[0] || { id: 'ultra', label: 'Ultra Realistisch', palette: ['#0d1b2a', '#415a77', '#e0e1dd'] };
}

// ---- Face-Lock + Prompt (Vibe · Cast · Persona — strikte Gesichtsbindung) ----
function faceSeed(id) {
  let h = 2166136261 >>> 0;
  const s = String(id || '');
  for (let i = 0; i < s.length; i++) { h ^= s.charCodeAt(i); h = Math.imul(h, 16777619); }
  return (h >>> 0).toString(16).padStart(8, '0');
}
function castOf(project, sc) {
  return (project.cast || []).filter((c) => !(sc.cast || []).length || (sc.cast || []).includes(c.id));
}
// Kamera-Auflösung: globale Defaults + Preset (global/Szene) + manuelle Überschreibungen
function camOf(project, sc, cfg) {
  const base = Object.assign({}, project.camera || {});
  const presetId = sc && sc.cameraPreset ? sc.cameraPreset : project.cameraPreset;
  const preset = (cfg && cfg.camera_presets || []).find((p) => p.id === presetId);
  return Object.assign(base, preset ? preset.camera : {}, (sc && sc.camera) || {});
}
function buildPrompt(sc, project, cfg) {
  const vibe = (cfg.vibes || []).find((v) => v.id === project.vibe);
  const style = styleOf(cfg, project.style && project.style.preset);
  const parts = [];
  if (sc.what) parts.push(sc.what);
  if (sc.look) parts.push('Look: ' + sc.look);
  if (sc.where) parts.push('Ort: ' + sc.where);
  if (sc.when) parts.push('Zeit: ' + sc.when);
  if (vibe) parts.push(`Vibe: ${vibe.label} — ${vibe.hint}`);
  parts.push('Style: ' + style.label + (project.style && project.style.custom ? ' + ' + project.style.custom : ''));
  const cam = camOf(project, sc, cfg);
  parts.push('Kamera: ' + [cam.movement, cam.angle, cam.lens, cam.light].filter(Boolean).join(' '));
  castOf(project, sc).forEach((c) => {
    parts.push(`CAST ${c.name} [FACE LOCK seed=${c.faceSeed || faceSeed(c.id)}]` +
      (c.face ? ' Gesicht: ' + c.face : '') + (c.outfit ? ' Outfit: ' + c.outfit : '') +
      (c.voiceDesc ? ' Stimme: ' + c.voiceDesc : ''));
  });
  if (sc.lipsync && sc.lipsync.text) parts.push('Sprechtext: ' + sc.lipsync.text);
  return parts.filter(Boolean).join(' · ');
}

// ---- SVG film frame (deterministic per scene+photo) ----
function makePicSVG(scene, idx, style, cam, w, h, opts) {
  opts = opts || {};
  w = w || 1280; h = h || 720;
  const r = rng(hash32((scene.id || 's') + '#' + idx + '#' + (style.id || '')));
  const [c1, c2, c3] = style.palette;
  const horizon = Math.round(h * (0.55 + 0.1 * r()));
  const sunX = Math.round(w * (0.18 + 0.64 * r()));
  const sunY = Math.round(horizon - h * (0.05 + 0.2 * r()));
  const sunR = Math.round(h * (0.06 + 0.1 * r()));

  let farPts = [];
  let x = -80;
  while (x < w + 80) {
    const bh = Math.round(h * (0.05 + 0.2 * r()));
    farPts.push([x, horizon, x + Math.round(70 + 170 * r()), horizon - bh]);
    x += Math.round(100 + 160 * r());
  }
  const farPoly = farPts.map(([px, py, tx, ty]) => `${px},${py} ${px},${ty} ${tx},${ty + Math.round(20 * r())} ${tx},${py}`).join(' ');

  let towers = '';
  if (r() > 0.42) {
    let tx2 = -40;
    while (tx2 < w + 40) {
      const tw = Math.round(28 + 60 * r());
      const th = Math.round(h * (0.08 + 0.26 * r()));
      towers += `<rect x="${tx2}" y="${horizon - th}" width="${tw}" height="${th}" fill="${c1}" opacity="0.85"/>`;
      for (let wy = horizon - th + 12; wy < horizon - 10; wy += 22) {
        if (r() > 0.45) towers += `<rect x="${tx2 + 8}" y="${wy}" width="${Math.max(4, tw - 16)}" height="6" fill="${c3}" opacity="${0.1 + 0.25 * r()}"/>`;
      }
      tx2 += tw + Math.round(10 + 30 * r());
    }
  }

  let rays = '';
  for (let i = 0; i < 4; i++) {
    const spread = Math.round(60 + 160 * r());
    rays += `<polygon points="${sunX},${sunY} ${sunX - spread},${h} ${sunX + spread * 0.6},${h}" fill="${c3}" opacity="${0.04 + 0.05 * r()}"/>`;
  }

  let tf = '';
  if (idx === 1) tf = `translate(${Math.round(w * 0.12 * (r() - 0.5))},${Math.round(h * 0.06)}) scale(1.32)`;
  else if (idx === 2) tf = `rotate(${(-5 + 3 * r()).toFixed(1)} ${w / 2} ${h / 2}) scale(1.12)`;

  const camLine = [cam.movement, cam.angle, cam.lens, cam.light].filter(Boolean).join(' · ');
  const fxBits = [];
  if (scene.effect) fxBits.push(scene.effect);
  if (scene.transition) fxBits.push('→ ' + scene.transition);
  const fxLine = fxBits.length ? 'FX: ' + fxBits.join(' · ') : '';
  const look = scene.look || scene.what || '';
  const where = [scene.where, scene.when].filter(Boolean).join(' · ');

  // Echtes KI-Bild (Provider) → Vollbild eingebettet; sonst generierte Kunst
  const bg = opts.photoData
    ? `<image x="0" y="0" width="${w}" height="${h}" href="${opts.photoData}" preserveAspectRatio="xMidYMid slice"/>`
    : `<rect width="${w}" height="${h}" fill="url(#sky)"/>
<g transform="${tf}">
${rays}
<circle cx="${sunX}" cy="${sunY}" r="${sunR * 3}" fill="url(#glow)"/>
<circle cx="${sunX}" cy="${sunY}" r="${sunR}" fill="${c3}" opacity="0.92"/>
<polygon points="${farPoly}" fill="${c1}" opacity="0.7"/>
${towers}
<rect x="-60" y="${horizon}" width="${w + 120}" height="${h}" fill="${c1}" opacity="0.92"/>
<polygon points="0,${h} ${Math.round(w * 0.32)},${horizon + Math.round(h * 0.06)} ${Math.round(w * 0.62)},${h}" fill="${c2}" opacity="0.35"/>
</g>`;
  const brandColor = opts.brandColor || '#d4af37';

  return `<svg xmlns="http://www.w3.org/2000/svg" width="${w}" height="${h}" viewBox="0 0 ${w} ${h}">
<defs>
<linearGradient id="sky" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="${c1}"/><stop offset="1" stop-color="${c2}"/></linearGradient>
<radialGradient id="glow"><stop offset="0" stop-color="${c3}" stop-opacity="0.9"/><stop offset="1" stop-color="${c3}" stop-opacity="0"/></radialGradient>
<radialGradient id="vig"><stop offset="0.55" stop-color="#000" stop-opacity="0"/><stop offset="1" stop-color="#000" stop-opacity="0.55"/></radialGradient>
</defs>
${bg}
<rect width="${w}" height="${h}" fill="url(#vig)"/>
<rect x="0" y="0" width="${w}" height="${Math.round(h * 0.055)}" fill="#000"/>
<rect x="0" y="${h - Math.round(h * 0.055)}" width="${w}" height="${Math.round(h * 0.055)}" fill="#000"/>
<text x="28" y="52" fill="${c3}" font-family="Arial, sans-serif" font-size="24" font-weight="bold">${esc(style.label)} · Szene ${esc(scene.n || 1)}</text>
<text x="${w - 28}" y="52" text-anchor="end" fill="#cfd6e4" font-family="Arial, sans-serif" font-size="20">${esc(camLine)}</text>
<text x="28" y="${h - 26}" fill="#ffffff" font-family="Arial, sans-serif" font-size="26">${esc(where)}</text>
<text x="28" y="${h - 58}" fill="#e8eefc" font-family="Arial, sans-serif" font-size="22" opacity="0.9">${esc(String(look).slice(0, 90))}</text>
<text x="28" y="${h - 88}" fill="${c3}" font-family="Arial, sans-serif" font-size="19" opacity="0.95">${esc(String(scene.castLine || '').slice(0, 110))}</text>
<text x="${w - 28}" y="${h - 52}" text-anchor="end" fill="#ffffff" font-family="Arial, sans-serif" font-size="18" opacity="0.75">${esc(fxLine)}</text>
${scene._capText ? `<rect x="0" y="${h - Math.round(h * 0.155)}" width="${w}" height="${Math.round(h * 0.09)}" fill="#000" opacity="0.55"/><text x="${Math.round(w / 2)}" y="${h - Math.round(h * 0.092)}" text-anchor="middle" fill="#ffffff" font-family="Arial, sans-serif" font-size="${Math.round(h * 0.036)}">${esc(String(scene._capText).slice(0, 90))}</text>` : ''}
<text x="${w - 28}" y="${h - 26}" text-anchor="end" fill="#ffffff" font-family="Arial, sans-serif" font-size="22" opacity="0.85">${esc(idx >= (scene._baseN || 3) ? 'B-ROLL ' + (idx - (scene._baseN || 3) + 1) : (ROLES[idx] || ('PHOTO ' + (idx + 1))))} · ${idx + 1}/${scene._totalN || photoCount(scene, { scene_sec: { photos: 2 } })}</text>
<text x="${w - 28}" y="${h - 12}" text-anchor="end" fill="${brandColor}" font-family="Arial, sans-serif" font-size="15" opacity="0.65">${esc(scene._brand || '')}</text>
</svg>`;
}

// ---- pic generation (Text→Bild) ----
// Echte Bild-KI: wenn ein Bild-Provider gebunden ist, werden echte Fotos generiert
// und Vollbild in die Frames eingebettet — sonst generierte Placeholder-Kunst.
async function tryGenImage(cfg, prompt, w, h) {
  const p = (cfg.providers && cfg.providers.image) || {};
  if (!p.endpoint || p.type === 'placeholder') return null;
  try {
    const ctrl = new AbortController();
    const t = setTimeout(() => ctrl.abort(), 90000);
    const headers = { 'Content-Type': 'application/json' };
    if (p.token) headers['Authorization'] = 'Bearer ' + p.token;
    const r = await fetch(p.endpoint, {
      method: 'POST', headers, signal: ctrl.signal,
      body: JSON.stringify({ prompt, negative_prompt: 'blurry, low quality, text, watermark', width: w, height: h, model: p.model || undefined })
    });
    clearTimeout(t);
    if (!r.ok) return null;
    const ct = r.headers.get('content-type') || '';
    if (ct.startsWith('image/')) {
      const buf = Buffer.from(await r.arrayBuffer());
      return 'data:' + ct + ';base64,' + buf.toString('base64');
    }
    const j = await r.json().catch(() => ({}));
    let b64 = j.image || j.b64 || j.b64_json || (j.images && j.images[0]) || (j.data && j.data[0] && (j.data[0].b64_json || j.data[0].url)) || '';
    b64 = String(b64 || '');
    if (!b64) return null;
    if (b64.startsWith('data:')) return b64;
    if (b64.startsWith('http')) {
      const rr = await fetch(b64, { signal: AbortSignal.timeout(30000) });
      if (!rr.ok) return null;
      const buf = Buffer.from(await rr.arrayBuffer());
      return 'data:image/png;base64,' + buf.toString('base64');
    }
    return 'data:image/png;base64,' + b64.replace(/^base64,/, '');
  } catch (e) {
    return null; // Placeholder bleibt — nie abbrechen
  }
}

// Video-KI (img2vid): Bytes (video/*) oder JSON {video|b64|url|data[0]} → MP4-Buffer oder null
async function tryGenVideo(cfg, prompt, w, h, posterData) {
  const p = (cfg.providers && cfg.providers.video) || {};
  if (!p.endpoint || p.type === 'preview') return null;
  try {
    const ctrl = new AbortController();
    const t = setTimeout(() => ctrl.abort(), 300000);
    const headers = { 'Content-Type': 'application/json' };
    if (p.token) headers['Authorization'] = 'Bearer ' + p.token;
    const body = {
      prompt,
      negative_prompt: 'blurry, low quality, text, watermark, flicker',
      width: w, height: h,
      model: p.model || undefined,
    };
    if (posterData) body.image = posterData; // img2vid: letztes Foto als Startframe
    const r = await fetch(p.endpoint, {
      method: 'POST', headers, signal: ctrl.signal,
      body: JSON.stringify(body)
    });
    clearTimeout(t);
    if (!r.ok) return null;
    const ct = r.headers.get('content-type') || '';
    if (ct.startsWith('video/') || ct === 'application/octet-stream') {
      return Buffer.from(await r.arrayBuffer());
    }
    const j = await r.json().catch(() => ({}));
    let b64 = j.video || j.b64 || j.b64_json || (j.videos && j.videos[0]) || (j.data && j.data[0] && (j.data[0].b64_json || j.data[0].b64 || j.data[0].url)) || '';
    b64 = String(b64 || '');
    if (!b64) return null;
    if (b64.startsWith('http')) {
      const rr = await fetch(b64, { signal: AbortSignal.timeout(120000) });
      if (!rr.ok) return null;
      return Buffer.from(await rr.arrayBuffer());
    }
    return Buffer.from(b64.replace(/^data:.*?;base64,/, '').replace(/^base64,/, ''), 'base64');
  } catch (e) {
    return null; // Fallback: Szene bleibt Foto-Clip — nie abbrechen
  }
}

// Brand-Card (Intro/Outro): Marken-Kit → SVG
function makeBrandCardSVG(cfg, project, kind) {
  const bk = (cfg && cfg.brand_kit) || {};
  const c1 = bk.color2 || '#0b0b0b';
  const c2 = bk.color || '#d4af37';
  const logo = String(bk.logo || (cfg && cfg.branding) || 'AURA 2.0').slice(0, 40);
  const slogan = String(bk.slogan || '').slice(0, 60);
  const title = String(project.name || '').slice(0, 42);
  const fmt = (cfg.formats || []).find((f) => f.id === project.format) || { w: 1280, h: 720 };
  const w = fmt.w, h = fmt.h;
  const ts = Math.round(Math.min(w, h) * (kind === 'intro' ? 0.11 : 0.085));
  const bs = Math.round(Math.min(w, h) * 0.038);
  const mid = Math.round(h * 0.5);
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${w}" height="${h}" viewBox="0 0 ${w} ${h}">
<defs><linearGradient id="bg" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="${c1}"/><stop offset="1" stop-color="#000000"/></linearGradient></defs>
<rect width="${w}" height="${h}" fill="url(#bg)"/>
<rect x="0" y="${mid - Math.round(h * 0.006)}" width="${w}" height="${Math.round(h * 0.012)}" fill="${c2}" opacity="0.9"/>
<text x="${Math.round(w / 2)}" y="${mid - Math.round(h * 0.09)}" text-anchor="middle" fill="#ffffff" font-family="Arial, sans-serif" font-size="${ts}" font-weight="bold" letter-spacing="4">${esc(logo)}</text>
<text x="${Math.round(w / 2)}" y="${mid + Math.round(h * 0.10)}" text-anchor="middle" fill="${c2}" font-family="Arial, sans-serif" font-size="${bs}">${esc(kind === 'intro' ? (slogan || title) : slogan)}</text>
${kind === 'outro' && title ? `<text x="${Math.round(w / 2)}" y="${mid + Math.round(h * 0.20)}" text-anchor="middle" fill="#ffffff" font-family="Arial, sans-serif" font-size="${Math.round(bs * 0.9)}" opacity="0.8">${esc(title)}</text>` : ''}
<rect x="${Math.round(w * 0.42)}" y="${h - Math.round(h * 0.10)}" width="${Math.round(w * 0.16)}" height="${Math.round(h * 0.006)}" fill="${c2}" opacity="0.7"/>
</svg>`;
}

// Kontaktbogen (Storyboard-Sheet): Szenen-Thumbs als Raster + Beschriftung
function makeContactSheetSVG(cells, cfg, project) {
  const cols = 4;
  const cw = 480, ch = 300, pad = 24, head = 110;
  const rows = Math.ceil(cells.length / cols);
  const w = cols * cw + pad * (cols + 1);
  const h = head + rows * (ch + 44 + pad) + pad;
  const bk = (cfg && cfg.brand_kit) || {};
  const gold = bk.color || '#d4af37';
  let out = `<svg xmlns="http://www.w3.org/2000/svg" width="${w}" height="${h}" viewBox="0 0 ${w} ${h}">
<rect width="${w}" height="${h}" fill="${bk.color2 || '#0b0b0b'}"/>
<text x="${pad}" y="52" fill="#ffffff" font-family="Arial, sans-serif" font-size="34" font-weight="bold">${esc(String(project.name || 'Storyboard').slice(0, 60))}</text>
<text x="${pad}" y="88" fill="${gold}" font-family="Arial, sans-serif" font-size="18">${esc(String((cfg && cfg.branding) || 'AURA 2.0') + ' · Kontaktbogen · ' + cells.length + ' Szenen')}</text>`;
  cells.forEach((c, i) => {
    const x = pad + (i % cols) * (cw + pad);
    const y = head + pad + Math.floor(i / cols) * (ch + 44 + pad);
    out += `<rect x="${x - 2}" y="${y - 2}" width="${cw + 4}" height="${ch + 4}" rx="8" fill="none" stroke="${gold}" stroke-opacity="0.35" stroke-width="2"/>`;
    if (c.img) out += `<image x="${x}" y="${y}" width="${cw}" height="${ch}" preserveAspectRatio="xMidYMid slice" href="${c.img}"/>`;
    out += `<text x="${x}" y="${y + ch + 26}" fill="#ffffff" font-family="Arial, sans-serif" font-size="17">${i + 1}. ${esc(String(c.label || '').slice(0, 38))} <tspan fill="${gold}">· ${c.duration || 0}s</tspan></text>`;
  });
  return out + '</svg>';
}

// Logo-Wasserzeichen (für Overlay unten rechts)
function makeLogoSVG(cfg) {  const bk = (cfg && cfg.brand_kit) || {};
  const logo = String(bk.logo || 'AURA 2.0').slice(0, 30);
  const c = bk.color || '#d4af37';
  const w = 720, h = 160;
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${w}" height="${h}" viewBox="0 0 ${w} ${h}">
<rect x="6" y="6" width="${w - 12}" height="${h - 12}" rx="18" fill="#000000" opacity="0.45"/>
<rect x="6" y="6" width="${w - 12}" height="${h - 12}" rx="18" fill="none" stroke="${c}" stroke-width="4" opacity="0.9"/>
<text x="${w / 2}" y="${h / 2 + 22}" text-anchor="middle" fill="${c}" font-family="Arial, sans-serif" font-size="64" font-weight="bold" letter-spacing="3">${esc(logo)}</text>
</svg>`;
}

async function generatePics(project, filesDir, cfg, opts) {
  opts = opts || {};
  const variant = opts.variant === 'B' ? 'B' : 'A';
  const presetId = variant === 'B' ? (opts.styleB || (project.style && project.style.preset)) : (project.style && project.style.preset);
  const styleBase = styleOf(cfg, presetId);
  const style = Object.assign({}, styleBase, {
    label: (project.style && project.style.custom) ? `${styleBase.label} + ${project.style.custom}` : styleBase.label
  });
  const sub = variant === 'B' ? 'picsB' : 'pics';
  const picsDir = path.join(filesDir, sub);
  fs.mkdirSync(picsDir, { recursive: true });
  const res = String((project.style && project.style.resolution) || '1280x720').split('x');
  const w = Math.max(320, Math.min(2560, parseInt(res[0], 10) || 1280));
  const h = Math.max(180, Math.min(2560, parseInt(res[1], 10) || 720));
  const broll = variant === 'B' ? 0 : (parseInt(project.broll, 10) || 0);
  const burn = !!(project.captions && project.captions.burn);
  const brandColor = (cfg && cfg.brand_kit && cfg.brand_kit.color) || '#d4af37';

  let made = 0;
  let madeVids = 0;
  const scenes = project.scenes || [];
  for (let i = 0; i < scenes.length; i++) {
    const sc = scenes[i];
    sc.n = i + 1;
    sc._brand = (cfg && cfg.branding) || 'AURA 2.0';
    sc._captions = burn;
    const cam = camOf(project, sc, cfg);
    sc.prompt = buildPrompt(sc, project, cfg);
    const names = castOf(project, sc).map((c) => `${c.name} [LOCK ${c.faceSeed || faceSeed(c.id)}]`);
    sc.castLine = names.length ? 'CAST: ' + names.join(' · ') : '';
    const n = photoCount(sc, cfg) + broll;
    sc._baseN = photoCount(sc, cfg);
    sc._totalN = n;
    const caps = captionParts(sc, n);
    const list = [];
    for (let k = 0; k < n; k++) {
      sc._capText = burn ? (caps[k] || '') : '';
      const fname = `${sc.id}_${k + 1}.svg`;
      const prompt = [sc.text || sc.what, (sc.text && sc.what && sc.what !== sc.text) ? sc.what : '', sc.look, sc.lookPreset, sc.where, sc.when, style.label, cam.movement, cam.lens, cam.light].filter(Boolean).join(', ');
      const photoData = await tryGenImage(cfg, prompt, w, h);
      fs.writeFileSync(path.join(picsDir, fname), makePicSVG(sc, k, style, cam, w, h, { photoData, brandColor }));
      list.push(fname);
      made++;
    }
    sc._capText = '';
    if (variant === 'B') {
      sc.picsB = list;
    } else {
      sc._resolvedPhotos = photoCount(sc, cfg);
      sc.pics = list;
    }
    // Video-KI (img2vid): pro Szene ein Bewegungs-Clip — Fehlschlag → Szene bleibt Foto-Clip
    if (variant !== 'B' && opts.video) {
      const vidsDir = path.join(filesDir, 'vids');
      fs.mkdirSync(vidsDir, { recursive: true });
      const vprompt = [sc.text || sc.what, (sc.text && sc.what && sc.what !== sc.text) ? sc.what : '', sc.look, sc.lookPreset, sc.where, sc.when, style.label, cam.movement, 'cinematic motion'].filter(Boolean).join(', ');
      const vbuf = await tryGenVideo(cfg, vprompt, w, h);
      if (vbuf && vbuf.length > 1024) {
        const vname = sc.id + '.mp4';
        fs.writeFileSync(path.join(vidsDir, vname), vbuf);
        sc.vid = vname;
        madeVids++;
      } else {
        delete sc.vid;
      }
    }
  }
  project.production = project.production || {};
  if (variant !== 'B') {
    project.production.picsDone = made > 0;
    const first = project.scenes[0] && project.scenes[0].pics && project.scenes[0].pics[0];
    project.thumb = first ? `pics/${first}` : null;
  }
  return { made, madeVids };
}

// ---- long video (Bild→Video): EDL + manifest + portable storyboard + export script ----
function buildVideo(project, filesDir, cfg) {
  const scenes = project.scenes || [];
  if (!scenes.length) throw new Error('Keine Szenen da — erst Szenen anlegen');
  const missing = scenes.find((s) => !s.pics || !s.pics.length);
  if (missing) throw new Error('Erst „GENERATE PICS" drücken — Fotos fehlen noch');

  const total = scenes.reduce((a, s) => a + (s.duration || 0), 0);
  const fxGlobal = project.fxGlobal || [];
  let t = 0;
  const edl = scenes.map((s, i) => {
    const dur = s.duration || 1;
    const per = dur / s.pics.length;
    const seg = {
      scene: i + 1,
      id: s.id,
      start: +t.toFixed(2),
      end: +(t + dur).toFixed(2),
      duration: dur,
      pics: s.pics,
      pic_captions: captionParts(s, s.pics.length),
      per_photo: +per.toFixed(2),
      transition: s.transition || (i === 0 ? 'cut' : 'crossfade'),
      effects: [...(s.effect ? [s.effect] : []), ...fxGlobal],
      cast: s.cast || [],
      prompt: s.prompt || '',
      camera: camOf(project, s, cfg),
      what: s.what || '', where: s.where || '', when: s.when || '', look: s.look || '',
      lipsync: (s.lipsync && s.lipsync.text) || ''
    };
    t += dur;
    return seg;
  });

  const manifest = {
    project: project.id,
    name: project.name,
    style: project.style,
    vibe: project.vibe || null,
    format: project.format || null,
    cast: (project.cast || []).map((c) => ({ id: c.id, name: c.name, faceSeed: c.faceSeed || faceSeed(c.id), face: c.face || '', outfit: c.outfit || '', voiceDesc: c.voiceDesc || '' })),
    fps: (project.style && project.style.fps) || 24,
    resolution: (project.style && project.style.resolution) || '1280x720',
    total_duration: +total.toFixed(2),
    fade: project.fade || { in: 1.2, out: 2.5, color: '#000000' },
    fx_global: fxGlobal,
    scenes: edl
  };
  fs.writeFileSync(path.join(filesDir, 'manifest.json'), JSON.stringify(manifest, null, 2));
  fs.writeFileSync(path.join(filesDir, 'storyboard.html'), storyboardHTML(project, manifest));
  let rs = renderScript(manifest);
  try {
    // echter Exportplan: SVG→PNG + ffmpeg (identisch zum Render-Button)
    const plan = require('./render').buildPlan(project, cfg, null, filesDir, {});
    rs = plan.script;
  } catch (e) { /* Offline-Skript bleibt */ }
  fs.writeFileSync(path.join(filesDir, 'render.sh'), rs);

  project.production = project.production || {};
  project.production.videoDone = true;
  project.production.edl = edl;
  project.production.total = +total.toFixed(2);
  return { edl, total: +total.toFixed(2), manifest: 'manifest.json', storyboard: 'storyboard.html', render: 'render.sh' };
}

function storyboardHTML(project, m) {
  const scenes = m.scenes.map((s) => `
<div class="sc">
  <h2>Szene ${s.scene} · ${s.duration}s <small>${s.start}s – ${s.end}s · Übergang: ${esc(s.transition)}${s.effects.length ? ' · FX: ' + esc(s.effects.join(', ')) : ''}</small></h2>
  <div class="pics">${s.pics.map((p, i) => `<figure><img src="pics/${p}" alt=""><figcaption>${i + 1}/${s.pics.length}</figcaption></figure>`).join('')}</div>
  <p class="txt">${s.what || ''} ${s.where ? '· ' + s.where : ''} ${s.when ? '· ' + s.when : ''}</p>
  <p class="cam">${[s.camera.movement, s.camera.angle, s.camera.lens, s.camera.light].join(' · ')}</p>
  ${s.prompt ? `<p class="cam">PROMPT: ${esc(s.prompt)}</p>` : ''}
</div>`).join('');
  return `<!doctype html><html lang="de"><head><meta charset="utf-8"><title>${m.name} — AURA 2.0 Storyboard</title>
<style>
body{background:#0b0d14;color:#e8eefc;font-family:Arial,sans-serif;margin:0;padding:32px}
h1{font-size:22px}h2{font-size:16px;margin:28px 0 8px}small{opacity:.6;font-weight:400}
.pics{display:flex;gap:10px;flex-wrap:wrap}figure{margin:0}img{width:320px;border-radius:8px;display:block}
figcaption{text-align:center;opacity:.7;font-size:12px}
.txt{margin:6px 0 2px}.cam{opacity:.65;font-size:13px;margin:0}
.meta{opacity:.7;font-size:14px}
</style></head><body>
<h1>${m.name}</h1>
<p class="meta">Style: ${m.style ? m.style.preset : ''} · Vibe: ${esc(m.vibe || '—')} · Format: ${esc(m.format || '—')} · ${m.resolution} · ${m.fps} fps · Laufzeit ${m.total_duration}s · Fade-In ${m.fade ? m.fade.in : 0}s · Fade-Out ${m.fade ? m.fade.out : 0}s (${m.fade ? m.fade.color : '#000'})</p>
<p class="meta">CAST: ${(m.cast || []).map((c) => `${esc(c.name)} [LOCK ${esc(c.faceSeed)}]`).join(' · ') || '—'}</p>
${scenes}
</body></html>`;
}

// ffmpeg xfade mapping (Übergang → filter + Dauer)
const XFADE = {
  cut: ['fade', '0.05'],
  crossfade: ['fade', '0.5'],
  dissolve: ['dissolve', '1'],
  'fade-black': ['fadeblack', '0.8'],
  'fade-white': ['fadewhite', '0.8'],
  zoom: ['zoomin', '0.7'],
  slide: ['slideleft', '0.6'],
  flash: ['fadewhite', '0.35'],
  wipe: ['wipeleft', '0.6'],
  glitch: ['pixelize', '0.5']
};

function renderScript(m) {
  // clips in timeline order; trans = Übergang in diesen Clip
  const clips = [];
  m.scenes.forEach((s, si) => {
    s.pics.forEach((p, i) => {
      clips.push({
        stem: `${s.id}_${i + 1}`,
        svg: `pics/${p}`,
        dur: +(s.duration / s.pics.length).toFixed(2),
        trans: i === 0 ? (si === 0 ? 'cut' : (s.transition || 'crossfade')) : 'crossfade'
      });
    });
  });

  const w = String(m.resolution).split('x')[0];
  const h = String(m.resolution).split('x')[1];
  const fps = m.fps || 24;
  const lines = [
    '#!/bin/bash',
    '# AURA 2.0 · Video-Export (Bild→Video) — nahtlose Kette mit Übergängen + perfektem Fade-Out',
    '# Voraussetzung: ffmpeg + rsvg-convert (SVG→PNG)',
    'set -e',
    'cd "$(dirname "$0")"',
    'mkdir -p out',
    ''
  ];
  clips.forEach((c) => {
    lines.push(`# ${c.stem} (${c.dur}s)`);
    lines.push(`rsvg-convert -w ${w} -h ${h} ${c.svg} -o out/${c.stem}.png`);
    lines.push(`ffmpeg -y -loop 1 -t ${c.dur} -r ${fps} -i out/${c.stem}.png -pix_fmt yuv420p out/${c.stem}.mp4`);
  });

  // filter_complex chain with xfade
  const fc = [];
  let L = clips[0].dur;
  let prev = '[0:v]';
  for (let i = 1; i < clips.length; i++) {
    const [tr, fd] = XFADE[clips[i].trans] || XFADE.crossfade;
    const off = Math.max(0, +(L - parseFloat(fd)).toFixed(3));
    const out = i === clips.length - 1 ? '[vx]' : `[v${i}]`;
    fc.push(`${prev}[${i}:v]xfade=transition=${tr}:duration=${fd}:offset=${off}:fps=${fps}${out}`);
    prev = out;
    L = +(L + clips[i].dur - parseFloat(fd)).toFixed(3);
  }
  const fi = (m.fade && m.fade.in) || 0;
  const fo = (m.fade && m.fade.out) || 0;
  const vf = [];
  if (fi > 0) vf.push(`fade=t=in:st=0:d=${fi}`);
  if (fo > 0) vf.push(`fade=t=out:st=${Math.max(0, +(L - fo).toFixed(2))}:d=${fo}`);
  vf.push('format=yuv420p');

  const chain = clips.map((c, i) => `-i out/${c.stem}.mp4`).join(' ');
  let mapLabel;
  if (clips.length === 1) {
    fc.push(`[0:v]${vf.join(',')}[out]`);
    mapLabel = 'out';
  } else if (vf.length) {
    fc.push(`[vx]${vf.join(',')}[out]`);
    mapLabel = 'out';
  } else {
    mapLabel = 'vx';
  }
  lines.push('');
  lines.push('# Nahtlose Kette: Übergänge + Fade-In/Fade-Out');
  lines.push(`ffmpeg -y ${chain} -filter_complex "${fc.join(';')}" -map "[${mapLabel}]" out/film.mp4`);
  lines.push('echo "FERTIG: out/film.mp4  ·  Laufzeit ca. ' + L + 's"');
  return lines.join('\n') + '\n';
}

// ---- Thumbnail-Generator (native Funktion statt Repo) ----
function makeThumbSVG(project, cfg, variant) {
  variant = variant || 0;
  const bk = (cfg && cfg.brand_kit) || {};
  const brand = bk.color || '#d4af37';
  const style = styleOf(cfg, project.style && project.style.preset);
  const [c1, c2, c3] = style.palette;
  const fmt = (cfg.formats || []).find((f) => f.id === project.format) || { w: 1280, h: 720, label: '—', ratio: '16:9' };
  const w = fmt.w, h = fmt.h;
  const vibe = (cfg.vibes || []).find((v) => v.id === project.vibe);
  const title = String(project.name || 'AURA 2.0').slice(0, 42);
  const cast = (project.cast || []).map((c) => c.name).slice(0, 4).join(' · ');
  const slogan = String(bk.slogan || '').slice(0, 60);
  const ts = Math.round(Math.min(w, h) * 0.09);
  const bs = Math.round(Math.min(w, h) * 0.032);
  const logo = String(bk.logo || (cfg && cfg.branding) || 'AURA 2.0');
  const head = `<svg xmlns="http://www.w3.org/2000/svg" width="${w}" height="${h}" viewBox="0 0 ${w} ${h}">`;
  if (variant === 1) {
    // Dunkel/Gold — zentrierter Titel + Slogan
    const ts1 = Math.round(Math.min(w, h) * 0.115);
    return `${head}
<defs><radialGradient id="g1"><stop offset="0" stop-color="${brand}" stop-opacity="0.35"/><stop offset="1" stop-color="${bk.color2 || '#0b0b0b'}" stop-opacity="0"/></radialGradient></defs>
<rect width="${w}" height="${h}" fill="${bk.color2 || '#0b0b0b'}"/>
<circle cx="${Math.round(w / 2)}" cy="${Math.round(h / 2)}" r="${Math.round(Math.min(w, h) * 0.62)}" fill="url(#g1)"/>
<rect x="${Math.round(w * 0.30)}" y="${Math.round(h * 0.20)}" width="${Math.round(w * 0.40)}" height="${Math.round(h * 0.008)}" fill="${brand}"/>
<text x="${Math.round(w / 2)}" y="${Math.round(h * 0.52)}" text-anchor="middle" fill="#ffffff" font-family="Arial, sans-serif" font-size="${ts1}" font-weight="bold">${esc(title)}</text>
<text x="${Math.round(w / 2)}" y="${Math.round(h * 0.66)}" text-anchor="middle" fill="${brand}" font-family="Arial, sans-serif" font-size="${bs}">${esc(slogan || [style.label, vibe ? vibe.label : ''].filter(Boolean).join('  ·  '))}</text>
<text x="${Math.round(w / 2)}" y="${h - Math.round(h * 0.08)}" text-anchor="middle" fill="#ffffff" font-family="Arial, sans-serif" font-size="${Math.round(bs * 0.85)}" opacity="0.7">${esc(logo)}</text>
</svg>`;
  }
  if (variant === 2) {
    // Diagonaler Split — Cast + Titel unten links, Logo-Badge oben rechts
    return `${head}
<defs><linearGradient id="bg2" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="${c1}"/><stop offset="1" stop-color="${c2}"/></linearGradient></defs>
<rect width="${w}" height="${h}" fill="url(#bg2)"/>
<polygon points="${w},0 ${w},${h} ${Math.round(w * 0.45)},0" fill="${brand}" opacity="0.16"/>
<rect x="${Math.round(w * 0.06)}" y="${Math.round(h * 0.06)}" width="${Math.round(w * 0.30)}" height="${Math.round(h * 0.11)}" rx="${Math.round(h * 0.055)}" fill="${brand}"/>
<text x="${Math.round(w * 0.21)}" y="${Math.round(h * 0.135)}" text-anchor="middle" fill="${bk.color2 || '#0b0b0b'}" font-family="Arial, sans-serif" font-size="${Math.round(bs * 0.95)}" font-weight="bold">${esc(logo.slice(0, 18))}</text>
<text x="${Math.round(w * 0.06)}" y="${Math.round(h * 0.62)}" fill="#ffffff" font-family="Arial, sans-serif" font-size="${Math.round(ts * 1.15)}" font-weight="bold">${esc(title)}</text>
<text x="${Math.round(w * 0.06)}" y="${Math.round(h * 0.76)}" fill="${c3}" font-family="Arial, sans-serif" font-size="${bs}">${esc(slogan || [style.label, vibe ? vibe.label : '', fmt.label + ' ' + fmt.ratio].filter(Boolean).join('  ·  '))}</text>
${cast ? `<text x="${Math.round(w * 0.06)}" y="${Math.round(h * 0.90)}" fill="#ffffff" font-family="Arial, sans-serif" font-size="${bs}" opacity="0.85">CAST: ${esc(cast)}</text>` : ''}
</svg>`;
  }
  return `${head}
<defs>
<linearGradient id="bg" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="${c1}"/><stop offset="1" stop-color="${c2}"/></linearGradient>
<radialGradient id="g"><stop offset="0" stop-color="${c3}" stop-opacity="0.85"/><stop offset="1" stop-color="${c3}" stop-opacity="0"/></radialGradient>
</defs>
<rect width="${w}" height="${h}" fill="url(#bg)"/>
<circle cx="${Math.round(w * 0.82)}" cy="${Math.round(h * 0.2)}" r="${Math.round(Math.min(w, h) * 0.45)}" fill="url(#g)"/>
<rect x="0" y="0" width="${w}" height="${Math.round(h * 0.02)}" fill="${brand}" opacity="0.9"/>
<rect x="0" y="${h - Math.round(h * 0.02)}" width="${w}" height="${Math.round(h * 0.02)}" fill="${brand}" opacity="0.9"/>
<text x="${Math.round(w * 0.06)}" y="${Math.round(h * 0.42)}" fill="#ffffff" font-family="Arial, sans-serif" font-size="${ts}" font-weight="bold">${esc(title)}</text>
<text x="${Math.round(w * 0.06)}" y="${Math.round(h * 0.52)}" fill="${brand}" font-family="Arial, sans-serif" font-size="${bs}">${esc([style.label, vibe ? vibe.label : '', fmt.label + ' ' + fmt.ratio].filter(Boolean).join('  ·  '))}</text>
${cast ? `<text x="${Math.round(w * 0.06)}" y="${Math.round(h * 0.88)}" fill="#ffffff" font-family="Arial, sans-serif" font-size="${bs}" opacity="0.85">CAST: ${esc(cast)}</text>` : ''}
<text x="${Math.round(w * 0.94)}" y="${Math.round(h * 0.88)}" text-anchor="end" fill="${brand}" font-family="Arial, sans-serif" font-size="${bs}" opacity="0.85">${esc(logo)}</text>
</svg>`;
}

module.exports = { generatePics, buildVideo, photoCount, styleOf, makePicSVG, makeThumbSVG, makeBrandCardSVG, makeLogoSVG, makeContactSheetSVG, tryGenImage, tryGenVideo, captionParts };
