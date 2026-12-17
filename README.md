<div align="center">

# Lyric TV

**Real-time Music-Reactive Lyric Visualizer for Windows**  
Created by **Ren** ([@dr.renloveswhat](https://instagram.com/dr.renloveswhat))

![Platform](https://img.shields.io/badge/Platform-Windows%2010%2F11-0078D4?style=flat-square)
![Backend](https://img.shields.io/badge/Server-PowerShell%20%2B%20WinRT%20%2B%20WASAPI-5391FE?style=flat-square)
![Frontend](https://img.shields.io/badge/Frontend-HTML5%20%2F%20Canvas%20%2F%20WebGL-F7DF1E?style=flat-square)
![License](https://img.shields.io/badge/License-MIT-86EFAC?style=flat-square)

</div>

---

**Lyric TV** turns whatever song is playing on your Windows PC (Spotify Desktop, Spotify Connect, browser media, or local audio files) into a synchronized, full-screen kinetic lyric experience — driven by a native **WASAPI loopback 24-band FFT audio engine**, **Windows GSMTC** media timeline detection, **Spotify Web API (PKCE OAuth 2.0)** sync, and **LRCLIB** timed lyrics.

Zero Python, Node.js, or external dependencies required — everything runs natively on Windows 10/11 + Microsoft Edge/Chromium.

---

## Visual Templates

| Midnight CRT (`1`) | Starlight Constellation (`2`) |
| :---: | :---: |
| ![Midnight CRT](docs/previews/crt-vcr.png) | ![Starlight Constellation](docs/previews/constellation.png) |

| Briar & Rose (`3`) | Kinetic Pop (`4`) |
| :---: | :---: |
| ![Briar & Rose](docs/previews/rose-briar.png) | ![Kinetic Pop](docs/previews/kinetic-pop.png) |

| Fisheye 3D (`5`) |
| :---: |
| ![Fisheye 3D](docs/previews/fisheye-3d.png) |

### Highlights
- **Midnight CRT (`1`)**: Studio retro CRT monitor with RGB phosphor aperture grille, scanlines, rotary dials, and VCR OSD display.
- **Starlight Constellation (`2`)**: Word-by-word celestial star hopping connected by glowing constellation beams and comet trails.
- **Briar & Rose (`3`)**: Type Garden-inspired botanical word typography with animated briar stems, thorns, multi-color roses, and curated 10-palette color transitions every 5–10 words.
- **Kinetic Pop (`4`)**: High-energy Alight Motion-style editorial typography whose palettes and choreography mutate across loops.
- **Fisheye 3D (`5`)**: WebGL barrel fisheye optics with 3-axis (`X`, `Y`, `Z`) camera motion, spring zoom-out lyric transitions, curved spatial grids, and depth tethers.

---

## Features

- **Liquid Glass UI**: Auto-tucking left (visual template preview cards) and right (playback/sync) glass drawers with pointer-tracking optical reflections and bold serif typography.
- **Music-Reactive 4-Edge Glow**: Extracts dominant colors from album artwork (or track fallback) and pulses top, bottom, left, and right edge lighting to live audio peaks with an adjustable `0%–180%` intensity slider.
- **Spotify Linked Player**:
  - Real-time `progress_ms` timing, HD album artwork, and playback control via Spotify Web API PKCE OAuth 2.0 or Windows GSMTC.
  - Drag-to-seek timeline scrubber, `-10s` / `+10s` quick skip buttons, and track skip transport controls.
  - **Import Spotify Lyrics**: One-click synced `.LRC` import for the active Spotify track or by pasting any `open.spotify.com/track/...` link.
- **Multiple Input Modes**: Auto-sync Windows playback (`Auto`), built-in synth demo tracks (`Demo`), or drag-and-drop `.mp3` / `.wav` / `.lrc` files (`File`).
- **Fine Timing Tools**: Instant `±0.1s` / `±0.5s` lyric offset controls, *Sync 1st Line*, and built-in LRCLIB search/editor modal.

---

## Quick Start (Windows 10/11)

1. Download or clone this repository.
2. Double-click **`Start_LyricTV.bat`** (or **`Start_LyricTV_Fullscreen.bat`** for borderless fullscreen without taskbar).
3. Play any song on **Spotify** or a browser, or use **Demo Mode** from the right drawer.
4. To stop the background server when finished, run **`Stop_LyricTV.bat`**.

### Optional: Build Native Desktop Launcher (`LyricTV.exe`)
You can compile the optional Windows tray launcher with the built-in .NET Framework compiler:
```powershell
powershell -ExecutionPolicy Bypass -File .\build.ps1 -DesktopShortcut
```
*(Note: On Windows systems with Smart App Control / WDAC enabled, locally compiled unsigned `.exe` files may require code signing; `Start_LyricTV.bat` uses Microsoft-signed `powershell.exe` + `msedge.exe`.)*

---

## Optional Spotify Web API Setup

1. Create a free app in the [Spotify Developer Dashboard](https://developer.spotify.com/dashboard).
2. Add Redirect URI:
   ```text
   http://127.0.0.1:41937/api/spotify/callback
   ```
3. Hover the right edge in **Lyric TV**, click **Spotify** (or **Link**), paste your **Client ID**, and click **Connect Spotify**.

---

## Keyboard Shortcuts

| Key | Action |
| :--- | :--- |
| `1` – `5` | Switch visual template directly |
| `←` / `→` | Cycle previous / next template |
| `Space` | Play / Pause |
| `[` / `]` | Adjust lyric sync `-0.1s` / `+0.1s` |
| `F` / Double-Click | Toggle True Fullscreen |
| `H` | Pin / Hide Liquid Glass drawers |

---

## Project Structure

```text
LyricTV/
├── server.ps1                   # Multi-threaded HTTP server, WASAPI FFT, WinRT GSMTC & Spotify bridge
├── Start_LyricTV.bat            # Launch Lyric TV app window
├── Start_LyricTV_Fullscreen.bat # Launch directly in borderless fullscreen
├── Stop_LyricTV.bat             # Gracefully stop background server
├── build.ps1                    # Compile optional C# Windows tray launcher (LyricTV.exe)
├── LyricTV.ico                  # App icon
├── src/
│   └── LyricTVLauncher.cs       # Native WinForms/Tray desktop wrapper
├── docs/previews/               # Template preview screenshots
└── web/
    ├── index.html               # Boot loader, stage layout & Liquid Glass drawers
    ├── css/
    │   ├── base.css             # Glass UI, boot screen, drawers & layout
    │   └── templates.css        # Template styles & keyframe animations
    └── js/
        ├── app.js               # State loop, audio sync, Spotify controls & modals
        ├── edgeGlow.js          # 4-edge album color & beat-reactive glow engine
        ├── fisheye3d.js         # WebGL fisheye shader & 3D X/Y/Z camera engine
        ├── typeGarden.js        # Botanical Type Garden renderer & palette cycling
        ├── templates.js         # Template registry & miniature drawer previews
        ├── lrcParser.js         # Enhanced LRC / word-timestamp parser
        └── demoTracks.js        # Built-in synth demo playback & timed lyrics
```

---

## License

MIT License — see [LICENSE](LICENSE).