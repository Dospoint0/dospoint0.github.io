# Attic portfolio — implementation specification

## Goal and visual direction
Build an immersive interactive 3D attic portfolio, not a conventional website with a 3D background. Preserve the approved scene composition and make interactions feel physical, atmospheric, tactile and coherent. Use muted, aged, grungy colors, painted typography, CRT effects and restrained sound design. Keep UI readable and accessible without sacrificing the atmosphere.

## Local project and assets
- Project: `/home/nlohani/Projects/portfolio-3d/`.
- Existing Vite + TypeScript + Three.js 0.180 + GSAP implementation. Inspect actual code, README, configs, shaders and public assets before editing. Existing architecture is not mandatory; retain useful functionality and refactor as needed.
- Blender master: `/home/nlohani/blender/Website1.0.blend`. Do not edit or re-export it.
- Approved initial scene: `/home/nlohani/blender/home.mixed.glb` (6.65 MB, KTX2 + Meshopt, floor excluded, wall diffuse 2048, normal 1024, roughness 512, other textures 512).
- Approved high-resolution texture source: `/home/nlohani/blender/home.optimized.v2.glb` (51.53 MB, 2K KTX2 + Meshopt; includes floor, which must not be restored to web scene).
- Corrected uncompressed source: `/home/nlohani/blender/home.fixed.glb`; floorless corrected source: `/home/nlohani/blender/home.floorless.fixed.glb`.
- Approved exported point light intensity: 1.527890550034619. Preserve baseline night lighting; avoid duplicate lights or arbitrary exposure compensation.
- Existing public assets include painting.jpg, RubikWetPaint-Regular.woff2 and audio: crt_on.wav, static.wav, tick.wav, tuned_chime.wav, ui_click.wav, ui_hover.wav. Inspect their actual suitability. No confirmed switch-off sound; use a suitable existing or synthesized short sound if needed.
- Existing cameras: CAM_home, CAM_focus_clock, CAM_focus_display, CAM_focus_notebook, CAM_focus_picture, CAM_focus_radio. Navigation parents: NAV_clock, NAV_laptop, NAV_notebook, NAV_picture, NAV_radio. Inspect GLB hierarchy and actual transforms. WALL_TEXT is the wall plane; LABEL_anchor is a helper. Preserve custom classic_laptop_display and fancy_picture_frame_01_canvas surfaces, UVs and scene transforms.

## Interaction and camera behavior
- Hover each interactive object (or its navigation marker): smoothly move camera slightly toward it, tint the entire object/group in dull grungy yellow-green, and display its action label on the wall. Include all appropriate child meshes; preserve transparency and original materials when restoring. Avoid bright neon outlines or tinting unrelated objects.
- Wall label: uppercase bold grungy painted lettering, integrated with wall texture, lighting and perspective. Prefer a runtime canvas texture/decal or shader compositing on WALL_TEXT, with irregular ink coverage and brick detail showing through; preserve existing wall mapping. Do not replace the wall material with flat text or use a floating HTML label as the primary effect.
- Click transitions smoothly to the corresponding Blender focus camera before triggering the action. Hover, dehover, switching targets, returning home and interrupting transitions must never snap or jerk. Start new transitions from current interpolated pose; coordinate position, quaternion and FOV; avoid competing tweens. Restore hover state cleanly. Preserve bounded parallax if compatible.
- Navigation markers must track object anchors in world space projected through the active camera on every relevant frame, including resize and transitions. Handle behind-camera/offscreen markers, occlusion where appropriate, touch and keyboard navigation. Avoid hover flicker caused by camera motion.
- Provide intuitive back/escape behavior for focus views and accessible controls. Keep controls responsive while textures load.

## Object actions
### Painting — Foundry
Transition to CAM_focus_picture, then perform a dream-sequence-like departure/arrival animation (e.g. subtle distortion, soft bloom/blur and fade into the painting), then navigate to https://foundry.naiflohani.com/. Respect reduced-motion preferences; provide a normal link fallback. Do not navigate merely on hover.

### Clock — day/night
Transition to CAM_focus_clock and toggle day/night. Night is the approved existing scene. Day adds plausible natural illumination at runtime, with matching light-mode non-3D UI; preserve the scene's character. Smooth lighting/theme transition. Time-box experimentation: if convincing natural light requires Blender work, implement a modest runtime approximation and explain precisely what the user should add in Blender instead. Do not edit Blender. Keep toggle state coherent and provide return navigation.

### Notebook — about/content
Transition to CAM_focus_notebook. Prefer clearly legible text physically integrated into notebook page(s), using runtime texture compositing or a correctly positioned runtime surface with lighting, perspective, page color and texture. Inspect geometry/UVs first; avoid z-fighting and text bleeding onto other atlas regions. Do not invent biographical content; retain existing content or clearly marked editable placeholders. If reliable integration needs a dedicated plane authored in Blender, explain the exact requested plane placement, name, UV orientation and material, and retain the existing paper popup as fallback. No Blender modifications.

### Computer — CRT desktop
Transition to CAM_focus_display. Default interaction powers on the CRT with existing crt_on sound and convincing power-on animation, then shows a desktop with GitHub, LinkedIn, Mail and Calendar icons. All desktop content, navigation controls and internal pages must appear within the physical display, with CRT scanlines, subtle curvature/warp, phosphor glow/noise and readable text. Preserve screen UVs and align pointer input to displayed content; avoid an unrelated fullscreen overlay. Use existing CRT system where useful.
- GitHub: https://github.com/Dospoint0
- LinkedIn: https://www.linkedin.com/in/naif-lohani-201076259
- Calendar: https://dospoint0.github.io/scheduler/
- Mail: move/adapt the existing radio inquiry popup into the computer screen, not the radio.
- Internal browser shell: back/forward where feasible, close to desktop, and open-current-destination-in-new-tab control. Embed real pages only where permitted by browser/site policies. GitHub/LinkedIn may block iframe embedding; use clearly labeled in-screen profile/link fallback (public data if practical) and external-tab action. Do not bypass CSP/X-Frame-Options, proxy authenticated sites, or pretend a fallback is the real site. Calendar embedding must be tested; if blocked, provide equivalent link fallback. Cross-origin iframe history and CRT filtering/input may be limited; document compromises and preserve usable controls.
- Mail: provide an inquiry form or adapt existing one, with validation, accessible status and honest success/failure. No business email address or backend provider supplied yet. Use explicit configuration/placeholders, not invented addresses. Provide setup instructions for business email and a secure form delivery option (server-side/serverless or reputable form service); no secrets in client bundle, no false sent status. Mailto fallback only if configured, clearly identified. Include spam/rate-limit considerations.

### Radio — sound toggle
Transition to CAM_focus_radio. Radio now controls global website sound, not mail. Turning sound on plays static/channel-finding sound then enables normal site audio; turning off plays a short switch-off cue before muting. Handle rapid toggles and autoplay restrictions; initialize audio on user gesture. Muting should affect site-controlled audio, not promise control of arbitrary cross-origin embedded media. Reflect state in accessible UI.

## Asset loading and performance
- Integrate approved mixed GLB with GLTFLoader, KTX2Loader (matching Three.js Basis transcoder files) and MeshoptDecoder. Respect Vite base paths; do not run old asset optimizer over approved files. Copy assets into project without overwriting source exports.
- Extract existing high-res KTX2 bytes directly from V2 GLB bufferViews; no recompression. Build a manifest by exact material identity and texture slot, validate against low GLB. Clock glass/body have distinct identically named images; never match by image name alone. Lamp shares maps; radio accessories share atlas. Preserve sampler, color space, flipY, UV channel, transforms, alpha/clearcoat and packed metallic/roughness mapping. Keep dynamic screen/canvas content from being overwritten by upgrades.
- Load initial scene first; prefetch relevant high-res maps on hover (debounced), prioritize clicked group, cache/deduplicate requests, limit concurrency and avoid blocking camera transitions. Keep low-res fallback on failure. No floor upgrades. Wall already looks good; do not redownload its 2K diffuse, make other wall upgrades optional. Avoid indiscriminate background downloads or unbounded GPU memory; handle mobile and reduced-data preferences. Validate visual parity and actual performance rather than assume.
- Maintain responsive rendering, sensible DPR, accessibility, keyboard/touch input and reduced motion. Preserve working features unless contradicted by this specification.

## Acceptance and deliverables
Working implementation in existing project, not just a plan. Run typecheck and production build; run local runtime/browser tests if tooling permits. Verify all five object actions, smooth hover/dehover and interrupted transitions, projected markers, CRT navigation and fallbacks, audio toggle, theme, asset loading, mobile/resize and no console errors. Report tests actually performed and unverified visual/runtime behavior. Document mail setup, any Blender plane/light requests, changed files, commands to run, and remaining limitations. Do not deploy or publish without explicit approval.
