<p align="center">
  <img src="./icon.svg" alt="CloudNest SDK" width="84" height="84" />
</p>

<h1 align="center">CloudNest Node.js SDK &amp; CLI</h1>

<p align="center">
  Official zero-dependency Node.js/TypeScript SDK and colored CLI for <a href="https://cloudnest.anbuinfosec.com.bd">CloudNest</a>.<br />
  Stream uploads and downloads up to <strong>100 GB</strong> with automatic Cloudflare speed-bypass, proxy fallback, parallel chunking, duplicate detection, and live progress/speed/ETA reporting.
</p>

<p align="center">
  <img alt="Version" src="https://img.shields.io/badge/version-1.0.0-2563eb?style=flat-square" />
  <img alt="Node" src="https://img.shields.io/badge/node-%3E%3D18.0.0-0ea5e9?style=flat-square" />
  <img alt="Dependencies" src="https://img.shields.io/badge/dependencies-0-16a34a?style=flat-square" />
  <img alt="TypeScript" src="https://img.shields.io/badge/TypeScript-ready-3178c6?style=flat-square" />
  <img alt="License" src="https://img.shields.io/badge/license-MIT-64748b?style=flat-square" />
</p>

---

## Highlights

- **Zero runtime dependencies** — uses native Node.js `http`, `https`, `fs`, and `fetch` with exact backpressure (no full-file RAM buffering).
- **100 GB single-file uploads** — automatic **Cloudflare speed-bypass direct streaming**, streaming proxy fallback, or parallel chunked mode.
- **Live progress, speed & ETA** — smoothed transfer rates in both SDK callbacks and the ANSI-colored CLI.
- **Smart preflight checks** — verifies auth, required Telegram channel membership, empty/missing/oversized files, and existing duplicates before uploading.
- **Full CloudNest API coverage** — files, downloads, folders, shares (with admin aliases, passwords, expiry & download limits), copy-to-drive, trash, stats, and API keys.
- **TypeScript-first** — ships full `.d.ts` declarations and typed errors (`CloudNestError`).

---

## Table of Contents

- [Requirements](#requirements)
- [Installation](#installation)
- [Authentication & Configuration](#authentication--configuration)
- [CLI Usage](#cli-usage)
  - [Account & System](#account--system)
  - [Files (Upload, Download, List, Delete, Trash)](#files)
  - [Folders & Sharing](#folders--sharing)
  - [API Keys](#api-keys)
  - [Upload, Share & Global Flags](#cli-flags-reference)
  - [Preflight & Duplicate Handling](#preflight--duplicate-handling)
- [SDK Usage (Node.js / TypeScript)](#sdk-usage)
  - [Quick Start](#quick-start)
  - [Upload Modes](#upload-modes)
  - [Cancel an Upload (`AbortController`)](#cancel-an-upload)
  - [Upload from Memory (`Buffer` / `Uint8Array`)](#upload-from-memory)
  - [Download with Progress](#download-with-progress)
  - [Check Duplicates Before Uploading](#check-duplicates-before-uploading)
  - [Folders, Shares & Copy-to-Drive](#folders-shares--copy-to-drive)
  - [Error Handling & Retries](#error-handling--retries)
- [API Method Reference](#api-method-reference)
- [Options & Types](#options--types)
- [Common Recipes](#common-recipes)
- [License](#license)

---

## Requirements

- **Node.js** `>= 18.0.0`
- A **CloudNest API key** (`cn_live_...`) — create one on your [CloudNest profile page](https://cloudnest.anbuinfosec.com.bd/profile).
- Membership in the required Telegram channel (verified automatically on upload).

> No domain setup is needed. Both the SDK and CLI default to **`https://cloudnest.anbuinfosec.com.bd`**.

---

## Installation

### Project dependency (SDK)

```bash
npm install cloudnest-sdk
```

### Global install (CLI)

```bash
npm install -g cloudnest-sdk
```

### One-off execution (no install)

```bash
npx cloudnest-sdk upload ./archive.zip --key cn_live_your_api_key
```

---

## Authentication & Configuration

The CLI resolves credentials in this order:

1. Command flag: `--key <cn_live_...>` (and optional `--url <baseUrl>`)
2. Environment variables: `CLOUDNEST_API_KEY` (and optional `CLOUDNEST_URL`)
3. Saved local config: `~/.cloudnestrc` (created by `cloudnest login`, stored with mode `0600`)

```bash
# Recommended: sign in once and save locally
cloudnest login --key cn_live_your_api_key

# Or use environment variables (great for CI/CD)
export CLOUDNEST_API_KEY="cn_live_your_api_key"
# export CLOUDNEST_URL="https://cloudnest.anbuinfosec.com.bd" # optional override
```

| Environment Variable | Description                                     | Default                                |
| -------------------- | ----------------------------------------------- | -------------------------------------- |
| `CLOUDNEST_API_KEY`  | API key (`cn_live_...`) or Bearer session token | —                                      |
| `CLOUDNEST_URL`      | Custom CloudNest server URL                     | `https://cloudnest.anbuinfosec.com.bd` |
| `NO_COLOR`           | Disable ANSI colors in CLI output               | unset                                  |

In the SDK, pass `apiKey` (and optionally `baseUrl`, `fetch`, `maxRetries`) directly to `new CloudNestClient(...)`.

---

## CLI Usage

```text
cloudnest <command> [options]
```

### Account & System

```bash
cloudnest login --key cn_live_...   # Verify & save API key to ~/.cloudnestrc
cloudnest logout                    # Remove ~/.cloudnestrc
cloudnest whoami                    # Show account, role, channel status & max upload size
cloudnest stats                     # Show storage used, file/folder counts, views & downloads
cloudnest health                    # Check server status, version & limits (no auth required)
cloudnest --help                    # Show full help
cloudnest --version                 # Show CLI version
```

### Files

```bash
# Upload one or multiple files (up to 100 GB each) with live progress bar, speed & ETA
cloudnest upload ./movie.mkv
cloudnest upload ./part1.zip ./part2.zip --folder <folderId> --private

# Upload & automatically generate a share link
cloudnest upload ./release.tar.zst --share --expires 24 --password secret --max-downloads 50

# Upload with custom share alias (admin only)
cloudnest upload ./README.md --share --alias readme.md

# Force parallel chunked upload (default 4 workers)
cloudnest upload ./backup.tar.zst --mode chunked --concurrency 6

# Force streaming proxy (skip direct speed-bypass)
cloudnest upload ./backup.tar.zst --no-bypass

# Skip Telegram completion notification
cloudnest upload ./logs.tar.gz --no-notify

# Handle duplicate filenames
cloudnest upload ./movie.mkv --force            # Always upload
cloudnest upload ./movie.mkv --skip-duplicates  # Silently skip if already in vault

# Download a file to disk (auto-names from server if outPath omitted)
cloudnest download <fileId>
cloudnest download <fileId> ./downloads/movie.mkv
cloudnest download <fileId> ./movie.mkv --proxy # Force Worker proxy instead of 302 bypass

# List & search files
cloudnest list
cloudnest list --limit 25 --search "backup" --category video --folder <folderId>

# Delete / Trash
cloudnest delete <fileId>              # Move to trash
cloudnest delete <fileId> --permanent  # Permanently delete
cloudnest trash                        # List trashed files & folders
cloudnest empty-trash                  # Permanently empty trash
```

### Folders & Sharing

```bash
# Folders
cloudnest mkdir "Backups"
cloudnest mkdir "2026" --parent <parentFolderId>
cloudnest folders
cloudnest folders --parent <parentFolderId>
cloudnest rmdir <folderId>              # Move folder to trash
cloudnest rmdir <folderId> --permanent  # Permanently delete folder

# Shares
cloudnest share <fileOrFolderId>
cloudnest share <folderId> --type folder --expires 48 --password secret
cloudnest share <fileId> --alias my-file --max-downloads 100
cloudnest shares                        # List active share links
cloudnest revoke-share <shareId>        # Revoke a share link

# Copy a shared file directly into your own drive
cloudnest copy <shareToken>
cloudnest copy <shareToken> --password secret --folder <folderId> --file <specificFileId>
```

### API Keys

```bash
cloudnest keys list
cloudnest keys create "CI Deploy Key"
cloudnest keys disable <keyId>
cloudnest keys enable <keyId>
cloudnest keys revoke <keyId>
```

### CLI Flags Reference

| Flag                  | Commands                  | Description                                                        |
| --------------------- | ------------------------- | ------------------------------------------------------------------ |
| `--folder <id>`       | `upload`, `list`, `copy`  | Target folder ID (interactive picker prompts if omitted on upload) |
| `--root`              | `upload`                  | Upload directly to root without showing the folder picker          |
| `--private`           | `upload`                  | Mark uploaded file as private (default: public)                    |
| `--mode <mode>`       | `upload`                  | `auto` \| `single` \| `stream` \| `chunked`                        |
| `--concurrency <n>`   | `upload`                  | Parallel workers for `chunked` mode (default: `4`)                 |
| `--no-bypass`         | `upload`                  | Skip Cloudflare direct speed-bypass and use stream proxy           |
| `--no-notify`         | `upload`                  | Disable Telegram notification on completion                        |
| `--force`             | `upload`                  | Upload even if a file with the same name already exists            |
| `--skip-duplicates`   | `upload`                  | Skip files that already exist without prompting                    |
| `--note <text>`       | `upload`                  | Optional file description/note                                     |
| `--share`             | `upload`                  | Auto-create a share link after upload completes                    |
| `--alias <name>`      | `upload`, `share`         | Custom share URL alias (admin only)                                |
| `--password <pw>`     | `upload`, `share`, `copy` | Share link password                                                |
| `--expires <hours>`   | `upload`, `share`         | Share link expiration in hours                                     |
| `--max-downloads <n>` | `upload`, `share`         | Maximum allowed downloads for the share                            |
| `--type <kind>`       | `share`                   | `file` (default) or `folder`                                       |
| `--file <id>`         | `copy`                    | Specific file ID when copying from a shared folder                 |
| `--proxy`             | `download`                | Force Worker proxy instead of direct 302 bypass                    |
| `--search <query>`    | `list`                    | Filter files by name                                               |
| `--category <cat>`    | `list`                    | Filter files by category                                           |
| `--limit <n>`         | `list`                    | Max number of results (default: `50`)                              |
| `--parent <id>`       | `mkdir`, `folders`        | Parent folder ID                                                   |
| `--permanent`         | `delete`, `rmdir`         | Permanently delete instead of moving to trash                      |
| `--key <cn_live_...>` | Global                    | Override API key                                                   |
| `--url <baseUrl>`     | Global                    | Override server base URL                                           |
| `-h`, `--help`        | Global                    | Show help text                                                     |
| `-v`, `--version`     | Global                    | Show installed version                                             |

### Preflight & Duplicate Handling

Before uploading, `cloudnest upload` automatically:

1. Verifies authentication and required Telegram channel membership.
2. Checks each local path exists, is a regular file, is non-empty (`> 0 B`), and does not exceed the server's max upload size (`100 GB`).
3. Calls `POST /api/files/check-duplicates` to detect files already present in your vault:
   - **Interactive terminal:** prompts `Still upload <name>? [y/N]`.
   - **Non-interactive (CI/scripts):** skips duplicates unless `--force` is passed.
   - Pass `--skip-duplicates` to always skip without prompting.

During upload, the CLI displays a live spinner, progress bar, percentage, bytes transferred, smoothed speed, ETA, and active transport badge (`⚡ DIRECT`, `⇄ STREAM`, `⊞ CHUNKED`, or `↑ SINGLE`).

---

## SDK Usage

### Quick Start

```ts
import { CloudNestClient } from "cloudnest-sdk";

const client = new CloudNestClient({
  apiKey: process.env.CLOUDNEST_API_KEY!, // cn_live_...
  // baseUrl is optional — defaults to https://cloudnest.anbuinfosec.com.bd
});

// Upload any file up to 100 GB with live progress, speed & ETA
const file = await client.uploadFile("./movie-6gb.mkv", {
  isPublic: true,
  description: "4K backup copy",
  onStatus: (msg) => console.log(msg),
  onProgress({
    percent,
    uploadedBytes,
    totalBytes,
    speedBps,
    etaSeconds,
    mode,
  }) {
    const mbps = (speedBps / (1024 * 1024)).toFixed(2);
    const eta = etaSeconds === null ? "--" : `${Math.ceil(etaSeconds)}s`;
    process.stdout.write(
      `\r[${mode}] ${percent.toFixed(1)}% (${mbps} MB/s, ETA ${eta}) ${uploadedBytes}/${totalBytes}`,
    );
  },
});

console.log("\nUploaded:", file.download_url);

// Create a share link
const { share } = await client.createShare({
  resourceType: "file",
  resourceId: file.id,
  expiresInHours: 24,
  password: "secret",
  maxDownloads: 20,
});

console.log("Share URL:", share.share_url);
```

### Upload Modes

| Mode               | CLI Badge   | Behavior                                                                                                                               |
| ------------------ | ----------- | -------------------------------------------------------------------------------------------------------------------------------------- |
| `auto` _(default)_ | varies      | Uses `single` for files `<= 25 MB`, and `direct-bypass` (with automatic fallback to `stream-proxy`) for larger files up to **100 GB**. |
| `single`           | `↑ SINGLE`  | Forces single-request multipart upload (`POST /api/upload`).                                                                           |
| `stream`           | `⇄ STREAM`  | Streams directly through `PUT /api/upload/stream/:id` (zero D1 blobs, up to **100 GB**).                                               |
| `chunked`          | `⊞ CHUNKED` | Uploads slices in parallel (`concurrency`, default `4`) with automatic retries.                                                        |

### Cancel an Upload

```ts
const controller = new AbortController();
setTimeout(() => controller.abort(), 30_000); // cancel after 30s

await client.uploadFile("./large.iso", {
  signal: controller.signal,
});
```

### Upload from Memory

```ts
const payload = Buffer.from(JSON.stringify({ hello: "world" }, null, 2));

const file = await client.uploadBuffer(payload, "hello.json", {
  mimeType: "application/json",
  isPublic: false,
  telegramNotify: false,
});
```

### Download with Progress

```ts
const savedPath = await client.downloadFile(file.id, "./downloads/movie.mkv", {
  // proxy: true, // optional: force Worker proxy instead of 302 speed-bypass
  onProgress({ percent, downloadedBytes, totalBytes, speedBps, etaSeconds }) {
    const mbps = (speedBps / (1024 * 1024)).toFixed(2);
    const eta = etaSeconds === null ? "--" : `${Math.ceil(etaSeconds)}s`;
    process.stdout.write(
      `\r${percent.toFixed(1)}% (${mbps} MB/s, ETA ${eta}) ${downloadedBytes}/${totalBytes}`,
    );
  },
});

console.log("\nSaved to:", savedPath);
```

### Check Duplicates Before Uploading

```ts
import fs from "node:fs";
import path from "node:path";

const filePath = "./archive.zip";
const stat = await fs.promises.stat(filePath);
const { duplicates } = await client.checkDuplicates([
  { name: path.basename(filePath), size: stat.size },
]);

if (duplicates.length > 0) {
  console.log("Already in vault:", duplicates[0].existingId);
} else {
  await client.uploadFile(filePath);
}
```

### Folders, Shares & Copy-to-Drive

```ts
// Create a folder and upload inside it
const { folder } = await client.createFolder("Releases");
const file = await client.uploadFile("./app.zip", { folderId: folder.id });

// Share the folder
const { share } = await client.createShare({
  resourceType: "folder",
  resourceId: folder.id,
  expiresInHours: 72,
});

// Copy someone else's shared file into your own drive
const { file: copied } = await client.copySharedFile(share.token, {
  fileId: file.id,
  folderId: null,
});
```

### Error Handling & Retries

Transient HTTP errors (`429`, `502`, `503`, `504`) and network hiccups are retried automatically with linear backoff up to `maxRetries` (default `3`). Non-retryable API errors throw `CloudNestError`:

```ts
import { CloudNestClient, CloudNestError } from "cloudnest-sdk";

try {
  await client.getFile("non-existent-id");
} catch (err) {
  if (err instanceof CloudNestError) {
    console.error(`API error ${err.status} [${err.code}]: ${err.message}`);
  } else {
    throw err;
  }
}
```

---

## API Method Reference

### System, Auth & Profile

| Method           | Description                                                        |
| ---------------- | ------------------------------------------------------------------ |
| `health()`       | Public health check, version, max upload size, required channel    |
| `whoami()`       | Authenticated user info, role, channel membership & server config  |
| `checkChannel()` | Live re-check of required Telegram channel membership              |
| `stats()`        | Vault storage usage, file/folder counts, views, downloads & shares |

### API Keys

| Method                             | Description                                         |
| ---------------------------------- | --------------------------------------------------- |
| `listApiKeys()`                    | List all API keys on your account                   |
| `createApiKey(name)`               | Create a new API key (returns `{ apiKey, secret }`) |
| `setApiKeyEnabled(keyId, enabled)` | Enable or disable an existing API key               |
| `revokeApiKey(keyId)`              | Permanently revoke an API key                       |

### Uploads & Downloads

| Method                                     | Description                                               |
| ------------------------------------------ | --------------------------------------------------------- |
| `checkDuplicates(files)`                   | Check `{ name, size }[]` for existing files in your vault |
| `uploadFile(filePath, options?)`           | Stream a local file from disk (up to **100 GB**)          |
| `uploadBuffer(data, filename, options?)`   | Upload an in-memory `Buffer` or `Uint8Array`              |
| `downloadFile(fileId, destPath, options?)` | Stream a file to disk with optional progress callback     |

### Files

| Method                           | Description                                                                        |
| -------------------------------- | ---------------------------------------------------------------------------------- |
| `listFiles(params?)`             | List/search files (`folderId`, `search`, `category`, `starred`, `limit`, `offset`) |
| `getFile(fileId)`                | Get full metadata for a single file                                                |
| `updateFile(fileId, updates)`    | Rename, move, edit description, toggle `is_public` or `is_starred`                 |
| `deleteFile(fileId, permanent?)` | Move file to trash or permanently delete                                           |

### Folders

| Method                               | Description                                      |
| ------------------------------------ | ------------------------------------------------ |
| `listFolders(params?)`               | List folders (`parentId`, `search`)              |
| `createFolder(name, parentId?)`      | Create a new folder (root if `parentId` omitted) |
| `deleteFolder(folderId, permanent?)` | Move folder to trash or permanently delete       |

### Shares & Trash

| Method                            | Description                                                                                                   |
| --------------------------------- | ------------------------------------------------------------------------------------------------------------- |
| `listShares()`                    | List active share links                                                                                       |
| `createShare(options)`            | Create a share link (`resourceType`, `resourceId`, `alias?`, `password?`, `expiresInHours?`, `maxDownloads?`) |
| `revokeShare(shareId)`            | Revoke a share link                                                                                           |
| `copySharedFile(token, options?)` | Copy a shared file into your own drive (`password?`, `fileId?`, `folderId?`)                                  |
| `listTrash()`                     | List trashed folders and files                                                                                |
| `emptyTrash()`                    | Permanently empty the trash                                                                                   |

---

## Options & Types

### `CloudNestOptions`

| Option       | Type           | Default                                | Description                                              |
| ------------ | -------------- | -------------------------------------- | -------------------------------------------------------- |
| `apiKey`     | `string`       | _(required)_                           | API key (`cn_live_...`) or Bearer session token          |
| `baseUrl`    | `string`       | `https://cloudnest.anbuinfosec.com.bd` | Custom server URL                                        |
| `fetch`      | `typeof fetch` | `globalThis.fetch`                     | Custom `fetch` implementation                            |
| `maxRetries` | `number`       | `3`                                    | Retry count for transient `429`/`502`/`503`/`504` errors |

### `UploadOptions`

| Option           | Type                                          | Default       | Description                                                                                                           |
| ---------------- | --------------------------------------------- | ------------- | --------------------------------------------------------------------------------------------------------------------- |
| `folderId`       | `string \| null`                              | `null`        | Target folder ID                                                                                                      |
| `isPublic`       | `boolean`                                     | `true`        | Public visibility                                                                                                     |
| `description`    | `string`                                      | —             | Optional file note/description                                                                                        |
| `filename`       | `string`                                      | basename      | Custom filename override                                                                                              |
| `mimeType`       | `string`                                      | auto-detected | Custom MIME type override                                                                                             |
| `bypass`         | `boolean`                                     | `true`        | Try Cloudflare speed-bypass direct upload first                                                                       |
| `mode`           | `'auto' \| 'single' \| 'stream' \| 'chunked'` | `'auto'`      | Upload strategy                                                                                                       |
| `concurrency`    | `number`                                      | `4`           | Parallel worker count for `chunked` mode                                                                              |
| `telegramNotify` | `boolean`                                     | `true`        | Send Telegram completion notification                                                                                 |
| `signal`         | `AbortSignal`                                 | —             | Cancel an in-flight upload                                                                                            |
| `onProgress`     | `(p: UploadProgress) => void`                 | —             | Live progress callback (`percent`, `uploadedBytes`, `totalBytes`, `speedBps`, `etaSeconds`, `elapsedSeconds`, `mode`) |
| `onStatus`       | `(message: string) => void`                   | —             | Status transition callback                                                                                            |

### `DownloadOptions`

| Option       | Type                            | Default | Description                                                                                                     |
| ------------ | ------------------------------- | ------- | --------------------------------------------------------------------------------------------------------------- |
| `proxy`      | `boolean`                       | `false` | Force Worker proxy instead of 302 speed-bypass redirect                                                         |
| `onProgress` | `(p: DownloadProgress) => void` | —       | Live progress callback (`percent`, `downloadedBytes`, `totalBytes`, `speedBps`, `etaSeconds`, `elapsedSeconds`) |

Exported TypeScript types include: `CloudNestOptions`, `UploadMode`, `UploadProgress`, `UploadOptions`, `DownloadProgress`, `DownloadOptions`, `CloudNestUser`, `CloudNestAuthMe`, `CloudNestHealth`, `CloudNestFile`, `CloudNestShare`, `CloudNestFolder`, `CloudNestStats`, `CloudNestApiKey`, `InitSessionResponse`, and `CloudNestError`.

---

## Common Recipes

### Automated CI/CD Backup Upload

```bash
export CLOUDNEST_API_KEY="cn_live_your_api_key"
cloudnest upload ./dist-backup.tar.zst \
  --private \
  --no-notify \
  --skip-duplicates \
  --folder "$BACKUP_FOLDER_ID"
```

### Force Streaming Proxy (Corporate Firewall / Strict Proxy)

```bash
cloudnest upload ./dataset.tar --no-bypass
```

```ts
await client.uploadFile("./dataset.tar", { mode: "stream", bypass: false });
```

### Disable ANSI Colors in Log Files

```bash
NO_COLOR=1 cloudnest list
```

---

## Links

- **Web App:** https://cloudnest.anbuinfosec.com.bd
- **Repository:** https://github.com/anbuinfosec/cloudnest-sdk
- **Issues:** https://github.com/anbuinfosec/cloudnest-sdk/issues
- **Author:** [Mohammad Alamin](https://github.com/anbuinfosec)

## License

MIT © Mohammad Alamin
