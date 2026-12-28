#!/usr/bin/env node
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import readline from 'node:readline/promises';
import { CloudNestClient } from './index.js';
import type { UploadMode } from './types.js';

function readPackageVersion(): string {
  try {
    const pkgPath = new URL('../package.json', import.meta.url);
    const pkg = JSON.parse(fs.readFileSync(pkgPath, 'utf8')) as { version?: string };
    return pkg.version || '0.0.0';
  } catch {
    return '0.0.0';
  }
}

const VERSION = readPackageVersion();
const CONFIG_PATH = path.join(os.homedir(), '.cloudnestrc');

// ============================================================================
// ZERO-DEPENDENCY ANSI COLOR HELPERS
// ============================================================================

const useColor =
  Boolean(process.stdout.isTTY) &&
  process.env.NO_COLOR === undefined &&
  process.env.TERM !== 'dumb';

const c = {
  reset: useColor ? '\x1b[0m' : '',
  bold: useColor ? '\x1b[1m' : '',
  dim: useColor ? '\x1b[2m' : '',
  cyan: useColor ? '\x1b[36m' : '',
  brightCyan: useColor ? '\x1b[96m' : '',
  blue: useColor ? '\x1b[34m' : '',
  brightBlue: useColor ? '\x1b[94m' : '',
  green: useColor ? '\x1b[32m' : '',
  brightGreen: useColor ? '\x1b[92m' : '',
  yellow: useColor ? '\x1b[33m' : '',
  red: useColor ? '\x1b[31m' : '',
  magenta: useColor ? '\x1b[35m' : '',
  gray: useColor ? '\x1b[90m' : '',
};

const SPINNER = ['⠋', '⠙', '⠹', '⠸', '⠼', '⠴', '⠦', '⠧', '⠇', '⠏'];

const ANSI_REGEX = /\x1b\[[0-9;]*m/g;

function stripAnsi(str: string): string {
  return str.replace(ANSI_REGEX, '');
}

function getTermWidth(): number {
  const cols = process.stdout.columns;
  return typeof cols === 'number' && cols > 0 ? cols : 80;
}

function rgb(r: number, g: number, b: number, text: string): string {
  if (!useColor) return text;
  return `\x1b[38;2;${r};${g};${b}m${text}\x1b[0m`;
}

function rgbGradientText(
  text: string,
  stops: [number, number, number][] = [
    [56, 189, 248],  // sky-400
    [37, 99, 235],   // blue-600
    [99, 102, 241],  // indigo-500
    [168, 85, 247],  // purple-500
  ]
): string {
  if (!useColor) return text;
  const len = Math.max(1, text.length - 1);
  let out = '';
  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    if (ch === ' ') {
      out += ch;
      continue;
    }
    const t = i / len;
    const scaled = t * (stops.length - 1);
    const idx = Math.min(stops.length - 2, Math.floor(scaled));
    const localT = scaled - idx;
    const [r1, g1, b1] = stops[idx];
    const [r2, g2, b2] = stops[idx + 1];
    const r = Math.round(r1 + (r2 - r1) * localT);
    const g = Math.round(g1 + (g2 - g1) * localT);
    const b = Math.round(b1 + (b2 - b1) * localT);
    out += `\x1b[38;2;${r};${g};${b}m${ch}`;
  }
  return out + '\x1b[0m';
}

const ASCII_LOGO = [
  '  ██████╗██╗      ██████╗ ██╗   ██╗██████╗ ███╗   ██╗███████╗███████╗████████╗',
  ' ██╔════╝██║     ██╔═══██╗██║   ██║██╔══██╗████╗  ██║██╔════╝██╔════╝╚══██╔══╝',
  ' ██║     ██║     ██║   ██║██║   ██║██║  ██║██╔██╗ ██║█████╗  ███████╗   ██║   ',
  ' ██║     ██║     ██║   ██║██║   ██║██║  ██║██║╚██╗██║██╔══╝  ╚════██║   ██║   ',
  ' ╚██████╗███████╗╚██████╔╝╚██████╔╝██████╔╝██║ ╚████║███████╗███████║   ██║   ',
  '  ╚═════╝╚══════╝ ╚═════╝  ╚═════╝ ╚═════╝ ╚═╝  ╚═══╝╚══════╝╚══════╝   ╚═╝   ',
];

const COMPACT_LOGO = [
  '  ╔═╗╦  ╔═╗╦ ╦╔╦╗╔╗╔╔═╗╔═╗╔╦╗',
  '  ║  ║  ║ ║║ ║ ║║║║║║╣ ╚═╗ ║ ',
  '  ╚═╝╩═╝╚═╝╚═╝═╩╝╝╚╝╚═╝╚═╝ ╩ ',
];

function formatBytes(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes <= 0) return '0 B';
  const units = ['B', 'KB', 'MB', 'GB', 'TB'];
  const i = Math.min(units.length - 1, Math.floor(Math.log(bytes) / Math.log(1024)));
  return `${(bytes / Math.pow(1024, i)).toFixed(i === 0 ? 0 : 2)} ${units[i]}`;
}

function formatDuration(seconds: number | null): string {
  if (seconds === null || !Number.isFinite(seconds)) return '--';
  if (seconds < 1) return '0s';
  if (seconds < 60) return `${Math.ceil(seconds)}s`;
  if (seconds < 3600) return `${Math.floor(seconds / 60)}m ${Math.floor(seconds % 60)}s`;
  const h = Math.floor(seconds / 3600);
  const m = Math.floor((seconds % 3600) / 60);
  return `${h}h ${m}m`;
}

function modeBadge(mode: UploadMode): string {
  switch (mode) {
    case 'direct-bypass':
      return `${c.brightGreen}⚡ DIRECT${c.reset}`;
    case 'stream-proxy':
      return `${c.brightCyan}⇄ STREAM${c.reset}`;
    case 'chunked':
      return `${c.magenta}⊞ CHUNKED${c.reset}`;
    default:
      return `${c.brightBlue}↑ SINGLE${c.reset}`;
  }
}

function renderBar(percent: number, width = 26): string {
  const safeWidth = Math.max(4, Math.floor(width));
  const clamped = Math.max(0, Math.min(100, percent));
  const filled = Math.round((clamped / 100) * safeWidth);
  const empty = Math.max(0, safeWidth - filled);
  if (!useColor) {
    return `${'█'.repeat(filled)}${'░'.repeat(empty)}`;
  }
  const filledText = rgbGradientText('█'.repeat(filled), [
    [37, 99, 235],   // blue-600
    [14, 165, 233],  // sky-500
    [34, 197, 94],   // green-500
  ]);
  return `${filledText}${c.gray}${'░'.repeat(empty)}${c.reset}`;
}

function renderProgressLine(opts: {
  spinner: string;
  percent: number;
  transferred: number;
  total: number;
  speedBps: number;
  etaSeconds: number | null;
  mode?: UploadMode;
}): string {
  const termWidth = getTermWidth();
  const maxWidth = Math.max(30, termWidth - 1);
  const pct = `${opts.percent.toFixed(1)}%`.padStart(6);
  const speed = opts.speedBps > 0 ? `${formatBytes(opts.speedBps)}/s` : '--';
  const eta = formatDuration(opts.etaSeconds);
  const sep = ` ${c.dim}│${c.reset} `;
  const prefix = `  ${c.cyan}${opts.spinner}${c.reset} `;

  const fullParts = [
    `${c.bold}${pct}${c.reset}`,
    `${formatBytes(opts.transferred)}/${formatBytes(opts.total)}`,
    `${c.brightGreen}${speed}${c.reset}`,
    `ETA ${c.yellow}${eta}${c.reset}`,
  ];
  if (opts.mode) fullParts.push(modeBadge(opts.mode));

  const compactParts = [
    `${c.bold}${pct}${c.reset}`,
    `${c.brightGreen}${speed}${c.reset}`,
    `ETA ${c.yellow}${eta}${c.reset}`,
  ];

  const miniParts = [
    `${c.bold}${pct}${c.reset}`,
    `${c.brightGreen}${speed}${c.reset}`,
  ];

  let suffix = ` ${fullParts.join(sep)}`;
  let overhead = stripAnsi(prefix).length + stripAnsi(suffix).length;

  // Step down metadata gracefully so the progress bar stays usable & never wraps
  if (maxWidth - overhead < 12) {
    suffix = ` ${compactParts.join(sep)}`;
    overhead = stripAnsi(prefix).length + stripAnsi(suffix).length;
  }
  if (maxWidth - overhead < 10) {
    suffix = ` ${miniParts.join(sep)}`;
    overhead = stripAnsi(prefix).length + stripAnsi(suffix).length;
  }
  if (maxWidth - overhead < 8) {
    suffix = ` ${c.bold}${pct}${c.reset}`;
    overhead = stripAnsi(prefix).length + stripAnsi(suffix).length;
  }

  const barWidth = Math.max(6, Math.min(60, maxWidth - overhead));
  return `${prefix}${renderBar(opts.percent, barWidth)}${suffix}`;
}

function truncateLine(text: string, maxLen: number): string {
  if (text.length <= maxLen) return text;
  if (maxLen <= 3) return text.slice(0, maxLen);
  return `${text.slice(0, maxLen - 1)}…`;
}

function banner() {
  const termWidth = getTermWidth();
  const dividerWidth = Math.max(28, Math.min(78, termWidth - 4));
  console.log('');
  if (termWidth >= 82) {
    for (const line of ASCII_LOGO) {
      console.log(rgbGradientText(line));
    }
    console.log(
      `  ${rgb(148, 163, 184, `v${VERSION}`)} ${c.dim}·${c.reset} ${rgb(56, 189, 248, '100 GB Edge Vault CLI')} ${c.dim}· cloudnest.anbuinfosec.com.bd${c.reset}`
    );
  } else if (termWidth >= 36) {
    for (const line of COMPACT_LOGO) {
      console.log(rgbGradientText(line));
    }
    console.log(
      `  ${rgb(148, 163, 184, `v${VERSION}`)} ${c.dim}·${c.reset} ${rgb(56, 189, 248, '100 GB Edge Vault CLI')}`
    );
  } else {
    console.log(
      `  ${c.bold}${rgbGradientText('☁  CLOUDNEST')}${c.reset} ${c.dim}v${VERSION}${c.reset}`
    );
  }
  console.log(`  ${c.gray}${'─'.repeat(dividerWidth)}${c.reset}`);
}

function printRow(label: string, value: string) {
  console.log(`  ${c.dim}${label.padEnd(13)}${c.reset} ${value}`);
}

// ============================================================================
// LOCAL CONFIG (~/.cloudnestrc)
// ============================================================================

interface SavedConfig {
  apiKey?: string;
  baseUrl?: string;
}

function readConfig(): SavedConfig {
  try {
    const raw = fs.readFileSync(CONFIG_PATH, 'utf8');
    return JSON.parse(raw) as SavedConfig;
  } catch {
    return {};
  }
}

function writeConfig(cfg: SavedConfig) {
  fs.writeFileSync(CONFIG_PATH, JSON.stringify(cfg, null, 2), { mode: 0o600 });
}

function clearConfig() {
  try {
    fs.unlinkSync(CONFIG_PATH);
  } catch {
    // Ignore
  }
}

// ============================================================================
// ARG PARSING
// ============================================================================

function parseArgs(argv: string[]): { positionals: string[]; flags: Record<string, string | boolean> } {
  const positionals: string[] = [];
  const flags: Record<string, string | boolean> = {};

  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    if (arg === '-h' || arg === '--help') {
      flags.help = true;
    } else if (arg === '-v' || arg === '--version') {
      flags.version = true;
    } else if (arg.startsWith('--')) {
      const eqIdx = arg.indexOf('=');
      if (eqIdx !== -1) {
        flags[arg.slice(2, eqIdx)] = arg.slice(eqIdx + 1);
      } else {
        const key = arg.slice(2);
        const next = argv[i + 1];
        if (next !== undefined && !next.startsWith('--')) {
          flags[key] = next;
          i++;
        } else {
          flags[key] = true;
        }
      }
    } else {
      positionals.push(arg);
    }
  }

  return { positionals, flags };
}

function printHelp() {
  banner();
  console.log(`
  ${c.bold}Usage:${c.reset}
    cloudnest <command> [options]

  ${c.bold}Account & System:${c.reset}
    ${c.cyan}login${c.reset} --key <cn_live_...>     Save API key locally (~/.cloudnestrc)
    ${c.cyan}logout${c.reset}                        Remove saved API key
    ${c.cyan}whoami${c.reset}                        Show profile & Telegram channel status
    ${c.cyan}stats${c.reset}                         Show vault storage & usage stats
    ${c.cyan}health${c.reset}                        Check server status & max upload size

  ${c.bold}Files (Up to 100 GB):${c.reset}
    ${c.cyan}upload${c.reset} <file...>              Upload one or more files with live bar
    ${c.cyan}download${c.reset} <fileId> [outPath]   Download a file to disk with live bar
    ${c.cyan}list${c.reset}                          List your uploaded files
    ${c.cyan}delete${c.reset} <fileId>               Move to trash (--permanent to delete)
    ${c.cyan}trash${c.reset}                         List files & folders in trash
    ${c.cyan}empty-trash${c.reset}                   Permanently empty trash

  ${c.bold}Folders & Sharing:${c.reset}
    ${c.cyan}mkdir${c.reset} <name>                  Create a folder
    ${c.cyan}folders${c.reset}                       List folders
    ${c.cyan}rmdir${c.reset} <folderId>              Delete folder (--permanent to delete)
    ${c.cyan}share${c.reset} <id>                    Create share link (--alias for admin)
    ${c.cyan}shares${c.reset}                        List active share links
    ${c.cyan}revoke-share${c.reset} <shareId>        Revoke a share link
    ${c.cyan}copy${c.reset} <token>                  Copy a shared file into your drive

  ${c.bold}API Keys:${c.reset}
    ${c.cyan}keys${c.reset} list                     List your API keys
    ${c.cyan}keys${c.reset} create <name>            Create a new API key
    ${c.cyan}keys${c.reset} disable <keyId>          Disable an API key
    ${c.cyan}keys${c.reset} enable <keyId>           Enable an API key
    ${c.cyan}keys${c.reset} revoke <keyId>           Revoke an API key

  ${c.bold}Upload Options:${c.reset}
    ${c.dim}--folder <id>${c.reset}                 Target folder ID (prompts if omitted)
    ${c.dim}--root${c.reset}                        Upload to root without folder prompt
    ${c.dim}--private${c.reset}                     Upload as private (default: public)
    ${c.dim}--mode <mode>${c.reset}                 auto | single | stream | chunked
    ${c.dim}--concurrency <n>${c.reset}             Parallel workers for chunked (default: 4)
    ${c.dim}--no-bypass${c.reset}                   Skip direct bypass and use streaming proxy
    ${c.dim}--no-notify${c.reset}                   Disable Telegram notification
    ${c.dim}--force${c.reset}                       Upload even if file already exists in vault
    ${c.dim}--skip-duplicates${c.reset}             Skip files that already exist in vault
    ${c.dim}--note <text>${c.reset}                 Optional file description
    ${c.dim}--share${c.reset}                       Auto-create share link after upload
    ${c.dim}--alias <name>${c.reset}                Custom share alias (admin only)
    ${c.dim}--password <pw>${c.reset}               Share password
    ${c.dim}--expires <hours>${c.reset}             Share expiry in hours
    ${c.dim}--max-downloads <n>${c.reset}           Max downloads for share

  ${c.bold}Global Options:${c.reset}
    ${c.dim}--key <cn_live_...>${c.reset}           API key (or CLOUDNEST_API_KEY env var)
    ${c.dim}--url <baseUrl>${c.reset}               Custom server URL (optional)
    ${c.dim}-h, --help${c.reset}                    Show help
    ${c.dim}-v, --version${c.reset}                 Show version
`);
}

function getClient(flags: Record<string, string | boolean>): CloudNestClient {
  const saved = readConfig();
  const apiKey =
    (typeof flags.key === 'string' ? flags.key : '') ||
    process.env.CLOUDNEST_API_KEY ||
    saved.apiKey ||
    '';
  const baseUrl =
    (typeof flags.url === 'string' ? flags.url : '') ||
    process.env.CLOUDNEST_URL ||
    saved.baseUrl ||
    undefined;

  if (!apiKey) {
    console.error(
      `\n  ${c.red}✖ Missing API key.${c.reset} Run ${c.cyan}cloudnest login --key cn_live_...${c.reset} or set ${c.dim}CLOUDNEST_API_KEY${c.reset}.\n`
    );
    process.exit(1);
  }

  return new CloudNestClient({ apiKey, baseUrl });
}

// ============================================================================
// MAIN
// ============================================================================

async function main() {
  const { positionals, flags } = parseArgs(process.argv.slice(2));

  if (flags.version) {
    console.log(`cloudnest-sdk v${VERSION}`);
    return;
  }

  const command = positionals[0];
  if (!command || flags.help || command === 'help') {
    printHelp();
    return;
  }

  if (command === 'login') {
    const key = (typeof flags.key === 'string' ? flags.key : '') || positionals[1] || '';
    if (!key) {
      console.error(`\n  ${c.red}✖ Provide an API key:${c.reset} cloudnest login --key cn_live_...\n`);
      process.exit(1);
    }
    const baseUrl =
      (typeof flags.url === 'string' ? flags.url : '') ||
      process.env.CLOUDNEST_URL ||
      undefined;
    const testClient = new CloudNestClient({ apiKey: key, baseUrl });
    const me = await testClient.whoami();
    if (!me.authenticated || !me.user) {
      console.error(`\n  ${c.red}✖ Invalid API key.${c.reset}\n`);
      process.exit(1);
    }
    writeConfig({ apiKey: key, ...(baseUrl ? { baseUrl } : {}) });
    banner();
    console.log(`  ${c.green}✔ Signed in successfully!${c.reset}\n`);
    printRow('Account', `${c.bold}${me.user.first_name || ''} ${me.user.last_name || ''}`.trim() + `${c.reset} ${c.dim}(@${me.user.username || me.user.telegram_id})${c.reset}`);
    printRow('Role', me.isAdmin ? `${c.yellow}Admin${c.reset}` : 'User');
    printRow('Channel', me.channelMembership.isMember ? `${c.green}✔ Joined ${me.channelMembership.channel}${c.reset}` : `${c.yellow}! Join ${me.channelMembership.channel}${c.reset}`);
    printRow('Saved to', `${c.dim}${CONFIG_PATH}${c.reset}`);
    console.log('');
    return;
  }

  if (command === 'logout') {
    clearConfig();
    console.log(`\n  ${c.green}✔ Removed saved credentials (${CONFIG_PATH})${c.reset}\n`);
    return;
  }

  if (command === 'health') {
    const saved = readConfig();
    const client = new CloudNestClient({
      apiKey: (typeof flags.key === 'string' ? flags.key : '') || process.env.CLOUDNEST_API_KEY || saved.apiKey || 'public',
      baseUrl: (typeof flags.url === 'string' ? flags.url : '') || process.env.CLOUDNEST_URL || saved.baseUrl || undefined,
    });
    const h = await client.health();
    banner();
    printRow('Status', `${c.green}● ${h.status}${c.reset}`);
    printRow('Version', `${c.bold}v${h.version}${c.reset}`);
    printRow('Max Upload', `${c.brightCyan}${h.maxFileSizeGb} GB${c.reset}`);
    printRow('Channel', h.requiredChannel);
    printRow('Runtime', `${c.dim}${h.runtime}${c.reset}`);
    console.log('');
    return;
  }

  const client = getClient(flags);

  if (command === 'whoami') {
    const me = await client.whoami();
    banner();
    if (!me.user) {
      console.log(`  ${c.red}✖ Not authenticated${c.reset}\n`);
      return;
    }
    printRow('Name', `${c.bold}${[me.user.first_name, me.user.last_name].filter(Boolean).join(' ') || 'User'}${c.reset}`);
    printRow('Username', `@${me.user.username || me.user.telegram_id}`);
    printRow('Telegram ID', me.user.telegram_id);
    printRow('Role', me.isAdmin ? `${c.yellow}Admin${c.reset}` : 'User');
    printRow(
      'Channel',
      me.channelMembership.isMember
        ? `${c.green}✔ Joined (${me.channelMembership.channel})${c.reset}`
        : `${c.yellow}✖ Not joined — ${me.channelMembership.channelUrl}${c.reset}`
    );
    printRow('Max File', `${c.brightCyan}${me.config.maxFileSizeGb} GB${c.reset}`);
    console.log('');
    return;
  }

  if (command === 'stats') {
    const s = await client.stats();
    banner();
    printRow('Storage', `${c.brightCyan}${formatBytes(s.totalStorageBytes)}${c.reset} ${c.dim}/ Unlimited${c.reset}`);
    printRow('Files', `${c.bold}${s.totalFiles}${c.reset} ${c.dim}(${s.starredFilesCount} starred, ${s.trashedFilesCount} trashed)${c.reset}`);
    printRow('Folders', String(s.totalFolders));
    printRow('Downloads', String(s.totalDownloads));
    printRow('Views', String(s.totalViews));
    printRow('Shares', String(s.activeShareLinks));
    console.log('');
    return;
  }

  if (command === 'upload') {
    const files = positionals.slice(1);
    if (files.length === 0) {
      console.error(`\n  ${c.red}✖ Specify at least one file:${c.reset} cloudnest upload <file...>\n`);
      process.exit(1);
    }

    let folderId = typeof flags.folder === 'string' ? flags.folder : undefined;
    const forceRoot = Boolean(flags.root);
    const isPublic = flags.private ? false : true;
    const mode = (typeof flags.mode === 'string' ? flags.mode : 'auto') as
      | 'auto'
      | 'single'
      | 'stream'
      | 'chunked';
    const concurrency = typeof flags.concurrency === 'string' ? Number(flags.concurrency) : 4;
    const description = typeof flags.note === 'string' ? flags.note : undefined;
    const bypass = flags['no-bypass'] ? false : true;
    const telegramNotify = flags['no-notify'] ? false : true;
    const forceUpload = Boolean(flags.force);
    const skipDuplicates = Boolean(flags['skip-duplicates']);

    banner();

    // Pre-flight check: verify auth, channel membership & server upload limit
    const me = await client.whoami().catch(() => null);
    if (me?.user && !me.channelMembership.isMember) {
      console.error(
        `  ${c.yellow}! Channel membership required:${c.reset} Join ${c.bold}${me.channelMembership.channel}${c.reset} (${me.channelMembership.channelUrl}) before uploading.\n`
      );
      process.exit(1);
    }
    const maxAllowedBytes = me?.config?.maxFileSizeBytes || 100 * 1024 * 1024 * 1024;

    // Validate local files before touching the network
    const validated: { filePath: string; resolved: string; name: string; size: number }[] = [];
    for (const filePath of files) {
      const resolved = path.resolve(filePath);
      if (!fs.existsSync(resolved)) {
        console.log(`  ${c.red}✖ Skipping missing file:${c.reset} ${filePath}`);
        continue;
      }
      const stat = await fs.promises.stat(resolved);
      if (!stat.isFile()) {
        console.log(`  ${c.red}✖ Skipping non-file path:${c.reset} ${filePath}`);
        continue;
      }
      if (stat.size <= 0) {
        console.log(`  ${c.yellow}! Skipping empty (0 B) file:${c.reset} ${path.basename(resolved)}`);
        continue;
      }
      if (stat.size > maxAllowedBytes) {
        console.log(
          `  ${c.red}✖ Skipping oversized file:${c.reset} ${path.basename(resolved)} (${formatBytes(stat.size)} > ${formatBytes(maxAllowedBytes)} limit)`
        );
        continue;
      }
      validated.push({ filePath, resolved, name: path.basename(resolved), size: stat.size });
    }

    if (validated.length === 0) {
      console.log(`\n  ${c.dim}No valid files to upload.${c.reset}\n`);
      process.exit(1);
    }

    // Interactive folder picker: select existing folder, upload to root, or create new folder
    if (!folderId && !forceRoot && process.stdin.isTTY && process.stdout.isTTY) {
      try {
        const folderRes = await client.listFolders();
        const folders = folderRes.folders || [];
        const createChoice = folders.length + 1;

        console.log(`  ${c.bold}Select destination folder:${c.reset}`);
        console.log(`    ${c.cyan}[0]${c.reset} ${c.bold}Root${c.reset} ${c.dim}(My Vault)${c.reset}`);
        folders.forEach((f, i) => {
          const count = f.file_count ?? 0;
          console.log(
            `    ${c.cyan}[${i + 1}]${c.reset} ${c.brightBlue}📁 ${f.name}${c.reset} ${c.dim}(${count} ${count === 1 ? 'file' : 'files'}) · ID:${c.reset} ${f.id}`
          );
        });
        console.log(`    ${c.green}[${createChoice}]${c.reset} ${c.green}+ Create a new folder${c.reset}`);

        const rl = readline.createInterface({ input: process.stdin, output: process.stdout });
        const rawChoice = (
          await rl.question(`\n  ${c.yellow}?${c.reset} Choose [0-${createChoice}] or paste folder ID ${c.dim}(default 0)${c.reset}: `)
        ).trim();

        if (!rawChoice || rawChoice === '0') {
          rl.close();
          folderId = undefined;
          console.log(`  ${c.dim}↳ Uploading to: Root (My Vault)${c.reset}\n`);
        } else if (/^\d+$/.test(rawChoice)) {
          const num = Number(rawChoice);
          if (num === createChoice) {
            const newName = (await rl.question(`  ${c.yellow}?${c.reset} New folder name: `)).trim();
            rl.close();
            if (!newName) {
              console.log(`  ${c.dim}↳ Empty name — uploading to Root (My Vault)${c.reset}\n`);
              folderId = undefined;
            } else {
              const { folder } = await client.createFolder(newName);
              folderId = folder.id;
              console.log(
                `  ${c.green}✔ Created folder "${folder.name}"${c.reset} ${c.dim}(ID: ${folder.id})${c.reset}\n`
              );
            }
          } else if (num >= 1 && num <= folders.length) {
            rl.close();
            const picked = folders[num - 1];
            folderId = picked.id;
            console.log(
              `  ${c.dim}↳ Uploading to:${c.reset} ${c.brightBlue}📁 ${picked.name}${c.reset} ${c.dim}(ID: ${picked.id})${c.reset}\n`
            );
          } else {
            rl.close();
            console.log(`  ${c.yellow}! Invalid choice — uploading to Root (My Vault)${c.reset}\n`);
            folderId = undefined;
          }
        } else {
          rl.close();
          folderId = rawChoice;
          console.log(`  ${c.dim}↳ Uploading to folder ID:${c.reset} ${folderId}\n`);
        }
      } catch {
        // Non-blocking: continue to root if folder list fails
      }
    } else if (folderId) {
      printRow('Folder ID', `${c.brightBlue}${folderId}${c.reset}`);
      console.log('');
    }

    // Duplicate check across the user's vault before uploading
    let duplicateMap = new Map<string, { name: string; size: number; existingId: string; uploaded_at: number }>();
    if (!forceUpload) {
      try {
        const dupRes = await client.checkDuplicates(
          validated.map((v) => ({ name: v.name, size: v.size }))
        );
        for (const d of dupRes.duplicates || []) {
          duplicateMap.set(d.name.toLowerCase(), d);
        }
      } catch {
        // Non-blocking if endpoint unavailable
      }
    }

    for (let idx = 0; idx < validated.length; idx++) {
      const item = validated[idx];
      const filePath = item.filePath;
      const displayName = item.name;
      const dup = duplicateMap.get(displayName.toLowerCase());

      if (dup) {
        const uploadedDate = new Date(dup.uploaded_at * 1000).toLocaleString();
        console.log(
          `  ${c.yellow}! Already exists:${c.reset} ${c.bold}${dup.name}${c.reset} ${c.dim}(ID: ${dup.existingId} · uploaded ${uploadedDate})${c.reset}`
        );
        if (skipDuplicates) {
          console.log(`  ${c.dim}↳ Skipped (--skip-duplicates)${c.reset}\n`);
          continue;
        }
        if (process.stdin.isTTY && process.stdout.isTTY) {
          const rl = readline.createInterface({ input: process.stdin, output: process.stdout });
          const answer = (
            await rl.question(`  ${c.yellow}?${c.reset} Still upload ${c.bold}${displayName}${c.reset}? [y/N]: `)
          )
            .trim()
            .toLowerCase();
          rl.close();
          if (answer !== 'y' && answer !== 'yes') {
            console.log(`  ${c.dim}↳ Skipped${c.reset}\n`);
            continue;
          }
        } else {
          console.log(
            `  ${c.dim}↳ Skipped in non-interactive mode. Pass ${c.cyan}--force${c.dim} to upload anyway.${c.reset}\n`
          );
          continue;
        }
      }

      console.log(
        `  ${c.bold}[${idx + 1}/${validated.length}]${c.reset} ${c.brightBlue}${displayName}${c.reset} ${c.dim}(${formatBytes(item.size)})${c.reset}`
      );

      let frame = 0;
      let lastMode: UploadMode = 'single';
      const startedAt = Date.now();

      const uploaded = await client.uploadFile(filePath, {
        folderId,
        isPublic,
        description,
        mode,
        bypass,
        telegramNotify,
        concurrency: Number.isFinite(concurrency) && concurrency > 0 ? concurrency : 4,
        onStatus(msg) {
          if (process.stdout.isTTY) {
            const avail = Math.max(16, getTermWidth() - 6);
            process.stdout.write(`\r\x1b[K  ${c.cyan}${SPINNER[frame++ % SPINNER.length]}${c.reset} ${c.dim}${truncateLine(msg, avail)}${c.reset}`);
          } else {
            console.log(`  → ${msg}`);
          }
        },
        onProgress(p) {
          lastMode = p.mode;
          if (!process.stdout.isTTY) return;
          const line = renderProgressLine({
            spinner: SPINNER[frame++ % SPINNER.length],
            percent: p.percent,
            transferred: p.uploadedBytes,
            total: p.totalBytes,
            speedBps: p.speedBps,
            etaSeconds: p.etaSeconds,
            mode: p.mode,
          });
          process.stdout.write(`\r\x1b[K${line}`);
        },
      });

      const elapsed = Math.max(0.1, (Date.now() - startedAt) / 1000);
      const avgSpeed = uploaded.file_size / elapsed;

      if (process.stdout.isTTY) process.stdout.write('\r\x1b[K');
      console.log(
        `  ${c.green}✔ Uploaded in ${formatDuration(elapsed)}${c.reset} ${c.dim}(avg ${formatBytes(avgSpeed)}/s · ${lastMode})${c.reset}`
      );
      printRow('File ID', `${c.dim}${uploaded.id}${c.reset}`);
      printRow('Size', formatBytes(uploaded.file_size));
      printRow('Download', `${c.cyan}${uploaded.download_url}${c.reset}`);
      printRow('View', `${c.blue}${uploaded.view_url}${c.reset}`);

      if (flags.share) {
        const { share } = await client.createShare({
          resourceType: 'file',
          resourceId: uploaded.id,
          alias: typeof flags.alias === 'string' ? flags.alias : undefined,
          password: typeof flags.password === 'string' ? flags.password : undefined,
          expiresInHours: typeof flags.expires === 'string' ? Number(flags.expires) : undefined,
          maxDownloads:
            typeof flags['max-downloads'] === 'string' ? Number(flags['max-downloads']) : undefined,
        });
        printRow('Share URL', `${c.brightGreen}${c.bold}${share.share_url}${c.reset}`);
      }
      console.log('');
    }
    return;
  }

  if (command === 'download') {
    const fileId = positionals[1];
    if (!fileId) {
      console.error(`\n  ${c.red}✖ File ID required:${c.reset} cloudnest download <fileId> [outPath]\n`);
      process.exit(1);
    }
    banner();
    const info = await client.getFile(fileId);
    const outPath = positionals[2] || info.file.original_name;
    console.log(`  ${c.brightBlue}${info.file.original_name}${c.reset} ${c.dim}(${formatBytes(info.file.file_size)})${c.reset}`);

    let frame = 0;
    const saved = await client.downloadFile(fileId, outPath, {
      proxy: Boolean(flags.proxy),
      onProgress(p) {
        if (!process.stdout.isTTY) return;
        const line = renderProgressLine({
          spinner: SPINNER[frame++ % SPINNER.length],
          percent: p.percent,
          transferred: p.downloadedBytes,
          total: p.totalBytes,
          speedBps: p.speedBps,
          etaSeconds: p.etaSeconds,
        });
        process.stdout.write(`\r\x1b[K${line}`);
      },
    });
    if (process.stdout.isTTY) process.stdout.write('\r\x1b[K');
    console.log(`  ${c.green}✔ Saved to:${c.reset} ${saved}\n`);
    return;
  }

  if (command === 'list') {
    const res = await client.listFiles({
      folderId: typeof flags.folder === 'string' ? flags.folder : undefined,
      search: typeof flags.search === 'string' ? flags.search : undefined,
      category: typeof flags.category === 'string' ? flags.category : undefined,
      limit: typeof flags.limit === 'string' ? Number(flags.limit) : 50,
    });
    banner();
    if (res.files.length === 0) {
      console.log(`  ${c.dim}No files found.${c.reset}\n`);
      return;
    }
    console.log(`  ${c.bold}Files (${res.total}):${c.reset}\n`);
    for (const f of res.files) {
      const vis = f.is_public ? `${c.green}public${c.reset}` : `${c.yellow}private${c.reset}`;
      console.log(`  ${c.bold}${f.original_name}${c.reset} ${c.dim}(${formatBytes(f.file_size)})${c.reset} · ${vis}`);
      console.log(`    ${c.dim}ID:${c.reset} ${f.id}  ${c.dim}↓ ${f.downloads_count}${c.reset}`);
    }
    console.log('');
    return;
  }

  if (command === 'folders') {
    const res = await client.listFolders({
      parentId: typeof flags.parent === 'string' ? flags.parent : undefined,
    });
    banner();
    if (res.folders.length === 0) {
      console.log(`  ${c.dim}No folders found. Create one with:${c.reset} ${c.cyan}cloudnest mkdir <name>${c.reset}\n`);
      return;
    }
    console.log(`  ${c.bold}Folders (${res.total}):${c.reset}\n`);
    for (const f of res.folders) {
      const count = f.file_count ?? 0;
      const sizeStr = typeof f.total_size === 'number' && f.total_size > 0 ? ` · ${formatBytes(f.total_size)}` : '';
      console.log(
        `  ${c.brightBlue}📁 ${c.bold}${f.name}${c.reset} ${c.dim}(${count} ${count === 1 ? 'file' : 'files'}${sizeStr})${c.reset}`
      );
      console.log(`     ${c.dim}ID:${c.reset} ${c.cyan}${f.id}${c.reset}`);
    }
    console.log(`\n  ${c.dim}Tip: upload into a folder with${c.reset} ${c.cyan}cloudnest upload <file> --folder <id>${c.reset}\n`);
    return;
  }

  if (command === 'mkdir') {
    const name = positionals[1];
    if (!name) {
      console.error(`\n  ${c.red}✖ Folder name required:${c.reset} cloudnest mkdir <name>\n`);
      process.exit(1);
    }
    const { folder } = await client.createFolder(
      name,
      typeof flags.parent === 'string' ? flags.parent : undefined
    );
    console.log(`\n  ${c.green}✔ Created folder "${folder.name}"${c.reset} ${c.dim}(ID: ${folder.id})${c.reset}\n`);
    return;
  }

  if (command === 'rmdir') {
    const folderId = positionals[1];
    if (!folderId) {
      console.error(`\n  ${c.red}✖ Folder ID required:${c.reset} cloudnest rmdir <folderId>\n`);
      process.exit(1);
    }
    await client.deleteFolder(folderId, Boolean(flags.permanent));
    console.log(`\n  ${c.green}✔ ${flags.permanent ? 'Permanently deleted' : 'Moved to trash'}: ${folderId}${c.reset}\n`);
    return;
  }

  if (command === 'share') {
    const resourceId = positionals[1];
    if (!resourceId) {
      console.error(`\n  ${c.red}✖ File or folder ID required:${c.reset} cloudnest share <id>\n`);
      process.exit(1);
    }
    const resourceType = flags.type === 'folder' ? 'folder' : 'file';
    const { share } = await client.createShare({
      resourceType,
      resourceId,
      alias: typeof flags.alias === 'string' ? flags.alias : undefined,
      password: typeof flags.password === 'string' ? flags.password : undefined,
      expiresInHours: typeof flags.expires === 'string' ? Number(flags.expires) : undefined,
      maxDownloads:
        typeof flags['max-downloads'] === 'string' ? Number(flags['max-downloads']) : undefined,
    });
    banner();
    console.log(`  ${c.green}✔ Share link created!${c.reset}\n`);
    printRow('Share URL', `${c.brightGreen}${c.bold}${share.share_url}${c.reset}`);
    printRow('Token', share.token);
    if (share.has_password) printRow('Password', `${c.yellow}Protected${c.reset}`);
    console.log('');
    return;
  }

  if (command === 'shares') {
    const res = await client.listShares();
    banner();
    if (res.shares.length === 0) {
      console.log(`  ${c.dim}No active share links.${c.reset}\n`);
      return;
    }
    console.log(`  ${c.bold}Active Shares (${res.total}):${c.reset}\n`);
    for (const s of res.shares) {
      console.log(`  ${c.bold}${s.resource_name || s.resource_type}${c.reset} ${c.dim}${typeof s.file_size === 'number' ? `(${formatBytes(s.file_size)})` : ''}${c.reset}`);
      console.log(`    ${c.cyan}${s.share_url}${c.reset} ${c.dim}· ID: ${s.id} · ${s.views_count} views · ${s.downloads_count} dl${c.reset}`);
    }
    console.log('');
    return;
  }

  if (command === 'revoke-share') {
    const shareId = positionals[1];
    if (!shareId) {
      console.error(`\n  ${c.red}✖ Share ID required:${c.reset} cloudnest revoke-share <shareId>\n`);
      process.exit(1);
    }
    await client.revokeShare(shareId);
    console.log(`\n  ${c.green}✔ Revoked share link ${shareId}${c.reset}\n`);
    return;
  }

  if (command === 'copy') {
    const token = positionals[1];
    if (!token) {
      console.error(`\n  ${c.red}✖ Share token required:${c.reset} cloudnest copy <token>\n`);
      process.exit(1);
    }
    const { file } = await client.copySharedFile(token, {
      password: typeof flags.password === 'string' ? flags.password : undefined,
      fileId: typeof flags.file === 'string' ? flags.file : undefined,
      folderId: typeof flags.folder === 'string' ? flags.folder : undefined,
    });
    console.log(`\n  ${c.green}✔ Copied "${file.original_name}" to your drive${c.reset} ${c.dim}(ID: ${file.id})${c.reset}\n`);
    return;
  }

  if (command === 'delete') {
    const fileId = positionals[1];
    if (!fileId) {
      console.error(`\n  ${c.red}✖ File ID required:${c.reset} cloudnest delete <fileId>\n`);
      process.exit(1);
    }
    await client.deleteFile(fileId, Boolean(flags.permanent));
    console.log(
      `\n  ${c.green}✔ ${flags.permanent ? 'Permanently deleted' : 'Moved to trash'}: ${fileId}${c.reset}\n`
    );
    return;
  }

  if (command === 'trash') {
    const t = await client.listTrash();
    banner();
    if (t.folders.length === 0 && t.files.length === 0) {
      console.log(`  ${c.dim}Trash is empty.${c.reset}\n`);
      return;
    }
    for (const f of t.folders) {
      console.log(`  ${c.dim}📁 ${f.name} (ID: ${f.id})${c.reset}`);
    }
    for (const f of t.files) {
      console.log(`  ${c.dim}${f.original_name} (${formatBytes(f.file_size)}) · ID: ${f.id}${c.reset}`);
    }
    console.log('');
    return;
  }

  if (command === 'empty-trash') {
    await client.emptyTrash();
    console.log(`\n  ${c.green}✔ Trash emptied permanently.${c.reset}\n`);
    return;
  }

  if (command === 'keys') {
    const sub = positionals[1] || 'list';
    if (sub === 'list') {
      const res = await client.listApiKeys();
      banner();
      if (res.apiKeys.length === 0) {
        console.log(`  ${c.dim}No API keys found.${c.reset}\n`);
        return;
      }
      for (const k of res.apiKeys) {
        const badge = k.is_enabled ? `${c.green}ENABLED${c.reset}` : `${c.gray}DISABLED${c.reset}`;
        console.log(`  ${c.bold}${k.name}${c.reset} [${badge}] ${c.dim}${k.key_prefix} · ID: ${k.id}${c.reset}`);
      }
      console.log('');
      return;
    }
    if (sub === 'create') {
      const name = positionals.slice(2).join(' ') || 'CLI Key';
      const res = await client.createApiKey(name);
      banner();
      console.log(`  ${c.green}✔ Created API key "${res.apiKey.name}"${c.reset}`);
      printRow('Secret', `${c.brightGreen}${c.bold}${res.secret}${c.reset}`);
      console.log(`  ${c.yellow}! Copy now — it won't be shown again.${c.reset}\n`);
      return;
    }
    if (sub === 'disable' || sub === 'enable') {
      const keyId = positionals[2];
      if (!keyId) {
        console.error(`\n  ${c.red}✖ Key ID required.${c.reset}\n`);
        process.exit(1);
      }
      await client.setApiKeyEnabled(keyId, sub === 'enable');
      console.log(`\n  ${c.green}✔ API key ${sub}d: ${keyId}${c.reset}\n`);
      return;
    }
    if (sub === 'revoke') {
      const keyId = positionals[2];
      if (!keyId) {
        console.error(`\n  ${c.red}✖ Key ID required.${c.reset}\n`);
        process.exit(1);
      }
      await client.revokeApiKey(keyId);
      console.log(`\n  ${c.green}✔ API key revoked: ${keyId}${c.reset}\n`);
      return;
    }
  }

  console.error(`\n  ${c.red}✖ Unknown command:${c.reset} ${command}\n  Run ${c.cyan}cloudnest --help${c.reset} for usage.\n`);
  process.exit(1);
}

main().catch((err: any) => {
  if (process.stdout.isTTY) process.stdout.write('\r\x1b[K');
  console.error(`\n  ${c.red}✖ Error:${c.reset} ${err?.message || err}\n`);
  process.exit(1);
});
