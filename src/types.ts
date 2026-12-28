export interface CloudNestOptions {
  /** Personal API key created on /profile (starts with "cn_live_") or a Bearer session token */
  apiKey: string;
  /** Optional custom server URL (defaults to https://cloudnest.anbuinfosec.com.bd) */
  baseUrl?: string;
  /** Custom fetch implementation (optional; defaults to global Node fetch) */
  fetch?: typeof globalThis.fetch;
  /** Default retry count for transient 429/502/503/504 errors (default: 3) */
  maxRetries?: number;
}

export type UploadMode = 'single' | 'direct-bypass' | 'stream-proxy' | 'chunked';

export interface UploadProgress {
  percent: number;
  uploadedBytes: number;
  totalBytes: number;
  speedBps: number;
  etaSeconds: number | null;
  elapsedSeconds: number;
  mode: UploadMode;
  statusLabel?: string;
}

export interface UploadOptions {
  /** Optional target folder ID */
  folderId?: string | null;
  /** Public visibility (default: true) */
  isPublic?: boolean;
  /** Optional description/note */
  description?: string;
  /** Custom filename override */
  filename?: string;
  /** Custom MIME type override */
  mimeType?: string;
  /** Attempt Cloudflare speed-bypass direct upload first (default: true) */
  bypass?: boolean;
  /** Upload mode override ("auto" picks single <= 25MB, direct-bypass/stream > 25MB) */
  mode?: 'auto' | 'single' | 'stream' | 'chunked';
  /** Number of parallel workers for chunked mode (default: 4) */
  concurrency?: number;
  /** Send Telegram notification on completion (default: true) */
  telegramNotify?: boolean;
  /** Optional AbortSignal to cancel upload */
  signal?: AbortSignal;
  /** Live progress callback */
  onProgress?: (progress: UploadProgress) => void;
  /** Optional status message callback */
  onStatus?: (message: string) => void;
}

export interface DownloadProgress {
  percent: number;
  downloadedBytes: number;
  totalBytes: number;
  speedBps: number;
  etaSeconds: number | null;
  elapsedSeconds: number;
}

export interface DownloadOptions {
  /** Force Worker proxy instead of speed-bypass redirect */
  proxy?: boolean;
  /** Live download progress callback */
  onProgress?: (progress: DownloadProgress) => void;
}

export interface CloudNestUser {
  id: string;
  telegram_id: string;
  username: string | null;
  first_name: string | null;
  last_name: string | null;
  photo_url: string | null;
  role?: string;
  is_banned?: number;
  created_at: number;
  last_login_at: number;
}

export interface CloudNestAuthMe {
  authenticated: boolean;
  isAdmin: boolean;
  user: CloudNestUser | null;
  channelMembership: {
    isMember: boolean;
    status: string;
    channel: string;
    channelUrl: string;
  };
  config: {
    botUsername: string;
    maxFileSizeGb: number;
    maxFileSizeMb: number;
    maxFileSizeBytes: number;
    requiredChannel: string;
    requiredChannelUrl: string;
    uploadsEnabled: boolean;
    miniAppOnly?: boolean;
  };
}

export interface CloudNestHealth {
  status: string;
  version: string;
  timestamp: number;
  runtime: string;
  service: string;
  maxFileSizeGb: number;
  requiredChannel: string;
}

export interface CloudNestFile {
  id: string;
  user_id: string;
  folder_id: string | null;
  original_name: string;
  mime_type: string | null;
  file_size: number;
  extension: string | null;
  category: string;
  description: string | null;
  uploaded_at: number;
  updated_at: number;
  view_url: string;
  download_url: string;
  thumbnail: string | null;
  is_public: boolean;
  is_starred: boolean;
  is_trashed: boolean;
  checksum_sha256: string | null;
  downloads_count: number;
  views_count: number;
}

export interface CloudNestShare {
  id: string;
  token: string;
  share_url: string;
  download_url: string;
  resource_type: 'file' | 'folder';
  resource_id: string;
  resource_name?: string | null;
  file_size?: number | null;
  has_password: boolean;
  expires_at: number | null;
  max_downloads: number | null;
  downloads_count: number;
  views_count: number;
  created_at: number;
}

export interface CloudNestFolder {
  id: string;
  name: string;
  parent_id: string | null;
  file_count?: number;
  subfolder_count?: number;
  total_size?: number;
  is_starred?: boolean;
  created_at: number;
  updated_at: number;
}

export interface CloudNestStats {
  totalFiles: number;
  totalFolders: number;
  totalStorageBytes: number;
  recentUploadsCount: number;
  starredFilesCount: number;
  trashedFilesCount: number;
  trashedStorageBytes: number;
  totalDownloads: number;
  totalViews: number;
  activeShareLinks: number;
  maxFileSizeBytes: number;
}

export interface CloudNestApiKey {
  id: string;
  name: string;
  key_prefix: string;
  is_enabled: boolean;
  last_used_at: number | null;
  created_at: number;
}

export interface InitSessionResponse {
  uploadSessionId: string;
  expiresAt: number;
  filename: string;
  fileSize: number;
  mimeType: string;
  folder_id: string | null;
  chunkSizeBytes: number;
  maxFileSizeBytes: number;
  bypassEnabled?: boolean;
  directUpload?: {
    enabled: boolean;
    method: 'put' | 'post';
    url: string;
    uuid: string;
    country: string;
  } | null;
  endpoints: {
    streamUrl: string;
    chunkUrl: string;
    completeUrl: string;
    abortUrl: string;
  };
}

export class CloudNestError extends Error {
  status: number;
  code?: string;
  constructor(message: string, status: number, code?: string) {
    super(message);
    this.name = 'CloudNestError';
    this.status = status;
    this.code = code;
  }
}
