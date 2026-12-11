# myFonts

Make your own fonts on an iPad. myFonts is a Progressive Web App (installed to the Home Screen from Safari) with Apple Pencil drawing, and a small Node server that runs on a Windows 11 laptop to host the app and back up your fonts over [Tailscale](https://tailscale.com).

- **Draw** all 88 glyphs (A–Z, a–z, 0–9, punctuation, space) with freehand brush, monoline stroke (hold at the end of a stroke to snap it to a line or curve, then slide to bend it) and bitmap trace.
- **Layers**: trace over reference images or PDF pages, then draw on drawing layers.
- **Preview** typed text in your font and share a screenshot.
- **Export** TrueType (.ttf) or OpenType/CFF (.otf) with metadata and kerning, plus a JSON backup.
- **Sync** to the laptop with a 4-digit PIN. Newest edit wins per font; the older copy is kept on the laptop.

`CLAUDE.md` describes the architecture in detail.

## Install on the iPad

One-time setup on the laptop:

1. Install [Node.js](https://nodejs.org) and [Tailscale](https://tailscale.com/download), and sign in to Tailscale on both the laptop and the iPad (same tailnet).
2. In the Tailscale admin console (DNS page) turn on **MagicDNS** and **HTTPS Certificates**.
3. Double-click `server\start-server.bat`. It checks Node and Tailscale, installs and builds the server if needed, requests the HTTPS certificate once, and starts the server. The window prints the address, e.g. `https://<laptop-name>.<tailnet>.ts.net:8445`.

On the iPad:

1. Open that address in **Safari**.
2. Tap Share, then **Add to Home Screen**.
3. Open myFonts from the Home Screen. It works offline once loaded; fonts are stored on the iPad.

Keep the laptop server running when you want to sync or update. In the app: Settings, Sync, enter the server address and set a PIN. Every device (each iPad or iPhone, each install) gets its own separate sync space on the laptop with its own 4-digit PIN: the first PIN a new device sends registers it, and devices can't see or overwrite each other's fonts. Name each one under Settings, Sync, Device Name; the server window lists them. Settings, About, **Check for Updates** installs a newer build from the laptop.

## Backups

Your data lives in the iPad's browser storage, which iOS can clear. Use Settings, Backup, **Export** now and then, and turn on Sync. Restore reads a single-font or whole-library backup file.

## Development

```powershell
cd app
npm install
npm run dev        # Vite dev server (--host, reachable from the iPad on your network, but no HTTPS)
npm test           # vitest
npm run build      # typecheck + production build into app/dist
npm run icons      # regenerate public/icons from the vector mark
```

Server:

```powershell
cd server
npm install
npm run build
npm start          # or start-server.bat
```

`MYFONTS_HTTP=1` runs the server over plain HTTP for local testing, `MYFONTS_PORT` changes the port (default 8445; 8443 is taken by a tailscale serve rule on the laptop).

## Release

1. Bump `version` in `app/package.json`.
2. `cd app; npm test; npm run build`.
3. Replace the contents of `server/builds/latest/` with `app/dist/*`, and update `server/builds/latest/version.json` to `{ "version": "x.y.z", "notes": "..." }`.
4. Commit and `git push`.

The iPad sees the new version through Settings, About, Check for Updates.

## Not covered by automated tests

Pencil pressure/tilt, touch and pinch gestures, Safari Home Screen install, share sheet, and real iPad storage limits can only be checked by hand on a device.
