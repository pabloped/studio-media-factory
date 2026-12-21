# R-08 — Storage Unavailable

**Trigger**: `StorageProvider.put` errors classified `Transient` for > 5
minutes, or `/readyz` reports storage unhealthy.

**Impact**: every worker that writes binaries (image, voice, video,
composite) fails; pipeline runs stall.

## Diagnosis

- Hit `GET /readyz`; check the `storage` block.
- For local-fs: verify `LOCAL_ASSET_STORAGE_PATH` exists and is writable.
- For S3-compatible: check the bucket region and credentials.

## Mitigation

- Pause new pipeline starts.
- For local-fs: confirm disk space and inode count.

## Resolution

- Restore the storage backend.
- Requeue failed jobs from the DLQ once verified.

## Postmortem

- Add a storage-availability alert if missing.
- Consider a secondary storage adapter for failover.
