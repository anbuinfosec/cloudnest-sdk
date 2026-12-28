import fs from 'node:fs';
import http from 'node:http';
import https from 'node:https';
import path from 'node:path';
import {
  CloudNestError,
  type CloudNestApiKey,
  type CloudNestAuthMe,
  type CloudNestFile,
  type CloudNestFolder,
  type CloudNestHealth,
  type CloudNestOptions,
  type CloudNestShare,
  type CloudNestStats,
  type DownloadOptions,
  type InitSessionResponse,
  type UploadMode,
  type UploadOptions,
  type UploadProgress,
} from './types.js';

export * from './types.js';

const DEFAULT_BASE_URL = 'https://cloudnest.anbuinfosec.com.bd';
const SINGLE_UPLOAD_THRESHOLD = 25 * 1024 * 1024; // 25 MB

const MIME_BY_EXT: Record<string, string> = {
  mkv: 'video/x-matroska',
  mp4: 'video/mp4',
  mov: 'video/quicktime',
  avi: 'video/x-msvideo',
  webm: 'video/webm',
  mp3: 'audio/mpeg',
  flac: 'audio/flac',
  wav: 'audio/wav',
  jpg: 'image/jpeg',
  jpeg: 'image/jpeg',
  png: 'image/png',
  gif: 'image/gif',
  webp: 'image/webp',
  pdf: 'application/pdf',
  zip: 'application/zip',
  tar: 'application/x-tar',
  gz: 'application/gzip',
  zst: 'application/zstd',
  '7z': 'application/x-7z-compressed',
  rar: 'application/vnd.rar',
  txt: 'text/plain',
  md: 'text/markdown',
  json: 'application/json',
  csv: 'text/csv',
  apk: 'application/vnd.android.package-archive',
  iso: 'application/x-iso9660-image',
};

function inferMimeType(filename: string): string {
  const ext = path.extname(filename).replace(/^\./, '').toLowerCase();
  return MIME_BY_EXT[ext] || 'application/octet-stream';
}

class ProgressTracker {
  private startTime = Date.now();
  private lastTime = Date.now();
  private lastBytes = 0;
  private smoothedBps = 0;

  constructor(
    private totalBytes: number,
    private mode: UploadMode,
    private onProgress?: (progress: UploadProgress) => void
  ) {}

  reset(mode: UploadMode) {
    this.mode = mode;
    this.startTime = Date.now();
    this.lastTime = Date.now();
    this.lastBytes = 0;
    this.smoothedBps = 0;
  }

  update(uploadedBytes: number, force = false, statusLabel?: string) {
    if (!this.onProgress) return;
    const now = Date.now();
    const clamped = Math.min(this.totalBytes, Math.max(0, uploadedBytes));
    const elapsedSec = (now - this.lastTime) / 1000;
    const totalElapsedSec = Math.max(0.001, (now - this.startTime) / 1000);

    if (force || elapsedSec >= 0.2 || clamped >= this.totalBytes) {
      const delta = clamped - this.lastBytes;
      if (elapsedSec > 0 && delta >= 0) {
        const instant = delta / elapsedSec;
        this.smoothedBps = this.smoothedBps > 0 ? this.smoothedBps * 0.72 + instant * 0.28 : instant;
        this.lastTime = now;
        this.lastBytes = clamped;
      }

      const avgOrLive = this.smoothedBps > 0 ? this.smoothedBps : clamped / totalElapsedSec;
      const remaining = Math.max(0, this.totalBytes - clamped);
      const etaSeconds =
        avgOrLive > 1024 && remaining > 0
          ? remaining / avgOrLive
          : remaining === 0
            ? 0
            : null;
      const percent =
        this.totalBytes > 0 ? Math.min(100, Number(((clamped / this.totalBytes) * 100).toFixed(1))) : 100;

      this.onProgress({
        percent,
        uploadedBytes: clamped,
        totalBytes: this.totalBytes,
        speedBps: avgOrLive,
        etaSeconds,
        elapsedSeconds: totalElapsedSec,
        mode: this.mode,
        statusLabel,
      });
    }
  }
}

export class CloudNestClient {
  private readonly baseUrl: string;
  private readonly apiKey: string;
  private readonly fetchImpl: typeof globalThis.fetch;
  private readonly maxRetries: number;

  constructor(options: CloudNestOptions) {
    if (!options?.apiKey || !options.apiKey.trim()) {
      throw new Error('CloudNestClient requires a valid apiKey (create one on /profile).');
    }
    this.baseUrl = (options.baseUrl || DEFAULT_BASE_URL).replace(/\/+$/, '');
    this.apiKey = options.apiKey.trim();
    this.fetchImpl = options.fetch || globalThis.fetch;
    this.maxRetries = Math.max(1, options.maxRetries ?? 3);
  }

  private authHeaders(extra?: Record<string, string>): Record<string, string> {
    const isApiKey = this.apiKey.startsWith('cn_live_');
    return {
      ...(isApiKey ? { 'X-API-Key': this.apiKey } : { Authorization: `Bearer ${this.apiKey}` }),
      'X-Platform': 'nodejs-sdk',
      ...extra,
    };
  }

  private async request<T>(endpoint: string, init: RequestInit = {}, retries = this.maxRetries): Promise<T> {
    const url = endpoint.startsWith('http') ? endpoint : `${this.baseUrl}${endpoint}`;
    const headers = new Headers(init.headers);
    const auth = this.authHeaders();
    for (const [k, v] of Object.entries(auth)) {
      if (!headers.has(k)) headers.set(k, v);
    }

    let attempt = 0;
    while (true) {
      try {
        const res = await this.fetchImpl(url, { ...init, headers });
        const json = (await res.json().catch(() => null)) as {
          success?: boolean;
          data?: T;
          error?: string;
          code?: string;
        } | null;

        if (!res.ok || !json?.success) {
          const retryable = [429, 502, 503, 504].includes(res.status);
          if (retryable && attempt + 1 < retries && !init.signal?.aborted) {
            attempt++;
            await new Promise((r) => setTimeout(r, 800 * attempt));
            continue;
          }
          throw new CloudNestError(
            json?.error || `CloudNest API error (${res.status})`,
            res.status,
            json?.code
          );
        }
        return json.data as T;
      } catch (err) {
        if (err instanceof CloudNestError) throw err;
        if (init.signal?.aborted || attempt + 1 >= retries) throw err;
        attempt++;
        await new Promise((r) => setTimeout(r, 800 * attempt));
      }
    }
  }

  // ============================================================================
  // SYSTEM, AUTH & PROFILE
  // ============================================================================

  /** Check server health & limits (public) */
  async health(): Promise<CloudNestHealth> {
    return this.request('/api/health');
  }

  /** Get current authenticated user, channel status, and server config */
  async whoami(): Promise<CloudNestAuthMe> {
    return this.request('/api/auth/me');
  }

  /** Live re-check of required Telegram channel membership */
  async checkChannel(): Promise<{
    isMember: boolean;
    status: string;
    channel: string;
    channelUrl: string;
  }> {
    return this.request('/api/auth/check-channel');
  }

  /** Get vault storage & usage stats */
  async stats(): Promise<CloudNestStats> {
    return this.request('/api/stats');
  }

  // ============================================================================
  // API KEYS
  // ============================================================================

  async listApiKeys(): Promise<{ apiKeys: CloudNestApiKey[] }> {
    return this.request('/api/auth/api-keys');
  }

  async createApiKey(name: string): Promise<{ apiKey: CloudNestApiKey; secret: string }> {
    return this.request('/api/auth/api-keys', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ name }),
    });
  }

  async setApiKeyEnabled(keyId: string, enabled: boolean): Promise<{ id: string; is_enabled: boolean }> {
    return this.request(`/api/auth/api-keys/${encodeURIComponent(keyId)}`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ is_enabled: enabled }),
    });
  }

  async revokeApiKey(keyId: string): Promise<{ id: string }> {
    return this.request(`/api/auth/api-keys/${encodeURIComponent(keyId)}`, {
      method: 'DELETE',
    });
  }

  // ============================================================================
  // 100 GB UPLOADS & DOWNLOADS
  // ============================================================================

  /** Check whether filenames already exist in the user's vault */
  async checkDuplicates(
    files: { name: string; size: number }[]
  ): Promise<{ duplicates: { name: string; size: number; existingId: string; uploaded_at: number }[] }> {
    return this.request('/api/files/check-duplicates', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ files }),
    });
  }

  /** Upload a local file from disk (streams safely up to 100 GB with zero full-file buffering) */
  async uploadFile(filePath: string, options: UploadOptions = {}): Promise<CloudNestFile> {
    const resolved = path.resolve(filePath);
    const stat = await fs.promises.stat(resolved);
    if (!stat.isFile()) {
      throw new Error(`Path is not a file: ${resolved}`);
    }

    const filename = options.filename || path.basename(resolved);
    const mimeType = options.mimeType || inferMimeType(filename);
    const fileSize = stat.size;
    const requestedMode = options.mode || 'auto';

    // 1. Small files: single-request multipart upload
    if (requestedMode === 'single' || (requestedMode === 'auto' && fileSize <= SINGLE_UPLOAD_THRESHOLD)) {
      const tracker = new ProgressTracker(fileSize, 'single', options.onProgress);
      options.onStatus?.(`Uploading ${filename} (single request)...`);
      tracker.update(0, true, 'Uploading');
      const buf = await fs.promises.readFile(resolved);
      const form = new FormData();
      form.append('file', new Blob([buf], { type: mimeType }), filename);
      if (options.folderId) form.append('folder_id', options.folderId);
      form.append('is_public', options.isPublic === false ? '0' : '1');
      if (options.description) form.append('description', options.description);
      if (options.telegramNotify === false) form.append('telegram_notify', '0');

      const data = await this.request<{ uploaded: CloudNestFile[] }>('/api/upload', {
        method: 'POST',
        body: form,
        signal: options.signal,
      });
      tracker.update(fileSize, true, 'Complete');
      if (!data.uploaded?.[0]) {
        throw new CloudNestError('Upload did not return a file record', 500);
      }
      return data.uploaded[0];
    }

    // 2. Initialize 100GB upload session
    options.onStatus?.(`Initializing 100 GB upload session for ${filename}...`);
    const init = await this.request<InitSessionResponse>('/api/upload/init', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        filename,
        fileSize,
        mimeType,
        folder_id: options.folderId || null,
        bypass: options.bypass !== false,
      }),
      signal: options.signal,
    });

    const tracker = new ProgressTracker(fileSize, 'direct-bypass', options.onProgress);

    // 2a. Parallel chunked mode (if explicitly requested)
    if (requestedMode === 'chunked') {
      tracker.reset('chunked');
      options.onStatus?.(`Uploading in parallel chunks (${options.concurrency || 4}x)...`);
      await this.uploadChunksFromDisk(resolved, fileSize, init, tracker, options.concurrency || 4, options.signal);
      options.onStatus?.('Finalizing upload...');
      const done = await this.completeSession(init.uploadSessionId, filename, fileSize, mimeType, options);
      tracker.update(fileSize, true, 'Complete');
      return done;
    }

    // 2b. Cloudflare speed-bypass direct PUT/POST upload (fastest for 100 GB)
    if (
      options.bypass !== false &&
      requestedMode !== 'stream' &&
      init.directUpload?.enabled &&
      init.directUpload.url
    ) {
      try {
        tracker.reset('direct-bypass');
        options.onStatus?.('Direct speed-bypass upload (Cloudflare bypassed)...');
        tracker.update(0, true, 'Direct bypass');
        const pageUrl = await this.streamFileToUrl(
          resolved,
          fileSize,
          filename,
          mimeType,
          init.directUpload.method,
          init.directUpload.url,
          init.directUpload.uuid,
          init.directUpload.country,
          false,
          tracker,
          options.signal
        );
        options.onStatus?.('Finalizing & indexing file...');
        const done = await this.completeSession(init.uploadSessionId, filename, fileSize, mimeType, options, {
          bypassCompleted: true,
          pageUrl,
        });
        tracker.update(fileSize, true, 'Complete');
        return done;
      } catch (err: any) {
        if (options.signal?.aborted) throw err;
        options.onStatus?.(`Direct bypass unavailable (${err?.message || 'error'}) — switching to streaming proxy...`);
      }
    }

    // 2c. Streaming proxy PUT /api/upload/stream/:id (zero D1 blobs, supports 100 GB)
    tracker.reset('stream-proxy');
    options.onStatus?.('Streaming via CloudNest proxy...');
    tracker.update(0, true, 'Stream proxy');
    await this.streamFileToUrl(
      resolved,
      fileSize,
      filename,
      mimeType,
      'put',
      `${this.baseUrl}/api/upload/stream/${encodeURIComponent(init.uploadSessionId)}`,
      init.uploadSessionId,
      'US',
      true,
      tracker,
      options.signal
    );
    options.onStatus?.('Finalizing & indexing file...');
    const done = await this.completeSession(init.uploadSessionId, filename, fileSize, mimeType, options);
    tracker.update(fileSize, true, 'Complete');
    return done;
  }

  /** Upload an in-memory Buffer or Uint8Array */
  async uploadBuffer(
    data: Buffer | Uint8Array,
    filename: string,
    options: UploadOptions = {}
  ): Promise<CloudNestFile> {
    const mimeType = options.mimeType || inferMimeType(filename);
    const tracker = new ProgressTracker(data.byteLength, 'single', options.onProgress);
    tracker.update(0, true, 'Uploading');

    const bytes = data instanceof Buffer ? new Uint8Array(data) : data;
    const form = new FormData();
    form.append('file', new Blob([bytes.slice()], { type: mimeType }), filename);
    if (options.folderId) form.append('folder_id', options.folderId);
    form.append('is_public', options.isPublic === false ? '0' : '1');
    if (options.description) form.append('description', options.description);
    if (options.telegramNotify === false) form.append('telegram_notify', '0');

    const res = await this.request<{ uploaded: CloudNestFile[] }>('/api/upload', {
      method: 'POST',
      body: form,
      signal: options.signal,
    });
    tracker.update(data.byteLength, true, 'Complete');
    if (!res.uploaded?.[0]) {
      throw new CloudNestError('Upload did not return a file record', 500);
    }
    return res.uploaded[0];
  }

  /** Download a file directly to disk with live progress (follows 302 speed-bypass redirects) */
  async downloadFile(fileId: string, destPath: string, options: DownloadOptions = {}): Promise<string> {
    const resolved = path.resolve(destPath);
    const qs = options.proxy ? '?proxy=1' : '';
    const url = `${this.baseUrl}/api/files/${encodeURIComponent(fileId)}/download${qs}`;
    const res = await this.fetchImpl(url, {
      headers: this.authHeaders(),
      redirect: 'follow',
    });

    if (!res.ok || !res.body) {
      throw new CloudNestError(`Download failed (${res.status})`, res.status);
    }

    const totalBytes = Number(res.headers.get('content-length') || 0);
    const start = Date.now();
    let lastTime = start;
    let lastBytes = 0;
    let smoothedBps = 0;
    let downloadedBytes = 0;

    await fs.promises.mkdir(path.dirname(resolved), { recursive: true });
    const out = fs.createWriteStream(resolved);
    const reader = res.body.getReader();

    try {
      while (true) {
        const { done, value } = await reader.read();
        if (done) break;
        const chunk = Buffer.from(value);
        if (!out.write(chunk)) {
          await new Promise<void>((resolve) => out.once('drain', resolve));
        }
        downloadedBytes += chunk.byteLength;
        if (options.onProgress) {
          const now = Date.now();
          const dt = (now - lastTime) / 1000;
          if (dt >= 0.2 || (totalBytes > 0 && downloadedBytes >= totalBytes)) {
            const instant = dt > 0 ? (downloadedBytes - lastBytes) / dt : 0;
            smoothedBps = smoothedBps > 0 ? smoothedBps * 0.72 + instant * 0.28 : instant;
            lastTime = now;
            lastBytes = downloadedBytes;
            const remaining = totalBytes > 0 ? Math.max(0, totalBytes - downloadedBytes) : 0;
            options.onProgress({
              percent: totalBytes > 0 ? Math.min(100, Number(((downloadedBytes / totalBytes) * 100).toFixed(1))) : 0,
              downloadedBytes,
              totalBytes,
              speedBps: smoothedBps,
              etaSeconds: smoothedBps > 1024 && remaining > 0 ? remaining / smoothedBps : remaining === 0 ? 0 : null,
              elapsedSeconds: Math.max(0.001, (now - start) / 1000),
            });
          }
        }
      }
      await new Promise<void>((resolve, reject) => {
        out.end(() => resolve());
        out.on('error', reject);
      });
    } catch (err) {
      out.destroy();
      await fs.promises.unlink(resolved).catch(() => {});
      throw err;
    }

    return resolved;
  }

  // ============================================================================
  // FILES
  // ============================================================================

  async listFiles(params?: {
    folderId?: string | null;
    search?: string;
    category?: string;
    starred?: boolean;
    limit?: number;
    offset?: number;
  }): Promise<{ files: CloudNestFile[]; total: number }> {
    const sp = new URLSearchParams();
    if (params?.folderId !== undefined) {
      sp.set('folder_id', params.folderId === null ? 'root' : params.folderId);
    }
    if (params?.search) sp.set('search', params.search);
    if (params?.category) sp.set('category', params.category);
    if (params?.starred) sp.set('starred', 'true');
    if (params?.limit) sp.set('limit', String(params.limit));
    if (params?.offset) sp.set('offset', String(params.offset));
    const qs = sp.toString();
    return this.request(`/api/files${qs ? `?${qs}` : ''}`);
  }

  async getFile(fileId: string): Promise<{ file: CloudNestFile }> {
    return this.request(`/api/files/${encodeURIComponent(fileId)}`);
  }

  async updateFile(
    fileId: string,
    updates: {
      original_name?: string;
      folder_id?: string | null;
      description?: string | null;
      is_public?: boolean;
      is_starred?: boolean;
    }
  ): Promise<{ file: CloudNestFile }> {
    return this.request(`/api/files/${encodeURIComponent(fileId)}`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(updates),
    });
  }

  async deleteFile(fileId: string, permanent = false): Promise<void> {
    await this.request(`/api/files/${encodeURIComponent(fileId)}${permanent ? '?permanent=true' : ''}`, {
      method: 'DELETE',
    });
  }

  // ============================================================================
  // FOLDERS
  // ============================================================================

  async listFolders(params?: { parentId?: string | null; search?: string }): Promise<{ folders: CloudNestFolder[]; total: number }> {
    const sp = new URLSearchParams();
    if (params?.parentId !== undefined) {
      sp.set('parent_id', params.parentId === null ? 'root' : params.parentId);
    }
    if (params?.search) sp.set('search', params.search);
    const qs = sp.toString();
    return this.request(`/api/folders${qs ? `?${qs}` : ''}`);
  }

  async createFolder(name: string, parentId?: string | null): Promise<{ folder: CloudNestFolder }> {
    return this.request('/api/folders', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ name, parent_id: parentId || null }),
    });
  }

  async deleteFolder(folderId: string, permanent = false): Promise<void> {
    await this.request(`/api/folders/${encodeURIComponent(folderId)}${permanent ? '?permanent=true' : ''}`, {
      method: 'DELETE',
    });
  }

  // ============================================================================
  // SHARES & TRASH
  // ============================================================================

  async listShares(): Promise<{ shares: CloudNestShare[]; total: number }> {
    return this.request('/api/shares');
  }

  async createShare(options: {
    resourceType: 'file' | 'folder';
    resourceId: string;
    alias?: string;
    password?: string;
    expiresInHours?: number;
    maxDownloads?: number;
  }): Promise<{ share: CloudNestShare }> {
    return this.request('/api/shares', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        resource_type: options.resourceType,
        resource_id: options.resourceId,
        ...(options.alias ? { alias: options.alias } : {}),
        ...(options.password ? { password: options.password } : {}),
        ...(options.expiresInHours ? { expires_in_hours: options.expiresInHours } : {}),
        ...(options.maxDownloads ? { max_downloads: options.maxDownloads } : {}),
      }),
    });
  }

  async revokeShare(shareId: string): Promise<void> {
    await this.request(`/api/shares/${encodeURIComponent(shareId)}`, { method: 'DELETE' });
  }

  async copySharedFile(
    token: string,
    options?: { password?: string; fileId?: string; folderId?: string | null }
  ): Promise<{ file: CloudNestFile }> {
    return this.request(`/api/s/${encodeURIComponent(token)}/copy`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        ...(options?.password ? { password: options.password } : {}),
        ...(options?.fileId ? { file_id: options.fileId } : {}),
        ...(options?.folderId ? { folder_id: options.folderId } : {}),
      }),
    });
  }

  async listTrash(): Promise<{ folders: CloudNestFolder[]; files: CloudNestFile[] }> {
    return this.request('/api/trash');
  }

  async emptyTrash(): Promise<void> {
    await this.request('/api/trash', { method: 'DELETE' });
  }

  // ============================================================================
  // INTERNAL 100 GB STREAMING HELPERS (Node http/https with exact backpressure)
  // ============================================================================

  private async completeSession(
    uploadSessionId: string,
    filename: string,
    fileSize: number,
    mimeType: string,
    options: UploadOptions,
    extra?: { bypassCompleted?: boolean; pageUrl?: string }
  ): Promise<CloudNestFile> {
    const res = await this.request<{ file: CloudNestFile }>('/api/upload/complete', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        uploadSessionId,
        filename,
        fileSize,
        mimeType,
        folder_id: options.folderId || null,
        description: options.description || null,
        isPublic: options.isPublic !== false,
        ...extra,
      }),
      signal: options.signal,
    });
    return res.file;
  }

  private streamFileToUrl(
    filePath: string,
    fileSize: number,
    filename: string,
    mimeType: string,
    method: 'put' | 'post',
    targetUrl: string,
    uuid: string,
    country: string,
    includeAuth: boolean,
    tracker: ProgressTracker,
    signal?: AbortSignal
  ): Promise<string | undefined> {
    if (method === 'put') {
      return this.streamPutHttp(filePath, fileSize, mimeType, targetUrl, includeAuth, tracker, signal);
    }
    return this.streamPostMultipartHttp(filePath, fileSize, filename, mimeType, targetUrl, uuid, country, tracker, signal);
  }

  private streamPutHttp(
    filePath: string,
    fileSize: number,
    mimeType: string,
    targetUrl: string,
    includeAuth: boolean,
    tracker: ProgressTracker,
    signal?: AbortSignal
  ): Promise<string | undefined> {
    return new Promise((resolve, reject) => {
      const parsed = new URL(targetUrl);
      const lib = parsed.protocol === 'https:' ? https : http;
      const headers: Record<string, string | number> = {
        'Content-Type': mimeType,
        'Content-Length': fileSize,
        ...(includeAuth ? this.authHeaders() : {}),
      };

      const req = lib.request(
        {
          protocol: parsed.protocol,
          hostname: parsed.hostname,
          port: parsed.port || undefined,
          path: parsed.pathname + parsed.search,
          method: 'PUT',
          headers,
        },
        (res) => {
          const chunks: Buffer[] = [];
          res.on('data', (c) => chunks.push(Buffer.isBuffer(c) ? c : Buffer.from(c)));
          res.on('end', () => {
            const status = res.statusCode || 0;
            if (status >= 200 && status < 300) {
              tracker.update(fileSize, true);
              resolve(undefined);
            } else {
              const body = Buffer.concat(chunks).toString('utf8').slice(0, 300);
              reject(new CloudNestError(body || `Stream PUT failed (${status})`, status));
            }
          });
        }
      );

      let sent = 0;
      const fileStream = fs.createReadStream(filePath, { highWaterMark: 1024 * 1024 });

      const onAbort = () => {
        fileStream.destroy();
        req.destroy(new CloudNestError('Upload cancelled', 0, 'CANCELLED'));
      };
      if (signal) {
        if (signal.aborted) {
          onAbort();
          return;
        }
        signal.addEventListener('abort', onAbort, { once: true });
      }

      req.on('error', (err) => {
        signal?.removeEventListener('abort', onAbort);
        fileStream.destroy();
        reject(err);
      });

      fileStream.on('error', (err) => {
        signal?.removeEventListener('abort', onAbort);
        req.destroy(err);
        reject(err);
      });

      fileStream.on('data', (chunk) => {
        sent += typeof chunk === 'string' ? Buffer.byteLength(chunk) : chunk.byteLength;
        tracker.update(sent);
      });

      fileStream.pipe(req);
      req.on('close', () => signal?.removeEventListener('abort', onAbort));
    });
  }

  private streamPostMultipartHttp(
    filePath: string,
    fileSize: number,
    filename: string,
    mimeType: string,
    targetUrl: string,
    uuid: string,
    country: string,
    tracker: ProgressTracker,
    signal?: AbortSignal
  ): Promise<string | undefined> {
    return new Promise((resolve, reject) => {
      const parsed = new URL(targetUrl);
      const lib = parsed.protocol === 'https:' ? https : http;
      const boundary = `----CloudNestBoundary${Date.now().toString(16)}`;
      const safeName = filename.replace(/"/g, '_');

      const fields: [string, string][] = [
        ['ajax', '1'],
        ['uuid', uuid],
        ['country', country || 'US'],
        ['file_1_name', filename],
        ['file_1_type', mimeType],
        ['filecnt', '1'],
      ];

      let preamble = '';
      for (const [k, v] of fields) {
        preamble += `--${boundary}\r\nContent-Disposition: form-data; name="${k}"\r\n\r\n${v}\r\n`;
      }
      preamble += `--${boundary}\r\nContent-Disposition: form-data; name="file_1"; filename="${safeName}"\r\nContent-Type: ${mimeType}\r\n\r\n`;
      const epilogue = `\r\n--${boundary}--\r\n`;

      const preambleBuf = Buffer.from(preamble, 'utf8');
      const epilogueBuf = Buffer.from(epilogue, 'utf8');
      const totalContentLength = preambleBuf.byteLength + fileSize + epilogueBuf.byteLength;

      const req = lib.request(
        {
          protocol: parsed.protocol,
          hostname: parsed.hostname,
          port: parsed.port || undefined,
          path: parsed.pathname + parsed.search,
          method: 'POST',
          headers: {
            'Content-Type': `multipart/form-data; boundary=${boundary}`,
            'Content-Length': totalContentLength,
            'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36',
          },
        },
        (res) => {
          const chunks: Buffer[] = [];
          res.on('data', (c) => chunks.push(Buffer.isBuffer(c) ? c : Buffer.from(c)));
          res.on('end', () => {
            const status = res.statusCode || 0;
            const text = Buffer.concat(chunks).toString('utf8');
            if (status >= 200 && status < 300 && text.includes('OK:')) {
              tracker.update(fileSize, true);
              resolve(text.replace(/^.*OK:/, '').trim());
            } else {
              reject(new CloudNestError(`Direct multipart upload rejected (${status})`, status));
            }
          });
        }
      );

      let sent = 0;
      const fileStream = fs.createReadStream(filePath, { highWaterMark: 1024 * 1024 });

      const onAbort = () => {
        fileStream.destroy();
        req.destroy(new CloudNestError('Upload cancelled', 0, 'CANCELLED'));
      };
      if (signal) {
        if (signal.aborted) {
          onAbort();
          return;
        }
        signal.addEventListener('abort', onAbort, { once: true });
      }

      req.on('error', (err) => {
        signal?.removeEventListener('abort', onAbort);
        fileStream.destroy();
        reject(err);
      });

      fileStream.on('error', (err) => {
        signal?.removeEventListener('abort', onAbort);
        req.destroy(err);
        reject(err);
      });

      req.write(preambleBuf);
      fileStream.on('data', (chunk) => {
        sent += typeof chunk === 'string' ? Buffer.byteLength(chunk) : chunk.byteLength;
        tracker.update(sent);
      });
      fileStream.on('end', () => {
        req.end(epilogueBuf);
      });
      fileStream.pipe(req, { end: false });
      req.on('close', () => signal?.removeEventListener('abort', onAbort));
    });
  }

  private async uploadChunksFromDisk(
    filePath: string,
    fileSize: number,
    init: InitSessionResponse,
    tracker: ProgressTracker,
    concurrency: number,
    signal?: AbortSignal
  ): Promise<void> {
    const chunkSize = init.chunkSizeBytes || 8 * 1024 * 1024;
    const totalChunks = Math.max(1, Math.ceil(fileSize / chunkSize));
    const workers = Math.max(1, Math.min(concurrency, totalChunks));
    const fh = await fs.promises.open(filePath, 'r');

    let nextIdx = 0;
    let uploadedBytes = 0;

    try {
      const runWorker = async () => {
        while (true) {
          if (signal?.aborted) throw new CloudNestError('Upload cancelled', 0, 'CANCELLED');
          const i = nextIdx++;
          if (i >= totalChunks) return;

          const start = i * chunkSize;
          const length = Math.min(chunkSize, fileSize - start);
          const buffer = Buffer.allocUnsafe(length);
          await fh.read(buffer, 0, length, start);

          let attempts = 0;
          while (true) {
            try {
              const res = await this.fetchImpl(
                `${this.baseUrl}/api/upload/chunk/${encodeURIComponent(init.uploadSessionId)}?index=${i}&total=${totalChunks}`,
                {
                  method: 'POST',
                  headers: this.authHeaders({ 'Content-Type': 'application/octet-stream' }),
                  body: buffer,
                  signal,
                }
              );
              if (!res.ok) {
                throw new CloudNestError(`Chunk ${i + 1} failed (${res.status})`, res.status);
              }
              break;
            } catch (err) {
              attempts++;
              if (signal?.aborted || attempts >= this.maxRetries) throw err;
              await new Promise((r) => setTimeout(r, 750 * attempts));
            }
          }

          uploadedBytes += length;
          tracker.update(uploadedBytes);
        }
      };

      await Promise.all(Array.from({ length: workers }, () => runWorker()));
    } finally {
      await fh.close();
    }
  }
}

export default CloudNestClient;
