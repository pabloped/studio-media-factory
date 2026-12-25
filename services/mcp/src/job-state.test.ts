import { describe, expect, it } from 'vitest';
import { summarizeJob, type JobStage } from './job-state.js';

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
