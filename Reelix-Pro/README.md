# Reelix Pro

Animated Windows screen recorder and screenshot tool by Pixel Norma.

## Highlights
- Video up to 5.1K (5120×2700 and 5120×2880) with bitrates from 1 to 400 Mbps, CBR or VBR, at 24–144 fps
- H.264, HEVC and AV1 on NVIDIA NVENC, AMD AMF or Intel Quick Sync, with a CPU fallback. MP4, MKV and MOV output
- Captures a single display, all displays, one window, or a region you draw. Records system audio and microphone, with pause and resume
- Screenshots in PNG, JPEG, WebP, AVIF, TIFF, BMP, GIF, JPEG 2000, TGA and QOI
- Automatic text, logo or date/time watermarks, burned into both screenshots and videos
- Webcam overlay (rectangle or circle), instant replay buffer, and an auto-stop timer
- Annotation editor (pen, arrow, box, ellipse, highlighter, text, pixelate, crop), video trim and GIF export
- Rebindable keyboard hotkeys with key combos, plus controller button combos
- Optional settings: countdown, floating HUD, Start with Windows, minimize to tray, close to tray
- Dark, Light and System themes, with 8 accent colours
- In-app delta updater (electron-updater, differential blockmap downloads from GitHub Releases)

## Build
```
npm install        # postinstall patches electron-builder so it doesn't need wine on Linux
npm run dist       # -> dist/Reelix-Pro-Setup-x.y.z.exe (+ .blockmap + latest.yml)

```


## Installer
NSIS (Modern UI 2), themed to match the app through `build/installer.nsh` and the artwork in `build/`.
It installs for all users to `%ProgramFiles%\Reelix Pro`, which is on the Windows drive. You can pick another folder during setup.

## Activation and keys
On first start, the app asks for an installation key (`RLX-XXXXX-XXXXX-XXXXX-XXXXX`). Keys are checked offline.
The app contains only SHA-256 hashes of valid keys (`src/license-hashes.json`), never the keys themselves.

To add keys, run:
```
npm run keys -- 500      # writes keys/Reelix-Pro-Keys-<date>-batchN.txt (git-ignored) and adds the hashes
```
Then bump `version` in package.json and push. Existing installs pick up the new keys through a delta update.
A key from a newer batch, typed into an older install, makes the app download the update automatically.

## Releases and delta updates
`.github/workflows/reelix-pro.yml` builds on Windows. It publishes when the version is new:
- `reelix-pro-vX.Y.Z` holds the installer for download.
- `reelix-pro-latest` is the update channel the app reads, holding `latest.yml`, the newest installer and every blockmap.

## Code signing (optional)
Add the repository secrets `WIN_CSC_LINK` (base64 .pfx) and `WIN_CSC_KEY_PASSWORD`, and the next build is signed. Until then the installer is unsigned, and Windows SmartScreen shows "More info → Run anyway".

## 3.2.4 additions
- Languages: English, Danish, German, Spanish, French (Settings → Language).
- Recording: sound from one app only / everything except one app, HDR (10-bit) recording, recording presets, markers (chapters), draw on screen while recording.
- Editing and sharing: video editor (cut, join, title cards, intro/outro), automatic offline subtitles, export presets (Discord, WhatsApp, e-mail, vertical 9:16, YouTube), direct YouTube upload with link copy.
- Screenshots: hide private info (e-mails, phone/card/IBAN numbers, IPs), step-by-step guide to PDF / web page, beautify backgrounds, repeat screenshots.
- Live: multiple live projects, widgets (chat, alerts, any web page), encrypted stream keys.
- Online activation with a PC limit per key (`activation-server/`, off until `ACTIVATION_URL` is set in `src/license.js`).
- Uninstaller removes everything of the app and can keep settings, projects and activation for a reinstall.
