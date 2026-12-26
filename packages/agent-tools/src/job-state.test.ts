import { describe, expect, it } from 'vitest';
import { formatDuration, summarizeJob, type JobStage } from './job-state.js';

const ID = 'r_test';

function stages(...pairs: Array<[stage: string, status: string]>): JobStage[] {
  return pairs.map(([stage, status]) => ({ stage, status, attempts: 1 }));
}

describe('summarizeJob: unknown run', () => {
  it('says so when the app has no stages for the id', () => {
    const job = summarizeJob(ID, []);
    expect(job.state).toBe('unknown');
    expect(job.message).toContain('pipelineRunId');
  });
});

describe('summarizeJob: image runs', () => {
  it('is running while the image is generated', () => {
    const job = summarizeJob(ID, stages(['image', 'running']));
    expect(job).toMatchObject({ kind: 'image', state: 'running' });
    expect(job.message).toContain('wait_for_job');
  });

  it('is still running when the image is done and its check is not', () => {
    const job = summarizeJob(ID, stages(['image', 'succeeded'], ['identity', 'queued']));
    expect(job.state).toBe('running');
    expect(job.message).toContain('identity');
  });

  it('is not finished by an image stage alone, without its check', () => {
    expect(summarizeJob(ID, stages(['image', 'succeeded'])).state).toBe('running');
  });

  it('succeeds when every image has been checked', () => {
    const job = summarizeJob(
      ID,
      stages(['image', 'succeeded'], ['identity', 'succeeded'], ['identity', 'succeeded']),
    );
    expect(job).toMatchObject({ kind: 'image', state: 'succeeded' });
    expect(job.message).toContain('list_assets');
  });

  it('waits for the last of several checks', () => {
    const job = summarizeJob(
      ID,
      stages(['image', 'succeeded'], ['identity', 'succeeded'], ['identity', 'running']),
    );
    expect(job.state).toBe('running');
  });

  it.each(['failed', 'dead_letter', 'cancelled'])('fails when the image stage is %s', (status) => {
    const job = summarizeJob(ID, stages(['image', status]));
    expect(job).toMatchObject({ kind: 'image', state: 'failed' });
    expect(job.message).toContain('image stage');
  });

  it('keeps running while a stage is retried', () => {
    expect(summarizeJob(ID, stages(['image', 'retrying'])).state).toBe('running');
  });
});

describe('summarizeJob: video runs', () => {
  it('is running at the start', () => {
    const job = summarizeJob(ID, stages(['image', 'running'], ['voice', 'running']));
    expect(job).toMatchObject({ kind: 'video', state: 'running' });
  });

  it('is not finished when images and voice are done and the editing has not started', () => {
    const job = summarizeJob(
      ID,
      stages(['image', 'succeeded'], ['voice', 'succeeded'], ['identity', 'succeeded']),
    );
    expect(job.state).toBe('running');
  });

  it('is running while the captions are added', () => {
    const job = summarizeJob(
      ID,
      stages(
        ['image', 'succeeded'],
        ['voice', 'succeeded'],
        ['identity', 'succeeded'],
        ['composite', 'succeeded'],
        ['subtitle', 'running'],
      ),
    );
    expect(job.state).toBe('running');
    expect(job.message).toContain('subtitle');
  });

  it('succeeds when the captions are done', () => {
    const job = summarizeJob(
      ID,
      stages(
        ['image', 'succeeded'],
        ['voice', 'succeeded'],
        ['identity', 'succeeded'],
        ['composite', 'succeeded'],
        ['subtitle', 'succeeded'],
      ),
    );
    expect(job).toMatchObject({ kind: 'video', state: 'succeeded' });
    expect(job.message).toContain('list_assets');
  });

  it('succeeds after the editing when the script turned captions off', () => {
    const job = summarizeJob(
      ID,
      stages(
        ['image', 'succeeded'],
        ['voice', 'succeeded'],
        ['identity', 'succeeded'],
        ['composite', 'succeeded'],
      ),
    );
    expect(job.state).toBe('succeeded');
  });

  it('says the video without captions exists when only the captions fail', () => {
    const job = summarizeJob(
      ID,
      stages(
        ['image', 'succeeded'],
        ['voice', 'succeeded'],
        ['composite', 'succeeded'],
        ['subtitle', 'dead_letter'],
      ),
    );
    expect(job.state).toBe('failed');
    expect(job.message).toContain('without captions');
  });

  it.each(['image', 'voice', 'identity', 'composite'])(
    'fails, naming the stage, when %s fails',
    (stage) => {
      const job = summarizeJob(
        ID,
        stages(['image', 'succeeded'], ['voice', 'succeeded'], [stage, 'failed']),
      );
      expect(job.state).toBe('failed');
      expect(job.message).toContain(`${stage} stage`);
      expect(job.message).toContain('no video');
    },
  );

  it('does not fail the video when only the optional lip-sync fails', () => {
    const job = summarizeJob(
      ID,
      stages(['image', 'succeeded'], ['voice', 'succeeded'], ['lipsync', 'dead_letter']),
    );
    expect(job).toMatchObject({ kind: 'video', state: 'running' });
  });
});

describe('summarizeJob: other runs and the stage counts', () => {
  it('follows a run of another kind by its stages alone', () => {
    expect(summarizeJob(ID, stages(['idea', 'running'])).state).toBe('running');
    expect(summarizeJob(ID, stages(['idea', 'succeeded'])).state).toBe('succeeded');
    expect(summarizeJob(ID, stages(['idea', 'failed'])).state).toBe('failed');
  });

  it('counts the jobs of each stage and status', () => {
    const job = summarizeJob(
      ID,
      stages(
        ['image', 'succeeded'],
        ['identity', 'succeeded'],
        ['identity', 'succeeded'],
        ['identity', 'running'],
      ),
    );
    expect(job.stages).toEqual([
      { stage: 'image', status: 'succeeded', count: 1 },
      { stage: 'identity', status: 'succeeded', count: 2 },
      { stage: 'identity', status: 'running', count: 1 },
    ]);
    expect(job.pipelineRunId).toBe(ID);
  });
});

describe('summarizeJob: how far a run is', () => {
  const NOW = Date.parse('2026-01-01T10:10:00.000Z');
  const at = (min: number, sec = 0): string =>
    new Date(Date.parse('2026-01-01T10:00:00.000Z') + (min * 60 + sec) * 1000).toISOString();

  it('says for how long a single image has been running', () => {
    const job = summarizeJob(
      ID,
      [{ stage: 'image', status: 'running', createdAt: at(0), startedAt: at(0, 5) }],
      NOW,
    );
    expect(job.state).toBe('running');
    expect(job.elapsedSec).toBe(600);
    expect(job.progress).toEqual({
      stage: 'image',
      done: 0,
      total: 1,
      current: 'running',
      currentForSec: 595,
      imagesDone: 0,
    });
    expect(job.message).toBe(
      'Working on the image stage: no image done yet. It has been running for 9 min 55 s. Not finished yet: call wait_for_job again.',
    );
  });

  it('counts the images of a video that are made, from their checks', () => {
    // A video of four scenes: one image job makes the four images, and
    // queues one identity check as each image is finished.
    const video = (checks: number): JobStage[] => [
      { stage: 'image', status: 'running', createdAt: at(0), startedAt: at(0) },
      { stage: 'voice', status: 'succeeded', createdAt: at(0), finishedAt: at(2) },
      ...Array.from({ length: checks }, () => ({
        stage: 'identity',
        status: 'succeeded',
        createdAt: at(4),
        finishedAt: at(4),
      })),
    ];
    const two = summarizeJob(ID, video(2), NOW);
    expect(two.kind).toBe('video');
    expect(two.progress).toMatchObject({ stage: 'image', done: 0, total: 1, imagesDone: 2 });
    expect(two.message).toBe(
      'Working on the image stage: 2 images done so far. It has been running for 10 min. Not finished yet: call wait_for_job again.',
    );
    expect(summarizeJob(ID, video(1), NOW).message).toContain('1 image done so far');
    expect(summarizeJob(ID, video(0), NOW).message).toContain('no image done yet');
  });

  it('does not count images in another stage', () => {
    const job = summarizeJob(
      ID,
      [
        { stage: 'image', status: 'succeeded', createdAt: at(0), finishedAt: at(8) },
        { stage: 'voice', status: 'succeeded', createdAt: at(0), finishedAt: at(2) },
        { stage: 'identity', status: 'succeeded', createdAt: at(8), finishedAt: at(8) },
        { stage: 'composite', status: 'running', createdAt: at(8), startedAt: at(8) },
      ],
      NOW,
    );
    expect(job.progress?.stage).toBe('composite');
    expect(job.progress?.imagesDone).toBeUndefined();
    expect(job.message).toContain('Working on the composite stage. It has been running for 2 min.');
  });

  it('counts the jobs of the current stage that are done', () => {
    const job = summarizeJob(
      ID,
      [
        { stage: 'voice', status: 'succeeded', createdAt: at(0), finishedAt: at(1) },
        { stage: 'image', status: 'succeeded', createdAt: at(0), finishedAt: at(3) },
        { stage: 'image', status: 'succeeded', createdAt: at(0), finishedAt: at(5) },
        { stage: 'image', status: 'running', createdAt: at(0), startedAt: at(8, 30) },
        { stage: 'image', status: 'queued', createdAt: at(0) },
      ],
      NOW,
    );
    expect(job.kind).toBe('video');
    expect(job.progress).toEqual({
      stage: 'image',
      done: 2,
      total: 4,
      current: 'running',
      currentForSec: 90,
    });
    expect(job.message).toBe(
      'Working on the image stage: 2 of 4 done. The current one has been running for 1 min 30 s. Not finished yet: call wait_for_job again.',
    );
  });

  it('says when the current job waits for its turn', () => {
    const job = summarizeJob(
      ID,
      [
        { stage: 'image', status: 'succeeded', createdAt: at(0), finishedAt: at(9) },
        { stage: 'identity', status: 'queued', createdAt: at(9, 20) },
      ],
      NOW,
    );
    expect(job.progress).toMatchObject({
      stage: 'identity',
      current: 'waiting',
      currentForSec: 40,
    });
    expect(job.message).toContain('It is waiting for its turn, for 40 s now.');
  });

  it('says how long a run took once it has ended, and gives no progress', () => {
    const job = summarizeJob(
      ID,
      [
        { stage: 'image', status: 'succeeded', createdAt: at(0), finishedAt: at(2) },
        { stage: 'identity', status: 'succeeded', createdAt: at(2), finishedAt: at(2, 30) },
      ],
      NOW,
    );
    expect(job.state).toBe('succeeded');
    expect(job.elapsedSec).toBe(150);
    expect(job.progress).toBeUndefined();
    expect(job.message).toContain('The images are ready');
  });

  it('also for a run that failed', () => {
    const job = summarizeJob(
      ID,
      [{ stage: 'image', status: 'failed', createdAt: at(0), finishedAt: at(1) }],
      NOW,
    );
    expect(job.state).toBe('failed');
    expect(job.elapsedSec).toBe(60);
    expect(job.progress).toBeUndefined();
  });

  it('gives the stage and the count without times when the app sent none', () => {
    const job = summarizeJob(ID, stages(['image', 'succeeded'], ['image', 'running']), NOW);
    expect(job.elapsedSec).toBeUndefined();
    expect(job.progress).toEqual({ stage: 'image', done: 1, total: 2, current: 'running' });
    expect(job.message).toBe(
      'Working on the image stage: 1 of 2 done. The current one has been running. Not finished yet: call wait_for_job again.',
    );
  });

  it('ignores a date it cannot read, and never goes below zero', () => {
    const job = summarizeJob(
      ID,
      [{ stage: 'image', status: 'running', createdAt: 'not a date', startedAt: at(11) }],
      NOW,
    );
    expect(job.elapsedSec).toBeUndefined();
    expect(job.progress?.currentForSec).toBe(0);
  });

  it('counts a job that is being tried again as waiting', () => {
    const job = summarizeJob(
      ID,
      [{ stage: 'image', status: 'retrying', createdAt: at(9), startedAt: at(9, 10) }],
      NOW,
    );
    expect(job.progress).toMatchObject({ current: 'waiting', currentForSec: 60 });
  });
});

describe('formatDuration', () => {
  it.each([
    [0, '0 s'],
    [45, '45 s'],
    [60, '1 min'],
    [130, '2 min 10 s'],
    [3600, '60 min'],
  ])('%i seconds is "%s"', (seconds, text) => {
    expect(formatDuration(seconds)).toBe(text);
  });
});
