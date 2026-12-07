'use strict';
// AURA 2.0 · account-bound storage — zero dependencies
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');

class Store {
  constructor(dataDir) {
    this.data = dataDir;
    this.usersFile = path.join(dataDir, 'users.json');
    this.sessionsFile = path.join(dataDir, 'sessions.json');
    fs.mkdirSync(dataDir, { recursive: true });
    this._users = this._read(this.usersFile, {});
    this._sessions = this._read(this.sessionsFile, {});
  }

  _read(p, dflt) {
    try { return JSON.parse(fs.readFileSync(p, 'utf8')); } catch (e) { return dflt; }
  }

  _write(p, obj) {
    const t = p + '.tmp';
    fs.writeFileSync(t, JSON.stringify(obj, null, 2));
    fs.renameSync(t, p);
  }

  _hash(pw, salt) {
    return crypto.createHash('sha256').update(salt + ':' + pw).digest('hex');
  }

  register(user, pw) {
    user = String(user || '').trim().toLowerCase();
    if (!/^[\w.\-@]{2,64}$/.test(user)) throw new Error('Account-Name ungültig (2–64 Zeichen)');
    if (!pw || String(pw).length < 4) throw new Error('Passwort braucht mind. 4 Zeichen');
    if (this._users[user]) throw new Error('Account existiert schon');
    const salt = crypto.randomBytes(8).toString('hex');
    this._users[user] = { salt, hash: this._hash(pw, salt), created: Date.now() };
    this._write(this.usersFile, this._users);
    return this.login(user, pw);
  }

  login(user, pw) {
    user = String(user || '').trim().toLowerCase();
    const u = this._users[user];
    if (!u || u.hash !== this._hash(String(pw || ''), u.salt)) throw new Error('Login fehlgeschlagen');
    const token = crypto.randomBytes(24).toString('hex');
    this._sessions[token] = { user, created: Date.now() };
    this._write(this.sessionsFile, this._sessions);
    return { token, user };
  }

  auth(token) {
    return this._sessions[token] || null;
  }

  userDir(user) {
    const d = path.join(this.data, 'users', user);
    fs.mkdirSync(path.join(d, 'projects'), { recursive: true });
    return d;
  }

  listProjects(user) {
    const d = path.join(this.userDir(user), 'projects');
    return fs.readdirSync(d)
      .filter((x) => x.endsWith('.json'))
      .map((x) => {
        try {
          const p = JSON.parse(fs.readFileSync(path.join(d, x), 'utf8'));
          return {
            id: p.id,
            name: p.name,
            updated: p.updated || 0,
            scenes: (p.scenes || []).length,
            thumb: p.thumb || null,
            picsDone: !!(p.production && p.production.picsDone),
            videoDone: !!(p.production && p.production.videoDone)
          };
        } catch (e) { return null; }
      })
      .filter(Boolean)
      .sort((a, b) => b.updated - a.updated);
  }

  loadProject(user, id) {
    if (!/^[\w-]{1,64}$/.test(String(id))) return null;
    try {
      return JSON.parse(fs.readFileSync(path.join(this.userDir(user), 'projects', id + '.json'), 'utf8'));
    } catch (e) { return null; }
  }

  saveProject(user, p) {
    if (!p || !p.id) throw new Error('Projekt ohne ID');
    p.updated = Date.now();
    const d = path.join(this.userDir(user), 'projects');
    fs.mkdirSync(d, { recursive: true });
    const f = path.join(d, p.id + '.json');
    const t = f + '.tmp';
    fs.writeFileSync(t, JSON.stringify(p, null, 2));
    fs.renameSync(t, f);
    return p;
  }

  newProject(user, name) {
    const id = 'p' + Date.now().toString(36) + crypto.randomBytes(3).toString('hex');
    const p = {
      id,
      name: String(name || 'Neues Projekt').slice(0, 120),
      created: Date.now(),
      updated: Date.now(),
      style: { preset: 'ultra', custom: '', resolution: '1280x720', fps: 24 },
      camera: { movement: 'dolly', angle: 'eye-level', lens: '35mm', light: 'golden-hour' },
      drehbuch: '',
      scenes: [],
      uploads: { kulisse: [], refs: [], audio: [] },
      audio: { file: '', bpm: 120, analysis: null },
      lipsync: { mode: 'news', text: '', voice: 'default' },
      vibe: '',
      cast: [],
      format: 'youtube',
      fade: { in: 1.2, out: 2.5, color: '#000000' },
      fxGlobal: [],
      production: { picsDone: false, videoDone: false }
    };
    return this.saveProject(user, p);
  }

  projFileDir(user, id) {
    const d = path.join(this.userDir(user), 'files', id);
    fs.mkdirSync(path.join(d, 'pics'), { recursive: true });
    return d;
  }

  // ---- Personas (account-gebundene, langfristige Charaktere/Künstler) ----
  personaFile(user) { return path.join(this.userDir(user), 'personas.json'); }
  listPersonas(user) { return this._read(this.personaFile(user), []); }
  _savePersonas(user, list) { this._write(this.personaFile(user), list); }
  createPersona(user, p) {
    p = p || {};
    const id = 'n' + Date.now().toString(36) + crypto.randomBytes(3).toString('hex');
    const persona = {
      id,
      name: String(p.name || 'Neue Persona').slice(0, 80),
      typ: p.typ || 'kuenstler',
      face: p.face || '',
      faceSeed: p.faceSeed || '',
      outfit: p.outfit || '',
      style: p.style || '',
      voice: {
        desc: (p.voice && p.voice.desc) || p.voiceDesc || '',
        ttsVoiceId: (p.voice && p.voice.ttsVoiceId) || '',
        sample: (p.voice && p.voice.sample) || ''
      },
      color: p.color || '#7b5cff',
      assets: {},
      created: Date.now(),
      updated: Date.now()
    };
    const list = this.listPersonas(user);
    list.push(persona);
    this._savePersonas(user, list);
    return persona;
  }
  updatePersona(user, p) {
    if (!p || !p.id) throw new Error('Persona ohne ID');
    const list = this.listPersonas(user);
    const i = list.findIndex((x) => x.id === p.id);
    if (i < 0) throw new Error('Persona nicht gefunden');
    p.updated = Date.now();
    list[i] = p;
    this._savePersonas(user, list);
    return p;
  }
  personaDir(user, id) {
    const d = path.join(this.userDir(user), 'personas', id);
    fs.mkdirSync(d, { recursive: true });
    return d;
  }

  // ---- Vorlagen (Templates — easy setup) ----
  templateFile(user) { return path.join(this.userDir(user), 'templates.json'); }
  listTemplates(user) { return this._read(this.templateFile(user), []); }
  createTemplate(user, p) {
    p = p || {};
    const tpl = {
      id: 't' + Date.now().toString(36) + crypto.randomBytes(2).toString('hex'),
      name: String(p.name || 'Vorlage').slice(0, 80),
      desc: p.desc || '',
      vibe: p.vibe || '',
      format: p.format || '',
      style: p.style || null,
      camera: p.camera || null,
      fxGlobal: p.fxGlobal || [],
      fade: p.fade || null,
      transitionDefault: p.transitionDefault || 'crossfade',
      scenes: (p.scenes || []).map((s) => ({
        duration: s.duration, what: s.what, when: s.when, where: s.where, look: s.look,
        camera: s.camera || {}, transition: s.transition || 'crossfade', effect: s.effect || '',
        lipsync: s.lipsync || {}
      })),
      created: Date.now()
    };
    const list = this.listTemplates(user);
    list.push(tpl);
    this._write(this.templateFile(user), list);
    return tpl;
  }
}

module.exports = Store;
