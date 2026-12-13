# myFonts — guide for Claude sessions

Font-making PWA for iPad (Safari, Home Screen) plus a small Node server on a
Windows 11 laptop that hosts the app and backs up data over Tailscale.
Read this file instead of the original spec. Keep it up to date after every deliverable.

## Working rules
- Work in `C:\Users\david\webapps\fontmaker`. After every change: commit with a clear message and
  `git push` to https://github.com/davidtiptaps/myFonts (branch `main`). GitHub is a log/share only;
  the iPad never pulls from it.
- Keep token use low: one deliverable per thread, don't re-read the whole tree.
- Avoid generic CSS class names (`.empty` once collided); prefix status-like classes.
- Strict TypeScript everywhere (`strict`, `noUncheckedIndexedAccess`, `exactOptionalPropertyTypes`).
- Comment the drawing math and font table code clearly. Keep modules separate.

## Layout
- `app/` PWA: TypeScript + Vite 8 + vite-plugin-pwa (workbox SW). `base: './'` so the build runs from any path.
  - `src/editor` (glyph editing, 4 drawing tools), `src/layers`, `src/library` (project list),
    `src/export` (TTF/OTF, kerning, metadata), `src/storage` (IndexedDB), `src/sync` (server sync + PIN),
    `src/ui` (Apple-style shell, components, SF-style inline SVG icons). `src/main.ts` entry.
  - `ui/nav.ts` NavStack (push/pop, large title collapsing into a translucent bar, edge-swipe back; PageSpec
    `onMount` gives a PageHandle for `setTitle`, `onAppear` fires when popped back to). `ui/overlay.ts` sheets,
    alerts/prompt/confirm, pull-down menus (one `#overlay` layer; keys only act on the topmost). `ui/list.ts`
    inset grouped rows. `ui/dom.ts` `h()` builder + `animate()` (timer fallback: never block on WAAPI).
    `ui/appearance.ts` + inline script in index.html (localStorage `myfonts.appearance`). `ui/settings.ts` sheet.
  - `library/model.ts` Project type, GLYPH_SET (88), pure helpers (tested). `library/view.ts` grid page,
    New Font sheet, Rename/Duplicate/Delete menu (… button or long press); opening a font pushes the glyph grid.
  - `editor/types.ts` Glyph model (font units, y up): `contours` (closed, filled) + `strokes` (monoline
    centerline + width); PathNode = point with absolute in/out handles (handle == point means none).
    Ink contours run CCW, holes CW (TrueType export must reverse). Status empty/progress/complete
    (`complete` is user-set via Mark as Done). `geometry.ts` math; `fit.ts` Schneider curve fit
    (`fitCubics`, `fitNodes` with corner split); `outline.ts` variable-width offset outline (round
    joins/caps), `freehandContour`, `monolineStroke`, `expandStroke` (use for export), `orient`;
    `trace.ts` threshold → pixel-edge loops → corner split + smoothing → fit, holes by nesting.
    `quickshape.ts` pure QuickShape math (classify line/arc/smooth, bend slide, bow nodes); `canvas.ts` EditorView (view transform, guides, Pencil rules: once a pen is seen fingers only
    pan/pinch; touches ignored while pen down; coalesced events). `tools.ts` Select/Brush/Monoline/Eraser (Select: `doc.selection` is an array; drag a shape moves all selected, drag empty space = marquee, nodes/handles only in "Edit Points" mode `doc.editPoints`); `erase.ts` rasterizes touched shapes, cuts the sweep, re-traces (no clipping lib);
    `trace-sheet.ts` optional "Trace Image to Outline" (glyph ⋯ menu) of a reference layer, placed where the image sits; the toolbar picture button adds an unlocked reference layer; `page.ts` editor page (undo/redo, auto-save 400 ms, fires `myfonts:glyph-saved`);
    `grid.ts` glyph grid. NavStack `fullBleed` pages have no large title and no edge swipe.
  - `storage/glyphs.ts` list/get/putGlyph (putGlyph also updates project glyphCount/updatedAt; reads run
    `normalizeGlyph`, which migrates v0.4 top-level contours/strokes into one drawing layer).
    `storage/images.ts` reference blobs, store `images` keyed [projectId, id] (DB v2); kept until the
    project is deleted (undo can restore layers); project duplicate copies them with the same ids.
  - `layers/model.ts` Glyph.layers (bottom first) + activeLayerId. DrawingLayer = Shapes (contours,
    strokes); ReferenceLayer = imageId + x,y (bottom-left), width, height in font units, locked and 50%
    by default, never exported. `exportShapes(g)` = visible drawing layers merged (use for export and
    thumbnails). Tools draw only on a visible, unlocked, active drawing layer (`doc.shapes`), else
    `doc.blocked()` shows a hint; Select moves/scales an unlocked active reference (corner = scale).
  - `layers/panel.ts` floating panel (top layer first; grip drag reorder, eye, lock, opacity,
    Rename/Duplicate/Delete; last drawing layer can't be deleted). `layers/import.ts` file picker,
    image downscale to 2048 px (SVG kept), pdf.js lazy-loaded with its worker via `?url`; PDF page
    picker renders thumbnails one by one. Workbox precaches `.mjs` too (pdf worker ~1.3 MB);
    the server in deliverable 9 must serve `.mjs` as `text/javascript`.
  - `preview/` Type Preview page (bar button on the glyph grid): `layout.ts` pure word-wrap layout (size, tracking; no kerning
    until deliverable 7), `inkFor`, `previewFileName`; `ink.ts` Pencil annotation strokes (normalised by stage width) + eraser
    hit test; `view.ts` page: text canvas + separate ink canvas (Annotate toggle; pen/eraser/3 colors/undo/clear; once a pen is
    seen fingers do not draw), sliders, background swatches, settings in localStorage `myfonts.preview.<projectId>`, annotations
    are session-only. Screenshot = text + ink at 2x PNG via `navigator.share({files})`, else download.
  - `export/` (grid bar button "Export" → `page.ts`): `outline.ts` glyph → loops, cubic→quadratic (`cubicToQuads`), TrueType
    winding; `sfnt.ts` table assembler/reader + checksums; `tables.ts` hand-written name, OS/2 (v4), post 3, kern (fmt 0), GPOS
    (PairPos fmt 1, DFLT+latn); `build.ts` `buildFont(project, glyphs, 'ttf'|'otf')`: TTF = own glyf/loca/head/hhea/maxp/hmtx/cmap4
    (OVERLAP_SIMPLE flag set since monoline strokes overlap); OTF = opentype.js v2 CFF (it cannot write glyf/GPOS/kern) re-assembled
    with our name/OS/2 + kern/GPOS. Only glyphs with ink (+ space) are exported; .notdef is a box. `kerning.ts` pair editor (pick
    left/right, ±10 units, canvas preview); pairs live on `Project.kerning`, metadata on `Project.meta`; `kernMap`/`withKern` in
    library/model.ts; preview `layoutText` takes optional `kern`. `backup.ts` JSON backup (project, glyphs, base64 images; restore is
    deliverable 8); `deliver.ts` share sheet else download. Validated with OTS (opentype-sanitizer) and fontTools; `FONT_OUT=<dir> npx vitest run src/export` dumps test fonts.
  - Deliverable 8: `storage/settings.ts` (get/setSetting in `settings` store, `isQuotaError`, `storageEstimate`),
    `storage/restore.ts` `replaceProject` (atomic project+glyphs+images write). `export/backup.ts` also has the whole-library
    format `myfonts-library` (`projects: ProjectBackup[]`), `parseAnyBackup` (single or library), `planRestore` (newer
    `updatedAt` wins: add/replace/keep). `export/library.ts` exportLibraryBackup/restoreFromText. `ui/settings.ts`: Backup
    (Export/Restore), Sync (Server, Set/Change/Remove PIN, Sync Now), Storage. Editor save failures keep the glyph dirty and
    alert once (quota-aware). `sync/pin.ts` salted SHA-256 PIN record in settings; PIN held in memory only, asked once per
    session (`ensurePin` in settings.ts). `sync/plan.ts` newest wins. `sync/client.ts` server contract: headers `X-MyFonts-Pin`, `X-MyFonts-Device` (random per-install ID from `sync/device.ts`, stored in settings `sync.deviceId`, never in backups) and `X-MyFonts-Device-Name` (percent-encoded, Settings > Sync > Device Name) on every request, each device = its own PIN + own fonts on the server; `GET /api/projects` -> [{id,updatedAt}]; `GET|PUT /api/projects/:id` ProjectBackup
    JSON (server keeps the older copy); `POST /api/pin` {pin} changes PIN (header = old); 401 = wrong PIN; a device the server hasn't seen is registered with the first PIN it sends; 426 = no device header (old app). Server URL stored as `sync.server` (https only).
  - `storage/db.ts` IndexedDB `myfonts` v1: stores `projects` (id), `glyphs` ([projectId, char], index
    `byProject`), `settings` (key). `storage/projects.ts` CRUD; delete/duplicate carry glyphs.
  - `assets/icon-source.png` original icon. `scripts/generate-icons.ts` (`npm run icons`) rebuilds the "Aa" mark as vector
    centerlines (dark glass stroke + white inline) with Liquid Glass styling and writes `public/icons/`: icon.svg,
    icon-1024, apple-touch-icon (180), icon-192, icon-512, icon-maskable-512 (mark at 78% for safe zone), favicon-32.
    Manifest is generated by vite-plugin-pwa as `manifest.json` (config in `vite.config.ts`).
- `server/` Node TS compiled with `tsc` to `server/dist/` (ESM, NodeNext). `src/index.ts` entry.
  - `src/index.ts` HTTPS (cert auto-picked from `certs/*.crt`+`.key`; `MYFONTS_HTTP=1` for plain-HTTP local tests, `MYFONTS_PORT`), routes: public `GET /api/version`;
    PIN+device protected (headers `X-MyFonts-Pin`, `X-MyFonts-Device`) `/api/projects`, `/api/projects/:id`, `POST /api/pin`; else static `builds/latest` (`static.ts`, .mjs as JS, sw.js/index.html no-cache).
    `devices.ts` DeviceRegistry: `data/devices/<deviceId>/{device.json,pin.json,projects/,older/}` (max 50); unknown device registers with its first PIN; the old single shared store (`data/pin.json`, `projects/`, `older/`) is MOVED into the first new device whose PIN matches the old PIN (or any device if the old store had no PIN), see `hasUnclaimedStore`. `pin.ts` scrypt PIN (`verify`) + 5-fails/60 s throttle keyed per address and per device; `store.ts` per-device `projects/<id>.json`, older copy -> `older/<id>-<updatedAt>.json`; Graceful stop on SIGINT/SIGTERM/SIGHUP/SIGBREAK. Prints address, registered devices (name, fonts, last sync), Tailscale peers on start.
  - `start-server.bat` checks Node + Tailscale, installs/builds if needed, runs `tailscale cert` for the MagicDNS name once, then starts the server.
  - App side: `sync/update.ts` (`compareVersions`, `fetchLatestVersion`, `applyUpdate` via SW SKIP_WAITING); Settings > About > Check for Updates.
  - `builds/latest/` the deployed app build + `version.json` (`{ "version": semver, "notes": string }`).
  - `data/` synced backups (git-ignored except `.gitkeep`). `certs/` Tailscale cert/key (git-ignored).

## Decisions
- Colors: black/white only via iOS system grays with CSS `light-dark()`, no accent; systemRed only for
  destructive actions. Appearance System/Light/Dark sets `<html data-appearance>` → `color-scheme`.
- Font: system stack (`-apple-system`). iOS controls: large titles, inset grouped lists, sheets, translucent bars.
- Canvas: `touch-action: none`, Pointer Events, Pencil pressure/tilt, ignore touch while pen active.
- Glyphs: A–Z, a–z, 0–9, `. , ; : ! ? ' " - _ ( ) [ ] { } / @ & # % + = * $` and space. UPM 1000 default, per project.
- Drawing: freehand (smoothed, curve-fit), monoline stroke expanded to outline, bitmap trace (potrace-style).
  Stored as editable vectors; cubic→quadratic for TTF. OTF uses CFF.
- Layers: reference (locked by default) and drawing; no blend modes. PDF import via pdf.js.
- Storage: IndexedDB; backups matter (iOS may clear storage).
- Export library: opentype.js (planned); validate output with a font validator.
- Sync: HTTPS on port 8445 (8443 is taken by a tailscale serve rule) with `tailscale cert` cert; 4-digit PIN per device (own sync space per device ID), server stores salted hash only;
  newest edit wins per project, older copy saved in `server/data/`.
- Updates: Settings → Check for Updates compares installed version with `GET /api/version`.

## Commands
- App version shows in Settings via `__APP_VERSION__` (vite `define` from package.json).
- App dev: `cd app; npm run dev` · build: `npm run build` (typecheck + vite → `app/dist`) · tests: `npm test` (vitest)
- Server: `cd server; npm run build` then `npm start`, or double-click `start-server.bat`
- Release (each change): `node scripts/release.mjs <x.y.z> "<notes>"` from the repo root (bumps app/package.json, builds, replaces
  `server/builds/latest/` wholesale, writes version.json, checks the bundle holds the version + update banner), then commit, push.
  Always release from main with all merged work in the tree; parallel threads once deployed stale builds. Test `version-sync.test.ts`
  fails if package.json and version.json differ.

## Changelog
- v1.12.0: Deletes stick + server backups. App records deleted font ids (`sync/deleted.ts`, settings `sync.deleted`, written BEFORE the local delete); `planSync(local, remote, deleted)` returns `remove` (sync sends `DELETE /api/projects/:id`) and never pulls tombstoned ids (re-checked right before each pull, so auto-sync can't resurrect). Tombstone cleared once the server no longer lists the font. Server (`store.ts`): `snapshots/<ms>/` full copies of the device's projects, max 5 (`MAX_SNAPSHOTS`); taken before a DELETE (if newest is >10 min old or lacks that font) and before an upload at most every 12 h; `GET /api/snapshots`, `POST /api/snapshots/:id/restore` (brings back only fonts the server lacks, snapshots current state first). App: Settings > Sync > Restore from Server Backup (lists snapshots, restores, clears tombstones, syncs). Server restart needed. Snapshots are plain folders in `server/data/devices/<id>/snapshots/`, so they can also be copied by hand.
- v1.11.0: Sync PIN remembered on the device (settings `sync.pinPlain`, saved on Set PIN / first successful unlock, removed with Remove PIN; `restoreSavedPin`), so no PIN prompts. `sync/auto.ts` `startAutoSync` (started in main.ts): syncs silently on launch, foreground, `online`, 8 s after glyph saves, every 3 min (min gap 15 s); failures only logged; fires `myfonts:synced` when something was pulled (screens do not refresh by themselves yet). An iPad that never entered its PIN since this update needs one manual unlock (Sync Now) once.
- v1.10.5: Server window shows each device's PIN (startup device list + logs on pairing/PIN change). Plain PIN kept in `device.json` as `pinShown` (hash still does the check); filled in for older devices the next time they sync. Server restart needed.
- v1.10.4: The space (and nbsp) always counts as drawn and done: `glyphStatus(g, char)` returns complete for it, `isSpaceChar` in editor/types.ts; grid summary counts over GLYPH_SET; card shows `drawnTotal(p)` = stored ink count + 1 (works for existing fonts, no migration; `countDrawn` skips the space); Done button disabled for space. Procreate import has no space cell, so it never marks it left alone.
- v1.10.3: Update banner no longer depends on the Sync server address: `fetchLatestVersion` falls back to the app's own origin (the server hosts the app). Failed checks log a warning and retry after 15/30/45 s (VPN often not up at launch). Semver test covers 1.9.x vs 1.10.x. Investigation: server reads version.json per request (no restart needed for version changes; restarts were only for server code such as the 426 device header), live server served 1.10.2, bundle contains the banner, banner verified in a browser. Phones on a build older than 1.8.2 have no banner and need one manual Settings > Check for Updates.
- v1.10.2: Type Preview colour rows identical: presets + disc-picker button + native iOS picker button (`<label class="pv-bg pv-native">` wrapping an invisible input type=color, shows custom colour or a +) on both Letters and Background; Auto is now a half white/black circle. All 44 px, same ring/selected style. Not visually checked in a browser.
- v1.10.1: Type Preview Letters/Background rows (`.pv-crow`): label on its own line, swatches wrap below, 44 px tap targets (30 px dot, ring via ::before), disc button always visible. Not visually checked in a browser.
- v1.10.0: Seven new glyphs `~ \ € ^ < > ©` (GLYPH_SET now 96 incl. space; names in `export/build.ts`; OS/2 Latin-1 + currency ranges). Procreate sheet is now 8 rows: new symbols fill the old spare cells 62-64 and 90, the rest in row 8 (cells 91-93); instructions moved to 94-96, legend 97. Older 7-row sheets still import (`sheetRowsOf`, importer pads with blank paper); `looksLikeSheet` accepts both. fidelity test treats its fixture as a 7-row sheet. Automatic ordinals (`export/ordinals.ts`, GSUB in `export/tables.ts` `makeGsub`, `addOrdinals` in build.ts): "1st 2nd 3rd 14th" -> after a digit, st/nd/rd/th letters swap to generated superscript glyphs (`s.sups` etc., 60% scale, lifted by 0.4 x capHeight, built from the drawn lowercase; only letters actually drawn). Lookup via chain-context rules in features `calt` (default on) and `ordn`. Type Preview + SVG/PDF use the same rule (`layoutText` option `ordinals`, `PlacedGlyph.sup`). Validated with fontTools (GSUB parse + rule simulation); OTS not run.
- v1.9.7: Export screen labels read "Export OpenType .otf (Recommended)" and "Export TrueType .ttf".
- v1.9.6: Export screen row reads "Export OpenType (Recommended)".
- v1.9.5: Fix spaces showing as .notdef boxes in installed fonts: export always writes space (U+0020) and no-break space (U+00A0) as empty glyphs (default advance 0.25 em when the space glyph was never created or has width 0), even if the user never opened the space glyph. Space width is still set via the space glyph's Advance Width. Test in `export/build.test.ts`; "has ink" check ignores the synthesized space.
- v1.9.4: Type Preview: export button offers PNG / SVG / PDF (`preview/vector.ts`, real outlines, strokes via expandStroke, annotations included). Letter colour: Auto (contrast) / black / blue / green / red presets + hue-ring/SB-disc picker sheet (`preview/color-picker.ts`, recents in localStorage `myfonts.colors`), saved per font in preview state (`ink`), used in preview and all exports. `preview/color.ts` pure helpers.
- v1.9.3: Fonts toolbar button is a text "Export Template"; Import Sheet sample default has digits + punctuation, canvas widens to the whole sample inside `.pc-sample-scroll` (scrolls left-right at high Spacing).
- v1.9.2: Import Sheet Smoothing defaults to 0 (lowest); Threshold already auto (Otsu), nothing is remembered between opens.
- v1.9.1 (was released as 1.8.10 by mistake, redeployed above 1.9.0): Import fidelity check `procreate/fidelity.test.ts` (real sheet in `procreate/fixtures/sheet.png`, pngjs dev dep; `FIDELITY_OUT=<dir>` writes overlays, `NOBLUR=1`, `SMOOTH=n` for experiments): traces every cell, rasterizes the outlines, asserts mean edge offset < 0.5 px, wobble < 0.35 px, no ink > 2 px from source. Finding: tracing was already faithful to the canonical image; the lumpiness came from low-res sources upscaled to 4160 px. `blurLuma`/`blurSigmaFor` (sheet.ts) blur 0.4 source px before tracing. Higher Smoothing only hurts fidelity (edge offset grows, wobble barely falls). `TracedCell.shift` = x shift applied. Helper scripts `scripts/montage.mjs`, `scripts/crop.mjs`.
- v1.9.0: Procreate template exported at 2x (`TEMPLATE_SCALE`, 8320 x 4480 px, ~1.2 MB; was 4160 x 2240). Drawn one row of cells at a time (`drawTemplateBand`, canonical 1x coordinates under a scale transform) and encoded by `procreate/png.ts` (streaming PNG via CompressionStream) because iPad Safari canvases max out near 16.7 MP; 1x fallback without CompressionStream. New pale vertical width grid in every cell (1/10 of the em box, centre line stronger), in the legend and instructions; instructions also say hiding the template layer / transparent PNG works (lumaOf already treats transparent as paper). Importer works by proportion: `traceCell` derives the cell size from the image width (inset, corner label mask, minArea, fit tolerance scaled by k), import draws the source in row strips at 1x..2x (`workCellFor`) instead of one 4160 px canvas, `sheetWidthOf(luma)` gives the width. Includes the in-progress fidelity work (blur, fidelity.test) that was in the tree.
- v1.8.9: Font card thumbnails (`library/thumb.ts`): canvas draws the font's own A + a (exportShapes, advance widths, fitted) once drawn; only the available one if just one exists; text "Aa" placeholder otherwise. Shapes cached per project keyed by `updatedAt`; repaints on light/dark change.
- v1.8.8: Type Preview layout redesign (`preview/view.ts`, `.pv-*` in styles.css). Page is `fullBleed`: fixed-size `.pv-pane` (text scrolls inside it; stage height = max(pane, text)) + pinned `.pv-dock` with Annotate bar, text, sliders, background. Portrait: pane on top, dock below (max 52%, scrolls). Landscape (>=700 px): pane left, dock as right inspector. Sliders no longer move while dragging; `.pv-range` keeps touch-action none. Not visually checked in a browser (no playwright locally).
- v1.8.7: Procreate import fidelity. `editor/trace.ts` `traceIso` = marching squares on the grey field at sub-pixel precision (replaces the binary mask + pixel-edge staircase for sheet import; `vectorizeLoops` shared with `vectorize`). `lumaOf` uses the brightest RGB channel (blue guides stay paper, ink over the baseline no longer blanked = the missing pixels). Auto threshold clamped to 60..128 (50% edge, true stroke width), canvas upscale `imageSmoothingQuality='high'`. Before/after: `preview/import-before-after-v1.8.7.png`.
- v1.8.6: Procreate import moved into the + New Font sheet ("Import Procreate Sheet…" row opens the picker straight from the tap; after Create the Import Sheet preview opens for the new font). Removed the import entries from the Fonts toolbar menu (now just the template) and font card menus; in-font menu import stays. Guide fix: `MAX_THRESHOLD` 150 (slider, Otsu, and clamp in `traceCell`), bluish pixels (b-r>24) count as paper in `lumaOf`, top-right label box (80x46 px) of each cell is never traced.
- v1.8.5: Import Sheet: if every letter found is already drawn in the font, "Replace Drawn Glyphs" turns on automatically with an explanation (was a confusing "Nothing to Import"). Detection was fine.
- v1.8.4: Import Sheet preview reworked. Sliders: `.pc-range` (touch-action none, 44 px tall), tracing time-sliced (10 ms budget), 60 ms debounce. Threshold auto-picked by `otsuThreshold` (sheet.ts) and hidden under Advanced (+ Reset to Auto). Tap a letter -> `openDetail` sheet: unsmoothed vs current smoothing, outline points/handles/bearings. Spacing now visible: dotted bearing lines in each cell + editable sample word rendered with the traced glyphs.
- v1.8.3: Fix "Import Procreate Sheet" doing nothing on iPad: menu close animation (150 ms) and font-picker delay lost the tap gesture so iOS refused the file picker. `MenuItem.immediate` runs the action inside the tap; `startSheetImport` (procreate/import-sheet.ts) opens the picker first, then asks which font. Used by the Fonts toolbar menu and the in-font menu.
- v1.8.2: Clean rebuild from main. v1.8.0 (Procreate on library screen) had been built from a tree without the update banner and overwrote the deploy, so iPads on 1.8.0 never saw an update. Added `scripts/release.mjs` and `version-sync.test.ts`.
- v1.8.0: Procreate on the main screen: Fonts toolbar button (Export to Procreate / Import Procreate Sheet, then font picker unless only one font) + the same items in each card’s … menu (`library/view.ts`).

- v1.8.1: Procreate template: ghost letters removed (corner letter only); everything else from v1.7.0 stays.
- v1.8.0: Background update check + resume. `ui/update-banner.ts` (started in main.ts) checks `/api/version` on launch, on return to foreground, on reconnect and every 5 min; shows an iOS-style "Update Available" banner (Update button, X snoozes 30 min) on any screen. `ui/update-flow.ts` `performUpdate` (also used by Settings > Check for Updates): flushes unsaved work (`registerFlush`/`flushAll` in `ui/resume.ts`; the glyph editor registers its save), stores the open screens (`PageSpec.route`, `NavStack.routes()`) in localStorage `myfonts.resume`, then applyUpdate. On next start `libraryPage(nav, consumeResume())` re-opens grid/editor/preview/export/kerning with scroll (note expires after 10 min; preview text was already persisted; Pencil annotations and undo history are not).
- v1.7.0: Procreate template made self-explanatory (`procreate/template.ts`): line names on the first box of each row, shaded x-height band + pale cap band, ghost letter per box (lowercase sized by x-height), instructions in spare cells 62-64, legend in spare cell 90; all colours brightness >165 (import threshold max 160). Export alert explains the boxes. Sheet geometry unchanged.
- v1.6.4: Update progress: `showProgress` (ui/overlay.ts) iOS 12-tick spinner modal used while Check for Updates contacts the server and during Update Now; `applyUpdate(onStep)` reports Downloading / Installing / Restarting and throws readable errors (shown as "Update Failed").
- v1.6.3: Fix Type Preview sliders not dragging on iPad: ancestors set `touch-action: pan-y` (sheet/page scroll), so horizontal drags on `.pv-range` were taken as scroll; now `touch-action: none` on `.pv-range` (same as `.width-slider`).
- v1.6.2: Fix touch offset (taps ~1 inch low) on iPad PWA. Cause: iOS scrolls the layout viewport when the keyboard opens/rotation/resume and may not scroll back, even with overflow hidden. html/body now `position: fixed`; `ui/viewport-guard.ts` (installed first in main.ts) resets scroll to 0,0 on scroll/visualViewport/focusout/orientation/resize/pageshow/touchend unless a text field is focused.
- v1.6.1: Fix version string (v1.6.0 bundle was built with package.json 1.5.0, so Settings still showed 1.5.0 after updating). Always bump app/package.json BEFORE building.
- v1.6.0: Procreate template sheet + sheet import with auto-trace.
- v1.5.0: Drawing quality. `editor/stabilize.ts`: live One-Euro stabiliser (StreamLine-like; screen-px, speed-adaptive, strength = Smoothing slider `doc.rounding`, now on Brush too; 0 = raw) + pressure/tilt EMA, `finish()` tail catch-up, `fixStartPressure`. `StrokeInput` in tools.ts feeds Brush and Monoline so the live preview IS the kept path (no jump on lift; final pass count reduced). Predicted events (`getPredictedEvents`, Safari 18.2+) extend the preview only. `brushWidth`: linear 30%..170%, pressure 0.5 (mouse/finger) = slider thickness; tilt only widens below 40 deg altitude. Monoline preview drawn as smooth quadratic curve.
- v1.4.0: Per-device sync. Each install has a random device ID + editable name (Settings > Sync > Device Name); server keeps `data/devices/<id>/` with its own PIN hash and backups, so devices have separate PINs and can't see each other's fonts. Existing shared store migrates (moved) to the first device that syncs with the old PIN. Server restart required; old apps get 426 until updated (Check for Updates still works).
- v1.3.1: Layer list padding so the active outline is not clipped; toolbar tool-settings/move/edit/delete buttons share one group (no stray divider), disabled tool buttons at 0.4 opacity.
- v1.3.0: Rotate knob (Select tool) on a stem above the selected shapes, the whole layer (Move Layer mode) or an unlocked reference image; drag rotates about the centre, snaps to 15° within 4°, shows degrees. `rotatePt`/`rotateNodeFrom` in editor/types.ts; drag keeps originals so it never drifts. `ReferenceLayer.rotation?` (radians, about centre; render.ts, corner scale, hit test and trace-sheet honour it). Thickness per tool: localStorage `myfonts.width.<brush|monoline|eraser>` (legacy `myfonts.brushWidth` seeds all three); Select's slider is only enabled while strokes are selected.
- v1.2.0: Pen/Bezier tool removed (old glyph data unaffected; stored tool 'pen' falls back to Brush; Curve slider/`doc.curve`/`myfonts.penCurve` gone). Monoline QuickShape: hold ~450 ms still (6 px slop) at stroke end -> snaps to line / arc (single cubic, parabola fit) / smoothed path; while holding, slide across the chord to bend (arc follows pointer 1:1, <3% of chord snaps flat) or, for loops/S-curves, slide up/down to change smoothing; lift commits.
- v1.1.5: Tool settings popover (sliders button in the toolbar): Thickness always, Curve for Pen, new Smoothing for Monoline (`doc.rounding`, 0-200%, persisted `myfonts.monolineRounding`; scales smoothing passes + fit tolerance in `monolineStroke`).
- v1.1.4: Select tool "Move Layer" toggle (`doc.moveLayer`): drag anywhere moves the whole active drawing or reference layer.
- v1.1.3: Pen "Curve" slider (0-200%, `doc.curve`, persisted `myfonts.penCurve`) scales dragged handle length; replaces the width slider while Pen is active.
- v1.1.2: double-tap/page zoom off (viewport, touch-action: manipulation, gesture* blocked in main.ts).
- v1.1.1: Backup row removed from Export page (Settings only).
- v1.1.0: iPad feedback — image = movable reference (trace optional), eraser, multi-select/move fix, width slider (squared scale, edits selected strokes only, bar never resizes), share sheet no longer sends title (iOS added a .txt).

## Deliverables (status)
1. [x] Scaffold, CLAUDE.md, Git, first push (v0.1.0)
2. [x] Icon generation and manifest (v0.2.0)
3. [x] App shell, Apple navigation, appearance setting, project library (v0.3.0)
4. [x] Glyph grid and all four drawing tools with Pencil support (v0.4.0)
5. [x] Layers and reference import (images, PDF) (v0.5.0)
6. [x] Typing preview and screenshot (v0.6.0)
7. [x] Export TTF/OTF with metadata and kerning, backup JSON (v0.7.0)
8. [x] Local storage, Export Backup, sync PIN flow (v0.8.0; server endpoints are deliverable 9)
9. [x] Node server, start-server.bat, update checking (v0.9.0)
10. [x] Tests, README, final push (v1.0.0)
