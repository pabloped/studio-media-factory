import { mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { ValidationError } from '@aivg/core';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { LocalMusicLibraryProvider } from './local-music-library.js';
import { ManualExportPublishingProvider } from './manual-export-publishing.js';

const context = { tenantId: 't_test' };

describe('LocalMusicLibraryProvider', () => {
  let dir: string;

  /** A track is an audio file and, next to it, a file that describes it. */
  function track(name: string, tags: string[], durationSec: number, extra: object = {}): void {
    writeFileSync(join(dir, `${name}.mp3`), 'not really audio');
    writeFileSync(
      join(dir, `${name}.json`),
      JSON.stringify({ title: `Title of ${name}`, license: 'CC0', tags, durationSec, ...extra }),
    );
  }
  const pick = (mood: string, desiredDurationSec = 60) =>
    new LocalMusicLibraryProvider({ libraryDir: dir }).pickTrack({
      mood,
      desiredDurationSec,
      context,
    });

  beforeEach(() => {
    dir = mkdtempSync(join(tmpdir(), 'smf-music-'));
  });
  afterEach(() => {
    rmSync(dir, { recursive: true, force: true });
  });

  it('picks the track whose tags are closest to the mood', async () => {
    track('calm-piano', ['calm', 'piano', 'slow'], 120);
    track('upbeat-tech', ['upbeat', 'tech', 'electronic'], 120);
    track('epic-drums', ['epic', 'drums', 'cinematic'], 120);

    const { data, telemetry } = await pick('upbeat electronic tech');
    expect(data).toEqual({
      trackPath: join(dir, 'upbeat-tech.mp3'),
      trackTitle: 'Title of upbeat-tech',
      trackLicense: 'CC0',
      durationSec: 120,
    });
    expect(telemetry).toMatchObject({ vendor: 'local-music-library', costUSD: 0 });
    expect((await pick('Calm, slow piano.')).data.trackPath).toContain('calm-piano');
  });

  it('prefers the length that is closest when two tracks match the mood equally', async () => {
    track('calm-short', ['calm'], 15);
    track('calm-long', ['calm'], 170);
    expect((await pick('calm', 180)).data.trackPath).toContain('calm-long');
    expect((await pick('calm', 10)).data.trackPath).toContain('calm-short');
  });

  it('falls back to the closest length when no tag matches the mood', async () => {
    track('calm-short', ['calm'], 15);
    track('epic-long', ['epic'], 200);
    expect((await pick('mysterious jazz', 190)).data.trackPath).toContain('epic-long');
  });

  it('ignores files that are not audio', async () => {
    track('calm-piano', ['calm'], 60);
    writeFileSync(join(dir, 'README.md'), '# tracks');
    writeFileSync(join(dir, 'cover.png'), 'png');
    expect((await pick('anything')).data.trackPath).toContain('calm-piano.mp3');
  });

  it('says so when the library has no tracks or does not exist', async () => {
    await expect(pick('calm')).rejects.toBeInstanceOf(ValidationError);
    const missing = new LocalMusicLibraryProvider({ libraryDir: join(dir, 'nope') });
    await expect(
      missing.pickTrack({ mood: 'calm', desiredDurationSec: 60, context }),
    ).rejects.toThrow(/no tagged tracks/);
  });

  it('reads the library once, and keeps answering from what it read', async () => {
    track('calm-piano', ['calm'], 60);
    const library = new LocalMusicLibraryProvider({ libraryDir: dir });
    const first = await library.pickTrack({ mood: 'calm', desiredDurationSec: 60, context });
    track('calm-better', ['calm', 'soft'], 60);
    const second = await library.pickTrack({ mood: 'calm soft', desiredDurationSec: 60, context });
    expect(second.data.trackPath).toBe(first.data.trackPath);
  });
});

describe('ManualExportPublishingProvider', () => {
  let dir: string;
  beforeEach(() => {
    dir = mkdtempSync(join(tmpdir(), 'smf-export-'));
  });
  afterEach(() => {
    rmSync(dir, { recursive: true, force: true });
  });

  it('writes a package that a person can post from, and returns where it is', async () => {
    const publisher = new ManualExportPublishingProvider({ exportDir: join(dir, 'exports') });
    const { data, telemetry } = await publisher.publishPost({
      assetPath: 'tenants/t_test/video.mp4',
      caption: 'A walk a day',
      hashtags: ['#walking', '#health'],
      scheduledFor: '2027-01-15T12:00:00.000Z',
      accountId: 'mara',
      context,
    });

    expect(data.platformPostId).toMatch(/^exp_[0-9a-f]{32}$/);
    const manifestPath = join(dir, 'exports', 't_test', `${data.platformPostId}.json`);
    expect(data.permalink).toBe(`file://${manifestPath}`);
    expect(JSON.parse(readFileSync(manifestPath, 'utf8'))).toMatchObject({
      exportId: data.platformPostId,
      exportedAt: data.postedAt,
      platform: 'manual-export',
      caption: 'A walk a day',
      hashtags: ['#walking', '#health'],
      scheduledFor: '2027-01-15T12:00:00.000Z',
      accountHandle: 'mara',
      asset: { storagePath: 'tenants/t_test/video.mp4' },
    });
    expect(telemetry).toMatchObject({ vendor: 'manual-export', costUSD: 0 });
  });

  it('keeps the packages of each tenant apart, one file for each post', async () => {
    const publisher = new ManualExportPublishingProvider({ exportDir: dir, platform: 'tiktok' });
    const post = (tenantId: string) =>
      publisher.publishPost({
        assetPath: 'x.mp4',
        caption: 'c',
        hashtags: [],
        accountId: 'a',
        context: { tenantId },
      });
    await post('t_one');
    await post('t_one');
    await post('t_two');
    expect(readdirSync(join(dir, 't_one'))).toHaveLength(2);
    expect(readdirSync(join(dir, 't_two'))).toHaveLength(1);
    expect(publisher.capabilities().models).toEqual(['tiktok-export']);
  });

  it('reports whether it can write to its folder', async () => {
    const publisher = new ManualExportPublishingProvider({ exportDir: join(dir, 'new', 'folder') });
    expect((await publisher.healthCheck()).healthy).toBe(true);
    const file = join(dir, 'a-file');
    writeFileSync(file, 'x');
    const blocked = new ManualExportPublishingProvider({ exportDir: join(file, 'under-a-file') });
    expect((await blocked.healthCheck()).healthy).toBe(false);
  });
});
