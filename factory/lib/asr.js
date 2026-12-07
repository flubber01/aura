'use strict';
/*
 * AURA 2.0 · Spracherkennung (Auto-Transkript) — zero deps.
 * Kette: eigener Bind → lokales Open-Source-Modell (Vosk, offline) → Whisper-Endpoint.
 * Ziel: OHNE Konfiguration nutzbar — Vosk + Deutsch-Modell werden durch
 * factory/tools/setup-tools.sh selbst eingerichtet.
 */
const fs = require('fs');
const path = require('path');
const { spawn } = require('child_process');

const VOSK_HELPER = path.join(__dirname, '..', 'tools', 'vosk_transcribe.py');
const MODEL_DIRS = [
  '/home/user/tools/models/vosk-model-small-de-0.15',
  '/home/user/aura/.tools/models/vosk-model-small-de-0.15',
];

function modelDir() {
  return MODEL_DIRS.find((d) => fs.existsSync(path.join(d, 'conf'))) || null;
}

function probe(cfg) {
  return new Promise((resolve) => {
    const custom = (cfg.bindings && cfg.bindings.whisper_local && cfg.bindings.whisper_local.cmd) || '';
    if (custom) return resolve({ ok: true, engine: 'custom', info: 'Eigener ASR-Bind: ' + custom });
    const m = modelDir();
    if (!m) {
      return resolve({ ok: false, engine: null, info: 'Kein lokales Modell — factory/tools/setup-tools.sh ausführen (Vosk Deutsch, offline).' });
    }
    const p = spawn('python3', ['-c', 'import sys; sys.path.insert(0, "/home/user/tools/py"); sys.path.insert(0, "/home/user/aura/.tools/py"); import vosk; print(getattr(vosk, "__version__", "ok"))'], { windowsHide: true });
    let out = '';
    p.stdout.on('data', (d) => { out += d; });
    p.on('error', () => resolve({ ok: false, engine: null, info: 'python3 fehlt — setup-tools.sh ausführen.' }));
    p.on('close', (code) => code === 0
      ? resolve({ ok: true, engine: 'vosk-de', info: 'Vosk ' + String(out).trim() + ' · Modell: ' + path.basename(m) + ' (offline, Open Source)' })
      : resolve({ ok: false, engine: null, info: 'Vosk nicht installiert — factory/tools/setup-tools.sh ausführen.' }));
  });
}

// Audio → Segmente [{start, end, text}] (Sekunden)
function transcribe(cfg, audioFile) {
  return new Promise((resolve, reject) => {
    if (!fs.existsSync(audioFile)) return reject(new Error('Audio-Datei nicht gefunden.'));
    const custom = (cfg.bindings && cfg.bindings.whisper_local && cfg.bindings.whisper_local.cmd) || '';
    let bin, args;
    if (custom) {
      const parts = custom.split(/\s+/);
      bin = parts.shift();
      args = parts.concat([audioFile]);
    } else {
      bin = 'python3';
      args = [VOSK_HELPER, audioFile, modelDir() || ''];
    }
    const p = spawn(bin, args, {
      windowsHide: true,
      env: Object.assign({}, process.env, { AURA_FFMPEG: (cfg.bindings && cfg.bindings.ffmpeg && cfg.bindings.ffmpeg.path) || 'ffmpeg' }),
    });
    let out = '';
    let err = '';
    p.stdout.on('data', (d) => { out += d; });
    p.stderr.on('data', (d) => { err = (err + d).slice(-800); });
    p.on('error', (e) => reject(new Error('ASR startete nicht: ' + e.message + ' — setup-tools.sh ausführen.')));
    p.on('close', (code) => {
      if (code !== 0) return reject(new Error('ASR-Fehler: ' + (err.split('\n').slice(-2).join(' ').slice(0, 200) || ('exit ' + code))));
      try {
        const j = JSON.parse(String(out).trim().split('\n').pop());
        resolve(j);
      } catch (e) {
        reject(new Error('ASR-Ausgabe unlesbar.'));
      }
    });
  });
}

// Whisper-kompatibler Endpoint (Fallback, wenn gesetzt)
async function transcribeEndpoint(cfg, audioFile) {
  const w = (cfg.providers && cfg.providers.whisper) || {};
  if (!w.endpoint) throw new Error('Kein ASR verfügbar — setup-tools.sh ausführen oder Whisper-Endpoint in den ⚙️-Einstellungen setzen.');
  const FormData = null; // zero-dep: multipart per boundary
  const boundary = '----aura' + Date.now().toString(36);
  const fileBuf = fs.readFileSync(audioFile);
  const fname = path.basename(audioFile);
  const body = Buffer.concat([
    Buffer.from('--' + boundary + '\r\nContent-Disposition: form-data; name="file"; filename="' + fname + '"\r\nContent-Type: application/octet-stream\r\n\r\n'),
    fileBuf,
    Buffer.from('\r\n--' + boundary + '\r\nContent-Disposition: form-data; name="response_format"\r\n\r\nverbose_json'),
    Buffer.from('\r\n--' + boundary + '--\r\n'),
  ]);
  const headers = { 'Content-Type': 'multipart/form-data; boundary=' + boundary };
  if (w.token) headers['Authorization'] = 'Bearer ' + w.token;
  const r = await fetch(w.endpoint, { method: 'POST', headers, body });
  const j = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error('Whisper-Endpoint: HTTP ' + r.status + ' ' + (j.error && j.error.message ? j.error.message : ''));
  const segs = (j.segments || []).map((s) => ({ start: s.start || 0, end: s.end || 0, text: (s.text || '').trim() })).filter((s) => s.text);
  return { segments: segs, engine: 'whisper-endpoint' };
}

async function transcribeAny(cfg, audioFile) {
  const p = await probe(cfg);
  if (p.ok) {
    try { return await transcribe(cfg, audioFile); } catch (e) { /* Fallback versuchen */ }
  }
  return transcribeEndpoint(cfg, audioFile);
}

module.exports = { probe, transcribe, transcribeEndpoint, transcribeAny };
