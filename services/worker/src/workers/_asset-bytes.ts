import { readFile } from 'node:fs/promises';
import { TransientError } from '@aivg/core';

/**
 * Resolve a provider-returned `storagePath` to actual bytes that can be
 * persisted via the storage adapter.
 *
 * Adapters return different things in `storagePath`:
 *  - **mock providers**: a synthetic opaque key string.
 *  - **HTTP providers** (e.g. ComfyUI's `/view?filename=...`): an absolute URL
 *    that returns the binary when fetched.
 *  - **Local file providers** (e.g. ffmpeg): a `file://` URL pointing to a
 *    real file on disk.
 *  - **Inline data providers** (e.g. local XTTS): a `data:<mime>;base64,...`
 *    URL with the bytes embedded.
 *
 * Workers used to do `Buffer.from(storagePath)` which was correct only for
 * mocks; for real local providers it stored the URL/path string as bytes and
 * downstream stages got garbage. This helper centralizes the resolution so
 * every worker stays one line.
 */
export async function materializeAssetBody(storagePath: string): Promise<Buffer> {
  if (storagePath.startsWith('http://') || storagePath.startsWith('https://')) {
    const res = await fetch(storagePath);
    if (!res.ok) {
      throw new TransientError(`Failed to fetch asset bytes (${res.status}) from ${storagePath}`);
    }
    return Buffer.from(await res.arrayBuffer());
  }
  if (storagePath.startsWith('file://')) {
    return readFile(storagePath.slice('file://'.length));
  }
  if (storagePath.startsWith('data:')) {
    // Format: data:<mime>;base64,<payload>  — only base64-encoded bodies
    // are supported (URL-encoded text payloads aren't a real use case here).
    const commaIdx = storagePath.indexOf(',');
    if (commaIdx === -1) {
      throw new TransientError('Malformed data URL: missing comma separator');
    }
    const meta = storagePath.slice(5, commaIdx); // strip 'data:'
    const payload = storagePath.slice(commaIdx + 1);
    if (!meta.includes(';base64')) {
      throw new TransientError(
        `Unsupported data URL encoding (only base64 supported): ${meta}`,
      );
    }
    return Buffer.from(payload, 'base64');
  }
  return Buffer.from(storagePath);
}
