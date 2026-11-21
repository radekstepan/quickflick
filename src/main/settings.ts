import { spawn, spawnSync } from 'node:child_process';
import { existsSync, readFileSync, accessSync, constants } from 'node:fs';
import { basename, join } from 'node:path';
import { readKv, writeKv } from './db';
import { DEFAULT_ACCENT_COLOR, isAccentColor } from '../shared/palette';
import type { AccentColor, AppSettings, PlayerChoice, Theme } from '../shared/types';

const THEME_KEY = 'settings:theme';
const PLAYER_KEY = 'settings:defaultPlayer';
const CUSTOM_PLAYER_PATH_KEY = 'settings:defaultPlayerPath';
const ACCENT_KEY = 'settings:accentColor';

export const DEFAULT_SETTINGS: AppSettings = {
  theme: 'dark',
  defaultPlayer: 'system',
  accentColor: DEFAULT_ACCENT_COLOR
};

export interface PlayerSpec {
  name: string;
  displayName: string;
  /** .app bundle path (macOS only). */
  macAppPath?: string;
  /** Binary names to look up on PATH (Linux only). First match wins. */
  linuxBins?: string[];
}

export const KNOWN_PLAYERS: ReadonlyArray<PlayerSpec> = [
  {
    name: 'VLC',
    displayName: 'VLC',
    macAppPath: '/Applications/VLC.app',
    linuxBins: ['vlc']
  },
  {
    name: 'MPV',
    displayName: 'MPV',
    macAppPath: '/Applications/MPV.app',
    linuxBins: ['mpv']
  },
  {
    name: 'IINA',
    displayName: 'IINA',
    macAppPath: '/Applications/IINA.app'
  },
  {
    name: 'QuickTime Player',
    displayName: 'QuickTime',
    macAppPath: '/System/Applications/QuickTime Player.app'
  },
  {
    name: 'Celluloid',
    displayName: 'Celluloid',
    linuxBins: ['celluloid']
  },
  {
    name: 'GNOME Videos',
    displayName: 'Videos',
    linuxBins: ['totem']
  },
  {
    name: 'Haruna',
    displayName: 'Haruna',
    linuxBins: ['haruna']
  },
  {
    name: 'SMPlayer',
    displayName: 'SMPlayer',
    linuxBins: ['smplayer']
  }
];

/** Player specs that make sense on the current OS. */
export function relevantPlayers(): PlayerSpec[] {
  if (process.platform === 'darwin') {
    return KNOWN_PLAYERS.filter((p) => p.macAppPath);
  }
  return KNOWN_PLAYERS.filter((p) => p.linuxBins && p.linuxBins.length > 0);
}

function binOnPath(bin: string): boolean {
  try {
    const r = spawnSync('sh', ['-c', `command -v ${bin}`], {
      stdio: ['ignore', 'pipe', 'ignore']
    });
    return r.status === 0;
  } catch {
    return false;
  }
}

/** True when the player could actually be launched on this machine. */
export function isPlayerAvailable(spec: PlayerSpec): boolean {
  if (process.platform === 'darwin') {
    return !!spec.macAppPath && existsSync(spec.macAppPath);
  }
  return !!spec.linuxBins && spec.linuxBins.some(binOnPath);
}

/** Absolute path of a custom-picked player: .app bundle, .desktop file, or executable. */
function customPlayerTarget(custom: string): { kind: 'app' | 'desktop' | 'executable' } | null {
  if (!existsSync(custom)) return null;
  if (process.platform === 'darwin') return { kind: 'app' };
  if (custom.toLowerCase().endsWith('.desktop')) return { kind: 'desktop' };
  try {
    accessSync(custom, constants.X_OK);
    return { kind: 'executable' };
  } catch {
    return null;
  }
}

export { readKv, writeKv };

function readTheme(): Theme {
  const raw = readKv(THEME_KEY);
  return raw === 'light' || raw === 'dark' ? raw : DEFAULT_SETTINGS.theme;
}

function readAccentColor(): AccentColor {
  const raw = readKv(ACCENT_KEY);
  return raw && isAccentColor(raw) ? raw : DEFAULT_SETTINGS.accentColor;
}

function readPlayer(): PlayerChoice {
  const raw = readKv(PLAYER_KEY);
  if (!raw) return DEFAULT_SETTINGS.defaultPlayer;
  if (raw === 'system') return 'system';
  return raw;
}

function readCustomPlayerPath(): string | null {
  return readKv(CUSTOM_PLAYER_PATH_KEY);
}

export function getSettings(): AppSettings {
  const theme = readTheme();
  const accentColor = readAccentColor();
  let defaultPlayer = readPlayer();
  if (defaultPlayer === 'system' && !readKv(PLAYER_KEY)) {
    const vlc = KNOWN_PLAYERS.find((p) => p.name === 'VLC')!;
    if (isPlayerAvailable(vlc)) {
      writeKv(PLAYER_KEY, 'VLC');
      defaultPlayer = 'VLC';
    }
  }
  return {
    theme,
    defaultPlayer,
    accentColor
  };
}

export function getDefaultPlayerPath(): string | null {
  return readCustomPlayerPath();
}

export function setTheme(theme: Theme): void {
  writeKv(THEME_KEY, theme);
}

export function setAccentColor(color: AccentColor): void {
  writeKv(ACCENT_KEY, color);
}

export function setDefaultPlayer(player: PlayerChoice, appPath?: string | null): void {
  writeKv(PLAYER_KEY, player);
  if (appPath) {
    writeKv(CUSTOM_PLAYER_PATH_KEY, appPath);
  } else if (player === 'system') {
    writeKv(CUSTOM_PLAYER_PATH_KEY, '');
  }
}

export function listInstalledPlayers(): string[] {
  const installed: string[] = [];
  for (const p of relevantPlayers()) {
    if (isPlayerAvailable(p)) installed.push(p.name);
  }
  const custom = readCustomPlayerPath();
  if (custom && customPlayerTarget(custom)) {
    const customName = appDisplayNameForPath(custom);
    if (customName && !installed.includes(customName)) installed.push(customName);
  }
  return installed;
}

export function listKnownPlayers(): string[] {
  const names = relevantPlayers().map((p) => p.name);
  const custom = readCustomPlayerPath();
  if (custom) {
    const customName = appDisplayNameForPath(custom);
    if (customName && !names.includes(customName)) names.push(customName);
  }
  return names;
}

function macBundleName(appPath: string): string | null {
  const plist = join(appPath, 'Contents', 'Info.plist');
  if (!existsSync(plist)) return null;
  try {
    const raw = readFileSync(plist, 'utf8');
    const m = raw.match(/<key>CFBundleName<\/key>\s*<string>([^<]+)<\/string>/);
    return m ? m[1].trim() : null;
  } catch {
    return null;
  }
}

function desktopFileName(desktopPath: string): string | null {
  try {
    const raw = readFileSync(desktopPath, 'utf8');
    const m = raw.match(/^Name=(.+)$/m);
    return m ? m[1].trim() : null;
  } catch {
    return null;
  }
}

/** Human-readable name for a custom-picked player target. Never null. */
export function appDisplayNameForPath(targetPath: string): string {
  if (process.platform === 'darwin') {
    return (
      macBundleName(targetPath) ??
      basename(targetPath).replace(/\.app$/, '')
    );
  }
  if (targetPath.toLowerCase().endsWith('.desktop')) {
    return (
      desktopFileName(targetPath) ??
      basename(targetPath).replace(/\.[^.]+$/, '')
    );
  }
  return basename(targetPath).replace(/\.[^.]+$/, '');
}

/**
 * Parse the Exec line of a .desktop file into argv, dropping field codes
 * (%U, %F, %f, %u, %i, %c, %k, …). Handles double/single quoting minimally.
 */
export function desktopExecArgv(desktopPath: string): string[] | null {
  let raw: string;
  try {
    raw = readFileSync(desktopPath, 'utf8');
  } catch {
    return null;
  }
  const m = raw.match(/^Exec=(.+)$/m);
  if (!m) return null;
  const args: string[] = [];
  const re = /"([^"]*)"|'([^']*)'|(\S+)/g;
  let part: RegExpExecArray | null;
  while ((part = re.exec(m[1])) !== null) {
    args.push(part[1] ?? part[2] ?? part[3]!);
  }
  const cleaned = args.filter((a) => !/^%[a-zA-Z]$/.test(a));
  return cleaned.length > 0 ? cleaned : null;
}

export interface LaunchResult {
  ok: boolean;
  error?: string;
  usedFallback: boolean;
}

export async function openWithPlayer(
  filePath: string,
  player: PlayerChoice
): Promise<LaunchResult> {
  if (player === 'system') {
    return launchSystemDefault(filePath);
  }
  const custom = readCustomPlayerPath();
  if (custom && appDisplayNameForPath(custom) === player) {
    const target = customPlayerTarget(custom);
    if (target && target.kind !== 'app') {
      return launchLinuxTarget(custom, target.kind, filePath);
    }
    if (process.platform === 'darwin' && target) {
      return launchWithOpen(filePath, custom);
    }
  }
  const known = KNOWN_PLAYERS.find((p) => p.name === player);
  if (known) {
    if (process.platform === 'darwin') {
      if (!known.macAppPath || !existsSync(known.macAppPath)) {
        const fallback = await launchSystemDefault(filePath);
        return { ...fallback, usedFallback: true };
      }
      return launchWithOpen(filePath, known.macAppPath);
    }
    const bin = known.linuxBins?.find(binOnPath);
    if (!bin) {
      const fallback = await launchSystemDefault(filePath);
      return { ...fallback, usedFallback: true };
    }
    return launchBinary(bin, [filePath]);
  }
  return launchSystemDefault(filePath);
}

/** Open with the OS default handler: `open` on macOS, `xdg-open` on Linux. */
function launchSystemDefault(filePath: string): Promise<LaunchResult> {
  if (process.platform === 'darwin') {
    // Keep the historical exit-code check for `open`.
    return launchWithOpen(filePath, null);
  }
  return launchBinary('xdg-open', [filePath]);
}

function launchWithOpen(
  filePath: string,
  appPath: string | null
): Promise<LaunchResult> {
  return new Promise((resolve) => {
    const args: string[] = [];
    if (appPath) args.push('-a', appPath);
    args.push(filePath);
    const child = spawn('open', args, { stdio: 'ignore', detached: true });
    child.on('error', (err) => {
      resolve({ ok: false, error: err.message, usedFallback: false });
    });
    child.on('exit', (code) => {
      if (code === 0) {
        resolve({ ok: true, usedFallback: false });
      } else {
        resolve({ ok: false, error: `open exited with code ${code}`, usedFallback: false });
      }
    });
    child.unref();
  });
}

/** Spawn a binary detached and report spawn success (not app exit). */
function launchBinary(cmd: string, args: string[]): Promise<LaunchResult> {
  return new Promise((resolve) => {
    const child = spawn(cmd, args, { stdio: 'ignore', detached: true });
    child.on('error', (err) => {
      resolve({ ok: false, error: err.message, usedFallback: false });
    });
    // Detached players live on after we exit; a successful spawn is success.
    // (No 'exit' listener: the player may outlive us and `unref` means we
    // never reap it — 'spawn' firing is all we wait for.)
    child.on('spawn', () => {
      child.unref();
      resolve({ ok: true, usedFallback: false });
    });
  });
}

function launchLinuxTarget(
  targetPath: string,
  kind: 'desktop' | 'executable',
  filePath: string
): Promise<LaunchResult> {
  if (kind === 'executable') {
    return launchBinary(targetPath, [filePath]);
  }
  const argv = desktopExecArgv(targetPath);
  if (!argv) {
    return Promise.resolve({
      ok: false,
      error: `could not parse Exec line in ${targetPath}`,
      usedFallback: false
    });
  }
  return launchBinary(argv[0]!, [...argv.slice(1), filePath]);
}
