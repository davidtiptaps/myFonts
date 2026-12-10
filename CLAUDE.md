# myFonts — guide for Claude sessions

Font-making PWA for iPad (Safari, Home Screen) plus a small Node server on a
Windows 11 laptop that hosts the app and backs up data over Tailscale.
Read this file instead of the original spec. Keep it up to date after every deliverable.

## Working rules
- Work in `C:\Users\david\webapps\fontmaker`. After every change: commit with a clear message and
  `git push` to https://github.com/davidtiptaps/myFonts (branch `main`). GitHub is a log/share only;
  the iPad never pulls from it.
- Keep token use low: one deliverable per thread, don't re-read the whole tree.
- Strict TypeScript everywhere (`strict`, `noUncheckedIndexedAccess`, `exactOptionalPropertyTypes`).
- Comment the drawing math and font table code clearly. Keep modules separate.

## Layout
- `app/` PWA: TypeScript + Vite 8 + vite-plugin-pwa (workbox SW). `base: './'` so the build runs from any path.
  - `src/editor` (glyph editing, 4 drawing tools), `src/layers`, `src/library` (project list),
    `src/export` (TTF/OTF, kerning, metadata), `src/storage` (IndexedDB), `src/sync` (server sync + PIN),
    `src/ui` (Apple-style shell, components, SF-style inline SVG icons). `src/main.ts` entry.
  - `assets/icon-source.png` original icon (rounded monoline "Aa"). Deliverable 2 renders Liquid Glass sizes.
- `server/` Node TS compiled with `tsc` to `server/dist/` (ESM, NodeNext). `src/index.ts` entry.
  - `start-server.bat` launcher (stub now; full in deliverable 9).
  - `builds/latest/` the deployed app build + `version.json` (`{ "version": semver, "notes": string }`).
  - `data/` synced backups (git-ignored except `.gitkeep`). `certs/` Tailscale cert/key (git-ignored).

## Decisions
- Colors: black/white only via system colors, no accent. Appearance System/Light/Dark.
- Font: system stack (`-apple-system`). iOS controls: large titles, inset grouped lists, sheets, translucent bars.
- Canvas: `touch-action: none`, Pointer Events, Pencil pressure/tilt, ignore touch while pen active.
- Glyphs: A–Z, a–z, 0–9, `. , ; : ! ? ' " - _ ( ) [ ] { } / @ & # % + = * $` and space. UPM 1000 default, per project.
- Drawing: freehand (smoothed, curve-fit), Bezier pen, monoline stroke expanded to outline, bitmap trace (potrace-style).
  Stored as editable vectors; cubic→quadratic for TTF. OTF uses CFF.
- Layers: reference (locked by default) and drawing; no blend modes. PDF import via pdf.js.
- Storage: IndexedDB; backups matter (iOS may clear storage).
- Export library: opentype.js (planned); validate output with a font validator.
- Sync: HTTPS on port 8443 with `tailscale cert` cert; 4-digit PIN, server stores salted hash only;
  newest edit wins per project, older copy saved in `server/data/`.
- Updates: Settings → Check for Updates compares installed version with `GET /api/version`.

## Commands
- App dev: `cd app; npm run dev` · build: `npm run build` (typecheck + vite → `app/dist`) · tests: `npm test` (vitest)
- Server: `cd server; npm run build` then `npm start`, or double-click `start-server.bat`
- Release (each change): build app, copy `app/dist/*` to `server/builds/latest/`, bump `version.json`
  (semver) and `app/package.json` version, commit, push.

## Deliverables (status)
1. [x] Scaffold, CLAUDE.md, Git, first push (v0.1.0)
2. [ ] Icon generation and manifest
3. [ ] App shell, Apple navigation, appearance setting, project library
4. [ ] Glyph grid and all four drawing tools with Pencil support
5. [ ] Layers and reference import (images, PDF)
6. [ ] Typing preview and screenshot
7. [ ] Export TTF/OTF with metadata and kerning
8. [ ] Local storage, Export Backup, sync PIN flow
9. [ ] Node server, start-server.bat, update checking
10. [ ] Tests, README, final push
