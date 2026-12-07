'use strict';
// AURA 2.0 · audio analysis helpers — zero dependencies (WAV exact, MP3 estimated)
const EXT_AUDIO = ['mp3', 'wav', 'ogg', 'flac', 'm4a', 'aac', 'opus', 'aiff'];
const EXT_IMAGE = ['jpg', 'jpeg', 'png', 'webp', 'gif', 'svg', 'bmp'];

function kindOf(name) {
  const ext = String(name || '').split('.').pop().toLowerCase();
  if (EXT_IMAGE.includes(ext)) return 'image';
  if (EXT_AUDIO.includes(ext)) return 'audio';
  return 'file';
}

const MP3_KBPS = [0, 32, 40, 48, 56, 64, 80, 96, 112, 128, 160, 192, 224, 256, 320, 0];

function analyze(buf, name) {
  const ext = String(name || '').split('.').pop().toLowerCase();
  // WAV: exact duration from header
  if (buf.length > 44 && buf.slice(0, 4).toString('ascii') === 'RIFF' && buf.slice(8, 12).toString('ascii') === 'WAVE') {
    const byteRate = buf.readUInt32LE(28);
    const dataSize = buf.length - 44;
    const duration = byteRate > 0 ? +(dataSize / byteRate).toFixed(2) : null;
    return { kind: 'wav', duration, exact: true, byteRate };
  }
  // MP3: find first frame sync, estimate from bitrate
  const limit = Math.min(buf.length - 4, 16384);
  for (let i = 0; i < limit; i++) {
    if (buf[i] === 0xff && (buf[i + 1] & 0xe0) === 0xe0) {
      const bIdx = (buf[i + 2] >> 4) & 0x0f;
      const kbps = MP3_KBPS[bIdx];
      if (kbps > 0) {
        const duration = +((buf.length * 8) / (kbps * 1000)).toFixed(2);
        return { kind: 'mp3', duration, exact: false, kbps };
      }
      break;
    }
  }
  // fallback: unknown duration
  return { kind: ext || 'unbekannt', duration: null, exact: false };
}

module.exports = { kindOf, analyze };
