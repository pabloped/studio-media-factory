import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { TransientError } from '@aivg/core';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import type { ImageGenerationInput } from '../capabilities/image.js';
import { LocalComfyImageProvider, type LocalComfyImageProviderOptions } from './comfyui-image.js';

// A stand-in for ComfyUI. It keeps the workflow each request submits, so the
// tests can read the graph the adapter built: which nodes it has and how
// they are set. No image is generated.
type Node = { class_type: string; inputs: Record<string, unknown> };
type Workflow = Record<string, Node>;

const context = { tenantId: 't_test' };
const PNG = Buffer.from('89504e470d0a1a0a', 'hex');

describe('LocalComfyImageProvider', () => {
  let server: Server;
  let baseUrl: string;
  let submitted: Workflow[];
  let uploads: number;
  let submitStatus: number;
  let submitBody: unknown;
  let history: (promptId: string) => unknown;

  beforeAll(async () => {
    server = createServer((req, res) => {
      const chunks: Buffer[] = [];
      req.on('data', (chunk: Buffer) => chunks.push(chunk));
      req.on('end', () => {
        const send = (status: number, body: unknown): void => {
          res.writeHead(status, { 'content-type': 'application/json' });
          res.end(JSON.stringify(body));
        };
        const url = req.url ?? '';
        if (url === '/prompt') {
          const body = JSON.parse(Buffer.concat(chunks).toString()) as { prompt: Workflow };
          submitted.push(body.prompt);
          send(submitStatus, submitBody);
        } else if (url.startsWith('/history/')) {
          send(200, history(url.slice('/history/'.length)));
        } else if (url === '/upload/image') {
          uploads += 1;
          send(200, { name: `ref_${uploads}.png`, subfolder: '', type: 'input' });
        } else if (url === '/system_stats') {
          send(200, { system: {} });
        } else {
          send(404, {});
        }
      });
    });
    await new Promise<void>((done) => server.listen(0, '127.0.0.1', done));
    baseUrl = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  });

  afterAll(async () => {
    await new Promise((done) => server.close(done));
  });

  beforeEach(() => {
    submitted = [];
    uploads = 0;
    submitStatus = 200;
    submitBody = { prompt_id: 'p1' };
    history = (id) => ({
      [id]: {
        outputs: {
          '9': {
            images: [
              { filename: 'aivg_00001_.png', subfolder: '', type: 'output' },
              { filename: 'aivg_00002_.png', subfolder: 'batch a', type: 'output' },
              { filename: 'aivg_00003_.png', subfolder: '', type: 'output' },
            ],
          },
        },
      },
    });
  });

  const provider = (options: Partial<LocalComfyImageProviderOptions> = {}) =>
    new LocalComfyImageProvider({ baseUrl, timeoutMs: 3_000, ...options });

  const request = (overrides: Partial<ImageGenerationInput> = {}): ImageGenerationInput => ({
    prompt: 'a lighthouse at dusk, photorealistic',
    aspect: '9:16',
    count: 1,
    context,
    ...overrides,
  });

  /** Generate once and return the workflow that was submitted. */
  async function workflowOf(
    options: Partial<LocalComfyImageProviderOptions> = {},
    input: Partial<ImageGenerationInput> = {},
  ): Promise<Workflow> {
    await provider(options).generateImage(request(input));
    return submitted[submitted.length - 1]!;
  }

  const nodes = (workflow: Workflow, classType: string): Node[] =>
    Object.values(workflow).filter((node) => node.class_type === classType);
  const types = (workflow: Workflow): string[] =>
    [...new Set(Object.values(workflow).map((node) => node.class_type))].sort();
  const texts = (workflow: Workflow): string[] =>
    nodes(workflow, 'CLIPTextEncode').map((node) => String(node.inputs['text']));

  describe('the plain workflow', () => {
    it('is a text-to-image graph with the default model and nothing optional', async () => {
      const workflow = await workflowOf();
      expect(types(workflow)).toEqual([
        'CLIPTextEncode',
        'CheckpointLoaderSimple',
        'EmptyLatentImage',
        'KSampler',
        'SaveImage',
        'VAEDecode',
      ]);
      expect(nodes(workflow, 'CheckpointLoaderSimple')[0]!.inputs['ckpt_name']).toBe(
        'sd_xl_base_1.0.safetensors',
      );
    });

    it('sends the prompt, and the built-in negative prompt when none is given', async () => {
      const workflow = await workflowOf();
      const [positive, negative] = texts(workflow);
      expect(positive).toBe('a lighthouse at dusk, photorealistic');
      expect(negative).toContain('bad anatomy');
      expect(negative).toContain('watermark');
    });

    it('replaces the negative prompt, it does not add to it', async () => {
      const configured = await workflowOf({ defaultNegativePrompt: 'cartoon, drawing' });
      expect(texts(configured)).toContain('cartoon, drawing');
      expect(texts(configured).join(' ')).not.toContain('bad anatomy');

      const perRequest = await workflowOf(
        { defaultNegativePrompt: 'cartoon, drawing' },
        { negativePrompt: 'people, text' },
      );
      expect(texts(perRequest)).toContain('people, text');
      expect(texts(perRequest).join(' ')).not.toContain('cartoon');
    });

    it.each([
      ['9:16', 768, 1344],
      ['16:9', 1344, 768],
      ['1:1', 1024, 1024],
      ['4:5', 832, 1024],
      ['2:3', 832, 1216],
    ] as const)('makes a %s image %i by %i', async (aspect, width, height) => {
      const workflow = await workflowOf({}, { aspect, count: 3 });
      expect(nodes(workflow, 'EmptyLatentImage')[0]!.inputs).toMatchObject({
        width,
        height,
        batch_size: 3,
      });
    });

    it('uses the seed it is given', async () => {
      const workflow = await workflowOf({}, { seed: 1234 });
      expect(nodes(workflow, 'KSampler')[0]!.inputs['seed']).toBe(1234);
    });

    it.each([
      ['turbo', 4, 1.0, 'euler_ancestral', 'normal'],
      ['sdxl', 25, 7.0, 'dpmpp_2m', 'karras'],
      ['premium', 35, 6.0, 'dpmpp_3m_sde_gpu', 'karras'],
    ] as const)(
      'samples the %s profile with its settings',
      async (profile, steps, cfg, sampler, scheduler) => {
        const workflow = await workflowOf({ profile });
        expect(nodes(workflow, 'KSampler')[0]!.inputs).toMatchObject({
          steps,
          cfg,
          sampler_name: sampler,
          scheduler,
        });
      },
    );

    it('lets the settings of a model replace those of the profile', async () => {
      const workflow = await workflowOf({
        profile: 'sdxl',
        steps: 30,
        cfg: 4.5,
        sampler: ' dpmpp_2m_sde ',
        scheduler: 'exponential',
        model: 'juggernautXL_v11.safetensors',
      });
      expect(nodes(workflow, 'KSampler')[0]!.inputs).toMatchObject({
        steps: 30,
        cfg: 4.5,
        sampler_name: 'dpmpp_2m_sde',
        scheduler: 'exponential',
      });
      expect(nodes(workflow, 'CheckpointLoaderSimple')[0]!.inputs['ckpt_name']).toBe(
        'juggernautXL_v11.safetensors',
      );
    });
  });

  describe('the optional passes', () => {
    it('loads a LoRA between the model and the sampler', async () => {
      const workflow = await workflowOf({ lora: 'detail.safetensors', loraStrength: 0.6 });
      const [lora] = nodes(workflow, 'LoraLoader');
      expect(lora!.inputs).toMatchObject({ lora_name: 'detail.safetensors', strength_model: 0.6 });
    });

    it('adds the refinement pass when the setting or the request asks for it', async () => {
      expect(types(await workflowOf())).not.toContain('ImageScaleBy');

      const bySetting = await workflowOf({ hiresfixEnabled: true });
      expect(nodes(bySetting, 'ImageScaleBy')[0]!.inputs['scale_by']).toBe(1.5);
      expect(nodes(bySetting, 'KSampler')).toHaveLength(2);

      const byRequest = await workflowOf({}, { refine: true });
      expect(types(byRequest)).toContain('ImageScaleBy');

      const turnedOff = await workflowOf({ hiresfixEnabled: true }, { refine: false });
      expect(types(turnedOff)).not.toContain('ImageScaleBy');
    });

    it('samples the refinement pass with fewer steps and only part of the noise', async () => {
      const workflow = await workflowOf({
        hiresfixEnabled: true,
        hiresfixScale: 1.25,
        hiresfixDenoise: 0.3,
      });
      expect(nodes(workflow, 'ImageScaleBy')[0]!.inputs['scale_by']).toBe(1.25);
      const [first, second] = nodes(workflow, 'KSampler');
      expect(first!.inputs).toMatchObject({ steps: 25, denoise: 1 });
      expect(second!.inputs).toMatchObject({ steps: 15, denoise: 0.3 });
    });

    it('adds the face detail pass without needing a reference face', async () => {
      expect(types(await workflowOf())).not.toContain('FaceDetailer');

      const workflow = await workflowOf({ facedetailerEnabled: true, facedetailerDenoise: 0.35 });
      expect(types(workflow)).toEqual(
        expect.arrayContaining(['FaceDetailer', 'UltralyticsDetectorProvider']),
      );
      expect(nodes(workflow, 'FaceDetailer')[0]!.inputs['denoise']).toBe(0.35);
      expect(types(workflow)).not.toContain('ApplyInstantIDAdvanced');
    });

    it('uses a second model for the last steps when a refiner is set', async () => {
      const workflow = await workflowOf({ refinerModel: 'sd_xl_refiner_1.0.safetensors' });
      expect(nodes(workflow, 'CheckpointLoaderSimple').map((n) => n.inputs['ckpt_name'])).toEqual([
        'sd_xl_base_1.0.safetensors',
        'sd_xl_refiner_1.0.safetensors',
      ]);
      expect(nodes(workflow, 'KSamplerAdvanced')).toHaveLength(2);
    });

    it('ignores the refiner on the turbo profile', async () => {
      const workflow = await workflowOf({
        profile: 'turbo',
        refinerModel: 'sd_xl_refiner_1.0.safetensors',
      });
      expect(nodes(workflow, 'CheckpointLoaderSimple')).toHaveLength(1);
    });
  });

  describe('keeping the face of a persona', () => {
    const identity = { personaId: 'p_1', visualIdentityId: 'vi_1', referenceImages: [PNG] };
    const ipadapter = {
      ipadapterModel: 'ip-adapter-plus-face_sdxl_vit-h.safetensors',
      clipVisionModel: 'CLIP-ViT-H-14.safetensors',
      ipadapterWeight: 0.7,
    };
    const instantid = {
      instantidModel: 'ip-adapter.bin',
      instantidControlNet: 'diffusion_pytorch_model.safetensors',
    };

    it('is a plain workflow when no model for it is configured', async () => {
      await provider().generateImageWithIdentity(request(), identity);
      expect(types(submitted[0]!)).not.toContain('IPAdapterAdvanced');
      expect(uploads).toBe(0);
    });

    it('uploads the reference photo and applies IP-Adapter with its weight', async () => {
      await provider(ipadapter).generateImageWithIdentity(request(), identity);
      expect(uploads).toBe(1);
      const workflow = submitted[0]!;
      expect(types(workflow)).toEqual(
        expect.arrayContaining([
          'IPAdapterAdvanced',
          'IPAdapterModelLoader',
          'CLIPVisionLoader',
          'LoadImage',
        ]),
      );
      expect(nodes(workflow, 'IPAdapterAdvanced')[0]!.inputs['weight']).toBe(0.7);
      expect(String(nodes(workflow, 'LoadImage')[0]!.inputs['image'])).toContain('ref_1.png');
    });

    it('applies nothing when the identity has no photo', async () => {
      await provider(ipadapter).generateImageWithIdentity(request(), {
        personaId: 'p_1',
        visualIdentityId: 'vi_1',
        referenceImages: [],
      });
      expect(types(submitted[0]!)).not.toContain('IPAdapterAdvanced');
    });

    it('uses InstantID in place of IP-Adapter when both are configured', async () => {
      await provider({ ...ipadapter, ...instantid }).generateImageWithIdentity(request(), identity);
      const workflow = submitted[0]!;
      expect(types(workflow)).toEqual(
        expect.arrayContaining([
          'ApplyInstantIDAdvanced',
          'InstantIDModelLoader',
          'ControlNetLoader',
        ]),
      );
      expect(types(workflow)).not.toContain('IPAdapterAdvanced');
    });

    it('does not apply a face to an image that is not of a persona', async () => {
      await provider({ ...ipadapter, ...instantid }).generateImage(request());
      expect(types(submitted[0]!)).not.toContain('ApplyInstantIDAdvanced');
      expect(types(submitted[0]!)).not.toContain('IPAdapterAdvanced');
      expect(uploads).toBe(0);
    });
  });

  describe('the result', () => {
    it('returns as many images as were asked for, with their size and where to fetch them', async () => {
      const { data, telemetry } = await provider().generateImage(
        request({ count: 2, aspect: '16:9', seed: 5 }),
      );
      expect(data.images).toHaveLength(2);
      expect(data.images[0]).toMatchObject({ width: 1344, height: 768, seed: 5 });
      expect(data.images[0]!.storagePath).toBe(
        `${baseUrl}/view?filename=aivg_00001_.png&subfolder=&type=output`,
      );
      expect(data.images[1]!.storagePath).toContain('subfolder=batch%20a');
      expect(telemetry).toMatchObject({
        vendor: 'local-comfy',
        costUSD: 0,
        outputUnits: 2,
        unitType: 'calls',
      });
    });

    it('waits until ComfyUI has the images', async () => {
      let looks = 0;
      const ready = history;
      history = (id) => {
        looks += 1;
        return looks < 3 ? {} : ready(id);
      };
      const { data } = await provider().generateImage(request());
      expect(looks).toBe(3);
      expect(data.images).toHaveLength(1);
    });

    it('fails as temporary when ComfyUI refuses the workflow', async () => {
      submitStatus = 500;
      await expect(provider().generateImage(request())).rejects.toBeInstanceOf(TransientError);
    });

    it('fails as temporary when ComfyUI gives no id for the workflow', async () => {
      submitBody = {};
      await expect(provider().generateImage(request())).rejects.toThrow(/prompt_id/);
    });

    it('fails as temporary when the images do not arrive in time', async () => {
      history = () => ({});
      const call = provider({ timeoutMs: 700 }).generateImage(request());
      await expect(call).rejects.toThrow(/timeout after 700ms/);
    });

    it('fails as temporary when ComfyUI is not running', async () => {
      const down = new LocalComfyImageProvider({ baseUrl: 'http://127.0.0.1:1', timeoutMs: 1_000 });
      await expect(down.generateImage(request())).rejects.toBeInstanceOf(TransientError);
      expect((await down.healthCheck()).healthy).toBe(false);
    });

    it('reports its health and its settings', async () => {
      expect((await provider().healthCheck()).healthy).toBe(true);
      expect(provider({ profile: 'premium' }).capabilities()).toMatchObject({
        capability: 'image',
        vendor: 'local-comfy',
      });
      expect(provider({ hiresfixEnabled: true }).settingsSummary()).toMatchObject({
        hiresfix: true,
      });
    });
  });
});
