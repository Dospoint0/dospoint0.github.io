# GitHub Pages deployment

The production portfolio is a static Vite build. Pages serves the HTML, bundled JS/CSS, GLB, background WebPs, audio, and Markdown. The workflow publishes only `dist/`, not the much larger `public/` development tree. Fly.io and Nginx are not required for this deployment and can remain untouched.

## First publish

1. Commit and push the intended production source, including `.github/workflows/pages.yml`, to `Dospoint0/attic` on `main`. Include `public/projection/` (all eight files), `public/markdowns/Intelligence Report.md`, and the other approved production assets listed in `scripts/postbuild.mjs`. A local file that was never pushed is unavailable to Actions. Review what you stage; the legacy stream, lightmap, and baked experiments are not needed for Pages. Make sure the dossier and other published content are intended to be public.
2. In **Settings → Pages → Build and deployment**, set **Source** to **GitHub Actions**. Leave the custom domain unset for the first test; this does not require changing DNS or the Fly deployment.
3. Optional: in **Settings → Secrets and variables → Actions → Variables**, set `VITE_INTERACTIVE_RESUME_URL`, `VITE_PRAYER_TIMES_URL`, or `VITE_BUSINESS_EMAIL` if needed. These are public build inputs, not secrets. This workflow uses the existing public Formward endpoint; never put provider credentials in `VITE_*` values.
4. Every push to `main` builds and deploys automatically. You can also redeploy manually from **Actions → Deploy portfolio to GitHub Pages → Run workflow**. Note: "Deploy from a branch" must stay **off**. It serves raw source (`/src/main.ts`, bare `three` imports), which produces an unstyled, non-working page. The site is currently served at **https://naiflohani.com/** (custom domain, root path). The workflow reads the site path from Pages, so it also handles a project path such as `/Bunker/` if the custom domain is removed.
5. Open the deployed URL and check the room, day/night switch, audio, dossier and terminal links. The WebGL 2 requirement and browser restrictions on embedding external sites still apply.

## Contact form

Pages cannot execute a form backend. The existing letter sends directly from the browser to Formward. Add `https://dospoint0.github.io` (no `/attic/`) to the form provider’s allowed origins before testing. If moving to a custom domain, allow that HTTPS origin too. Verify an intentional test submission in both the provider dashboard and the recipient inbox; a working Pages deployment does not establish that mail is delivered. See [CONTACT_SETUP.md](CONTACT_SETUP.md).

## Reproduce the project-site build locally

```sh
npm ci
VITE_BASE=/attic/ npm run build
VITE_BASE=/attic/ node scripts/check-projection-build.mjs
VITE_BASE=/attic/ npm run preview -- --host 127.0.0.1
```

Open `http://127.0.0.1:4173/attic/` (or use the port Vite prints). Use a normal build without `VITE_PROJECTION_DIAGNOSTICS` when publishing.
