import { z } from 'zod';

export const aspectRatioSchema = z.enum(['9:16', '1:1', '16:9', '4:5', '2:3']);

export const generateImageRequest = z
  .object({
    personaId: z.string(),
    prompt: z.string().min(1).max(2000),
    /**
     * Optional negative prompt for this request. When present it replaces
     * the default one (COMFYUI_NEGATIVE_PROMPT or the built-in); it is not
     * added to it.
     */
    negativePrompt: z.string().min(1).max(2000).optional(),
    aspect: aspectRatioSchema.default('9:16'),
    count: z.number().int().min(1).max(8).default(1),
    /**
     * Optional fixed seed for reproducible generation. When omitted, the
     * adapter picks a random one. Useful for A/B testing the effect of a
     * LoRA / refiner / model change with the rest held constant.
     */
    seed: z.number().int().min(0).max(2 ** 31 - 1).optional(),
  })
  .strict();

export type GenerateImageRequest = z.infer<typeof generateImageRequest>;

export const generateVoiceRequest = z
  .object({
    personaId: z.string(),
    scriptId: z.string(),
    language: z.string().min(2).max(10).default('en'),
  })
  .strict();

export type GenerateVoiceRequest = z.infer<typeof generateVoiceRequest>;

export const generateVideoRequest = z
  .object({
    personaId: z.string(),
    scriptId: z.string(),
    mode: z.enum(['text2video', 'image2video', 'lipsync_avatar']),
  })
  .strict();

export type GenerateVideoRequest = z.infer<typeof generateVideoRequest>;

export const assetResponse = z
  .object({
    id: z.string(),
    type: z.enum(['image', 'audio', 'video', 'subtitle', 'composite']),
    stage: z.string(),
    status: z.enum(['pending', 'generated', 'validated', 'rejected', 'superseded']),
    storagePath: z.string(),
    signedUrl: z.string().optional(),
    mimeType: z.string(),
    sizeBytes: z.number().int().optional(),
    metadata: z.record(z.string(), z.unknown()),
    createdAt: z.string(),
  })
  .strict();

export type AssetResponse = z.infer<typeof assetResponse>;

export const generationJobResponse = z
  .object({
    jobId: z.string(),
  })
  .strict();
