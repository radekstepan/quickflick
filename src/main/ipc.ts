import { app, BrowserWindow, dialog, ipcMain, shell } from 'electron';
import { readFile, realpath, writeFile } from 'node:fs/promises';
import { basename, join } from 'node:path';
import {
  addRoot,
  countVideosByRoot,
  deleteTagGlobally,
  exportTagBundle,
  getAllUserTagNames,
  getGlobalExcludedTagNames,
  importTagBundle,
  getThumbsDir,
  getVideoById,
  listAllFolders,
  listAllVideos,
  listRoots,
  listVideos,
  recordView,
  removeRoot,
  removeThumbsForPaths,
  removeVideosByRoot,
  resetAllThumbs,
  resetFailedThumbs,
  removeVideoTag,
  setVideoTag
} from './db';
import { demoScanResult, isDemoMode } from './demo';
import { checkFfmpeg, checkFfprobe } from './ffmpeg';
import { scanLibrary } from './scanner';
import { thumbUrl, cacheBustThumbUrl } from './thumbnailer';
import { attachToWindow as attachViewTracker, setViewedEmitter, startView } from './viewTracker';
import {
  appDisplayNameForPath,
  getSettings,
  listInstalledPlayers,
  listKnownPlayers,
  openWithPlayer,
  setAccentColor,
  setDefaultPlayer,
  setTheme
} from './settings';
import type {
  AccentColor,
  ListOptions,
  OpenResult,
  PickedApp,
  PlayerChoice,
  ScanProgress,
  ScanResult,
  TagExportOutcome,
  TagImportOutcome,
  Theme,
  VideoViewedEvent,
  VideoWithThumbs
} from '../shared/types';

let mainWindow: BrowserWindow | null = null;

export function setMainWindow(win: BrowserWindow): void {
  mainWindow = win;
  attachViewTracker(win);
  setViewedEmitter(emitVideoViewed);
}

export function getMainWindow(): BrowserWindow | null {
  return mainWindow;
}

function emitProgress(p: ScanProgress): void {
  if (mainWindow && !mainWindow.isDestroyed()) {
    mainWindow.webContents.send('scan:progress', p);
  }
}

function emitVideosDiscovered(rows: VideoWithThumbs[]): void {
  if (mainWindow && !mainWindow.isDestroyed()) {
    mainWindow.webContents.send('library:videosDiscovered', rows);
  }
}

function emitVideoThumbed(row: VideoWithThumbs): void {
  if (mainWindow && !mainWindow.isDestroyed()) {
    mainWindow.webContents.send('library:videoThumbed', row);
  }
}

function emitVideoViewed(payload: VideoViewedEvent): void {
  if (mainWindow && !mainWindow.isDestroyed()) {
    mainWindow.webContents.send('video:viewed', payload);
  }
}

function defaultTagBundlePath(now: Date = new Date()): string {
  const y = now.getFullYear();
  const m = String(now.getMonth() + 1).padStart(2, '0');
  const d = String(now.getDate()).padStart(2, '0');
  return join(app.getPath('documents'), `quickflick-tags-${y}-${m}-${d}.json`);
}

export function registerIpc(): void {
  ipcMain.handle('library:pickFolder', async () => {
    // Demo mode has a fixed fake library — adding real folders is a no-op.
    if (isDemoMode()) return null;
    const result = await dialog.showOpenDialog({
      properties: ['openDirectory'],
      title: 'Pick a folder to add to your library'
    });
    if (result.canceled || result.filePaths.length === 0) return null;
    const picked = result.filePaths[0];
    try {
      return await realpath(picked);
    } catch {
      return picked;
    }
  });

  ipcMain.handle('library:addRoot', async (_e, p: string) => {
    addRoot(p);
  });

  ipcMain.handle('library:getRoots', async () => {
    return listRoots();
  });

  ipcMain.handle('library:removeRoot', async (_e, p: string): Promise<{ removedVideos: number }> => {
    const count = countVideosByRoot(p);
    if (count > 0) {
      const win = getMainWindow();
      const options = {
        type: 'warning' as const,
        buttons: ['Remove', 'Cancel'],
        defaultId: 1,
        cancelId: 1,
        message: `Remove "${basename(p)}" from your library?`,
        detail: `${count} video${count === 1 ? '' : 's'} will be forgotten. Files on disk are not touched.`
      };
      const choice = win
        ? await dialog.showMessageBox(win, options)
        : await dialog.showMessageBox(options);
      if (choice.response !== 0) {
        return { removedVideos: 0 };
      }
    }
    const { removed, paths } = removeVideosByRoot(p);
    removeThumbsForPaths(paths);
    removeRoot(p);
    return { removedVideos: removed };
  });

  ipcMain.handle('library:rescan', async (): Promise<ScanResult> => {
    // Demo mode: instant fake result. The real scanner must never run here —
    // it would prune the seeded rows as stale and touch the real filesystem.
    if (isDemoMode()) return demoScanResult(listAllVideos().length);
    return await scanLibrary(emitProgress, emitVideosDiscovered, emitVideoThumbed);
  });

  ipcMain.handle('library:retryFailedThumbs', async (): Promise<ScanResult> => {
    if (isDemoMode()) return demoScanResult(listAllVideos().length);
    const resetCount = resetFailedThumbs();
    if (resetCount === 0) {
      return { added: 0, updated: 0, removed: 0, total: 0, failedThumbnails: [], prunedFolders: 0 };
    }
    return await scanLibrary(emitProgress, emitVideosDiscovered, emitVideoThumbed);
  });

  ipcMain.handle('library:resetAllThumbs', async (): Promise<ScanResult> => {
    if (isDemoMode()) return demoScanResult(listAllVideos().length);
    resetAllThumbs();
    return await scanLibrary(emitProgress, emitVideosDiscovered, emitVideoThumbed);
  });

  ipcMain.handle('library:listVideos', async (_e, opts?: ListOptions) => {
    const rows = listVideos(opts ?? {});
    // Demo mode: thumbnail rows already carry remote placeholder URLs in
    // file_path — serve them directly instead of qfthumb:// file URLs.
    if (isDemoMode()) {
      return rows.map((v) => ({
        ...v,
        thumbnails: v.thumbnails.map((t) => ({ ...t, url: t.file_path }))
      }));
    }
    const td = getThumbsDir();
    return rows.map((v) => ({
      ...v,
      thumbnails: v.thumbnails.map((t) => ({
        ...t,
        url: cacheBustThumbUrl(thumbUrl(t.file_path, td), v.scanned_at)
      }))
    }));
  });

  ipcMain.handle('library:listFolders', async () => {
    return listAllFolders();
  });

  ipcMain.handle('video:open', async (_e, id: number): Promise<OpenResult> => {
    // Demo mode: simulate a play — bump the in-memory view counter and
    // watch time immediately. No external player ever launches.
    if (isDemoMode()) {
      const demoVideo = getVideoById(id);
      if (!demoVideo) throw new Error('Video not found');
      const durationMs =
        demoVideo.duration && demoVideo.duration > 0
          ? Math.floor(demoVideo.duration * 1000)
          : 0;
      const viewTimeMs = durationMs > 0 ? Math.min(durationMs, 180_000) : 180_000;
      const updated = recordView(id, viewTimeMs);
      if (updated) {
        emitVideoViewed({
          id,
          view_count: updated.view_count,
          view_time_ms: updated.view_time_ms
        });
      }
      return { view_count: updated?.view_count ?? demoVideo.view_count, usedFallback: false };
    }
    const v = getVideoById(id);
    if (!v) throw new Error('Video not found');
    const { defaultPlayer } = getSettings();
    let usedFallback = false;
    let error: string | undefined;
    if (defaultPlayer === 'system') {
      const result = await shell.openPath(v.path);
      if (result) throw new Error(result);
    } else {
      const launch = await openWithPlayer(v.path, defaultPlayer);
      if (!launch.ok) {
        const fallback = await shell.openPath(v.path);
        if (fallback) throw new Error(fallback);
        usedFallback = true;
        error = launch.error;
      } else {
        usedFallback = launch.usedFallback;
        if (usedFallback) error = launch.error;
      }
    }
    startView(id);
    return { view_count: v.view_count, usedFallback, error };
  });

  ipcMain.handle('video:reveal', async (_e, id: number) => {
    // Demo mode: there is no real file to reveal.
    if (isDemoMode()) return;
    const v = getVideoById(id);
    if (!v) return;
    shell.showItemInFolder(v.path);
  });

  ipcMain.handle('video:setTag', async (_e, id: number, name: string) => {
    setVideoTag(id, name);
  });

  ipcMain.handle('video:removeTag', async (_e, id: number, name: string) => {
    removeVideoTag(id, name);
  });

  ipcMain.handle('tags:list', async () => {
    return getAllUserTagNames();
  });

  ipcMain.handle('tags:listGlobalExcluded', async () => {
    return getGlobalExcludedTagNames();
  });

  ipcMain.handle('tags:deleteGlobal', async (_e, name: string) => {
    deleteTagGlobally(name);
  });

  ipcMain.handle('tags:export', async (): Promise<TagExportOutcome> => {
    const win = getMainWindow();
    const options = {
      title: 'Export tag rules',
      defaultPath: defaultTagBundlePath(),
      filters: [{ name: 'QuickFlick tags', extensions: ['json'] }]
    };
    const result = win
      ? await dialog.showSaveDialog(win, options)
      : await dialog.showSaveDialog(options);
    if (result.canceled || !result.filePath) {
      return { canceled: true, filePath: null };
    }
    const bundle = exportTagBundle();
    await writeFile(result.filePath, JSON.stringify(bundle, null, 2) + '\n', 'utf8');
    return { canceled: false, filePath: result.filePath };
  });

  ipcMain.handle('tags:import', async (): Promise<TagImportOutcome> => {
    const win = getMainWindow();
    const options = {
      title: 'Import tag rules',
      properties: ['openFile' as const],
      filters: [{ name: 'QuickFlick tags', extensions: ['json'] }]
    };
    const result = win
      ? await dialog.showOpenDialog(win, options)
      : await dialog.showOpenDialog(options);
    if (result.canceled || result.filePaths.length === 0) {
      return {
        canceled: true,
        filePath: null,
        deletedTagsAdded: 0,
        videosMatched: 0,
        tagsAdded: 0,
        videosSkipped: 0
      };
    }
    const filePath = result.filePaths[0];
    let parsed: unknown;
    try {
      parsed = JSON.parse(await readFile(filePath, 'utf8'));
    } catch {
      throw new Error('Could not read that file as JSON.');
    }
    return { canceled: false, filePath, ...importTagBundle(parsed) };
  });

  ipcMain.handle('ffmpeg:status', async () => {
    // Demo mode needs no local ffmpeg (thumbnails are remote placeholders).
    if (isDemoMode()) return { ok: true, version: 'demo' };
    const [ff, fp] = await Promise.all([checkFfmpeg(), checkFfprobe()]);
    if (!ff.ok) return { ok: false, installHint: ff.installHint };
    if (!fp.ok) return { ok: false, installHint: fp.installHint };
    return { ok: true, version: ff.version };
  });

  ipcMain.on('scan:progress:subscribe', () => {
    // The renderer subscribes by calling onScanProgress; the actual
    // delivery uses webContents.send. This handler is just a no-op
    // marker so the channel exists.
  });

  ipcMain.handle('settings:get', async () => {
    return getSettings();
  });

  ipcMain.handle('settings:setTheme', async (_e, theme: Theme) => {
    setTheme(theme);
  });

  ipcMain.handle('settings:setAccent', async (_e, color: AccentColor) => {
    setAccentColor(color);
  });

  ipcMain.handle(
    'settings:setDefaultPlayer',
    async (_e, player: PlayerChoice, appPath?: string | null) => {
      setDefaultPlayer(player, appPath);
    }
  );

  ipcMain.handle('settings:listPlayers', async () => {
    return {
      installed: listInstalledPlayers(),
      known: listKnownPlayers()
    };
  });

  ipcMain.handle('settings:pickApp', async (): Promise<PickedApp | null> => {
    const win = getMainWindow();
    const isMac = process.platform === 'darwin';
    const options = {
      title: 'Choose a video player',
      properties: ['openFile' as const],
      filters: isMac
        ? [{ name: 'Applications', extensions: ['app'] }]
        : [
            { name: 'Desktop files', extensions: ['desktop'] },
            { name: 'All files', extensions: ['*'] }
          ],
      defaultPath: isMac ? '/Applications' : app.getPath('home')
    };
    const result = win
      ? await dialog.showOpenDialog(win, options)
      : await dialog.showOpenDialog(options);
    if (result.canceled || result.filePaths.length === 0) return null;
    const path = result.filePaths[0];
    return { name: appDisplayNameForPath(path), path };
  });
}
