# The Attic — interactive 3D portfolio

A single-page, unlit 3D attic built with **Vite + TypeScript + Three.js**. The room is a baked Blender export (`home.glb`); the interface, camera choreography, CRT terminal, painting, wall paint, radio and menus are all runtime systems on top of it.

There is no UI framework. Overlays are semantic HTML/CSS; the scene is WebGL; all controls are in `src/config/`.

```bash
npm install
npm run dev
# open the printed local URL
# add ?debug for the tuning panel: http://localhost:5173/?debug
```

Recommended runtime: **Node 20.19+ or 22.12+** (Vite 7 requirement). The checked-in lockfile was produced with npm 12. If your shell sets `NODE_ENV=production`, install with `npm install --include=dev`; Vite and TypeScript are dev dependencies.

| Command | Purpose |
| --- | --- |
| `npm run dev` | Vite dev server with HMR |
| `npm run build` | `tsc --noEmit`, production build, writes `dist/404.html` and `.nojekyll` |
| `npm run preview` | Serve the production build locally |
| `npm run typecheck` | Strict TypeScript check |
| `npm run assets` | Rebuild the web GLB from the source Blender export (`SOURCE_GLB=...`) |
| `npm run placeholders` | Recreate the placeholder painting/audio (Python + Pillow) |

---

## Stack

- **Vite 7**, **TypeScript strict**, **three r180**
- **GSAP** for camera/menu/reveal tweens
- **lil-gui**, dynamically imported only when `?debug` is present
- **EffectComposer** with custom `ShaderPass`es (grade + warp) and `OutputPass`
- **Web Audio** (`AudioManager`), no Howler
- Plain DOM/CSS overlays, focus traps, live regions, a real `<nav>`

The scene uses **no lights**. Every baked mesh is converted to `MeshBasicMaterial` sharing the GLB base-colour map. `src/core/sceneLights.ts` documents that intent.

### Boot / loading

The loading overlay tracks GLB byte progress (falling back to loaded bytes when `Content-Length` is unavailable), waits for the brush font and painting, enforces a minimum display time, and fades out. If the model fails, it shows the error and leaves the overlay up. The WebGL context, audio context, and CRT feed start only after their prerequisites are ready.

---

## Project map

```
public/
  models/home.glb          optimized browser asset (2.2 MB)
  fonts/                   Rubik Wet Paint (placeholder brush font) + OFL
  images/painting.jpg      generated placeholder painting
  audio/                   generated placeholder cue files
  draco/                   Draco decoder fallback for future exports
src/
  app.ts                   boot, wiring, resize, bfcache, disposal
  main.ts                  entry + global CSS
  config/                  every tunable (see below)
  core/
    renderer.ts            WebGLRenderer + EffectComposer + grade/warp passes
    loop.ts                RAF loop, hidden-tab pause
    loader.ts              GLTFLoader + DRACOLoader + MeshoptDecoder
    resize.ts              ResizeObserver, client-size resize (transform-safe)
    scene.ts               unlit conversion, NAV groups, cameras, warnings
    focusTrap.ts           reusable focus trap
    loadingScreen.ts       progress overlay
    urls.ts                BASE_URL-aware public paths
  systems/
    CameraRig.ts           idle drift, parallax, hover, aspect-aware focus fit
    Interaction.ts         pointer/touch/keyboard raycasting + proxies
    HoverTint.ts           procedural grungy glow in the material
    WallText.ts            painted wall label, brush wipe, cross-swap
    PaintingScreen.ts      photo fit/UV transform on the canvas mesh
    CrtScreen.ts           live GitHub terminal + CRT shader
    GithubFeed.ts          REST API, sessionStorage TTL, offline fallback
    Transitions.ts         camera → audio → shader → navigation sequencer
    RadioModal.ts          analog radio contact form + tuning ritual
    NotebookOverlay.ts     résumé stub + documented extension point
    Menu.ts                section menu, focus trap, scene shrink
    AudioManager.ts        named slots, loops, ticks, mute/volume
    Hud.ts                 back/GitHub/retry/cancel/hint/toast chrome
    DebugGui.ts            lazy `?debug` controls
  shaders/                 grade, warp, hover-tint GLSL
  styles/                  base, layout, menu, overlays
scripts/
  optimize-assets.mjs      Blender GLB → WebP + Meshopt web asset
  make-placeholders.py     generated painting + audio
  postbuild.mjs            copies 404.html + .nojekyll
```

---

## Scene object contract

The app matches by exact node name and then by a normalised name, because glTF exporters may replace dots/spaces with underscores.

### Cameras

Expected by the contract:

| Contract name | In the supplied `.blend` | Behaviour |
| --- | --- | --- |
| `CAM_home` | `CAM_home` | resting view |
| `CAM_focus_picture` | `CAM_focus_picture` | focus direction/FOV for painting |
| `CAM_focus_computer` | **`CAM_focus_display`** | laptop display; alias declared in config |
| `CAM_focus_clock` | `CAM_focus_clock` | clock focus |
| `CAM_focus_radio` | `CAM_focus_radio` | radio zoom (extra, not in the contract list) |
| `CAM_focus_notebook` | **`CAM_focus_page`** | notebook; alias declared in config |

**The supplied `home.glb` contains no cameras at all.** Fallback poses were extracted from `/home/nlohani/blender/Website0.9.blend`, converted to glTF Y-up, and stored in `src/config/camera.config.ts`. Console warnings list every missing camera at startup. If you re-export the GLB with cameras, the GLB cameras win automatically; aliases cover the `.blend` names.

`CAM_focus_computer` and `CAM_focus_notebook` are the only contract names not present in the `.blend`; the aliases handle both directions.

Blender `mathutils` quaternions print as `(w,x,y,z)`. The config values are reordered to glTF/three `(x,y,z,w)`.

### Interactive groups

Exact names:

- `NAV_picture` — contains `fancy_picture_frame_01_canvas`
- `NAV_laptop` — contains `classic_laptop_display`
- `NAV_clock` — contains `mantel_clock_01_glass`
- `NAV_radio`
- `NAV_notebook`

Interaction is raycast against **all scene meshes**; the first hit must resolve up to a `NAV_` ancestor, otherwise the table/wall occludes it. This prevents clicking through the table.

Non-interactive: `ENV_lamp` (an empty whose child is `desk_lamp_arm_01`), `ENV_floor`, `ENV_table`, `WALL_TEXT` (the brick wall plane, not the painted label).

`LABEL_anchor` is hidden after reading its world position, normal, up and extents. `WALL_TEXT` is the wall. The actual painted label is a runtime plane at the anchor.

`vintage_radio_transceiver_cable_curve` exists as an empty and is hidden/ignored.

The special display/canvas UVs are preserved as edge-to-edge 0–1. The asset pipeline explicitly keeps `TEXCOORD_0` (`prune({ keepAttributes: true })`) because the laptop display's original material had no texture and an aggressive prune would drop its UVs. The display plane was also recessed inside the baked glass box; `crt.config.ts → display.forwardOffset` floats it ~22 mm forward at runtime.

### Materials

- Base colour maps are converted to `MeshBasicMaterial` with `map.colorSpace = SRGBColorSpace` and `flipY = false` (glTF convention).
- No lights are added.
- Glass is replaced by a simple transparent `MeshBasicMaterial`: tint/opacity in `scene.config.ts`.
- `renderer.toneMapping`, `exposure`, and the brightness/contrast/saturation grade are config-driven. The grade runs in linear light before `OutputPass`.
- Pixel ratio is clamped (default 2), antialiasing is on, the composer uses a 4× MSAA half-float target.
- The wall label is a transparent, depth-tested plane so the table and props occlude it like real paint.

---

## Configuration

Everything tweakable lives in `src/config/`. The objects are intentionally mutable so `?debug` can edit them live.

### `scene.config.ts`

Model path, background, WebGL renderer flags, pixel-ratio clamp, tone-mapping mode, exposure, brightness/contrast/saturation grade, texture flip/anisotropy, glass tint/opacity, non-interactive names, warp tuning.

### `camera.config.ts`

- `homeFallback` / `focusFallbacks` — glTF-space poses extracted from Blender.
- `cameraAliases` — contract name → `.blend` name.
- `home.fitToNav` — backs the resting camera up on narrow aspect ratios so all NAV objects stay reachable (the original composition was framed for 16:9).
- `drift` — amplitude, speed, parallax, damping.
- `hover` — pan strength, zoom strength, duration, easing, reduced-motion scale.
- `focus` — fit margin, min/max distance, duration, easing, return duration.
- `reducedMotion` — disable drift, shorten durations.

The focus fit uses the focus camera as a **direction and up vector**, takes the object (or special focus mesh) bounding box, and solves a distance that fits all eight box corners for the current aspect ratio. FOV comes from the focus camera (50 mm ≈ 22.895° vertical). The resting view is never a fixed 16:9 crop.

### `pages.config.ts`

One object per page:

```ts
{
  id, objectName, label, descriptor,
  action: { type: 'external' | 'crt' | 'radio' | 'notebook', url?, target? },
  focusCamera, focusObjectName?, focusMargin?,
  transition: { type: 'warp'|'clock'|'crt'|'none', durationMs, holdMs, warpMode?, fadeColor?, cancelable? },
  audio: { hover?, click?, transition?: AudioSlotName[] },
  params: { ... }
}
```

Current pages: LinkedIn/picture, GitHub/laptop, Schedule/clock, Contact/radio, Resume/notebook. Navigation defaults to the **same tab**; the URL can be marked `new-tab`.

The external URLs are deliberately placeholders; see the checklist below.

### `text.config.ts`

Brush font family/file/weight, box-height vs fixed fit, canvas resolution, height/width fill, uppercase, letter spacing, colour, roughness/speckle, wipe direction/softness, reveal/fade/cross-swap durations, depth flags, render order, plane offset, fallback placement if `LABEL_anchor` is missing.

The default `widthFill` is deliberately restrained: the wall label is centred on `LABEL_anchor`, and the painting frame in front of it occludes the first letters. That is the requested depth-tested “real paint” behaviour. Increase `widthFill` for a bigger word; move `LABEL_anchor` in Blender if you want a clear run.

### `hover.config.ts`

Yellow-green tint, strength, 3D noise scale, grime layer, emissive boost, fade-in/out, and whether screen materials are skipped. The tint is injected with `onBeforeCompile` into every `MeshBasicMaterial`; the painting shader uses the same uniforms.

### `crt.config.ts`

GitHub display dimensions, CRT forward offset, flip flags for the display, shader parameters (scanlines, barrel, RGB mask, bloom, glow colour, vignette, flicker, noise, warmth, contrast, saturation), GitHub API/cache details, and terminal colours.

### `radio.config.ts`

`staticDurationMs` (2.5 s default; runtime clamps to 2–3 s), `tuningMode: 'auto' | 'dial'`, tuning range/target/tolerance/drag sensitivity, theme, endpoint mode and credentials, validation limits, static/chime volumes/fades, status copy.

### `audio.config.ts`

Six named slots with file/volume/loop, master volume, mute/volume persistence keys, preload-on-gesture, UI debounce/cooldown. Missing files resolve to `null` and the site continues silently.

### `ui.config.ts`

Site title/description/brand/tagline, menu pixel width and shrink animation, loading timings, touch preview behaviour, keyboard proxies, HUD copy, reduced-motion policy, debug query flag.

---

## Adding a new page

1. **Blender**: create an empty named `NAV_<id>` with the clickable child meshes. Optionally create `CAM_focus_<id>` (perspective, any sensible orientation/FOV). Export the scene to `public/models/home.glb`.
2. **Fallback camera (optional)**: add `CAM_focus_<id>` to `cameraConfig.focusFallbacks` if the GLB may ship without cameras. You can copy a nearby pose and let the fit distance solve the framing.
3. **Config**: add one entry to `pagesConfig`:
   - `objectName: 'NAV_<id>'`
   - `label` — this automatically feeds the wall paint and menu
   - `action.type: 'external'` for a normal link (URL + same-tab/new-tab), or one of the special actions
   - `focusCamera: 'CAM_focus_<id>'`
   - `focusObjectName` if a smaller child mesh should drive the fit
   - `transition` + `audio` + `params`
4. **Camera alias** if your Blender camera is named differently (`cameraConfig.cameraAliases`).
5. **Action code**: for `external`, nothing else is needed. For a new special action (e.g. an iframe), extend `PageActionType` and the switch in `Transitions.activate()`, then add an overlay system.
6. **Audio** (optional): drop a file and add a slot in `audio.config.ts`, then reference it from the page cues.

The menu, wall text, keyboard proxy, touch behaviour and focus fit all derive from the same config entry. The only Blender-side exception is the single shared `LABEL_anchor`; it stays one spot for every page.

---

## Asset pipeline (important)

The supplied source is **127.6 MB** (122.7 MB of 2K PBR maps). It is not shippable. `scripts/optimize-assets.mjs` produces `public/models/home.glb` at **~2.2 MB**:

- removes normal/roughness/ORM/clearcoat/specular textures (lighting is baked),
- keeps only base-colour maps,
- re-encodes them as 1024 px WebP (quality 82),
- preserves UVs (`prune({ keepAttributes: true })`),
- drops normals/tangents/colour attributes (unlit pipeline),
- welds, dedups, prunes, and applies **Meshopt** compression.

```bash
SOURCE_GLB=/home/nlohani/blender/home.glb TEXTURE_SIZE=1024 npm run assets
```

`TEXTURE_QUALITY` is also configurable. The asset uses **Meshopt**; `DRACOLoader` + decoder files are wired too, so a Draco export also loads. The loader registers both in `src/core/loader.ts`.

**KTX2 is optional and not enabled.** To switch:
1. Encode base-colour maps to KTX2/Basis with `@gltf-transform/cli` (or `gltf-transform etc1s` with `toktx`).
2. Add `KTX2Loader` with the transcoder from `three/examples/jsm/libs/basis/` in `loader.ts`.
3. Add `meshopt`/KTX2 to the optimizer or your build step.
WebP is used instead because it has near-universal support, is easy to regenerate, and keeps this scene comfortably under the ~10 MB budget.

The generated deliverable `dist/` is ~4.6 MB including the optional Draco decoder and 404 copy. Initial page load fetches the model, fonts, painting, CSS, and JS chunks (~3.6 MB) but not the Draco decoder.

---

## Replacing the painting

Replace `public/images/painting.jpg` (or change `picture.params.imagePath`). The actual canvas mesh is `fancy_picture_frame_01_canvas`, 0.364 × 0.27 m (aspect 1.348). Its UVs are mirrored relative to the wall, so the defaults in `pages.config.ts` are `flipX: true`, `flipY: true`. Toggle them in `?debug` if your image appears mirrored/upside down.

Fitting is done with a UV rectangle (`repeat`/`offset` equivalents) plus a matte outside the rect:

- `fitMode: 'cover'` (default) crops to fill,
- `fitMode: 'contain'` letterboxes with `matteColor`,
- `zoom` and `offset` are configurable,
- `flipX`, `flipY`, `rotate90` are per-canvas flags.

The canvas uses a ShaderMaterial, so the same hover tint can affect the photo frame. No texture is stretched; the UV rectangle is recalculated from the image aspect.

The included painting is a generated placeholder (sunset, hills, brush strokes). Replace it with your photo.

---

## GitHub terminal

`src/systems/GithubFeed.ts` calls the unauthenticated public REST API for **`Dospoint0`**:

- `/users/Dospoint0`
- `/users/Dospoint0/repos?sort=pushed&per_page=4`
- `/users/Dospoint0/events/public?per_page=4`

The response is cached in `sessionStorage` under `attic:github:Dospoint0` for **10 minutes** (`crt.config.ts → github.cacheTtlMs`). Three requests per refresh; unauthenticated GitHub allows 60 requests/hour/IP. A `403` rate-limit response is surfaced as the CRT’s **NO SIGNAL** state with a **Retry GitHub feed** button while the laptop is focused. If a previous cache exists it is shown as `STALE CACHE`; when events are empty, the most recent repo pushes become the activity list.

The terminal page is drawn at 1024 × 832 into a `CanvasTexture` on `classic_laptop_display`, then rendered through a custom CRT shader (scanlines, barrel, RGB mask, bloom, vignette, flicker, noise, warm-up scanline, phosphor glow, programmable power). At rest the screen is dim; clicking the laptop powers it up, plays `crt_on`, and the camera fits the display. While zoomed, the HUD exposes **Open github.com/Dospoint0** and **Back to the room**; pressing `L` also opens the profile.

To change the account, edit `crtConfig.github.username` and the page URL in `pages.config.ts`.

---

## Audio

Slots live in `audio.config.ts` and map to files in `public/audio/`:

| Slot | Purpose |
| --- | --- |
| `crt_on` | laptop CRT warm-up |
| `static` | radio static loop |
| `tick` | clock transition ticks |
| `ui_hover` | object/UI hover |
| `ui_click` | activation |
| `tuned_chime` | radio frequency found |

Drop in `.wav`, `.ogg`, or `.mp3` and keep the configured filenames. Missing files fail silently. The WebAudio context is created on the first gesture. The header mute button is always visible; the master volume slider is in the menu; both persist in `localStorage`. Static fades out and stops when the radio finds its frequency; all loops/one-shots stop on radio close and bfcache reset. The clock tick interval ramps from `tickStartIntervalMs` to `tickEndIntervalMs` over the whole transition (clock page params).

The included six files are **generated placeholder cues**, not final sound design—replace them.

---

## Contact form endpoint

`radio.config.ts` has a Formspree-style placeholder:

```ts
endpoint: 'https://formspree.io/f/REPLACE_WITH_YOUR_FORM_ID',
endpointMode: 'formspree',
```

- **Formspree**: keep the endpoint; the form POSTs JSON with `Accept: application/json`. Create a form at Formspree and paste the endpoint.
- **EmailJS**: set `endpointMode: 'emailjs'` and fill `emailjs.serviceId`, `templateId`, `publicKey`. The form posts to `https://api.emailjs.com/api/v1/email/send`.
- **Custom**: set `endpointMode: 'custom'` and `endpoint` to your JSON endpoint. It must allow CORS.

While the endpoint still contains `REPLACE_WITH_` (or the EmailJS IDs do), and `demoWhenPlaceholder` is true, the form simulates success after a short delay and tells you it is in demo mode. Replace the endpoint to send real mail.

The form validates name/email/message, uses a hidden `_gotcha` honeypot, traps focus, closes on Esc, stops all audio, restores focus, and has success/error states. It is unlocked only after the radio frequency is found.

---

## Resume extension point

`NotebookOverlay` is a working stub. The `notebook` page opens a paper overlay after the camera fits `binder_notebook`.

To add the real resume:

1. Keep the same `open()/close()` API in `src/systems/NotebookOverlay.ts`.
2. Either:
   - mount a **CSS3DRenderer** plane over the notebook mesh and use `notebookOverlay.surface` as the scroll container, or
   - draw a tall resume into a `CanvasTexture` on a plane above the notebook and feed wheel/touch scroll into it.
3. Replace `renderStub()` with `renderResume()`. The dialog, focus trap, Esc handling and camera return stay unchanged.
4. If a scrollable in-scene plane is added, keep the DOM overlay as the accessible fallback.

The page config has `params.note` for the stub copy; the `#resume-surface` element is the hand-off point.

---

## Accessibility & input

- Semantic `<nav>`, real links/buttons, `aria-expanded`, `aria-controls`, `aria-modal`, live regions, visible `:focus-visible` styles.
- Menu focus trap; Esc closes; focus returns to the menu button. The panel is `hidden`/`inert` when closed.
- Radio dialog focus trap; initial focus on Close; focus moves to the first field when the frequency is found; Esc closes; focus returns.
- Keyboard proxies for every NAV object: Tab reaches them, focus shows the wall paint + tint + a visible keyboard chip/ring, Enter/Space activates. The proxies are visually hidden but screen-reader labelled.
- Touch: first tap previews (hover effects + wall paint + slight zoom + hint), second tap on the same object opens; tapping elsewhere clears. Config toggle in `ui.config.ts`.
- `prefers-reduced-motion`: drift/parallax off, menu/transitions shortened, wall reveal shortened; CSS animations shortened.
- Responsive: focus fit solves for the current aspect; home framing backs up on narrow screens; HUD/menu/radio stack on phones; safe-area insets.
- Browser back/bfcache: `pageshow` (persisted) resets CAM_home, disables warp, closes overlays, stops audio. `pagehide` stops audio.
- Visible hidden SEO link list (`#seo-links`), static title/meta description, no-script link fallback. The app has no router, so a static 404 shell is sufficient.

---

## Debugging and tuning

Open `?debug`:

- Tone mapping, exposure, grade, background, pixel ratio
- Idle drift, parallax, hover pan/zoom/duration/easing, focus margin/duration, camera preview buttons
- Hover tint colour/strength/noise/grime/fades
- Wall text fit, fills, colour, roughness, speckle, wipe
- CRT shader params, display flip flags, power, feed reload
- Painting fit/zoom/offset/flip flags

The panel mutates the config objects live. Copy the values back into the config files for a permanent change. The panel is a separate lazy `DebugGui` chunk; lil-gui is never loaded without `?debug`.

Tone/grade starting points are deliberately neutral. Use your reference screenshots in `?debug` to match exposure, contrast, saturation, and the washed-out baked look. The renderer exposes `toneMapping`, `toneMappingExposure`, and the grade pass.

---

## Deployment to GitHub Pages

The app is a single scene; it has no client-side router. Unknown paths should boot the same shell.

1. Build with the right base path:
   - **Project page** (`https://user.github.io/repo/`):
     ```bash
     VITE_BASE=/repo/ npm run build
     ```
   - **User/org page** or custom domain at root:
     ```bash
     npm run build
     ```
   The base is read in `vite.config.ts`; asset URLs use `import.meta.env.BASE_URL`.
2. Publish the contents of `dist/` (not the repo root). The build writes:
   - `dist/404.html` — a copy of the shell, so a deep/unknown URL still opens the attic;
   - `dist/.nojekyll` — prevents Jekyll from touching Vite assets.
3. GitHub Actions example:
   ```yaml
   name: deploy
   on:
     push:
       branches: [main]
   permissions:
     contents: read
     pages: write
     id-token: write
   jobs:
     build:
       runs-on: ubuntu-latest
       steps:
         - uses: actions/checkout@v4
         - uses: actions/setup-node@v4
           with:
             node-version: 22
             cache: npm
         - run: npm ci
         - run: VITE_BASE=/${{ github.event.repository.name }}/ npm run build
         - uses: actions/upload-pages-artifact@v3
           with:
             path: dist
     deploy:
       needs: build
       runs-on: ubuntu-latest
       environment:
         name: github-pages
       steps:
         - uses: actions/deploy-pages@v4
   ```
4. If you deploy to a `gh-pages` branch manually, copy `dist/` contents to the branch root; keep the `VITE_BASE` value matching the URL.
5. The 404 shell uses absolute asset URLs, which is why an absolute `VITE_BASE` is recommended for project pages. A relative base (`./`) works only at the root and is not recommended for deep 404s.
6. No server-side endpoints are needed; the contact form is a client-side POST to your Formspree/EmailJS/custom endpoint. GitHub REST is called directly with CORS (public endpoint).

---

## Contract mismatches found in the supplied `.glb`

These are printed as console warnings at startup and repeated here:

1. **No cameras in `home.glb`** — `cameras: 0`. Missing: `CAM_home`, `CAM_focus_picture`, `CAM_focus_computer`, `CAM_focus_clock`, `CAM_focus_radio`, `CAM_focus_notebook`. The app uses fallback poses extracted from `Website0.9.blend`; if a future export includes cameras, they are used automatically.
2. **Actual Blender camera names** — `CAM_focus_display` (contract: `CAM_focus_computer`) and `CAM_focus_page` (contract: `CAM_focus_notebook`). Aliases are in `camera.config.ts`; `CAM_focus_radio` is an extra real camera used for the radio.
3. **All other contract names exist**: the five `NAV_` groups, `ENV_lamp`, `ENV_floor`, `ENV_table`, `WALL_TEXT`, `LABEL_anchor`, `fancy_picture_frame_01_canvas`, `classic_laptop_display`, `mantel_clock_01_glass`. `vintage_radio_transceiver_cable_curve` exists as an empty node in the source and is ignored (the optimizer prunes it).
4. **Source size** — the supplied GLB is 127.6 MB, not shippable. It has been optimized to ~2.2 MB (WebP + Meshopt) as described above. This is a build-time change, not a runtime one.
5. **Display depth** — `classic_laptop_display` sits inside the baked `classic_laptop_screen` glass box. The runtime screen is floated 22 mm forward (`crt.config.ts → display.forwardOffset`); otherwise the CRT is occluded.
6. **UVs** — the canvas UVs are mirrored; defaults are `flipX: true, flipY: true` in the picture page. The optimizer explicitly keeps UV attributes, including the display plane whose original material had no texture.
7. **Wall text occlusion** — the single `LABEL_anchor` is centred behind the painting frame. The wall paint is depth-tested as requested, so the picture frame (and table) occlude the first letters. Adjust `widthFill` or move the anchor if you want a clear run.
8. **Baked mapping** — the source materials are PBR/clearcoat; the runtime converts to unlit basic materials, so normal/roughness/clearcoat maps are intentionally discarded.

---

## Placeholders checklist

Replace these before publishing:

- [ ] **LinkedIn URL** — `pages.config.ts` (`https://www.linkedin.com/in/REPLACE_WITH_YOUR_HANDLE/`), plus the `<noscript>` link in `index.html`.
- [ ] **Scheduler URL** — `pages.config.ts` (`https://REPLACE_WITH_YOUR_USERNAME.github.io/REPLACE_WITH_SCHEDULER_REPO/`), plus `<noscript>`.
- [ ] **Contact email** — `<noscript>` `mailto:REPLACE_WITH_YOUR_EMAIL`.
- [ ] **Formspree endpoint** — `radio.config.ts` (`REPLACE_WITH_YOUR_FORM_ID`). Or fill EmailJS IDs and set `endpointMode: 'emailjs'`.
- [ ] **Painting photo** — `public/images/painting.jpg` (and `picture.params.imagePath` if renamed).
- [ ] **Brush font** — `public/fonts/RubikWetPaint-Regular.woff2` (Google Fonts placeholder); keep the OFL or supply your own brush font and update `text.config.ts`.
- [ ] **Audio cues** — the six `.wav` files in `public/audio/` are synthesized placeholders; replace them and tune volumes.
- [ ] **Camera fallbacks** — the `.glb` has no cameras; poses in `camera.config.ts` are extracted from the `.blend`. Re-export cameras or adjust the fallbacks.
- [ ] **Résumé** — `NotebookOverlay` is a stub; add the real scrollable resume plane.
- [ ] **Base path** — set `VITE_BASE=/your-repo/` for GitHub project pages.
- [ ] **`ui.config.ts` site copy** — title/description/brand/tagline if they should differ.
- [ ] **Meta/OG tags** — `index.html` has static title/description; the runtime updates the title/meta description from `ui.config.ts`, but OG tags are static.
- [ ] **Reference screenshots** — supplied separately; use `?debug` to tune tone mapping/exposure/grade.

The GitHub username `Dospoint0` is **not** a placeholder; change it in `crt.config.ts` + `pages.config.ts` if needed.

---

## Performance notes

- 30 meshes, five NAV groups, 2.2 MB model, 11 WebP maps (1024 px), Meshopt geometry.
- One RAF loop; camera/hover/CRT updates are allocation-light; pointers are raycast once per frame at most; textures update only when data changes.
- The render loop pauses when the tab is hidden; disposal covers renderer, composer, textures, geometries, materials, audio, blob decoders, listeners, and DOM overlays.
- Pixel ratio is clamped (default 2); the composer uses a 4× MSAA half-float target. Lower `renderer.pixelRatio`/MSAA on weak mobile GPUs if needed.
- Initial payload is under the ~10 MB budget; the Draco decoder is only fetched if a future asset uses Draco.
- The app runs unlit; no shadows, no lights, no per-frame material recompiles. The hover tint is compiled once via a shared program cache key.

---

## Credits / licences

- Three.js — MIT.
- GSAP — GreenSock standard licence.
- lil-gui — MIT.
- Rubik Wet Paint — SIL Open Font License; see `public/fonts/OFL.txt`. Placeholder for the supplied brush font.
- Blender scene, baked lighting, camera poses — supplied by the project owner.
- Placeholder painting, synthesized audio, and placeholder CRT content are generated for this build; replace them with final assets.

The GitHub data shown by the terminal belongs to the configured public account and is fetched at runtime; no personal data is bundled.
