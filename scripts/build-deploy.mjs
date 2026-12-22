#!/usr/bin/env node
/**
 * Build a Cloudflare Pages Direct Upload bundle in deploy-bundle/.
 *
 * Output:
 *   deploy-bundle/index.html, app.js, styles.css, sample.mp4   static assets
 *   deploy-bundle/_worker.bundle                               compiled Functions
 *   deploy-bundle/_routes.json                                 Functions routes
 *   deploy-bundle/asset-manifest.json                          path -> asset hash
 *   deploy-bundle/MANIFEST.md                                  API upload instructions
 */

import { spawnSync } from "node:child_process";
import { createBLAKE3 } from "hash-wasm";
import {
  cpSync,
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  rmSync,
  statSync,
  writeFileSync,
} from "node:fs";
import { dirname, extname, join, relative, resolve, sep } from "node:path";
import { fileURLToPath } from "node:url";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const publicDir = join(root, "public");
const functionsDir = join(root, "functions");
const outDir = join(root, "deploy-bundle");

const NON_ASSET_FILES = new Set([
  "_worker.bundle",
  "_routes.json",
  "MANIFEST.md",
  "asset-manifest.json",
]);

const CONTENT_TYPES = {
  ".html": "text/html",
  ".js": "text/javascript",
  ".css": "text/css",
  ".mp4": "video/mp4",
  ".json": "application/json",
  ".svg": "image/svg+xml",
  ".png": "image/png",
  ".jpg": "image/jpeg",
  ".jpeg": "image/jpeg",
  ".webp": "image/webp",
  ".ico": "image/x-icon",
  ".txt": "text/plain",
  ".map": "application/json",
};

function contentTypeFor(filePath) {
  return CONTENT_TYPES[extname(filePath).toLowerCase()] || "application/octet-stream";
}

function walkFiles(dir, files = []) {
  for (const name of readdirSync(dir)) {
    const full = join(dir, name);
    const stat = statSync(full);
    if (stat.isDirectory()) walkFiles(full, files);
    else files.push(full);
  }
  return files;
}

async function hashFile(hasher, filePath) {
  const bytes = readFileSync(filePath);
  const base64Contents = bytes.toString("base64");
  const extension = extname(filePath).slice(1);
  const hash = hasher.init().update(base64Contents).update(extension).digest("hex").slice(0, 32);
  return { bytes, base64Contents, extension, hash };
}

function runWrangler(args) {
  const result = spawnSync("npx", ["wrangler", ...args], {
    cwd: root,
    stdio: "inherit",
    env: process.env,
  });
  if (result.status !== 0) {
    throw new Error(`wrangler ${args.join(" ")} failed with exit ${result.status}`);
  }
}

function writeManifestMarkdown({ assets, routesJson, workerBundleBytes }) {
  const manifestObject = Object.fromEntries(
    assets.map((asset) => [`/${asset.path}`, asset.hash]),
  );
  const manifestJson = JSON.stringify(manifestObject, null, 2);
  const assetRows = assets
    .map(
      (asset) =>
        `| \`/${asset.path}\` | \`${asset.hash}\` | \`${asset.contentType}\` | ${asset.size} |`,
    )
    .join("\n");

  const markdown = `# Direct Upload bundle for \`adora-grok\`

This folder is a ready-to-upload Cloudflare Pages Direct Upload bundle for the existing project **adora-grok** (\`adora-grok.pages.dev\`).

Rebuild it from the repo root with:

\`\`\`bash
npm install
npm run build:deploy
\`\`\`

## What to upload

| Path in this folder | Role |
|---|---|
| \`index.html\`, \`app.js\`, \`styles.css\`, \`sample.mp4\` | Static assets. Hash them, upload the missing ones, and list them in the deployment \`manifest\`. |
| \`_worker.bundle\` | Compiled Pages Functions. Attach as a **file part** on \`POST .../deployments\`. Do **not** put it in the asset manifest. |
| \`_routes.json\` | Functions routing table. Attach as a **file part** on \`POST .../deployments\`. Do **not** put it in the asset manifest. |
| \`asset-manifest.json\` | Precomputed \`manifest\` object for this exact bundle. Not uploaded as a site asset. |
| \`MANIFEST.md\` | These instructions. Not uploaded as a site asset. |

Current static assets:

| URL path | Hash | Content-Type | Bytes |
|---|---|---|---|
${assetRows}

Current \`_routes.json\`:

\`\`\`json
${routesJson.trim()}
\`\`\`

\`_worker.bundle\` is ${workerBundleBytes} bytes. It is itself a \`multipart/form-data\` body produced by \`wrangler pages functions build --outfile\`. Upload the file bytes unchanged.

The Pages project already has the \`VIDEOS\` R2 binding and environment variables. This Direct Upload does not need to resend those settings. \`R2_ACCESS_KEY_ID\` and \`R2_SECRET_ACCESS_KEY\` still have to be present on the project before real (non-mock) video jobs can presign URLs.

Turnstile is optional and off by default. \`GET /api/config\` returns \`TURNSTILE_SITE_KEY\` only when \`TURNSTILE_ENABLED\` is \`1\` and both Turnstile keys are set; otherwise it returns an empty \`turnstileSiteKey\`, the page shows no widget, and \`POST /api/request\` does not require a token.

## Auth

Use a Cloudflare API token with **Pages Write** (Account → Cloudflare Pages → Edit).

| Call | Authorization |
|---|---|
| \`GET .../upload-token\` | \`Authorization: Bearer $CLOUDFLARE_API_TOKEN\` |
| \`POST /pages/assets/check-missing\` | \`Authorization: Bearer $UPLOAD_JWT\` |
| \`POST /pages/assets/upload\` | \`Authorization: Bearer $UPLOAD_JWT\` |
| \`POST /pages/assets/upsert-hashes\` | \`Authorization: Bearer $UPLOAD_JWT\` |
| \`POST .../deployments\` | \`Authorization: Bearer $CLOUDFLARE_API_TOKEN\` |

\`$UPLOAD_JWT\` is the short-lived JWT from \`result.jwt\` of the upload-token call. Do not send the account API token to \`/pages/assets/*\`.

Base URL: \`https://api.cloudflare.com/client/v4\`

Set:

\`\`\`bash
export ACCOUNT_ID="<cloudflare account id>"
export PROJECT_NAME="adora-grok"
export CLOUDFLARE_API_TOKEN="<pages write token>"
\`\`\`

## How file hashes are computed

Each static asset ID is the first 32 lowercase hex characters of BLAKE3 over the concatenation of:

1. the standard Base64 encoding of the raw file bytes (no line breaks)
2. the file extension **without** the leading dot (\`html\`, \`js\`, \`css\`, \`mp4\`, or \`\` if the file has no extension)

\`\`\`
hash = BLAKE3( base64(file_bytes) + extension ).hex().slice(0, 32)
\`\`\`

Worked example from the Cloudflare API docs: a file named \`hello.txt\` whose bytes are \`Hello, World!\` with no trailing newline hashes to \`7d210d8a1c7bde2e87e5d0e0a8d701ba\`.

Rules:

- Hash values must match \`^[0-9a-f]{32}$\`.
- Manifest keys must start with \`/\`, for example \`/index.html\`. Keys without the leading slash can deploy with HTTP 200 and then 404 when served.
- Including the extension prevents two files with identical bytes and different extensions from colliding.
- Recompute hashes if any static file in this folder changes. \`asset-manifest.json\` is only valid for the files committed next to it.

Node example:

\`\`\`js
import { createBLAKE3 } from "hash-wasm";
import { readFileSync } from "node:fs";
import { extname } from "node:path";

const hasher = await createBLAKE3();
function pagesAssetHash(filePath) {
  const base64Contents = readFileSync(filePath).toString("base64");
  const extension = extname(filePath).slice(1);
  return hasher.init().update(base64Contents).update(extension).digest("hex").slice(0, 32);
}
\`\`\`

## Direct Upload API sequence

### 1. Get an upload token

\`\`\`bash
UPLOAD_JWT=$(curl -sS \\
  "https://api.cloudflare.com/client/v4/accounts/$ACCOUNT_ID/pages/projects/$PROJECT_NAME/upload-token" \\
  -H "Authorization: Bearer $CLOUDFLARE_API_TOKEN" \\
  | python3 -c "import json,sys; print(json.load(sys.stdin)['result']['jwt'])")
\`\`\`

\`\`\`http
GET /accounts/{account_id}/pages/projects/{project_name}/upload-token
Authorization: Bearer $CLOUDFLARE_API_TOKEN
\`\`\`

### 2. Check which hashes are missing

Send every static-asset hash from \`asset-manifest.json\`. The response \`result\` is the subset that still needs to be uploaded.

\`\`\`http
POST /pages/assets/check-missing
Authorization: Bearer $UPLOAD_JWT
Content-Type: application/json

{"hashes":["<hash>", "..."]}
\`\`\`

\`\`\`bash
curl -sS "https://api.cloudflare.com/client/v4/pages/assets/check-missing" \\
  -H "Authorization: Bearer $UPLOAD_JWT" \\
  -H "Content-Type: application/json" \\
  -d '{"hashes":${JSON.stringify(assets.map((asset) => asset.hash))}}'
\`\`\`

### 3. Upload missing assets

\`POST /pages/assets/upload\` takes a JSON array. Each item is:

- \`key\`: the 32-character hash
- \`value\`: Base64 file contents
- \`base64\`: \`true\`
- \`metadata.contentType\`: the MIME type from the table above

\`\`\`http
POST /pages/assets/upload
Authorization: Bearer $UPLOAD_JWT
Content-Type: application/json

[
  {
    "key": "<hash>",
    "value": "<base64 file bytes>",
    "metadata": { "contentType": "text/html" },
    "base64": true
  }
]
\`\`\`

This site is small enough to upload every missing file in one request. A successful response looks like:

\`\`\`json
{
  "success": true,
  "result": {
    "successful_key_count": 4,
    "unsuccessful_keys": []
  }
}
\`\`\`

If \`unsuccessful_keys\` is not empty, retry those files before creating the deployment. A manifest that references a hash that was never uploaded serves HTTP 500 with an empty body.

### 4. Upsert hashes

Register every static-asset hash, including ones that \`check-missing\` said were already present, so later deployments can skip them.

\`\`\`http
POST /pages/assets/upsert-hashes
Authorization: Bearer $UPLOAD_JWT
Content-Type: application/json

{"hashes":["<hash>", "..."]}
\`\`\`

A successful response is \`{ "success": true }\` with no \`result\` field.

\`\`\`bash
curl -sS "https://api.cloudflare.com/client/v4/pages/assets/upsert-hashes" \\
  -H "Authorization: Bearer $UPLOAD_JWT" \\
  -H "Content-Type: application/json" \\
  -d '{"hashes":${JSON.stringify(assets.map((asset) => asset.hash))}}'
\`\`\`

### 5. Create the deployment

\`\`\`http
POST /accounts/{account_id}/pages/projects/{project_name}/deployments
Authorization: Bearer $CLOUDFLARE_API_TOKEN
Content-Type: multipart/form-data
\`\`\`

Multipart fields:

| Field | How to send it |
|---|---|
| \`manifest\` | **Plain text** field whose value is the JSON object mapping \`"/index.html"\` etc. to hashes. Do **not** attach \`manifest\` as a file or named Blob; Direct Upload projects reject that with HTTP 400 (\`8000096\`). |
| \`_worker.bundle\` | File part with filename \`_worker.bundle\`. |
| \`_routes.json\` | File part with filename \`_routes.json\`. Pages ignores this file if it is sent as a plain text field. |
| \`branch\` | Optional plain text. Send \`main\` for production if that is the project's production branch. Omitting \`branch\` uses the project's production branch. |

\`manifest\` for this bundle:

\`\`\`json
${manifestJson}
\`\`\`

Use \`--form-string\` for \`manifest\` so it is a plain text field, not a file part:

\`\`\`bash
curl -sS -X POST \\
  "https://api.cloudflare.com/client/v4/accounts/$ACCOUNT_ID/pages/projects/$PROJECT_NAME/deployments" \\
  -H "Authorization: Bearer $CLOUDFLARE_API_TOKEN" \\
  --form-string "manifest=$(tr -d '\\n' < deploy-bundle/asset-manifest.json)" \\
  -F "_worker.bundle=@deploy-bundle/_worker.bundle;filename=_worker.bundle" \\
  -F "_routes.json=@deploy-bundle/_routes.json;filename=_routes.json;type=application/json" \\
  -F "branch=main"
\`\`\`

Run that command from the repository root so the \`@deploy-bundle/...\` paths resolve. A successful response includes \`result.url\` and \`result.uses_functions: true\`.

Do not upload \`MANIFEST.md\` or \`asset-manifest.json\` as static assets, and do not put \`_worker.bundle\` or \`_routes.json\` in \`manifest\`.
`;

  writeFileSync(join(outDir, "MANIFEST.md"), markdown);
  writeFileSync(join(outDir, "asset-manifest.json"), `${manifestJson}\n`);
}

async function main() {
  if (!existsSync(publicDir) || !existsSync(functionsDir)) {
    throw new Error("Expected public/ and functions/ in the repository root.");
  }

  rmSync(outDir, { recursive: true, force: true });
  mkdirSync(outDir, { recursive: true });
  cpSync(publicDir, outDir, { recursive: true });

  runWrangler([
    "pages",
    "functions",
    "build",
    "functions",
    "--outfile",
    "deploy-bundle/_worker.bundle",
    "--output-routes-path",
    "deploy-bundle/_routes.json",
    "--compatibility-date",
    "2025-12-01",
  ]);

  if (!existsSync(join(outDir, "_worker.bundle"))) {
    throw new Error("wrangler did not write deploy-bundle/_worker.bundle");
  }
  if (!existsSync(join(outDir, "_routes.json"))) {
    throw new Error("wrangler did not write deploy-bundle/_routes.json");
  }

  const hasher = await createBLAKE3();
  const assets = [];
  for (const filePath of walkFiles(outDir).sort()) {
    const rel = relative(outDir, filePath).split(sep).join("/");
    if (NON_ASSET_FILES.has(rel)) continue;
    const hashed = await hashFile(hasher, filePath);
    assets.push({
      path: rel,
      hash: hashed.hash,
      contentType: contentTypeFor(filePath),
      size: hashed.bytes.length,
    });
  }

  writeManifestMarkdown({
    assets,
    routesJson: readFileSync(join(outDir, "_routes.json"), "utf8"),
    workerBundleBytes: statSync(join(outDir, "_worker.bundle")).size,
  });

  console.log(`Wrote ${assets.length} static assets to deploy-bundle/`);
  for (const asset of assets) {
    console.log(`  /${asset.path}  ${asset.hash}`);
  }
}

main().catch((error) => {
  console.error(error.message || error);
  process.exit(1);
});
