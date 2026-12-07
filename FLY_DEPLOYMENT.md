# Portfolio — Fly.io deployment

Personal reference for deploying and maintaining the 3D portfolio at **https://naiflohani.com**.

> **Migration status:** The two legacy Machines were destroyed. The replacement deployment configuration was supplied, but a successful new deployment has not yet been confirmed. Complete the initial deployment and verification below before treating this setup as live.

## 1. Quick reference

| Item | Value |
| --- | --- |
| Local project | `~/Projects/portfolio-3d` |
| Fly application | `naiflohani-site` |
| Public domain | `https://naiflohani.com` |
| Fly hostname | `https://naiflohani-site.fly.dev` |
| Region | `lax` (Los Angeles) |
| Website stack | Vite, TypeScript, Three.js, GSAP |
| Production server | Nginx |
| Target Machine | 1 shared CPU, 256 MB RAM |
| Legacy backup folder | `~/Projects/fly-legacy-backup` |

<details>
<summary>How the setup works</summary>

The website is built into static HTML, JavaScript, CSS and assets. Fly builds a Docker image remotely and runs Nginx to serve those files. The 3D rendering happens in the visitor's browser, not on Fly's server. No server-side GPU, database, Sprites or persistent storage is needed for the new website.

The existing Fly app is reused so its domain and TLS certificate can remain in place. Fly forwards HTTPS traffic to Nginx on port 8080.

</details>

## 2. Deploying and updating the website

<details open>
<summary>Normal update workflow</summary>

After editing the website locally, run:

```fish
cd ~/Projects/portfolio-3d; and npm run deploy
```

The intended `deploy` script in `package.json` is:

```json
"deploy": "fly deploy -a naiflohani-site --remote-only --ha=false"
```

Fly uploads the build context, builds the website and replaces the running container. No local Docker installation, GitHub push or SSH session is required. Local changes are deployed even if they have not been committed to Git.

Optionally test locally first:

```fish
npm run dev
```

Or check the production build:

```fish
npm run build
```

Commit working changes to Git separately so you can recover previous source versions.

</details>

<details>
<summary>First deployment / completing the migration</summary>

Make sure the four deployment files described below exist in the project root and that the npm deploy script is configured. If they are missing, use the configuration examples in section 3.

```fish
cd ~/Projects/portfolio-3d; and fly config validate -a naiflohani-site; and npm run build; and npm run deploy
```

Only proceed to verification when the command succeeds. Do not destroy any more Machines or delete the app to resolve a build error.

</details>

<details>
<summary>Verify a deployment</summary>

```fish
fly status -a naiflohani-site; fly machine list -a naiflohani-site; curl -fsS https://naiflohani.com/healthz; curl -I https://naiflohani.com/models/home.glb
```

Expect one Machine with 256 MB RAM, a successful health response (`ok`) and a successful GLB response. Open the public website in a browser and test the 3D scene, textures and interactions. A successful health check alone does not prove that the frontend works.

</details>

## 3. Deployment files

These files belong in the project root and should be committed to Git. Normally they do not need to change when updating the website.

<details>
<summary><code>fly.toml</code> — hosting configuration</summary>

```toml
app = "naiflohani-site"
primary_region = "lax"

[build]
  dockerfile = "Dockerfile"

[http_service]
  internal_port = 8080
  force_https = true
  auto_stop_machines = "stop"
  auto_start_machines = true
  min_machines_running = 0

  [[http_service.checks]]
    grace_period = "10s"
    interval = "30s"
    method = "GET"
    timeout = "5s"
    path = "/healthz"

[[vm]]
  memory = "256mb"
  cpu_kind = "shared"
  cpus = 1
```

The Machine can stop when idle and start when a visitor arrives. This reduces compute usage but can cause a short delay on the first visit. The health check tests whether Nginx is responding. `--ha=false` prevents automatic redundant Machine creation on initial deployment; it is not a general-purpose scaling command.

</details>

<details>
<summary><code>Dockerfile</code> — build and package the website</summary>

```dockerfile
FROM node:24-alpine AS build
WORKDIR /app
COPY package.json package-lock.json ./
RUN npm ci
COPY . .
RUN npm run build

FROM nginx:alpine
COPY nginx.conf /etc/nginx/conf.d/default.conf
COPY --from=build /app/dist /usr/share/nginx/html
EXPOSE 8080
```

Node installs dependencies and builds the site. Only the finished `dist/` files are copied into the production image; Node is not needed at runtime. These are the proposed image tags, not pinned versions.

</details>

<details>
<summary><code>.dockerignore</code> — files excluded from upload</summary>

```gitignore
node_modules
dist
.git
.shots
.npm-cache
.npm-logs
.pw-browsers
*.local
.env
.env.*
*.bak
public/models/home.mixed.glb
public/models/home.previous.glb
```

The two old GLB versions are excluded from the remote build but remain available locally. The current model is `public/models/home.glb`. Keep the required `public/detail/`, `public/basis/` and other runtime assets included. Never put secrets in public assets or frontend code.

</details>

<details>
<summary><code>nginx.conf</code> — serving files and caching</summary>

```nginx
server {
    listen 8080;
    server_name _;
    root /usr/share/nginx/html;
    index index.html;

    gzip on;
    gzip_min_length 1024;
    gzip_types text/css application/javascript application/json text/plain text/markdown image/svg+xml;

    location / {
        add_header Cache-Control "no-cache";
        try_files $uri $uri/ /index.html;
    }
    location /assets/ {
        add_header Cache-Control "public, max-age=31536000, immutable";
        try_files $uri =404;
    }
    location /detail/ {
        types { image/ktx2 ktx2; }
        add_header Cache-Control "public, max-age=31536000, immutable";
        try_files $uri =404;
    }
    location ~* \.glb$ {
        types { model/gltf-binary glb; }
        add_header Cache-Control "no-cache";
        try_files $uri =404;
    }
    location ~* \.wasm$ {
        types { application/wasm wasm; }
        try_files $uri =404;
    }
    location = /healthz {
        access_log off;
        return 200 "ok";
    }
}
```

Hashed JavaScript and detail textures can be cached for a year. When replacing an immutable texture, give it a new filename and update its reference. The main GLB is revalidated rather than cached indefinitely.

</details>

## 4. Monitoring and costs

<details>
<summary>Dashboard and useful commands</summary>

- [Application dashboard](https://fly.io/apps/naiflohani-site)
- [Machines](https://fly.io/apps/naiflohani-site/machines)
- [Fly documentation](https://fly.io/docs/)

```fish
fly status -a naiflohani-site
fly logs -a naiflohani-site
fly machine list -a naiflohani-site
fly releases -a naiflohani-site --image
fly volumes list -a naiflohani-site
fly certs list -a naiflohani-site
```

Use `Ctrl+C` to leave the live logs. If authentication expires, run `fly auth login`.

</details>

<details>
<summary>Keeping usage low</summary>

The intended setup uses one small Machine, zero minimum running Machines and no new volumes or Sprites. The previous setup used two 1 GB RAM Machines and two 1 GB volumes.

Compute, stopped Machine storage, retained volumes, network transfer and other applicable services may consume allowance or incur charges. The 3D assets can make bandwidth a significant part of usage. Check the organization billing dashboard for the actual plan and allowance; the announced $5 monthly Free plan allowance has not been confirmed for this existing organization. Do not change plans solely based on this guide.

</details>

## 5. Troubleshooting and recovery

<details>
<summary>Common deployment problems</summary>

| Problem | What to do |
| --- | --- |
| Missing app name | Run from the project root; check `fly.toml` and its `app` field. |
| Build fails | Read the first actual error; run `npm run build` locally. |
| Website unavailable | Check `fly status` and `fly logs`. Confirm a Machine exists and port 8080 is configured. |
| Missing model or textures | Check the public asset paths, `.dockerignore`, and browser Network tab. |
| Old content appears | Hard-refresh and check whether a changed immutable asset reused its filename. |

Never destroy Machines as a routine troubleshooting step. The initial migration already caused downtime because the old Machines were removed before the new image was successfully built.

</details>

<details>
<summary>Roll back a future website update</summary>

The simplest recovery is to restore a known-good source revision (preserving uncommitted work first), then run `npm run deploy` again. Alternatively, list releases and redeploy a known-good immutable image using the matching configuration:

```fish
fly releases -a naiflohani-site --image
```

```fish
fly deploy -a naiflohani-site --image IMAGE_REFERENCE --ha=false
```

Replace `IMAGE_REFERENCE` with the actual previous image reference. This requires the image to remain available in the registry and the current configuration to be compatible. A mutable `latest` tag is not a reliable historical reference.

</details>

<details>
<summary>Legacy Rust website and backup</summary>

The old deployment was release v28, with a Rust backend, SQLite configuration and two persistent volumes named `scheduler_data` mounted at `/data`.

The local backup directory contains the original `fly.toml`, Machine status text files and `image.txt`. The old image reference is:

```text
registry.fly.io/naiflohani-site@sha256:61ec5674dbd147ec09274f313993b8fa27e2beb6a192ddb54c7282edb2ab1e7e
```

Legacy volumes:

- `vol_vgjwoj7gg2lx73jv`
- `vol_vde18jwl7qg3np14`

Both old Machines (`6830d50fd3d038` and `148e301a393428`) were destroyed. The volumes were not explicitly deleted; verify their current state with `fly volumes list`. Their snapshots had five-day retention when inspected.

**This is not a complete offline backup.** The image itself and database contents have not been downloaded, registry retention is not guaranteed, and data outside the volumes may have been lost when the Machines were destroyed. Restoring the Rust website would require the old image, compatible configuration and appropriate volume attachment. Do not use the new static configuration for that restoration.

Once the new website is verified, decide whether the old data is worth retaining. Export anything important before deleting the volumes. Do not delete the Fly application itself, since it owns the existing domain and networking setup.

</details>
