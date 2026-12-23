# Background music library

Local stock-music library used by `LocalMusicLibraryProvider`. Drop tracks
here, tag them with a sidecar JSON, and the composite worker picks the
best match for each video's `musicMood`.

## Activate

In `.env`:

```bash
MUSIC_DEFAULT_VENDOR=local-music-library
MUSIC_LIBRARY_DIR=/absolute/path/to/studio-media-factory/infra/music/library
```

Restart the suite. The composite worker now consults the library when a
script has `musicMood` set.

## Library structure

The folder is not in the repository. Create it first, from the repository root:

```bash
mkdir -p infra/music/library
```

```
infra/music/library/
├── upbeat-tech-01.mp3
├── upbeat-tech-01.json     # sidecar, REQUIRED
├── calm-acoustic-01.mp3
├── calm-acoustic-01.json
└── ...
```

Each audio file (`.mp3`/`.wav`/`.m4a`/`.ogg`/`.flac`) needs a same-named
`.json` sidecar:

```json
{
  "title": "Upbeat Tech 01",
  "license": "CC0",
  "tags": ["upbeat", "electronic", "tech", "driving", "energetic"],
  "durationSec": 142
}
```

Tracks **without a sidecar are silently skipped** — opt-in by writing the
JSON.

To create the missing sidecars for you, run this from the repository root.
It needs `ffprobe`, takes the tags from each filename, and never overwrites
an existing sidecar. Check the tags and the license afterwards.

```bash
./scripts/init-music-sidecars.sh                    # infra/music/library
./scripts/init-music-sidecars.sh /path/to/library   # another folder
```

## Where to get free tracks

| Source | License | URL |
|---|---|---|
| **Pixabay Music** | CC0 (no attribution) | https://pixabay.com/music/ |
| **YouTube Audio Library** | royalty-free | https://www.youtube.com/audiolibrary |
| **Free Music Archive** | mixed (filter by CC0 / CC-BY) | https://freemusicarchive.org/ |
| **Bensound** | free with attribution (or paid commercial) | https://www.bensound.com/ |

For production you'll want a commercial library (Epidemic Sound, Artlist) —
those are paid but fully cleared.

## How matching works

The provider tokenizes the script's `musicMood` (e.g. `"modern electronic
upbeat tech"` → `{modern, electronic, upbeat, tech}`) and scores each track
by Jaccard similarity against its `tags`. Highest score wins; ties are
broken by closest `durationSec` to the video duration.

If NO track has any tag overlap, the provider warns and falls back to the
single closest-duration track. Ergo: tag generously (5-10 tags per track).

## Operational tips

- The library is scanned ONCE per worker process (in-memory cache). After
  adding new tracks, restart the worker to pick them up.
- If a track is shorter than the video, ffmpeg's `amix` will simply end
  early on that track — the voice keeps playing. To loop short tracks
  through the full video, future improvement: pre-loop with `aloop` filter
  in the editing adapter.
- Volume defaults to 15% of voice (`musicVolume: 0.15`). Raise per-spec
  for music-led pieces; lower for dialog-heavy ones.

## Attribution responsibility

If you ship a track requiring attribution, the provider's
`PickMusicOutput` includes `trackTitle` and `trackLicense`. A future
publishing module will surface this in the post description; for now it's
in the worker logs and on the composite asset's audit trail.
