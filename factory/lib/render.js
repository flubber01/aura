'use strict';
/*
 * AURA 2.0 · Echtes MP4-Rendering über ffmpeg-Bind (zero deps — child_process only).
 * Baut aus dem EDL (lib/gen.js) einen echten ffmpeg-Exportplan:
 *   Ken-Burns-Zoom pro Foto · xfade-Übergänge · Fade-In/Out · Audio-Mix · Untertitel-Burn.
 * render.sh aus dem Export ist exakt dieselbe Kommandozeile.
 */
const fs = require('fs');
const path = require('path');
const { spawn, spawnSync } = require('child_process');

// Film-Looks pro Szene (Color-Grading) — ffmpeg-Filter
const LOOKS_FF = {
  warm: 'colorbalance=rs=0.12:bs=-0.12',
  kalt: 'colorbalance=rs=-0.12:bs=0.12',
  tealor: 'colorbalance=rs=0.15:rm=0.08:bm=-0.08:bs=0.12',
  bleach: 'eq=saturation=0.25:contrast=1.25',
  vintage: 'curves=preset=vintage',
  noir: 'hue=s=0,eq=contrast=1.25:brightness=-0.03',
};

// SFX-Spur: Whoosh/Impact/Riser an den Übergangszeitpunkten → fertige WAV (ffmpeg-Synth, zero-dep)
function ensureSfxTrackSync(bin, exportDir, type, offsetsSec, total) {
  if (!offsetsSec || !offsetsSec.length) return null;
  const src = path.join(exportDir, 'sfx_src_' + (type || 'whoosh') + '.wav');
  const out = path.join(exportDir, 'sfx_track.wav');
  if (!fs.existsSync(src)) {
    let gen;
    if (type === 'impact') gen = ['-f', 'lavfi', '-i', 'sine=frequency=110:duration=0.6', '-af', 'afade=t=in:d=0.01,afade=t=out:st=0.12:d=0.45,lowpass=f=300'];
    else if (type === 'riser') gen = ['-f', 'lavfi', '-i', 'anoisesrc=color=pink:duration=1.2:a=0.6', '-af', 'highpass=f=200,afade=t=in:st=0:d=1.0,afade=t=out:st=1.05:d=0.15'];
    else gen = ['-f', 'lavfi', '-i', 'anoisesrc=color=pink:duration=0.8:a=0.55', '-af', 'bandpass=f=900:width_type=o:w=2,afade=t=in:d=0.12,afade=t=out:st=0.35:d=0.42'];
    const p0 = spawnSync(bin, gen.concat(['-ar', '48000', '-ac', '2', '-y', src]), { windowsHide: true });
    if (p0.status !== 0) return null;
  }
  const T = total.toFixed(3);
  const args = [];
  const fc = [];
  const used = offsetsSec.slice(0, 80);
  used.forEach((t, i) => {
    args.push('-i', src);
    const ms = Math.max(0, Math.round(t * 1000));
    fc.push('[' + i + ':a]adelay=' + ms + '|' + ms + ',apad=whole_dur=' + T + ',aformat=sample_rates=48000:channel_layouts=stereo[p' + i + ']');
  });
  fc.push(used.map((_, i) => '[p' + i + ']').join('') + 'amix=inputs=' + used.length + ':duration=first:normalize=0,atrim=0:' + T + '[sfxout]');
  const p1 = spawnSync(bin, args.concat(['-filter_complex', fc.join(';'), '-map', '[sfxout]', '-ar', '48000', '-ac', '2', '-y', out]), { windowsHide: true });
  return p1.status === 0 && fs.existsSync(out) ? out : null;
}

function ffmpegBin(cfg) {
  const b = (cfg.bindings && cfg.bindings.ffmpeg) || {};
  return b.path || 'ffmpeg';
}

// SVG→PNG-Kette: Bind → rsvg-convert → resvg-Node-Werkzeug
function resolveConverter(cfg) {
  const b = (cfg.bindings && cfg.bindings.svg2png) || {};
  if (b.cmd) return { bin: b.cmd, args: (svg, png, w) => [svg, png, String(w)] };
  const tool = require('path').join(__dirname, '..', 'tools', 'svg2png.js');
  return { bin: process.execPath, args: (svg, png, w) => [tool, svg, png, String(w)] };
}

function convertOne(conv, svg, png, w) {
  return new Promise((resolve, reject) => {
    if (fs.existsSync(png) && fs.statSync(png).mtimeMs > fs.statSync(svg).mtimeMs) return resolve();
    const p = spawn(conv.bin, conv.args(svg, png, w), { windowsHide: true });
    let err = '';
    p.stderr.on('data', (d) => { err += d; });
    p.on('error', (e) => reject(new Error('SVG-Konverter nicht erreichbar (' + e.message + ') — ⚙️-Bind „svg2png" prüfen.')));
    p.on('close', (code) => code === 0 ? resolve() : reject(new Error('SVG→PNG fehlgeschlagen: ' + String(err).slice(0, 200))));
  });
}

function probeFFmpeg(cfg) {
  return new Promise((resolve) => {
    let bin;
    try { bin = ffmpegBin(cfg); } catch (e) { return resolve({ ok: false, mode: null, info: 'Kein FFmpeg-Bind gesetzt' }); }
    let out = '';
    const p = spawn(bin, ['-version'], { windowsHide: true });
    p.stdout.on('data', (d) => { out += d; });
    p.on('error', (e) => resolve({ ok: false, mode: null, info: 'FFmpeg nicht erreichbar (' + e.message + ') — factory/tools/setup-tools.sh ausführen oder Pfad im ⚙️-Bind „ffmpeg" setzen' }));
    p.on('close', (code) => {
      if (code === 0) resolve({ ok: true, mode: 'local', info: 'FFmpeg: ' + String(out).split('\n')[0].trim() });
      else resolve({ ok: false, mode: null, info: 'FFmpeg meldete exit ' + code });
    });
  });
}

function parseRes(res, fps) {
  const [w, h] = String(res || '1920x1080').split('x').map(Number);
  return { w: w || 1920, h: h || 1080, fps: fps || 24 };
}

function srtTime(sec) {
  const s = Math.max(0, sec);
  const h = Math.floor(s / 3600), m = Math.floor((s % 3600) / 60), ss = Math.floor(s % 60), ms = Math.round((s % 1) * 1000);
  const pad = (n, l) => String(n).padStart(l || 2, '0');
  return pad(h) + ':' + pad(m) + ':' + pad(ss) + ',' + pad(ms, 3);
}

function transParams(t) {
  const map = {
    'cut': ['fade', 0.12], 'nahtlos': ['fade', 0.5], 'fadeblack': ['fade', 0.6],
    'fadewhite': ['fade', 0.6], 'fadegrey': ['fade', 0.6], 'wipeleft': ['wipeleft', 0.5],
    'slideright': ['slideright', 0.5], 'circleopen': ['circleopen', 0.5],
    'dissolve': ['dissolve', 0.6], 'pixelize': ['pixelize', 0.5], 'blur': ['fade', 0.4],
  };
  return map[t] || ['fade', 0.45];
}

// Echte ffmpeg-Effekte pro Clip (dauererhaltend; zeitlupe/speedramp = Zeitstreckung)
const EFFECT_FF = {
  filmkorn: 'noise=alls=12:allf=t',
  letterbox: 'drawbox=y=0:h=ih*0.11:c=black:t=fill,drawbox=y=ih*0.89:h=ih*0.11:c=black:t=fill',
  vignette: 'vignette=PI/4',
  bokeh: 'gblur=sigma=6,vignette=PI/5',
  bloom: 'gblur=sigma=2,eq=brightness=0.04',
  chroma: 'rgbashift=rh=-5:bh=5',
  glitch: 'rgbashift=rh=7:bh=-7,noise=alls=10:allf=t',
  shake: 'rotate=0.008*sin(n*2):fillcolor=black',
  lightleak: 'vignette=PI/6,colorbalance=rs=0.18:gs=0.06:bs=-0.12',
  ueberbelichtet: 'eq=brightness=0.12:contrast=0.95',
  noir: 'hue=s=0,eq=contrast=1.18',
  warm: 'colorbalance=rs=0.14:gs=0.05:bs=-0.14',
  cold: 'colorbalance=rs=-0.14:gs=0:bs=0.14',
  sharpen: 'unsharp=5:5:0.9',
  cinekontrast: 'eq=contrast=1.12:saturation=1.08',
};
const EFFECT_SLOW = { zeitlupe: 2, speedramp: 1.5 };
const ENHANCE_FF = 'eq=contrast=1.05:saturation=1.12,unsharp=5:5:0.7';

/*
 * Baut den kompletten Exportplan: {args, script, total, srtPath, outFile, clipDur[]}.
 * projDir = project-Verzeichnis (files/ darin).
 */
function buildPlan(project, cfg, user, projDir, opts) {
  const st = (project.style || {});
  const { w, h, fps } = parseRes(st.resolution, st.fps);
  const scenes = project.scenes || [];

  // Segmentdauern: Szenendauer gleichmäßig auf ihre Fotos verteilen
  const clipDur = [];
  const clipMeta = [];
  const framesDir = path.join(projDir, 'export', 'frames');
  fs.mkdirSync(framesDir, { recursive: true });
  const exportDir = path.join(projDir, 'export');
  fs.mkdirSync(exportDir, { recursive: true });
  const capOf = require('./gen').captionParts;
  scenes.forEach((sc) => {
    const slow = EFFECT_SLOW[sc.effect] || 1;
    // Video-KI-Clip der Szene — ersetzt die Foto-Clips, wenn vorhanden
    const vidPath = sc.vid ? path.join(projDir, 'vids', sc.vid) : '';
    if (vidPath && fs.existsSync(vidPath)) {
      clipDur.push((sc.duration || 5) * slow);
      clipMeta.push({
        vid: vidPath, svg: '', png: '',
        trans: sc.transition || 'nahtlos', fx: sc.effect || '',
        look: sc.look || (project.style || {}).look || '',
        cap: capOf(sc, 1)[0] || '',
      });
      return;
    }
    const pics = (sc.pics || []);
    const n = Math.max(1, pics.length);
    const per = ((sc.duration || 5) / n) * slow;
    const capParts = capOf(sc, pics.length);
    pics.forEach((p, i) => {
      const k = clipDur.length;
      clipDur.push(per);
      clipMeta.push({
        svg: path.join(projDir, 'pics', p),
        png: path.join(framesDir, 'f' + String(k).padStart(3, '0') + '.png'),
        trans: sc.transition || 'nahtlos',
        fx: sc.effect || '',
        look: sc.look || (project.style || {}).look || '',
        cap: capParts[i] || '',
      });
    });
  });
  if (!clipMeta.length) throw new Error('Keine Fotos vorhanden — zuerst GENERATE PICS ausführen.');
  // Branding: Intro/Outro-Karten aus dem Brand-Kit (Brand-Render-Option)
  if (opts && opts.branding) {
    const genMod = require('./gen');
    const introSvg = path.join(exportDir, 'brand_intro.svg');
    fs.writeFileSync(introSvg, genMod.makeBrandCardSVG(cfg, project, 'intro'));
    clipMeta.unshift({ svg: introSvg, png: path.join(framesDir, 'f_intro.png'), trans: 'fade', fx: '', cap: '' });
    clipDur.unshift(2.2);
    const outroSvg = path.join(exportDir, 'brand_outro.svg');
    fs.writeFileSync(outroSvg, genMod.makeBrandCardSVG(cfg, project, 'outro'));
    clipMeta.push({ svg: outroSvg, png: path.join(framesDir, 'f_outro.png'), trans: 'fade', fx: '', cap: '' });
    clipDur.push(2.8);
  }

  const fade = project.fade || {};
  const fin = Number(fade.in) || 0, fout = Number(fade.out) || 0;
  const fadeColor = (fade.color || '#000000').replace('#', '').toLowerCase();
  const ffColor = '0x' + fadeColor;

  // Nahtlose Kette: xfade-Überlappungen verkürzen die Kette — echte Endlänge berechnen
  let overlapSum = 0;
  for (let i = 1; i < clipMeta.length; i++) overlapSum += transParams(clipMeta[i].trans)[1];
  const total = clipDur.reduce((a, b) => a + b, 0) - overlapSum;

  // SRT für Untertitel-Burn (Ausgabe-Zeitachse inkl. xfade-Überlappung)
  const srtPath = path.join(exportDir, 'captions.srt');
  const outStart = [];
  {
    let sumDur = 0, sumOv = 0;
    for (let i = 0; i < clipMeta.length; i++) {
      outStart[i] = sumDur - sumOv;
      sumDur += clipDur[i];
      if (i > 0) sumOv += transParams(clipMeta[i].trans)[1];
    }
  }
  const srtParts = [];
  clipMeta.forEach((c, i) => {
    const t0 = outStart[i];
    const t1 = Math.min(total, t0 + clipDur[i]);
    if (c.cap) srtParts.push(String(srtParts.length + 1) + '\n' + srtTime(t0) + ' --> ' + srtTime(Math.min(total, Math.max(t0 + 0.8, t1 - 0.15))) + '\n' + c.cap + '\n');
  });
  fs.writeFileSync(srtPath, srtParts.join('\n'), 'utf8');

  const burn = !!(opts && opts.burn) || !!((project.schnitt || {}).capBurn);

  // Inputs: Fotos als Loops bzw. Video-Clips (Video-KI)
  const args = [];
  clipMeta.forEach((c, i) => {
    if (c.vid) args.push('-stream_loop', '-1', '-t', clipDur[i].toFixed(3), '-i', c.vid);
    else args.push('-loop', '1', '-t', clipDur[i].toFixed(3), '-i', c.png);
  });
  const audioFile = project.audio && project.audio.file ? path.join(projDir, project.audio.file) : '';
  let audioIdx = -1;
  if (audioFile && fs.existsSync(audioFile)) {
    audioIdx = clipMeta.length;
    args.push('-i', audioFile);
  }
  // Sounddesign: Musik-Bed (project.music = {file, volume, duck})
  const musCfg = project.music || {};
  const musicFile = musCfg.file ? path.join(projDir, musCfg.file) : '';
  let musicIdx = -1;
  if (musicFile && fs.existsSync(musicFile)) {
    musicIdx = clipMeta.length + (audioIdx >= 0 ? 1 : 0);
    args.push('-i', musicFile);
  }
  // Logo-Wasserzeichen (Brand-Render-Option)
  let logoIdx = -1;
  let logoMeta = null;
  if (opts && opts.logo && cfg.brand_kit && cfg.brand_kit.logo) {
    const genMod = require('./gen');
    logoMeta = { svg: path.join(exportDir, 'brand_logo.svg'), png: path.join(exportDir, 'brand_logo.png'), w: Math.round(w * 0.22) };
    fs.writeFileSync(logoMeta.svg, genMod.makeLogoSVG(cfg));
    logoIdx = clipMeta.length + (audioIdx >= 0 ? 1 : 0) + (musicIdx >= 0 ? 1 : 0);
    args.push('-i', logoMeta.png);
  }
  // SFX-Spur an den Übergängen (Sounddesign)
  let sfxIdx = -1;
  const sfxCfg = project.sfx || {};
  if (sfxCfg.enabled) {
    const offsets = [];
    for (let i = 1; i < clipMeta.length; i++) offsets.push(Math.max(0.05, outStart[i]));
    const sfxFile = ensureSfxTrackSync(ffmpegBin(cfg), exportDir, sfxCfg.type || 'whoosh', offsets, total);
    if (sfxFile) {
      sfxIdx = clipMeta.length + (audioIdx >= 0 ? 1 : 0) + (musicIdx >= 0 ? 1 : 0) + (logoIdx >= 0 ? 1 : 0);
      args.push('-i', sfxFile);
    }
  }

  // Filtergraph: Scale+Pad+Ken-Burns+Effekt pro Clip (Video-Clips ohne Zoom)
  const fc = [];
  clipMeta.forEach((c, i) => {
    const d = Math.max(1, Math.round(clipDur[i] * fps));
    const fx = (EFFECT_FF[c.fx] ? ',' + EFFECT_FF[c.fx] : '') + (LOOKS_FF[c.look] ? ',' + LOOKS_FF[c.look] : '');
    const base = '[' + i + ':v]scale=' + w + ':' + h + ':force_original_aspect_ratio=decrease,pad=' + w + ':' + h + ':(ow-iw)/2:(oh-ih)/2,setsar=1,format=yuv420p';
    if (c.vid) {
      fc.push(base + ',fps=' + fps + fx + ',trim=0:' + clipDur[i].toFixed(3) + ',setpts=PTS-STARTPTS[v' + i + ']');
    } else {
      const dir = i % 2 === 0 ? 'min(zoom+0.0008,1.12)' : 'if(eq(on,1),1.12,max(zoom-0.0008,1.0))';
      fc.push(base + ',' +
        "zoompan=z='" + dir + "':d=" + d + ":x='iw/2-(iw/zoom/2)':y='ih/2-(ih/zoom/2)':s=" + w + 'x' + h + ':fps=' + fps + fx + '[v' + i + ']');
    }
  });

  // xfade-Kette
  let last = '[v0]';
  let acc = clipDur[0];
  if (clipMeta.length === 1) {
    fc.push('[v0]null[s0]');
    last = '[s0]';
  } else {
    for (let i = 1; i < clipMeta.length; i++) {
      const [kind, td] = transParams(clipMeta[i].trans);
      const off = Math.max(0.05, acc - td);
      const outTag = '[x' + i + ']';
      fc.push(last + '[v' + i + ']xfade=transition=' + kind + ':duration=' + td.toFixed(3) + ':offset=' + off.toFixed(3) + outTag);
      last = outTag;
      acc = acc + clipDur[i] - td;
    }
  }

  // Auto-Enhance + Fade In/Out
  const foSt = Math.max(0, total - Math.max(fout, 0.01));
  const enh = (project.enhance === true || (opts && opts.enhance)) ? ENHANCE_FF + ',' : '';
  fc.push(last + enh + 'fade=t=in:st=0:d=' + Math.max(fin, 0.01).toFixed(2) + ':color=' + ffColor +
    ',fade=t=out:st=' + foSt.toFixed(2) + ':d=' + Math.max(fout, 0.01).toFixed(2) + ':color=' + ffColor + '[vfade]');

  // Untertitel-Burn
  let vOut = '[vfade]';
  if (burn && srtParts.length) {
    const esc = srtPath.replace(/\\/g, '/').replace(/:/g, '\\:').replace(/'/g, "\\'");
    fc.push('[vfade]subtitles=filename=' + esc + ":force_style='Fontsize=" + Math.round(h / 28) + ",PrimaryColour=&H00D4AF37,BorderStyle=1'[vsub]");
    vOut = '[vsub]';
  }

  // Logo-Overlay (unten rechts)
  if (logoIdx >= 0) {
    fc.push(vOut + '[' + logoIdx + ':v]overlay=x=W-w-40:y=H-h-40:format=auto[vlogo]');
    vOut = '[vlogo]';
  }

  // Audio: Sprache + Musik (Ducking) + SFX — Loudness-Norm auf dem finalen Mix
  let aMap = null;
  const volM = Math.max(0, Math.min(1, Number(musCfg.volume)));
  const vmM = isNaN(volM) ? 0.25 : volM;
  const volS = Math.max(0, Math.min(1, Number(sfxCfg.volume)));
  const vsM = isNaN(volS) ? 0.6 : volS;
  const duck = musCfg.duck !== false;
  const afOut = 'afade=t=out:st=' + foSt.toFixed(2) + ':d=' + Math.max(fout, 0.01).toFixed(2);
  const mix = [];
  if (audioIdx >= 0) {
    fc.push('[' + audioIdx + ':a]atrim=0:' + total.toFixed(3) + ',afade=t=in:st=0:d=1,' + afOut + ',aresample=48000[av]');
    mix.push('[av]');
  }
  if (musicIdx >= 0) {
    fc.push('[' + musicIdx + ':a]volume=' + vmM.toFixed(2) + ',atrim=0:' + total.toFixed(3) + ',afade=t=in:st=0:d=1,' + afOut + ',aresample=48000[am]');
    mix.push('[am]');
  }
  if (sfxIdx >= 0) {
    fc.push('[' + sfxIdx + ':a]volume=' + vsM.toFixed(2) + ',atrim=0:' + total.toFixed(3) + ',afade=t=in:st=0:d=0.3,' + afOut + ',aresample=48000[as]');
    mix.push('[as]');
  }
  if (mix.length >= 2) {
    let chain;
    if (duck && mix.includes('[av]') && mix.includes('[am]')) {
      fc.push('[av]asplit=2[vsc][voc]');
      fc.push('[am][vsc]sidechaincompress=threshold=0.02:ratio=10:attack=25:release=400[ducked]');
      chain = ['[voc]', '[ducked]'].concat(mix.includes('[as]') ? ['[as]'] : []);
    } else {
      chain = mix;
    }
    fc.push(chain.join('') + 'amix=inputs=' + chain.length + ':duration=first:dropout_transition=0,loudnorm=I=-14:TP=-1.5:LRA=11,aresample=48000[aout]');
    aMap = '[aout]';
  } else if (mix.length === 1) {
    fc.push(mix[0] + 'loudnorm=I=-14:TP=-1.5:LRA=11,aresample=48000[aout]');
    aMap = '[aout]';
  }

  const outFile = path.join(exportDir, (project.id || 'video') + (opts && opts.outSuffix ? '_' + opts.outSuffix : '_video') + '.mp4');
  const profile = (cfg.profiles || []).find((p) => p.id === project.exportProfile) || null;
  args.push('-filter_complex', fc.join(';'),
    '-map', vOut);
  if (aMap) { args.push('-map', aMap, '-c:a', 'aac', '-b:a', '192k'); }
  args.push('-c:v', 'libx264', '-preset', 'veryfast', '-crf', String(profile ? (profile.crf || 20) : 20), '-pix_fmt', 'yuv420p', '-r', String(fps));
  if (profile && profile.maxrate) args.push('-maxrate', profile.maxrate, '-bufsize', profile.bufsize || profile.maxrate);
  args.push('-t', total.toFixed(3), '-y', outFile);

  const bin = ffmpegBin(cfg);
  const q = (a) => "'" + String(a).replace(/'/g, "'\\''") + "'";
  const conv = resolveConverter(cfg);
  const convLines = clipMeta.filter((c) => !c.vid && c.svg).map((c) => [conv.bin].concat(conv.args(c.svg, c.png, w)).map(q).join(' ')).join('\n');
  const script = '#!/usr/bin/env bash\n# CREEDSTREETSTUDIO47 · echter Export: SVG→PNG + ffmpeg (identisch zum Render-Button)\nset -e\n' +
    convLines + '\n' + [bin].concat(args.map(q)).join(' ') + '\n';
  return { args, bin, script, total, srtPath, outFile, clipCount: clipMeta.length, burn: !!(burn && srtParts.length), clipMeta, logoMeta, w, sfxOffsets: outStart.slice(1) };
}

function renderVideo(project, cfg, user, projDir, onUpdate, opts) {
  return new Promise((resolve) => {
    let plan;
    try { plan = buildPlan(project, cfg, user, projDir, opts || {}); } catch (e) { return resolve({ status: 'error', error: e.message }); }
    const job = { status: 'running', progress: 0, file: path.relative(projDir, plan.outFile), total: plan.total, started: Date.now() };
    const conv = resolveConverter(cfg);
    (async () => {
      if (onUpdate) onUpdate(Object.assign({}, job, { phase: 'frames' }));
      for (const c of plan.clipMeta) if (!c.vid && c.svg) await convertOne(conv, c.svg, c.png, plan.w);
      if (plan.logoMeta) await convertOne(conv, plan.logoMeta.svg, plan.logoMeta.png, plan.logoMeta.w);
      if (onUpdate) onUpdate(Object.assign({}, job, { phase: 'encode' }));
      const p = spawn(plan.bin, plan.args, { windowsHide: true });
      let err = '';
      p.stderr.on('data', (d) => {
        err = (err + d).slice(-2000);
        const m = /time=(\d+):(\d+):(\d+\.\d+)/.exec(String(d));
        if (m && plan.total) {
          const t = Number(m[1]) * 3600 + Number(m[2]) * 60 + Number(m[3]);
          job.progress = Math.min(0.99, t / plan.total);
          if (onUpdate) onUpdate({ status: 'running', progress: job.progress, phase: 'encode' });
        }
      });
      p.on('error', (e) => {
        job.status = 'error';
        job.error = 'FFmpeg nicht erreichbar (' + e.message + ') — factory/tools/setup-tools.sh ausführen oder Pfad im ⚙️-Bind „ffmpeg" setzen.';
        if (onUpdate) onUpdate(Object.assign({}, job));
        resolve(Object.assign({}, job));
      });
      p.on('close', (code) => {
        if (code === 0) {
          job.status = 'done';
          job.progress = 1;
          job.file = path.relative(projDir, plan.outFile);
        } else {
          job.status = 'error';
          job.error = 'FFmpeg exit ' + code + ' — ' + err.split('\n').slice(-3).join(' ').slice(0, 300);
        }
        if (onUpdate) onUpdate(Object.assign({}, job));
        resolve(Object.assign({}, job));
      });
    })().catch((e) => {
      job.status = 'error';
      job.error = e.message;
      if (onUpdate) onUpdate(Object.assign({}, job));
      resolve(Object.assign({}, job));
    });
  });
}

// Nachträglicher Untertitel-Burn: bestehende MP4 + captions.srt → _subtitled.mp4
function burnSubs(project, cfg, projDir) {
  return new Promise((resolve) => {
    const exportDir = path.join(projDir, 'export');
    const srtPath = path.join(exportDir, 'captions.srt');
    const inFile = path.join(exportDir, (project.id || 'video') + '_video.mp4');
    if (!fs.existsSync(inFile)) return resolve({ status: 'error', error: 'Keine gerenderte MP4 vorhanden — zuerst „Als MP4 rendern".' });
    if (!fs.existsSync(srtPath) || !fs.statSync(srtPath).size) return resolve({ status: 'error', error: 'Keine Untertitel vorhanden — Szenen-Texte/Lipsync-Texte ausfüllen und erneut rendern.' });
    const outFile = path.join(exportDir, (project.id || 'video') + '_subtitled.mp4');
    const esc = srtPath.replace(/\\/g, '/').replace(/:/g, '\\:');
    const bin = ffmpegBin(cfg);
    const args = ['-i', inFile, '-vf', 'subtitles=filename=' + esc + ":force_style='Fontsize=22,PrimaryColour=&H00D4AF37'", '-c:a', 'copy', '-y', outFile];
    const p = spawn(bin, args, { windowsHide: true });
    let err = '';
    p.stderr.on('data', (d) => { err = (err + d).slice(-1500); });
    p.on('error', (e) => resolve({ status: 'error', error: 'FFmpeg nicht erreichbar: ' + e.message }));
    p.on('close', (code) => code === 0
      ? resolve({ status: 'done', file: path.relative(projDir, outFile) })
      : resolve({ status: 'error', error: 'FFmpeg exit ' + code + ' — ' + err.split('\n').slice(-2).join(' ').slice(0, 250) }));
  });
}

module.exports = { probeFFmpeg, buildPlan, renderVideo, burnSubs, ffmpegBin, resolveConverter, convertOne, ensureSfxTrackSync, LOOKS_FF };
