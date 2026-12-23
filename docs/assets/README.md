# Example images for the README

The README has five visual blocks, and all five are in place. To replace
one, keep its file name. They are numbered in the order they appear in the
README.

| Block | File | Where in the README | Content |
| --- | --- | --- | --- |
| 1. From script to video | `script-to-video.gif` | Under the introduction | The video made from `scripts/specs/example-project-intro-en.json`: six images with motion and fades, at double speed, without sound or captions |
| 2. One character, many worlds | `character-worlds.jpg` | "One character, many worlds" | The same invented character in four scenes, made with one reference image and InstantID |
| 3. Beyond portraits | `beyond-portraits.jpg` | "Beyond portraits" | A landscape, a product, a building, an animal and a fantasy environment |
| 4. One prompt, different models | `one-prompt-models.jpg` | "Bring your own models" | The same prompt, seed and sampling settings with three models: SDXL Base 1.0, epiCRealism XL pureFix and Juggernaut XL v11 |
| 5. Invented people | `invented-people.jpg` | "Images and characters", in the technical guide | Four different invented people in four scenes, made with a persona that has no reference image |

Rules:

- Invented characters only. No photos of real people, as input or output.
- Only images made with this project.
- Name the models in the caption of block 4.
- Keep each file under 10 MB. About 2400 px wide is enough for a row of images.
- GitHub does not play an mp4 from a relative link, so use a GIF, or upload the
  mp4 through the GitHub web editor and paste the link it gives you.

## Join images into one file

Blocks 2, 3, 4 and 5 are one row of images in a single JPG. FFmpeg, which the
project already needs, can build it. Run the command from the repository
folder and replace the sample names with your PNG files, in the order you
want them from left to right. The images of a row must have the same format.

Four images, for example in `2:3`, each scaled to 900 px high:

```bash
ffmpeg -i one.png -i two.png -i three.png -i four.png \
  -filter_complex "[0:v]scale=-2:900[a];[1:v]scale=-2:900[b];[2:v]scale=-2:900[c];[3:v]scale=-2:900[d];[a][b][c][d]hstack=inputs=4" \
  -frames:v 1 -update 1 -q:v 3 docs/assets/character-worlds.jpg
```

Three images, for example in `2:3`, each scaled to 1200 px high:

```bash
ffmpeg -i one.png -i two.png -i three.png \
  -filter_complex "[0:v]scale=-2:1200[a];[1:v]scale=-2:1200[b];[2:v]scale=-2:1200[c];[a][b][c]hstack=inputs=3" \
  -frames:v 1 -update 1 -q:v 3 docs/assets/one-prompt-models.jpg
```

Five images, for example in `4:5`, each scaled to 600 px high:

```bash
ffmpeg -i one.png -i two.png -i three.png -i four.png -i five.png \
  -filter_complex "[0:v]scale=-2:600[a];[1:v]scale=-2:600[b];[2:v]scale=-2:600[c];[3:v]scale=-2:600[d];[4:v]scale=-2:600[e];[a][b][c][d][e]hstack=inputs=5" \
  -frames:v 1 -update 1 -q:v 3 docs/assets/beyond-portraits.jpg
```

Each one gives a file about 2400 px wide. `-q:v` sets the JPG quality: 2 is the
best, and a higher number gives a smaller file.
