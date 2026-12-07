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
    return this._sessions[token] || this._apiTokenAuth(token) || null;
  }

  // Session ohne Passwort anlegen (OAuth-Login)
  createSession(user) {
    const token = crypto.randomBytes(24).toString('hex');
    this._sessions[token] = { user, created: Date.now() };
    this._write(this.sessionsFile, this._sessions);
    return { token, user };
  }

  // ---- API-Tokens (für eigene Tools/Scripts — gehasht gespeichert) ----
  _apiTokenAuth(token) {
    const t = String(token || '');
    if (!t.startsWith('ak_')) return null;
    const h = crypto.createHash('sha256').update(t).digest('hex');
    for (const [user, rec] of Object.entries(this._users)) {
      const list = rec.apiTokens || [];
      const hit = list.find((x) => x.hash === h && !x.revoked);
      if (hit) {
        hit.lastUsed = Date.now();
        this._write(this.usersFile, this._users);
        return { user, created: hit.created, apiToken: true };
      }
    }
    return null;
  }
  listApiTokens(user) {
    return ((this._users[user] || {}).apiTokens || []).map((x) => ({ id: x.id, name: x.name, created: x.created, lastUsed: x.lastUsed, revoked: !!x.revoked }));
  }
  addApiToken(user, name) {
    const secret = 'ak_' + crypto.randomBytes(24).toString('hex');
    const rec = {
      id: 't' + Date.now().toString(36) + crypto.randomBytes(2).toString('hex'),
      name: String(name || 'Token').slice(0, 60),
      hash: crypto.createHash('sha256').update(secret).digest('hex'),
      created: Date.now(), lastUsed: 0, revoked: false,
    };
    const u = this._users[user] = this._users[user] || {};
    u.apiTokens = u.apiTokens || [];
    u.apiTokens.push(rec);
    this._write(this.usersFile, this._users);
    return { id: rec.id, name: rec.name, created: rec.created, token: secret };
  }
  revokeApiToken(user, id) {
    const list = ((this._users[user] || {}).apiTokens) || [];
    const t = list.find((x) => x.id === id);
    if (t) { t.revoked = true; this._write(this.usersFile, this._users); }
    return !!t;
  }

  // ---- Globale Asset-Bibliothek (Musik/SFX/Logos — projektübergreifend) ----
  assetFile(user) { return path.join(this.userDir(user), 'assets.json'); }
  listAssets(user) { return this._read(this.assetFile(user), []); }
  createAsset(user, a) {
    const asset = {
      id: 'as' + Date.now().toString(36) + crypto.randomBytes(2).toString('hex'),
      name: String(a.name || 'Asset').slice(0, 100),
      kind: a.kind || 'music',
      file: String(a.file || ''),
      size: a.size || 0,
      created: Date.now(),
    };
    const list = this.listAssets(user);
    list.unshift(asset);
    this._write(this.assetFile(user), list.slice(0, 200));
    return asset;
  }
  assetsDir(user) {
    const d = path.join(this.userDir(user), 'assets');
    fs.mkdirSync(d, { recursive: true });
    return d;
  }

  getAccount(user) {
    return this._users[user] || null;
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
            format: p.format || '',
            duration: (p.scenes || []).reduce((a, s) => a + (s.duration || 0), 0),
            shared: !!p.shared,
            lastEditBy: p.lastEditBy || '',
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
    p.lastEditBy = user;
    const d = path.join(this.userDir(user), 'projects');
    fs.mkdirSync(d, { recursive: true });
    const f = path.join(d, p.id + '.json');
    // Versionen: vorherige Fassung sichern (max. 5, throttled auf 45 s)
    try {
      const prev = this.loadProject(user, p.id);
      if (prev) {
        const vers = (prev._versions || []).slice();
        if (!prev._snapAt || Date.now() - prev._snapAt > 45000) {
          const snap = JSON.parse(JSON.stringify(prev));
          delete snap._versions;
          vers.unshift({ at: Date.now(), data: snap });
          if (vers.length > 5) vers.length = 5;
          p._snapAt = Date.now();
        } else {
          p._snapAt = prev._snapAt;
        }
        p._versions = vers;
      }
    } catch (e) { /* Versionen optional */ }
    const t = f + '.tmp';
    fs.writeFileSync(t, JSON.stringify(p, null, 2));
    fs.renameSync(t, f);
    return p;
  }
  listVersions(user, id) {
    const p = this.loadProject(user, id);
    return ((p && p._versions) || []).map((v, i) => ({ idx: i, at: v.at, name: v.data.name, scenes: (v.data.scenes || []).length }));
  }
  restoreVersion(user, id, idx) {
    const p = this.loadProject(user, id);
    if (!p || !p._versions || !p._versions[idx]) return null;
    const data = JSON.parse(JSON.stringify(p._versions[idx].data));
    data._versions = (p._versions || []).filter((_, i) => i !== idx);
    data._snapAt = 0;
    return this.saveProject(user, data);
  }

  // ---- Content-Quellen (manuell oder per Scraper-Bound) ----
  listSources(user) { return (this._users[user] && this._users[user].sources) || []; }
  saveSources(user, list) {
    this.setUserMeta(user, { sources: (list || []).slice(0, 50) });
    return this.listSources(user);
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
      shared: false,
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

  // ---- Projekte: löschen / duplizieren ----
  deleteProject(user, id) {
    const p = this.loadProject(user, id);
    if (!p) return false;
    try { fs.rmSync(path.join(this.userDir(user), 'projects', id + '.json'), { force: true }); } catch (e) { /* egal */ }
    try { fs.rmSync(path.join(this.userDir(user), 'files', id), { recursive: true, force: true }); } catch (e) { /* egal */ }
    return true;
  }
  duplicateProject(user, id, nameSuffix) {
    const p = this.loadProject(user, id);
    if (!p) return null;
    const copy = JSON.parse(JSON.stringify(p));
    copy.id = 'p' + Date.now().toString(36) + crypto.randomBytes(3).toString('hex');
    copy.name = String(p.name || 'Projekt') + (nameSuffix || ' (Kopie)');
    copy.production = { picsDone: false, videoDone: false };
    copy.shared = false;
    // Bilder mitkopieren
    const srcDir = this.projFileDir(user, id);
    const dstDir = this.projFileDir(user, copy.id);
    try {
      for (const f of fs.readdirSync(path.join(srcDir, 'pics'))) {
        fs.copyFileSync(path.join(srcDir, 'pics', f), path.join(dstDir, 'pics', f));
      }
    } catch (e) { /* keine Pics vorhanden */ }
    (copy.scenes || []).forEach((s) => { s.pics = []; s.picsB = []; });
    return this.saveProject(user, copy);
  }

  // ---- Teams (invite-basiert) ----
  teamsFile() { return path.join(this.data, 'teams.json'); }
  _loadTeams() { return this._read(this.teamsFile(), { teams: {} }); }
  _saveTeams(t) { this._write(this.teamsFile(), t); }
  setUserMeta(user, patch) {
    if (!this._users[user]) return null;
    Object.assign(this._users[user], patch);
    this._write(this.usersFile, this._users);
    return this._users[user];
  }
  createTeam(owner, name) {
    const t = this._loadTeams();
    const id = 'tm' + Date.now().toString(36) + crypto.randomBytes(2).toString('hex');
    const invite = crypto.randomBytes(4).toString('hex').toUpperCase();
    t.teams[id] = { id, name: String(name || (owner + 's Team')).slice(0, 40), invite, owner, members: [owner], roles: {}, created: Date.now() };
    this._saveTeams(t);
    this.setUserMeta(owner, { teamId: id });
    return t.teams[id];
  }
  joinTeam(user, invite) {
    const t = this._loadTeams();
    const code = String(invite || '').trim().toUpperCase();
    const team = Object.values(t.teams).find((x) => x.invite === code);
    if (!team) return { error: 'Ungültiger Team-Code' };
    if (!team.members.includes(user)) team.members.push(user);
    this._saveTeams(t);
    this.setUserMeta(user, { teamId: team.id });
    return { team };
  }
  teamOf(user) {
    const u = this._users[user];
    if (!u || !u.teamId) return null;
    return this._loadTeams().teams[u.teamId] || null;
  }
  setTeamRole(actor, user, role) {
    const t = this._loadTeams();
    const team = this.teamOf(actor);
    if (!team) return { error: 'Kein Team' };
    if (team.owner !== actor) return { error: 'Nur der Team-Inhaber darf Rollen vergeben' };
    const roles = ['admin', 'editor', 'viewer'];
    if (!roles.includes(role)) return { error: 'Rolle muss admin, editor oder viewer sein' };
    if (!team.members.includes(user)) return { error: user + ' ist nicht im Team' };
    const live = t.teams[team.id];
    live.roles = live.roles || {};
    live.roles[user] = role;
    this._saveTeams(t);
    return { team: live };
  }
}

module.exports = Store;
