// @vitest-environment node
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

vi.mock('electron', () => ({
  app: {
    isPackaged: true,
    getPath: (_name: string) => process.env['QF_TEST_USER_DATA'] ?? '/tmp'
  }
}));

import {
  initDb,
  closeDb,
  insertVideo,
  setVideoTag,
  setVideoExclusion,
  deleteTagGlobally,
  getTagsForVideo,
  getExclusionsForVideo,
  getGlobalExcludedTagNames,
  getVideoByPath,
  exportTagBundle,
  importTagBundle
} from './db';

let dir: string;

function addVideo(path: string, fingerprint: string | null): number {
  return insertVideo({
    path,
    folder: path.slice(0, path.lastIndexOf('/')),
    filename: path.slice(path.lastIndexOf('/') + 1),
    size: 1000,
    mtime_ms: 1,
    duration: null,
    width: null,
    height: null,
    codec: null,
    content_fingerprint: fingerprint
  });
}

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'qf-tagshare-'));
  process.env['QF_TEST_USER_DATA'] = dir;
  initDb({ dbPath: join(dir, 'cache.db'), thumbsDir: join(dir, 'thumbs') });
});

afterEach(() => {
  closeDb();
  delete process.env['QF_TEST_USER_DATA'];
  rmSync(dir, { recursive: true, force: true });
});

describe('exportTagBundle', () => {
  it('collects explicit tags and globally deleted tags', () => {
    const a = addVideo('/lib/a.mp4', 'fp-a');
    const b = addVideo('/lib/b.mp4', 'fp-b');
    setVideoTag(a, 'Beach');
    setVideoTag(a, 'Sunny');
    setVideoTag(b, 'Beach');
    deleteTagGlobally('Spam');

    const bundle = exportTagBundle(new Date('2026-11-29T10:00:00Z'));

    expect(bundle.format).toBe('quickflick-tags');
    expect(bundle.version).toBe(1);
    expect(bundle.exportedAt).toBe('2026-11-29T10:00:00.000Z');
    expect(bundle.deletedTags).toEqual(['Spam']);
    expect(bundle.videos).toHaveLength(2);
    expect(bundle.videos[0]).toMatchObject({
      fingerprint: 'fp-a',
      path: '/lib/a.mp4',
      filename: 'a.mp4',
      tags: ['Beach', 'Sunny']
    });
  });
});

describe('importTagBundle', () => {
  it('merges by fingerprint and path without clobbering local state', () => {
    const a = addVideo('/lib/a.mp4', 'fp-a');
    const b = addVideo('/lib/b.mp4', 'fp-b');
    const c = addVideo('/lib/c.mp4', 'fp-c');
    setVideoTag(a, 'Beach');
    setVideoTag(a, 'Sunny');
    setVideoTag(b, 'Beach');
    setVideoTag(c, 'Orphan');
    deleteTagGlobally('Spam');
    const bundle = exportTagBundle();

    // Second computer: same content at a different path, same path with a
    // different fingerprint, no copy of c, and local cleanup to preserve.
    closeDb();
    const otherDir = mkdtempSync(join(tmpdir(), 'qf-tagshare-b-'));
    process.env['QF_TEST_USER_DATA'] = otherDir;
    initDb({ dbPath: join(otherDir, 'cache.db'), thumbsDir: join(otherDir, 'thumbs') });
    const localA = addVideo('/mnt/other/a-renamed.mp4', 'fp-a');
    const localB = addVideo('/lib/b.mp4', 'fp-other');
    setVideoTag(localA, 'beach');
    setVideoTag(localA, 'Local');
    setVideoExclusion(localA, 'Sunny');

    const summary = importTagBundle(bundle);

    expect(summary).toEqual({
      deletedTagsAdded: 1,
      videosMatched: 2,
      tagsAdded: 1,
      videosSkipped: 1
    });
    // Explicit tags are matched case-insensitively; local exclusions win.
    expect(getTagsForVideo(localA).sort()).toEqual(['Local', 'beach']);
    expect(getExclusionsForVideo(localA)).toEqual(['Sunny']);
    // Fingerprint mismatch falls back to the path.
    expect(getTagsForVideo(localB)).toEqual(['Beach']);
    expect(getGlobalExcludedTagNames()).toEqual(['Spam']);
    expect(getVideoByPath('/lib/c.mp4')).toBeNull();

    // A second import is a no-op.
    expect(importTagBundle(bundle)).toEqual({
      deletedTagsAdded: 0,
      videosMatched: 2,
      tagsAdded: 0,
      videosSkipped: 1
    });

    closeDb();
    rmSync(otherDir, { recursive: true, force: true });
  });

  it('keeps local explicit tags even when the file deletes that tag globally', () => {
    const a = addVideo('/lib/a.mp4', 'fp-a');
    setVideoTag(a, 'Beach');
    const bundle = exportTagBundle();
    bundle.deletedTags = ['Beach'];

    const summary = importTagBundle(bundle);

    expect(summary.deletedTagsAdded).toBe(1);
    expect(getGlobalExcludedTagNames()).toEqual(['Beach']);
    // Merge only adds. The local explicit row stays; explicit tags win over
    // the global blocklist at match time.
    expect(getTagsForVideo(a)).toEqual(['Beach']);
  });

  it('rejects files that are not tag bundles', () => {
    expect(() => importTagBundle(null)).toThrow('not a QuickFlick tag export');
    expect(() => importTagBundle({ format: 'other' })).toThrow(
      'not a QuickFlick tag export'
    );
  });
});
