# The Attic

A Vite, TypeScript and Three.js portfolio set in an interactive attic. The exported worktable, cameras, materials and single warm point light form the night scene. The clock introduces daylight. The radio switches site audio. The computer holds the desktop and the inquiry form.

## Run locally

Use Node 22.12+ or Node 20.19+. From the project directory run:

```sh
npm ci
npm run dev -- --host 127.0.0.1
```

Open the local URL printed by Vite. The prepared web assets are included. Blender is unnecessary for a normal start. The room requires WebGL 2. If initialization fails, the object index still offers destination links. A no-script link list is also available.

```sh
npm run typecheck
npm run build
npm run preview -- --host 127.0.0.1
```

For a subdirectory build, set the base for both commands, for example `VITE_BASE=/attic/ npm run build` and `VITE_BASE=/attic/ npm run preview`. Build output is in `dist/`. Append `?debug` for live draw/texture counts and the runtime camera, scene root and renderer in `window.__attic`.

## Explore the room

| Object | Focus action |
| --- | --- |
| Painting | Enters the frame, softens and fades the room, then opens Foundry in the same tab. Back to room or Escape cancels departure before navigation. |
| Clock | Alternates the exported lamplight and runtime daylight. Clicking toggles the lighting in place. The wall, marker and index name the next lighting setting. |
| Notebook | Shows the résumé in Times New Roman on the right-hand sheet. Turn pages with Previous/Next, or open **Read full résumé** for a scrollable, selectable transcript with live links. |
| Computer | Powers up a CRT desktop with GitHub, LinkedIn, Contact me and Scheduler. |
| Radio | Switches between muted audio and a brief tuning sequence. Each click toggles site sound in place. |

Point at a mesh or marker to reveal its action in white Punk Kid lettering on the brick. Set the hover strength, wall pigment, font asset, dimensions and placement in `src/config/appearance.ts`. The default strength is 75% of the original wash. The embedded Punk Kid typeface is by Chris Hansen. Its supplied license is in `public/fonts/punk-kid-license.txt`.

The object index slides in from the right and scales the room with its markers and CRT. Click or tap the painting, computer or notebook to focus. Clock and radio controls work directly from the room or index. Click the focused notebook to read the résumé. The buttons remain available for keyboard access. Clicking elsewhere on the scene returns home. Escape closes an open desktop window before returning to the room. Volume and mute preferences are stored locally.

The CRT uses native controls projected onto the exported display. GitHub, LinkedIn and Scheduler each have a single external destination link. GitHub can also fetch recent public activity. Each website opens with its own browser navigation. Contact me keeps the inquiry form on the CRT.

## Configure business mail

The form starts with delivery disabled. Its draft stays in the current tab while moving between desktop windows. Configure a real recipient and a delivery service before enabling Send.

1. Create a business mailbox or forwarding alias you control. At your mail host, verify your domain and install its required DNS records. Confirm the mailbox receives ordinary test messages.
2. Create a **server-side** form endpoint or configure a hosted form service that supports the response contract below. Verify the recipient there. Keep SMTP credentials and provider API keys in the server's environment. Fix the recipient and sender on the server. Use the validated visitor email only as Reply-To.
3. In a project-root `.env.local`, set the public variables below. Replace the angle-bracketed values. Omit the second variable if you do not want a mail-app fallback.
4. Restart Vite or rebuild the static site. From the CRT, send a test inquiry you authorize and independently confirm receipt in your business mailbox.

```dotenv
VITE_MAIL_ENDPOINT=<public HTTPS form endpoint>
VITE_BUSINESS_EMAIL=<business mailbox for optional mailto drafts>
```

The browser sends a JSON POST with `name`, `email`, `message` and an empty honeypot named `_gotcha`, requests JSON, and omits credentials. The endpoint must support browser CORS/preflight for the actual portfolio origin if hosted separately. Return a 2xx response containing `{"ok":true}` **only after the mail provider accepts the inquiry**. A 429 reports a rate limit. Other failures, unexpected JSON or a timeout leave the draft available. Confirm that any hosted service matches this contract. Acceptance and inbox receipt are separate events.

Validate email format, trimmed fields, the honeypot and length limits server-side (80 characters for name, 140 for email, 10–2000 for the message). Apply request-body limits, per-client rate limits and a provider sending quota. Reject header injection. Keep the configured recipient fixed. All Vite-prefixed values are public. **Open email draft** is available only with a configured mailbox and requires the visitor to send it in their mail application.

## Assets and rendering

`npm run assets` recreates the prepared assets using the two approved files under `~/blender`. Override the directory with `ATTIC_EXPORT_DIR`. The script reads the originals, copies `home.mixed.glb` byte-for-byte, and extracts KTX2 bufferViews from `home.optimized.v2.glb`. It validates material properties and samplers by material identity and slot. Content hashes deduplicate shared images. It copies the installed Three.js Basis transcoder. The active scene is the updated `public/models/home.glb` (9,893,068 bytes). The mixed and previous exports are retained locally. The updated export supplies its own table textures and picture frame; a runtime canvas fitted to the earlier export’s opening displays `public/images/painting.jpg`. Its interactive texture bindings match the existing detail assets. Switching to this export requires no optimization pass.

The 31 distinct optional detail images occupy about 43 MiB on disk. A 240 ms hover debounce and click priority limit work to the selected object. Decoded detail maps are installed one image per resting frame to avoid large GPU uploads during camera travel. A 72 MiB detail mip-data budget and two concurrent decodes apply on desktop. Coarse-pointer/low-memory devices request diffuse detail on activation with one decode and a 24 MiB budget. Save-Data or reduced-data preferences skip upgrades. These budgets cover retained high-resolution mip payloads, not total driver memory. Low maps remain available for eviction and network failure. The dynamic notebook ink and display are protected, shared atlas bindings stay shared and the floor is absent. For optional wall normal/roughness upgrades use `VITE_ATTIC_WALL_DETAIL=true`. The wall's 2K diffuse is included in the initial export.

The night render uses the exported point intensity 1.527890550034619, AgX tone mapping and default exposure. The labeled helper mesh is hidden at runtime. The GLB wall keeps its tiled texture transform. Each NAV group's pigment and tint are composited into its PBR shaders. The continuous camera spring retains pose and velocity when its target changes. The active lens widens on narrow screens while the source cameras keep their transforms. If consecutive travel frames miss the frame budget, the renderer reduces its internal pixel ratio during movement and restores full detail at rest. GPU renders stop once camera, surface effects and lighting settle. The loop pauses in hidden tabs.

## Implementation map

| File or directory | Responsibility |
| --- | --- |
| `src/app.ts`, `index.html`, `src/styles/attic.css` | Room, lighting, projected markers, input, audio actions and accessible navigation |
| `src/core/atticAssets.ts`, `src/core/atticTextures.json`, `scripts/optimize-assets.mjs` | Approved asset preparation, loading, validation, queue and eviction |
| `src/systems/AtticCamera.ts` | Home, continuous hover, exact exported focus poses and responsive lens |
| `src/systems/AtticSurfaces.ts` | Wall stencil, group tint and notebook ink |
| `src/systems/DisplayProjection.ts`, `AtticDesktop.ts`, `src/styles/desktop.css` | Perspective transform, CRT shell, inquiry form and destinations |
| `src/systems/GithubFeed.ts`, `AudioManager.ts`, `src/config/` | Optional public activity, audio cues and preferences |
| `public/models/home.glb`, `public/basis/`, `public/detail/` | Initial scene, matching decoder and extracted detail textures |

## Content and optional Blender work

Edit `public/markdowns/Resume- Software Engineering.md` and rebuild. The notebook and accessible transcript share this Markdown source. `NotebookResume.ts` lays out the text on the existing right-hand sheet and paginates it using measured serif text widths. The source supports headings, paragraphs, bullets, links and emphasis.

Daylight uses a warm directional light and cool sky fill. For authored shadows and more specific window light, work in a **separate scene copy**. Place a large area light beyond an implied window to camera-right, aim toward the table, and add a window-shaped blocker for a soft shadow across the brick and notebook. Bake a separate day lighting set with the same mesh names, UVs and camera transforms. Area lights/blockers require a baked result or an explicitly implemented runtime equivalent. Keep the approved night export as the baseline.

## Verification

The local browser regression check uses Node 22.12+ and a dedicated Chromium-compatible browser started with remote debugging. Start the dev server, open a disposable browser profile, then run the check. For example, on a Linux installation with Chromium:

```sh
chromium --user-data-dir="$(mktemp -d)" --remote-debugging-port=9222 about:blank
# In another terminal, substitute the actual Vite port.
node scripts/check-room.mjs http://127.0.0.1:5173/ http://127.0.0.1:9222/
```

The check opens and closes its own tab. It checks the approved point light, hidden helper, five home markers, on-demand detail downloads, interrupted travel, settled notebook camera, clock, radio, desktop shortcuts, unfilled mail form, idle renderer and console errors. It does not submit inquiries. Browser frame intervals are diagnostic and depend on the machine.

During implementation, local Brave tests also exercised physical pointer clicks, portrait touch input at 390 × 844, desktop at 1100 × 720, reduced motion, Foundry navigation, notebook transcript, all desktop destinations. A local mock verified mail validation, rate limiting, rejected responses, accepted responses and draft retention. The production build also passed beneath a non-root Vite base. At 1280 × 720 on the host Radeon 780M, 29 sampled frame intervals during interaction had a 16.7 ms median and 16.7 ms 95th percentile. The equivalent SwiftShader sample had an 83.3 ms median and 316.7 ms 95th percentile. Both recorded zero console errors and zero additional GPU draws over a 500 ms settled-room interval. These short local samples cover one host. Live inbox delivery, audible playback quality, physical phones and Safari remain unverified.

The starting Git revision was `736490acf5649762a41645456fbe761288657163`. Before editing, the tracked tree was archived at `/tmp/attic-before-redesign-736490a.tar.gz` and the two untracked instruction files at `/tmp/attic-project-instructions.tar.gz`. The temporary archives are local recovery copies and can expire with system cleanup. No commit or deployment was made.
