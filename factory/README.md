# AURA 2.0 · Content Creation Factory — Video Studio

High-End-Frontend (Gradio-artig), **zero dependencies** (nur Node-Built-ins).

## Starten

```bash
node factory/server.js        # http://localhost:8787
```

## Was drin ist

- **Account-System**: registrieren/anmelden — alles wird account-gebunden gespeichert.
  Nach dem Schließen einfach wieder einloggen: letztes Projekt öffnet sich nahtlos wieder.
- **Upload-System**:
  - **Kulisse** (Hintergrundbild)
  - **Drehbuch** (was/wann/wo passiert, wie die Szene aussehen soll)
  - **Referenzen**: bis **20 Dateien** (Fotos, Audio, andere Files)
- **Szenen-Builder**: pro Szene 1–15 Sekunden. Klick auf **+ Szene** → nächstes Feld erscheint.
  30 Klicks = High-End-Long-Video (z. B. 30 × 6 s = 3 Minuten).
  Pro Szene **2 Fotos** — **ab 15 s automatisch 3 Fotos** (bessere Verarbeitung in die Videoszene).
- **2 Buttons**:
  1. **GENERATE PICS** — das System entwickelt die Fotos anhand der Vorlagen (2–3 pro Szene)
  2. **GENERATE LONG VIDEO** — wenn alle Fotos fertig sind: ohne weitere Änderungen werden die
     1–15 s Clips **nahtlos hintereinandergefügt** und zum High-End-Produkt (Manifest + Storyboard + Export-Skript).
- **Config-Leiste**: Style (Ultra Realistisch, Cyberpunk, Cinematic, Anime, Noir …) + freier Style-Zusatz.
- **Kamera-Spalte**: Bewegung, Winkel, Objektiv, Licht — global und pro Szene überschreibbar.
- **Lipsync**: Text bereitstellen (News ODER Musikvideo), Audio hochladen + analysieren lassen.
- **API-Schnittstellen** (cfg.json → `providers`): whisper/whisperflow (Transkript),
  Voice/TTS (eigene Stimme einspeisen), Lipsync-Service, HF-Modell (z. B. LTX-Video) — als
  **Platzhalter-Links** vorgesehen, einfach Endpoint eintragen.

## cfg.json = easy cfg

Alles zentral: Styles, Kamera-Presets, Szenenregeln (1–15 s, 2/3 Fotos), Provider-Endpoints
(Platzhalter lassen, bis die eigenen Services/Token gebunden sind — `HF_TOKEN` via Env).

## Provider-Prinzip

- `image.type = "placeholder"` → filmische SVG-Frames (läuft sofort, offline, ohne alles)
- `image.type = "hf"` → HF Inference (Endpoint + `HF_TOKEN` Env)
- `video.type = "preview"` → Browser-Player + Storyboard + `render.sh` (EDL → Film via ffmpeg)
- `video.type = "ffmpeg"` → zusätzlich ffmpeg-Export (wenn installiert)

## API (REST)

```
POST /api/factory/register {user,pass}     POST /api/factory/login {user,pass}
GET  /api/factory/me                       GET/PUT /api/factory/cfg
GET/POST /api/factory/projects             GET/PUT /api/factory/projects/:id
POST /api/factory/projects/:id/upload?kind=kulisse|ref|audio   (raw body, X-File-Name)
POST /api/factory/projects/:id/unpin {kind,file}
POST /api/factory/projects/:id/generate-pics
POST /api/factory/projects/:id/generate-video
POST /api/factory/projects/:id/analyze-audio
GET  /api/factory/files/:id/*              (pics, uploads, manifest.json, storyboard.html, render.sh)
```
