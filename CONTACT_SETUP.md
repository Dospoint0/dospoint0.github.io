# Set up Contact me

The portfolio’s **Contact me** letter sends inquiries to **Contact form** in Formward’s **The Attic** workspace. The public endpoint is included in the Vite and Docker builds. Manage the notification inbox in Formward. To check the connection, see **Verify delivery** below.

Use steps 1–3 if you switch services. To enable the optional email-app draft, set only `VITE_BUSINESS_EMAIL` to a public contact address. To disable direct submissions for a build, set `VITE_MAIL_ENDPOINT` to an empty value.

## 1. Choose the receiving inbox

Use a mailbox or forwarding alias you control. If you are setting up a new domain mailbox, complete the domain verification and MX records supplied by your mail host. Send an ordinary email from a different account and confirm you receive it before connecting the form.

## 2. Create a hosted form

One compatible option is Formward. Its public endpoint accepts this project’s JSON fields and returns the success flag the letter form expects. [Formward’s contact form API guide](https://formward.eu/use-cases/contact-form-api)

1. Create a form in your provider dashboard. Set its notification recipient to the inbox from step 1, complete any verification, and enable submission notifications.
2. Copy the form’s public submission URL. For Formward it looks like `https://forms.formward.eu/f/YOUR_FORM_ID`.
3. In the allowed origins, enter the exact production origin and the local origin printed by Vite, including its port. Each scheme, hostname and port combination is distinct. A portfolio hosted under a subdirectory uses the origin without the path.
4. Keep the honeypot and provider rate limits enabled. The current form sends an empty `_gotcha` and supplies no CAPTCHA token. If your provider requires one, integrate its challenge before enabling that requirement.

## 3. Configure Vite

Create `.env.local` alongside `package.json`. Replace the sample values with your own.

```dotenv
VITE_MAIL_ENDPOINT=https://forms.formward.eu/f/YOUR_FORM_ID
VITE_BUSINESS_EMAIL=you@example.com
```

The endpoint enables **Send inquiry**. The address enables **Open email draft** and is visible to visitors. Either setting can be used independently. Keep management tokens, SMTP passwords and mail-provider keys in your provider dashboard or server environment. Vite embeds every exposed setting into the public bundle.

Restart the dev server after editing the file. For static hosting, set the same public values in the build environment and run `npm run build`. A new bundle is required whenever either value changes.

### Docker or Fly.io builds

The project’s `.dockerignore` excludes local env files. Its Nginx image serves the already-built bundle. To supply the settings on this path, add these declarations in the Dockerfile’s **Node build stage**, immediately before `RUN npm run build`:

```dockerfile
ARG VITE_MAIL_ENDPOINT
ARG VITE_BUSINESS_EMAIL
```

Pass the public values with Docker’s `--build-arg` options. For Fly, you can put them under `[build.args]` in `fly.toml` for your next deployment. Keep the existing `[build]` section.

```toml
[build.args]
  VITE_MAIL_ENDPOINT = "https://forms.formward.eu/f/YOUR_FORM_ID"
  VITE_BUSINESS_EMAIL = "you@example.com"
```

## 4. Verify delivery

1. Open the computer, select **Contact me**, and submit a uniquely worded test from an address you can reply to. Enter a name and a message of at least ten characters.
2. Confirm the CRT reports acceptance, then locate the same submission in the provider dashboard and the notification in your recipient inbox. Check spam if needed. Test the reply destination.
3. If you enabled **Open email draft**, verify that it opens your mail application with the intended recipient and message. Sending that draft is a separate action.

| Symptom | What to check |
| --- | --- |
| Direct delivery is offline | Check the endpoint URL, restart Vite or rebuild, and confirm you are serving the new bundle. |
| Delivery could not be confirmed | Inspect the browser Network panel. Check the OPTIONS preflight, allowed origin, POST response body, redirects and the 15-second timeout. Look in the provider dashboard before retrying a timed-out request. |
| Too many requests | Wait for the provider’s rate-limit window. |
| Service accepted the inquiry but the inbox is empty | Check the dashboard submission, notification settings, recipient verification, forwarding and spam folder. |

## Using your own endpoint

The CRT POSTs JSON with `Accept: application/json`, `Content-Type: application/json`, and omitted credentials. A separate origin must serve the browser’s OPTIONS preflight and include CORS headers on the POST response. The current Nginx configuration serves static files. A custom endpoint requires a separate handler.

```json
{"name":"Test Visitor","email":"visitor@example.com","message":"Testing my contact form.","_gotcha":""}
```

Validate trimmed name (1–80 characters), email (valid, up to 140), message (10–2000) and the empty honeypot on the server. Bound the request size, rate-limit submissions, and set a sending quota. Use a fixed verified sender and recipient, with the validated visitor email as Reply-To. Reject newline characters in header fields.

Return a 2xx JSON response containing `{"ok":true}` once the service accepts the inquiry. Return HTTP 429 for rate limits and a non-success response on failure. The CRT retains the draft on failure.
