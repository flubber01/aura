#!/usr/bin/env python3
# AURA 2.0 · lokale Spracherkennung (Vosk, Apache-2.0) — offline, zero-config
# Nutzung: python3 vosk_transcribe.py <audio> [model_dir]
# Ausgabe: JSON {segments: [{start, end, text}], engine}
import sys, os, json, wave, subprocess, tempfile

sys.path.insert(0, '/home/user/tools/py')
sys.path.insert(0, '/home/user/aura/.tools/py')
from vosk import Model, KaldiRecognizer, SetLogLevel  # noqa: E402
SetLogLevel(-1)

audio = sys.argv[1]
model_dir = sys.argv[2] if len(sys.argv) > 2 else '/home/user/tools/models/vosk-model-small-de-0.15'
if not os.path.isdir(model_dir):
    model_dir = '/home/user/aura/.tools/models/vosk-model-small-de-0.15'
ffmpeg = os.environ.get('AURA_FFMPEG', '/home/user/tools/ffmpeg')

tmp = tempfile.mktemp(suffix='.wav')
subprocess.run([ffmpeg, '-y', '-i', audio, '-ar', '16000', '-ac', '1', tmp],
               check=True, capture_output=True)
wf = wave.open(tmp, 'rb')
model = Model(model_dir)
rec = KaldiRecognizer(model, wf.getframerate())
rec.SetWords(True)

chunks = []
while True:
    data = wf.readframes(4000)
    if len(data) == 0:
        break
    if rec.AcceptWaveform(data):
        j = json.loads(rec.Result())
        if j.get('text'):
            chunks.append(j)
j = json.loads(rec.FinalResult())
if j.get('text'):
    chunks.append(j)
wf.close()
os.remove(tmp)

out = []
for s in chunks:
    words = s.get('result', [])
    if words:
        out.append({'start': words[0]['start'], 'end': words[-1]['end'], 'text': s['text']})
    else:
        out.append({'start': 0, 'end': 0, 'text': s['text']})
print(json.dumps({'segments': out, 'engine': 'vosk-de (offline, Open Source)'}, ensure_ascii=False))
