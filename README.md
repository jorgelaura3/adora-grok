# Grok Video Generator

> Adora AI, the marketing-video studio, is a separate app in [studio/](studio/README.md) (guide in Spanish).

A stateless, database-free web app: a visitor submits a prompt, a Cloudflare Pages Function hands the job to a Grok Bot over a signed webhook, the bot uploads an `.mp4` (or an error JSON) straight into R2 with a presigned URL, and the browser polls until the file exists and then plays it.

Host: **Cloudflare Pages + Pages Functions + R2**. This repo is the application code only.

## What you need before production

Create these while you deploy (local mock mode does not need them):

1. A **Cloudflare account** (Pages, R2, Turnstile, and WAF).
2. A **domain on Cloudflare** if you want the recommended custom hostname for public video playback. `r2.dev` is rate-limited and is not for production.
3. A **Grok Bot** that can run one webhook-triggered routine (see [docs/grok-bot-routine.md](docs/grok-bot-routine.md)).

## Architecture

```
Browser  →  POST /api/request  →  Pages Function
                                      │ validates prompt + Turnstile
                                      │ job_id = UUID
                                      │ presigns PUT URLs (aws4fetch, 1 hour)
                                      │ HMAC-signs and POSTs the Grok Bot webhook
                                      ▼
                                 Grok Bot routine
                                      │ generates the clip
                                      │ PUT {job_id}.mp4  or  {job_id}.error.json
                                      ▼
Browser  →  GET /api/status     →  R2 binding head()
Browser  →  GET /api/download   →  302 to a presigned GET (attachment)
```

R2 object existence is the source of truth. The browser keeps the newest 20 jobs in `localStorage`.

## Local development

```bash
npm install
cp .dev.vars.example .dev.vars
# .dev.vars.example already sets MOCK_WEBHOOK=1
npm run dev
```

`wrangler pages dev` serves the UI at [http://localhost:8788](http://localhost:8788).

With `MOCK_WEBHOOK=1`, `POST /api/request` skips Turnstile and the real webhook. After about 2.5 seconds the Function writes `public/sample.mp4` into the local R2 binding, so you can submit a prompt and watch the player without Cloudflare credentials or a bot. Include the word `fail` in the prompt to exercise the error path.

```bash
npm test
```

### Fake bot (real presigned URLs)

When you have real R2 credentials and a captured webhook payload:

```bash
node scripts/fake-bot.mjs job.json
node scripts/fake-bot.mjs --fail --error-url "$ERROR_URL"
```

The script PUTs `fixtures/sample.mp4` with `Content-Type: video/mp4`, which must match the signed header.

## Setup checklist

From the project plan:

1. Create R2 bucket `grok-videos`, add a custom domain, add a 7-day lifecycle rule.
2. Create an R2 API token scoped to that bucket (Object Read & Write).
3. Create the Grok Bot from the template → copy its webhook URL; generate a signing secret and register it on the routine.
4. Create a Turnstile widget for the Pages domain.
5. Deploy the repo to Cloudflare Pages, add the R2 binding and all env vars.
6. Add the WAF rate-limit rule on `/api/request` (for example 5 requests / 10 minutes per IP).
7. Smoke test: submit a prompt → video appears; force a failure (bad prompt) → error shows; call `/api/request` without Turnstile → 403.

### Pages environment variables

Set these in the Pages project (encrypted secrets where noted). The R2 binding name must be `VIDEOS`.

| Name | Purpose |
|---|---|
| `GROK_BOT_WEBHOOK_URL` | Grok Bot routine webhook URL |
| `GROK_BOT_SIGNING_SECRET` | Shared HMAC secret (secret) |
| `R2_ACCOUNT_ID` | Cloudflare account ID |
| `R2_ACCESS_KEY_ID` | R2 API token key, scoped to `grok-videos` (secret) |
| `R2_SECRET_ACCESS_KEY` | R2 API token secret (secret) |
| `R2_BUCKET_NAME` | `grok-videos` |
| `R2_PUBLIC_URL` | Public bucket URL on the custom domain, no trailing slash |
| `TURNSTILE_SECRET_KEY` | Turnstile server key (secret) |
| `TURNSTILE_SITE_KEY` | Turnstile public site key |

Do **not** set `MOCK_WEBHOOK` in production.

S3 endpoint used for presigning: `https://${R2_ACCOUNT_ID}.r2.cloudflarestorage.com/${R2_BUCKET_NAME}/<key>` (region `auto`, service `s3`).

CORS on the bucket is not required: playback is a media GET, and the bot PUTs from the server.

## Deploy

Direct Upload bundle (no Wrangler login required to *build* it):

```bash
npm install
npm run build:deploy
```

That writes `deploy-bundle/` with the static assets, compiled `_worker.bundle`, `_routes.json`, and `MANIFEST.md`. Follow `deploy-bundle/MANIFEST.md` to upload through the Cloudflare Pages API.

Wrangler deploy, if you have credentials:

```bash
npx wrangler login
npx wrangler pages deploy
```

Or connect the Git repo in the Cloudflare dashboard (Pages → Create → Connect to Git). Build output directory: `public`. No build command is required.

`wrangler.toml` already declares `pages_build_output_dir = "public"` and the `VIDEOS` R2 binding.

Turnstile is optional and off by default. It is enforced only when `TURNSTILE_ENABLED` is `1` and both `TURNSTILE_SITE_KEY` and `TURNSTILE_SECRET_KEY` are set. Otherwise `GET /api/config` returns an empty `turnstileSiteKey`, the page shows no widget, and `POST /api/request` does not require a token.

## HTTP API

### `POST /api/request`

Body: `{ "prompt": "...", "turnstileToken": "..." }`

- `400` invalid JSON or prompt
- `403` Turnstile failed
- `502` `{ "error": "Video service unavailable, try again" }` if presigning or the webhook fails
- `202` `{ "job_id": "<uuid>", "status": "processing" }`

Prompt rules: trim, strip control characters, length 1–500.

### `GET /api/status?job_id=`

- `400` if `job_id` is not a UUID v4
- `{ "status": "processing" }`
- `{ "status": "completed", "video_url": "...", "download_url": "/api/download?job_id=..." }`
- `{ "status": "failed", "error": "..." }`

Responses send `Cache-Control: no-store`. Status uses `env.VIDEOS.head`, not the public bucket URL.

### `GET /api/download?job_id=`

`302` to a presigned GET (300 s) with

`response-content-disposition=attachment; filename="grok-video-<first 8 chars of job_id>.mp4"`.

`<a download>` is ignored for cross-origin URLs, so the button goes through this endpoint.

## Webhook payload and signature

The Function POSTs to `GROK_BOT_WEBHOOK_URL` with a 10 second timeout:

```http
POST <GROK_BOT_WEBHOOK_URL>
Content-Type: application/json
X-Signature: t=<unix>,v1=<hex>
```

Raw body (this exact string is what gets signed):

```json
{
  "job_id": "550e8400-e29b-41d4-a716-446655440000",
  "prompt": "A paper boat drifting down a rain-soaked city street at dusk",
  "upload_url": "https://<ACCOUNT_ID>.r2.cloudflarestorage.com/grok-videos/<job_id>.mp4?X-Amz-...",
  "error_url": "https://<ACCOUNT_ID>.r2.cloudflarestorage.com/grok-videos/<job_id>.error.json?X-Amz-...",
  "created_at": "2026-12-22T11:00:00.000Z"
}
```

Signature:

```
X-Signature: t=<unix>,v1=<hex hmac_sha256(secret, t + "." + rawBody)>
```

- `t` is Unix time in seconds.
- `v1` is the lowercase hex HMAC-SHA256 of the ASCII string `t + "." + rawBody`, keyed with `GROK_BOT_SIGNING_SECRET`.
- HMAC uses Web Crypto. The bot (or its webhook verifier) must hash the raw body bytes, not a re-serialized object.

The bot must PUT the video with `Content-Type: video/mp4` and the error file with `Content-Type: application/json`. Those headers are included in the presigned signatures.

Full bot-side instructions: [docs/grok-bot-routine.md](docs/grok-bot-routine.md).

## Deviations from the plan

- `GET /api/config` exposes the Turnstile site key (and the mock flag) so the static page can render the widget without baking the key into HTML.
- `GET /api/video?job_id=` streams the MP4 from the R2 binding. Status uses this URL when `R2_PUBLIC_URL` is unset, which is what local mock mode needs. Production should set `R2_PUBLIC_URL` so playback uses the custom domain.
- In mock mode, `/api/download` streams from the R2 binding instead of redirecting to a presigned GET, because local `wrangler pages dev` has no real R2 S3 credentials.
- Mock mode auto-completes jobs by writing the sample MP4 into the local R2 binding. `scripts/fake-bot.mjs` is the manual stand-in when you have real presigned URLs.
- PUT presigning sets `allHeaders: true` so `Content-Type` is part of the signature, matching current Cloudflare R2 + aws4fetch guidance.
- Rate limiting is the Cloudflare WAF rule from the plan, not an in-Function counter (the app stays stateless).

## Out of scope (v1)

User accounts, payments, a job database, queues, video editing.
