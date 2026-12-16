# The Bunker

A Vite, TypeScript and Three.js portfolio. The default room projects two Cycles renders from the shared authored camera origin. The optimized GLB supplies depth, picking, and the geometry for moving or editable content; it does not render the static room color.

## Deploy to GitHub Pages

The production site is static. GitHub Pages can serve it without Fly.io or Nginx; the contact form still needs its external provider. See [GitHub Pages setup](GITHUB_PAGES.md) for the first deploy, local `/attic/` verification, and contact-form origin settings.

## Run locally

Use Node 22.12+ or 20.19+ and a browser with WebGL 2.

```sh
npm ci
npm run dev -- --host 127.0.0.1
npm run typecheck
npm run build
```

Set `VITE_BASE` to the hosting subdirectory for a subdirectory build. `npm run build` writes `dist/`; run `npm run preview -- --host 127.0.0.1` to inspect it. Dev mode also supports `/?debug` to expose `window.__projectionRoom` (tier, draw calls, triangles, textures, estimated background residency, and CPU submission time for its most recent draw). An ordinary production build excludes diagnostics and the legacy renderer.

### Fixed-origin projection diagnostics

Open `/?projection` on the dev server. It starts at `CAM_viewport`, the exact master framing, and fixes the texture tier to 2K for reproducible comparisons. To run browser regressions against a static build, build with `VITE_PROJECTION_DIAGNOSTICS=1`; rebuild without it for deployment.

- **Camera:** select any authored view; select another during travel to interrupt it. Clicking the clock, calendar, clipboard, or envelopes in the scene uses the same camera controls. Calendar and clipboard/dossier share `CAM_calendar_dossier`; the terminal, radio, and lamps only report hits in this preview.
- **Pointer look:** enable to try small mouse-driven yaw/pitch at rest. It uses only spare master-image coverage, so `CAM_viewport` has no pointer travel. The preview fits a 16:9 frame on any viewport; the UV readout uses bottom-up Y. Reduced-motion preference disables pointer look and uses direct camera and lighting changes.
- **Switch to night/day** starts a reversible fade. **Day mix** scrubs the same lighting value from 0 (night) to 1 (day).
- **Room sweep / wall:** select `CAM_viewport`, pick this probe, and toggle **Static depth**. With depth on, the teal strip sits in front of the wall but behind desk props; the magenta strip is hidden behind the wall.
- **Clock glass / rim:** select `CAM_clock` and choose this probe. With depth on, the opaque rim clips the cyan strip but the glass does not. Turn off **Landmark wireframe** when judging depth; it deliberately draws through geometry for alignment checks.

The preview loads both approved 2K WebPs, the optimized GLB, and `camera.json` from `public/projection/`. It blends the two sRGB-tagged images in linear light at the same reprojected UV, then converts to sRGB without reapplying AgX. Camera motion slerps orientation and interpolates focal length from the last displayed pose. The shared optical origin never moves; every frame checks its frustum corners against the master and adds zoom only if needed. At rest pointer yaw/pitch is bounded instead of changing the lens.

Static depth proxies reuse the original geometry without changing the GLB materials or transforms. Receivers write slightly biased depth so their coplanar ink can render. The clock face and rim write depth; the glass, shadow helpers, mixed-opacity lamp parts, and moving hands are not static depth proxies.

#### Clock and calendar inspection

1. Keep **Clock & calendar** and **Static depth** on. Turn off **Landmark wireframe** and set **Probe → Off**.
2. Open **Clock & calendar test controls**. Choose `CAM_clock`; try **12:00**, **03:00**, **06:00**, **09:00**, and **10:08:37**, or enter a manual time. At 12:00 the hands correctly overlap. **Live time** returns to the browser's local system clock, with one mechanical second step at a time.
3. Choose `CAM_calendar_dossier`. Set **Test date** to Feb 29, 2024 for leap day, Mar 1, 2024 for a single-digit day, Sep 28, 2024 for a long month, or Dec 31, 2024 and Jan 1, 2025 for the year boundary. **Today** clears the override. The calendar uses the browser's local civil date and English labels, matching the scene's lettering.
4. Use **Switch to night/day** or **Day mix** on both views. Uncheck **Clock & calendar** for a bake-only comparison.

The clock uses the original hand geometry and pivots. In each pivot's exported XY hand plane the axis is local `+Z`; the clockwise sweep subtracts from the geometry-derived zero alignment. The hour, minute, and second base-to-12 corrections are approximately `+118.448°`, `−171.522°`, and `−161.942°`. Opaque hand faces use unlit variants of the original albedos; invisible helper meshes keep their authored alpha. Glass reflections remain baked into the face and are not composited over the hands. The preview reads the current time on resume rather than replaying missed ticks.

Calendar ink uses cached canvas masks on `uv1` (`TEXCOORD_1` / `TextUV`; U right and V down on visible faces). It samples the shared lighting blend, preserving plate grain and shading. All three receivers are blank in the backgrounds; the old “14” is on an occluded card. The CRT uses its own normalized `uv1` atlas island and preserves the blank baked glass. The radio replaces only obsolete glyphs inside the LCD, keeping its baked light spill. The dossier replaces the old financial memo in the paper interior using samples from the paper margins, adds a worn red **CLASSIFIED** rubber stamp, and then draws the current first résumé page. The readable folder dialog uses **Résumé** and **About me** tabs across the top, with arrow-key support. The wall contains no baked lettering; the hover stencil is drawn at runtime and is centred a third of the way down the home view. Future floating graphics can use the same depth-tested content pass.

The embedded portfolio is an ordinary HTML iframe laid out in 2D over the projected CRT rectangle, not a WebGL texture. Cross-origin HTML cannot be sampled by WebGL, and a transformed iframe layer proved unreliable in software compositors. Its internal page therefore renders at the screen's on-screen size, stays interactive, and opens externally if the destination refuses framing. A pointer-transparent CRT glass layer (`.crt-glass`) sits over the iframe, with scanlines, an aperture grille, tube vignette, faint flicker, a rolling refresh band and a power-on strike each time the screen opens; reduced motion keeps the static glass only.

### Asset replacement and loading

The authoritative delivery files are `camera.json`, `interactive.optimized.glb`, and the six WebPs in `public/projection/`, copied from `~/blender/projection_6k/production/`. Recovery exports, PNGs, EXRs, and manifests stay in `~/blender/projection_6k/`; the Blender scene is not part of the website repository.

To replace one lighting state, render **that state only** using `CAM_viewport`, exactly the same origin, lens, crop, and 16:9 frame. Export display-referred sRGB with the chosen AgX appearance baked in. From the new 5760×3240 PNG, encode a 5760×3240 WebP and downsample the same source to 3840×2160 and 1920×1080 before WebP encoding. For example, from a staging folder, use `magick NEW_DAY.png -resize 3840x2160 -quality 88 day_4k.webp`, varying the dimensions and filename for the other tiers. Judge compression on the screen, radio and paper close-ups before copying approved replacements into `public/projection/`. Vite hashes each file on build, so replacing day images alone changes only their URL versions. Restart the dev server after changing assets. Clock, terminal, and calendar settings are separate in `src/projection/dynamicAppearance.ts`. Check radio/paper cleanup in both bakes if a new render alters either printed area. Geometry, pivots, UVs and displaced static objects need coordinated Blender export/render changes; text, labels, color gains, UI and fixed-origin orientation adjustments do not.

The initial night plate loads alongside the GLB, followed by the alternate plate at lower priority. The scene can show before the GLB is interactive. **Room menu → Background quality** controls Auto, Low, High, or Ultra. Auto considers fitted viewport pixels, DPR, authored zoom, texture-size limits and available network/device hints. A quality change swaps a matching pair, releases the previous textures, and keeps the last good pair if a request fails. Settled rendering wakes for clock ticks, not every display refresh.

| Tier | Scene total, matched pair + GLB + metadata | Background pair, estimated RGBA8 with mips |
| --- | ---: | ---: |
| 2K | 6.30 MB | 21.1 MiB |
| 4K | 8.05 MB | 84.4 MiB |
| 6K | 10.59 MB | 189.8 MiB |

These are file sizes and texture-storage estimates, not GPU measurements; scripts, auxiliary content, framebuffers, and geometry memory are separate.

### Tests

- `node scripts/check-projection.mjs`: authored and derived camera coverage, transitions, local clock/calendar, UVs and depth policy.
- `node scripts/check-projection-quality.mjs`: quality selection and GPU caps.
- `node scripts/check-projection-browser.mjs --help`: pixel, lighting, depth, time and date tests using Firefox BiDi.
- `node scripts/check-portfolio-browser.mjs --help`: default room interactions, fitted viewports, asset loading, texture disposal and fallbacks.
- `node scripts/check-projection-build.mjs`: verifies the production allowlist, content versions, and exclusion of legacy and diagnostic bundles. Run after a normal build.

Local recovery refs `refs/checkpoints/pre-projection/{base,index,worktree}` preserve the original dirty worktree without staging it. `projection-approved-foundation`, `projection-feature-integration`, and `projection-production` use the same ref structure for subsequent milestones. Compare a saved tree without changing your files using `git diff refs/checkpoints/pre-projection/base refs/checkpoints/pre-projection/worktree`.

## Explore the room

| Object | Action |
| --- | --- |
| Envelopes | Move to the mail camera and open the letter form. |
| Computer | On desktop, move to the curved CRT close-up, which embeds [my portfolio](https://naiflohani.com/Portfolio/). Select the computer again or use **Open my portfolio in a new tab** if embedding is unavailable. On phones and touch-first devices, selecting the computer (or its room-menu entry) still moves to the terminal close-up first, then opens the portfolio in a new tab instead of loading the embed. If a popup blocker intervenes, tap the screen again or use **Open my portfolio in a new tab**. |
| Clipboard | Read the stamped dossier on the table, or open the US Letter folder at the dossier camera. The dialog uses **Résumé** and **About me** tabs. |
| Calendar | Show the visitor's local date. The first selection moves to the calendar camera. Select the calendar again or use **Open scheduler** to open the site in a new tab. |
| Desk lamp | Switch the whole room between the two baked lighting states; surrounding wall fixtures are not independent switches. The marker and tooltip say **Light Mode** or **Night Mode**. |
| Radio | Mute or unmute the site's audio. Its LCD shows the sound state without extinguishing the baked backlight. |
| Wall clock | Focus the clock, then select it again or use **Open prayer times** to open the [Salah time app](https://naiflohani.com/wallprayer). |

The room menu offers keyboard access to the same actions. On narrow portrait screens, the worktable keeps its full framing at the top of the screen. Below it, a Cold War-style control panel holds the nameplate (Scene Legend and room menu), an amber readout of the caption, the **Open portfolio (new tab)** shortcut, and a numbered key for every object; keys behave exactly like tapping the object (camera first, then the action). Panel colours are CSS variables (`--phosphor` etc.) in `src/projection/portfolio.css`. **Scene Legend** controls projected marker labels. On phone-sized and touch-first screens, labels sit directly on their objects as translucent tags (no dot or leader line), are clamped inside the frame, and are themselves the tap targets; with the legend off, plain dots are shown instead. Hovering an object or focusing a marker paints its action on the brick wall and lifts an ochre glow from the object. The selected object's glow and wall label fade once the camera arrives, while its marker tooltip stays visible. **Back to room** or Escape returns from a focus view. Drag the **Credits** tab up or double-click it to open the credits projector. The projector reads [CREDITS.md](CREDITS.md).

Interactive objects also glint now and then: a soft white diagonal band with a thin trailing streak (`src/projection/shimmer.ts`). At home, glints skip the hovered object and rotate between objects with random 3–7 s gaps and 1.25–1.75 s sweeps. In a close-up, only the selected object glints, with faster 0.6–0.85 s sweeps and 0.7–1.15 s gaps. Glints pause during camera travel and while the room menu, dossier, or letter is open, and are disabled for reduced motion. With `?debug` on the dev server, `__shimmer.trigger('NAV_radio')` plays one on demand.

## Sound

Sound starts after the first click or key press (browser autoplay rules) and follows the radio switch. Files and provenance are in `public/audio/` and [public/audio/SOURCES.md](public/audio/SOURCES.md); levels and cooldowns are in `src/config/audio.config.ts`.

- **Ambience:** mains hum, halogen buzz (the desk lamp at night, the wall lamps by day; it cuts out briefly when the switch is flipped) and quiet radio static loop continuously while sound is on. Loops are crossfaded into themselves at load time, so any clean recording loops without a seam. The wall clock ticks and tocks on every wall-clock second. Ticks are scheduled on the audio clock against the same second boundaries the hands step on, and get louder in the clock close-up. All ambience stops while the tab is hidden.
- **Actions:** radio on/off, lamp switch, CRT power on/off when the computer close-up opens and closes, paper when the dossier opens or changes tab, pen when the letter opens, flip when the scheduler opens.
- **Hover cues** with per-sound cooldowns: clipboard → paper shuffle, envelopes → fountain pen, calendar → heavy flip.

## Content and links

The dossier's **Résumé** tab shows the PDF page itself, exactly as printed: `public/resume/Naif-Lohani-Resume.svg` is a vector render of `public/resume/Naif-Lohani-Resume.pdf`, and `Naif-Lohani-Resume.json` holds the PDF's own link rectangles, which become clickable links over the page. After replacing the PDF, run `node scripts/render-resume.mjs` (needs poppler's `pdftocairo` and `qpdf`) to regenerate both. At 100% browser zoom the page is 8.5 × 11 CSS inches (816 × 1056 CSS pixels), centred in the folder with small margins; the folder is sized around the page, so the page keeps its full width wherever the window allows. The height clamps to the window and the folder scrolls. On narrow screens the page scales down as a whole instead of reflowing. **Text version** swaps in the Markdown transcript, `public/markdowns/Resume- Software Engineering.md` (keep it in sync with the PDF; the table dossier also draws from it), and is used automatically if the page render fails. **Open PDF** and **Download PDF** link to the original. Edit `public/markdowns/Intelligence Report.md` for **About me**. The site reads both Markdown files at runtime. Use Markdown headings, plain paragraphs, bullet lists, emphasis and links.

The clock defaults to the Salah time app. To override it, set `VITE_PRAYER_TIMES_URL` to an HTTPS URL in `.env.local` and rebuild. `VITE_INTERACTIVE_RESUME_URL` applies to the legacy renderer's terminal.

```dotenv
VITE_INTERACTIVE_RESUME_URL=
VITE_PRAYER_TIMES_URL=
```

The authored curved screen depth-tests the local terminal status ink. If configured, the site preserves the existing projected HTML iframe at the derived close-up when the destination permits framing. Cross-origin HTML is not captured into WebGL; its separate new-tab link works even when an iframe is blocked. At 2K the narrow terminal view magnifies a small region of the static plate; higher tiers improve that region without changing the projected text resolution.

See [CONTACT_SETUP.md](CONTACT_SETUP.md) for letter-form delivery configuration and verification. Deployment references remain in [FLY_DEPLOYMENT.md](FLY_DEPLOYMENT.md). The normal build and Docker context exclude legacy GLBs, lightmap atlases, streaming packs, EXRs, and Blender recovery files. No changes to Fly app settings, health checks, Nginx, or form endpoints are required for projection.

<details>
<summary>Legacy experimental renderer and local recovery notes</summary>

Use `/?legacy`, `/?lighting=realtime`, or `/?lighting=atlas` on the **dev server only**. The real-time comparison export is `public/models/bunker.glb` with Meshopt geometry and KTX2 textures. The source Blender file and older attic exports remain separate. `scripts/check-room.mjs` targets the older attic/CDP setup and is not the production projection check. The sections below describe the historical renderer, not current default behavior.

### Direct shadows

In the real-time comparison, the four authored point lights use cached PCF shadow maps. Maps are prepared together before either lighting state is shown, and regenerate when a light moves or a caster's transform, visibility or geometry changes. Crossfading lamp intensity and moving the viewing camera reuse the maps. Opaque meshes cast and receive shadows. The lamp and radio housing use alpha-tested shadow silhouettes, and the transparent fixture, clock and radio glass are excluded from opaque shadows.

This pass keeps the existing exposure and COMPAT-equivalent point-light calibration. Native glTF intensities can be evaluated separately. Cycles bounce lighting, finite emitter penumbra, and the Blender screen area lights are outside the direct-shadow pass.

### Lightmap proof of concept

In the real-time comparison, open the room menu and toggle **Baked floor and wall**. Real-time lighting is the default. The first activation loads four 2048 × 2048 OpenEXR files from `public/lightmaps/` (about 64 MiB of downloads). They remain available for quick comparisons until the page is closed.

The active GLB is from `Website_alt_0.2.blend`. Preserve `LightmapUV` as `TEXCOORD_2` on both meshes when re-exporting. The preview interpolates the linear HDR day and night bakes using the lamp transition. It replaces direct and indirect diffuse lighting on the two receivers, with the original material colour, real-time specular lighting, and wall stencil still active. Other meshes keep their real-time lighting. The supplied bakes include screen-light spill and shared fixture emission across both states, so the preview is preliminary.

### Combined bake delivery

The atlas comparison loads `public/models/bunker-baked.glb` and linear `RGB9_E5` atlases. It blends the two states before applying AgX and the sRGB output transform. The floor shares one texture between modes. Calendar text, document ink, computer display and the wall stencil composite onto the baked surfaces. Use **Open real-time lighting comparison** in the room menu or add `?lighting=realtime` to load the previous renderer for debugging.

The atlas packer keeps padded regions with offline linear-light mipmaps. The shader limits sampling to mip levels that preserve separation between neighboring objects. The packer also builds smaller mobile files from the mip chain. Source EXRs stay outside the project. No denoising pass is applied.

For a new bake, export a raw GLB from the Blender snapshot that contains the matching authored `LightmapUV` layers. Include UVs and cameras, retain materials for extracting opacity, and disable Blender's punctual-light export. Run the two offline steps from the project root.

```sh
node scripts/pack-bunker-bakes.mjs ~/blender/lightmaps_combined public/baked
node scripts/optimize-bunker-baked.mjs ~/blender/lightmaps_combined/lightmap_manifest.json raw.glb public/models/bunker-baked.glb
```

The optimizer checks the manifest and verifies that each object's original exported UV channels survive Meshopt reordering. A manifest claiming completion cannot recover missing UV coordinates from an older Blender file.

The current combined export came from the newer Blender autosave that matched all 113 entries in the source manifest. The older saved scene had the separate floor and wall lightmap UVs only. Keep a saved copy of the matching combined-bake Blender project before the temporary autosave expires. The delivered asset itself is self-contained.

### Night texture streaming

Normal visits use the streamed night bake. The desk lamp control is temporarily disabled. The existing day/night crossfade can be re-enabled by restoring the lamp interaction in `src/app.ts` and opening `?lighting=states`. Day files are requested only when the lamp is switched to day. Use `?lighting=atlas` for the previous combined-atlas renderer or `?lighting=realtime` for the original renderer.

- `?textures=reference` loads native EXRs into RGBA16F textures with no base-level resize or RGB9_E5 encoding. It generates linear mipmaps and uses the same cameras, exposure, and overlays as production.
- `?streamDebug` shows requested, eligible, and bound tiers, pending work, compressed download estimates, CPU decode and upload timing, GPU texture residency/reservations, eviction counts, and explicit hardware or budget constraints. `?debug` exposes the same snapshot as `window.__bunkerStream()`.
- `?textureBudget=96` sets a 96 MiB streaming budget. Defaults are 160 MiB for night, 256 MiB when day is enabled, and 448 MiB for the EXR reference. Geometry, browser surfaces, other textures, and driver overhead are outside this estimate.

`scripts/pack-bunker-stream.mjs` creates independent RGB9_E5 tiers, retaining each authored texture's native size at the highest tier up to 8192². Larger RGB9_E5 tiers use a reversible byte-plane delta before gzip. It copies the source EXRs byte for byte for validation. The manifest indexes the byte ranges of every mip inside a tier bundle so a later delivery path can request individual mips. `scripts/profile-bunker-stream.mjs` computes the destination demand profiles from screen coverage and projected LightmapUV density on the exported GLB. Runtime uses these profiles and sparse visibility probes during travel or viewport changes. Mipmap filtering is trilinear, with up to 8× hardware anisotropy where supported. HDR colour at UV borders uses the original bake's island padding.

Workers decode up to two requests at a time. WebGL texture allocation and bounded mip-row uploads run in separate frames via the public Three.js ExternalTexture API. A replacement is bound only after its mip chain uploads successfully, and decoded CPU buffers are then released. The LRU cache frees native handles on eviction and rebuilds texture residency after a WebGL context restore.

```sh
node scripts/pack-bunker-stream.mjs ~/blender/lightmaps_combined public/stream
node scripts/profile-bunker-stream.mjs public/models/bunker-baked.glb ~/blender/lightmaps_combined/lightmap_manifest.json public/stream/cameras.json
```

### Native 4K night wall test

Start Vite with `npm run dev` and open `/?wallCompare` to swap the wall between the old atlas, the original 2048² raw EXR, the 4096² raw and denoised EXRs, and the denoised 4096² RGB9_E5 encoding. The switcher is only available in development. It holds the current camera pose during selection and uses the same exposure, viewport, trilinear filtering, and hardware anisotropy across wall variants. The previous selection stays visible until the replacement upload completes.

`?textures=reference` now uses the 4096² denoised night EXR. The production night wall adds a native 4096² tier, keeping the original 512², 1024², and 2048² files as progressive fallbacks. The 4096² base level has no downsampled replacements. Its standard mip chain is used for filtering. Day and other objects are untouched.

To regenerate the native wall tier from the supplied bake without regenerating any other assets:

```sh
node scripts/pack-bunker-stream.mjs ~/blender/quality_test_wall_4k public/stream --native-wall
```

</details>
