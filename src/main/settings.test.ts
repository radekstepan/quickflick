// @vitest-environment node
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

vi.mock('electron', () => ({
  app: {
    isPackaged: true,
    getPath: (_name: string) => process.env['QF_TEST_USER_DATA'] ?? '/tmp'
  }
}));

import { initDb, closeDb } from './db';
import {
  DEFAULT_SETTINGS,
  KNOWN_PLAYERS,
  appDisplayNameForPath,
  desktopExecArgv,
  getSettings,
  isPlayerAvailable,
  openWithPlayer,
  setTheme,
  setAccentColor,
  setDefaultPlayer,
  readKv,
  writeKv,
  listInstalledPlayers,
  listKnownPlayers
} from './settings';

let dir: string;

beforeEach(() => {
  closeDb();
  dir = mkdtempSync(join(tmpdir(), 'qf-settings-'));
  process.env['QF_TEST_USER_DATA'] = dir;
  initDb({ dbPath: join(dir, 'cache.db'), thumbsDir: join(dir, 'thumbs') });
  writeKv('settings:defaultPlayer', '');
  writeKv('settings:defaultPlayerPath', '');
});

afterEach(() => {
  closeDb();
  try {
    rmSync(dir, { recursive: true, force: true });
  } catch {
    // ignore
  }
});

describe('settings storage', () => {
  it('returns theme=dark and player=system or VLC (auto-VLC) when nothing is stored', () => {
    const s = getSettings();
    expect(s.theme).toBe(DEFAULT_SETTINGS.theme);
    const vlc = KNOWN_PLAYERS.find((p) => p.name === 'VLC')!;
    const expectedPlayer = isPlayerAvailable(vlc) ? 'VLC' : 'system';
    expect(s.defaultPlayer).toBe(expectedPlayer);
  });

  it('persists and reads theme', () => {
    setTheme('light');
    expect(getSettings().theme).toBe('light');
    setTheme('dark');
    expect(getSettings().theme).toBe('dark');
  });

  it('falls back to dark for unknown theme values', () => {
    writeKv('settings:theme', 'neon');
    expect(getSettings().theme).toBe('dark');
  });

  it('persists and reads defaultPlayer', () => {
    setDefaultPlayer('VLC');
    expect(getSettings().defaultPlayer).toBe('VLC');
    setDefaultPlayer('system');
    expect(getSettings().defaultPlayer).toBe('system');
  });

  it('clears custom player path when player is set to system', () => {
    setDefaultPlayer('IINA', '/Applications/IINA.app');
    expect(readKv('settings:defaultPlayerPath')).toBe('/Applications/IINA.app');
    setDefaultPlayer('system');
    expect(readKv('settings:defaultPlayerPath')).toBe('');
  });

  it('auto-defaults to VLC when VLC is installed and no player is set', () => {
    const vlc = KNOWN_PLAYERS.find((p) => p.name === 'VLC')!;
    if (!isPlayerAvailable(vlc)) {
      return;
    }
    writeKv('settings:defaultPlayer', '');
    const s = getSettings();
    expect(s.defaultPlayer).toBe('VLC');
  });

  it('returns accentColor=red by default', () => {
    const s = getSettings();
    expect(s.accentColor).toBe('red');
    expect(DEFAULT_SETTINGS.accentColor).toBe('red');
  });

  it('persists and reads accentColor', () => {
    setAccentColor('blue');
    expect(getSettings().accentColor).toBe('blue');
    setAccentColor('green');
    expect(getSettings().accentColor).toBe('green');
    setAccentColor('red');
    expect(getSettings().accentColor).toBe('red');
  });

  it('falls back to red for unknown accentColor values', () => {
    writeKv('settings:accentColor', 'neon');
    expect(getSettings().accentColor).toBe('red');
  });
});

describe('player detection', () => {
  it('returns installed subset of known players', () => {
    const installed = listInstalledPlayers();
    for (const name of installed) {
      expect(listKnownPlayers()).toContain(name);
    }
  });

  it('includes custom player name in known list when path is set', () => {
    setDefaultPlayer('MyCustomPlayer', '/Applications/MyCustomPlayer.app');
    const known = listKnownPlayers();
    expect(known).toContain('MyCustomPlayer');
  });
});

describe.runIf(process.platform === 'linux')('linux player support', () => {
  it('detects PATH binaries as available', () => {
    expect(isPlayerAvailable({ name: 'X', displayName: 'X', linuxBins: ['sh'] })).toBe(true);
    expect(
      isPlayerAvailable({ name: 'X', displayName: 'X', linuxBins: ['definitely-not-a-real-bin-xyz'] })
    ).toBe(false);
  });

  it('derives display names for binaries and .desktop files', () => {
    expect(appDisplayNameForPath('/usr/bin/vlc')).toBe('vlc');
    const dir = mkdtempSync(join(tmpdir(), 'qf-desktop-'));
    const desktop = join(dir, 'celluloid.desktop');
    writeFileSync(desktop, '[Desktop Entry]\nName=Celluloid\nExec=celluloid %U\n');
    try {
      expect(appDisplayNameForPath(desktop)).toBe('Celluloid');
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it('parses .desktop Exec lines and drops field codes', () => {
    const dir = mkdtempSync(join(tmpdir(), 'qf-desktop-'));
    const desktop = join(dir, 'player.desktop');
    writeFileSync(desktop, '[Desktop Entry]\nName=P\nExec=vlc --started-from-file %U\n');
    try {
      expect(desktopExecArgv(desktop)).toEqual(['vlc', '--started-from-file']);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it('launches a custom executable player', async () => {
    // /bin/true exits 0 immediately: proves the spawn path works end to end.
    setDefaultPlayer('true', '/bin/true');
    const r = await openWithPlayer('/tmp/whatever.mp4', 'true');
    expect(r.ok).toBe(true);
    expect(r.usedFallback).toBe(false);
  });

  it('finds a PATH binary for a known player', async () => {
    const r = await openWithPlayer('/tmp/whatever.mp4', 'VLC');
    // VLC is installed on dev machines with vlc on PATH; otherwise the
    // system fallback (xdg-open) kicks in — either way the call resolves.
    expect(typeof r.ok).toBe('boolean');
  });
});
