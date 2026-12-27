# Findings from the README check

Before making this repository public I set it up from zero by following the
README, step by step, and wrote down every place where it was wrong, missing
or unclear. This is that list.

**How it was done.** Each command was run as the README gives it, on a laptop
with an NVIDIA GPU of 8 GB, under WSL 2. When a step failed or a text did not
match what happened, it became a finding with a number. A finding was fixed
in the docs when the docs were wrong, and in the code when the code was.

**How to read it.** The findings are grouped by area and keep the number they
got, in the order they were found. The last column says what was done.

| Status | Meaning |
|---|---|
| Fixed | Corrected in the code or in the docs |
| Documented | It still works that way; the docs now say so, and the fix is in the [roadmap](../ROADMAP.md) |
| Open | Found and not yet corrected |

## Summary

| Area | Findings | Open |
|---|---|---|
| First pass over the README | 13 | 0 |
| Setup and infrastructure | 16 | 0 |
| Configuration | 9 | 0 |
| Images | 23 | 0 |
| Voice and video | 26 | 0 |
| Scripts | 11 | 0 |
| What the docs claim | 13 | 0 |
| API and security | 10 | 0 |
| Agent and MCP server | 11 | 0 |
| **Total** | **132** | **0** |

Three of them were the kind that stop a new user at once: the build step was
missing from the README (1), the ComfyUI image did not start because its
versions were not pinned (17), and the app listened on every network
interface with a placeholder login (84).

## First pass over the README

The first read of the README, before any model was running.

| # | What was wrong | What was done | Status |
|---|---|---|---|
| 1 | The build step was missing. The app failed to start with a module-not-found error until `npm run build` was run. | Added the build step to the setup. | Fixed |
| 2 | The image section and the video section both created the persona `mara`, the first without a voice, so the second failed. | The examples no longer create the same persona twice. | Fixed |
| 3 | Several things were never explained: the pause argument of the batch script, where the images are saved, how to follow a job, and the messages of the placeholder mode. | Explained each one. | Fixed |
| 4 | The README said reviews and publishing exist and gave no command for either. | Added the commands to approve a review, schedule and publish. | Fixed |
| 5 | The guide of the script files said it documents every field and left out seven. | Completed it. | Fixed |
| 6 | Two docs gave opposite defaults for `useIdentity`. | The code decides: it is on. Corrected the two prompts that said off. | Fixed |
| 7 | The settings doc said it lists every setting and was missing about twelve. | Added them, and said which required values need nothing running behind them. | Fixed |
| 8 | The captions service had no docs. | Added its README and its entry in the setup guide. | Fixed |
| 9 | The prompts README missed a file in its list, read a file that does not exist, and its examples overwrote an example of the repository. | Fixed the three, and marked the model names as examples. | Fixed |
| 10 | The README said Postgres drops every Linux capability. It keeps five. | Corrected. | Fixed |
| 11 | The `travel` argument of the persona script was never explained. | It is the niche of the persona; the README says so. | Fixed |
| 12 | A confusing phrase in the lip-sync README. | Rewritten. | Fixed |
| 13 | A leftover TODO note in a guide for users. | Removed. | Fixed |

## Setup and infrastructure

| # | What was wrong | What was done | Status |
|---|---|---|---|
| 14 | The Postgres start script printed port 5432. The real port is 5433. | The script prints the port the container really uses. | Fixed |
| 15 | Two folders of ComfyUI were not in the repository. Docker created them as root, and the model download could not write to them. | The start script creates the five folders first, and the two are in the repository. | Fixed |
| 16 | The build of the ComfyUI image was said to take 5 to 10 minutes. It took 20. | The text says 10 to 20. | Fixed |
| 17 | ComfyUI did not start: the image took the latest ComfyUI and an old, pinned PyTorch, and the two no longer worked together. | Pinned both versions, and updated the guide that said the default was the latest. | Fixed |
| 18 | The Postgres password was set in two places, and the container did not read the one in `.env`. It worked only because the default matched. | The start script reads the password from `.env`, and the README says the two must match. | Fixed |
| 19 | The model download was said to be 5 to 15 GB. It is about 24 GB. | Corrected the figure, and said which model is the only one required. | Fixed |
| 25 | With an old Node.js the app failed with `bad option: --env-file`, which says nothing. | The README names the error and its cause, and an `.nvmrc` file sets the version. | Fixed |
| 45 | The voice README said it runs on the GPU. It runs on the CPU on purpose, to leave the GPU to the images. | Corrected, with how to move it to the GPU. | Fixed |
| 49 | The voice start script said it installs a package that it does not install. | Removed from the message. | Fixed |
| 50 | There was no way to keep a list of models of your own without editing a file of the repository. | The download script also reads a list from the `data` folder, which git ignores. | Fixed |
| 51 | Nothing explained how to download a model that needs an account, and a link with a token was refused. | Documented, with the argument that names the file. | Fixed |
| 53 | Nothing said how to see which models are installed, and the exact file name is what a setting needs. | Added the command. | Fixed |
| 70 | The docs suggested that face recognition runs on the GPU, and two warnings in the log were not explained. | The docs say it runs on the CPU and that the warnings are harmless. | Fixed |
| 83 | One guide said `nvm use 20`, against the minimum of 22. | It says `nvm use`, which reads `.nvmrc`. | Fixed |
| 99 | The README said in one line that the models run in containers. It did not say which protections each one has, or that three of them run as root. | A table for each container, and what a container does not protect from. | Fixed |
| 100 | After a restart of Docker Desktop under WSL, the containers can come up before the WSL folders are available. They then see empty folders: Postgres creates a new, empty database, so every persona seems gone, and ComfyUI has no models. The data is intact, and nothing said so. | A script checks that each container sees its folders and gives the command that brings them back. The scripts point to it when a persona is missing, and the docs describe the case. | Fixed |

## Configuration

| # | What was wrong | What was done | Status |
|---|---|---|---|
| 20 | In `.env.example`, twelve lines had a note after the value. Uncommenting the line made the note part of the value. One setting was there twice. | The notes are on the line above, and the duplicate is gone. | Fixed |
| 22 | The folder for music was not ignored by git, so a track could be committed by accident. | Ignored. | Fixed |
| 23 | `SERVICE_NAME=all` was in the setup with no explanation, and `npm run dev:all` makes it redundant. | Explained. | Fixed |
| 24 | The setup did not say which providers stay as placeholders, one row of the settings doc was empty, and a comment in `.env.example` was out of date. | Fixed the four points. | Fixed |
| 30 | The README did not ask for the setting that says where a voice sample is saved. Without it, cloning a voice failed. | Added to the setup. | Fixed |
| 35 | `.env.example` named a model file that the download script saves under another name. | Corrected the name. | Fixed |
| 36 | `.env.example` gave the wrong default for one model. | Corrected. | Fixed |
| 44 | Two docs gave different costs for the same image option, 60 % and 80 %. | One figure. | Fixed |
| 55 | The README said the default negative prompt applies to every image. It does not apply to the images of a video. | Corrected in the README and in `.env.example`. | Fixed |

## Images

| # | What was wrong | What was done | Status |
|---|---|---|---|
| 21 | The batch script listed its results from a folder fixed in the code, so with another storage folder the list was empty. | It uses the storage folder of the settings. | Fixed |
| 26 | The first-image step did not say that the app does not use the templates page of ComfyUI, or that some of those templates are paid cloud services. | Added a note. | Fixed |
| 37 | The image guide was out of date in four places. | Corrected. | Fixed |
| 38 | The README and the guide disagreed on how many reference photos one option uses. | Checked in the code and corrected the one that was wrong. | Fixed |
| 39 | The table of optional features did not mention the options that make an image sharper. | Added a row. | Fixed |
| 40 | Following the README, "the same face" did not work with one of the two options: it ignores a photo saved the way the README saves it. | The README says which option needs which kind of photo. | Fixed |
| 41 | The guide told the reader to set a variable that does not exist. | Marked as not implemented. | Fixed |
| 42 | The guide still told the reader to download nodes and models by hand, which the scripts now do. | Replaced by a line that says so. | Fixed |
| 46 | The examples created their prompt files in the root of the repository, where git sees them, and two docs used different file names. | The examples use the `data` folder. | Fixed |
| 47 | A comment in the batch script named the wrong option. | Corrected. | Fixed |
| 52 | The README did not warn that the first image with one option downloads another model and needs one manual step, without which it fails with an error that explains nothing. | Added to the README. | Fixed |
| 54 | The console never showed which image model was in use. | The app writes its image settings when it starts. | Fixed |
| 56 | The steps, the sampler and the size were fixed in the code, so the settings a model recommends could not be used. | They are settings now. | Fixed |
| 58 | A guide said there are two quality profiles. There are three. | Added the third. | Fixed |
| 59 | The row for the face detail pass did not say what it needs. With that missing, the option did nothing and said so only in the console. | Clarified. Finding 74 later removed the requirement. | Fixed |
| 64 | The README said each quality option makes an image slower, and not that all of them together can pass the 5-minute limit, or what happens then. | Added the symptom and the setting that raises the limit. | Fixed |
| 66 | Nothing explained how to see how long each pass of an image takes. | Added the command and how to read it. | Fixed |
| 71 | Two settings, and the symptom they fix ("every image is a close-up"), were not documented. | Added a note. | Fixed |
| 72 | The negative prompt could only be set for the whole app. | A request can send its own, and so can each line of a batch file. It replaces the default. | Fixed |
| 73 | A block of the gallery promised one character in four scenes, which the images no longer showed. | The block and its text match the images. | Fixed |
| 74 | The face detail pass only worked for a persona with a reference photo. | It works without one, and leaves an image with no face as it is. | Fixed |
| 93 | The default negative prompt keeps other people out of the image, which works against a request for a group. A model that asked for a group got it anyway. | The image tool tells the model, and to send a list of its own for a group. | Fixed |
| 97 | The script tool gave the model one reading speed, 130 words a minute. The voice read at 150, so a script for 30 seconds came out at 25, and the model made the video again. Nothing said either that keeping the face of the persona makes each image take several minutes. | The tool gives the range, says that a few seconds of difference is normal, and says what keeping the face costs. | Fixed |

## Voice and video

| # | What was wrong | What was done | Status |
|---|---|---|---|
| 27 | The video section did not say which photo and which recording a persona needs, and two READMEs gave different lengths for the recording. | Detailed the requirements, and that a voice can be added later through the API. | Fixed |
| 28 | The step that reads the ideas of the language model refused two valid shapes of its answer. | It accepts them, and the prompt asks for the shape the model gives most naturally. | Fixed |
| 31 | The README did not say where to read the script of a video. | Added. | Fixed |
| 32 | The README did not say how long a video takes or how to follow it, and the default time limit of the voice was too short. | Added a note, and a longer limit in the setup. | Fixed |
| 48 | The voice guide gave the timings of a GPU as if they were the default. The default is the CPU. | Clarified. | Fixed |
| 75 | The README said that a complete video was still to be verified, after two had been made. | Updated. | Fixed |
| 76 | The app cuts the narration, with no warning, when it is longer than the scenes. | Documented in the guide of the script files, with how to count. | Fixed |
| 78 | Two lines of the README on the state of the project were out of date. | Updated. | Fixed |
| 79 | Three example script files had durations that did not fit: in one, more than half of the narration was cut. | Corrected the durations. | Fixed |
| 80 | The guides gave one reading speed. It changes from one run to the next, between 130 and 150 words a minute. | The guides give the range and say to count with the slow end. | Fixed |
| 81 | In the example that introduces the project, the scenes did not line up with the narration. | Adjusted the duration of each scene. | Fixed |
| 82 | The time limit of the voice in the README was too short when images are made at the same time. | Raised, with what happens when it is reached. | Fixed |
| 86 | A script saved through the API lost the camera motion of its scenes, so they stayed still. | The motion is kept, with a test. | Fixed |
| 87 | A field of a script was documented as optional and was required, and the error did not say which field. | It is required everywhere. | Fixed |
| 98 | A waiting video said nothing about its images for twenty minutes: one job makes them all, so the count of jobs was always 0 of 1. | It counts the images made so far. | Fixed |
| 103 | A long video written by the local model cut its narration: for 60 seconds the model wrote 129 seconds of text, and the video stopped at 60, in the middle of a sentence. Finding 76 had only documented this for script files. | The video now lasts as long as the narration: the scenes are lengthened in proportion when the narration is longer, and shortened when the last one would not appear. The prompt of the long script is told how many beats and words fit. Tests cover the three cases. | Fixed |
| 104 | The prompt of the short script counted 180 words a minute, and the voice reads 140: a video asked for at 30 seconds came out at 41. | The prompt is given the number of beats and of words that fit, as in the long script. | Fixed |
| 105 | The script of the long video waited 30 minutes whatever the number of scenes. Four scenes took 14 minutes, so the 13 of the example of 180 seconds in the README would not have fitted. | The wait grows with the number of scenes, it can be set, and when it ends first the script says that the app goes on and how to follow the job. Tests cover it. | Fixed |
| 110 | With the new budget the videos came out a quarter short: the local model keeps the number of beats and writes them of 10 to 11 words, whatever length it is asked for. | The budget asks for more beats of 11 words. | Fixed |
| 111 | A video made from a topic always showed the face of the persona: a short one as a close portrait, because the prompt of its one image was a portrait framing plus the first sentence of the narration, and a long one with the face placed in every scene. Leaving the face out was possible only in a script file. | The model writes a scene for the image of a short video as well, the prompts say whether the persona is in the scene, and `FACE=off` makes a video where the persona only narrates. Tests cover both. | Fixed |
| 113 | In the first short video made without the persona, the model wrote no scene for the image. The fallback used the text of the idea, written in the first person, and the image showed a person. | The scene is asked for first in the prompt, and when it is still missing the model is asked for it alone. The last resort uses the title of the idea only. Tests play a model that leaves the scene out. | Fixed |
| 114 | The same video lasted 40 seconds for 30 asked: the model wrote the 4 sentences it was asked for, of 16 words where 11 were asked for. | A narration more than 15 % over its budget of words loses sentences from the end. A narration that is too short stays as it is. | Fixed |
| 116 | The first video the agent made was never finished. Its script joined the second scene with a cut and the third with a fade, and FFmpeg refuses a fade after a cut as the app wrote the command; it also refused a fade between a still image and one with motion. The editing stage retried without end and the agent kept waiting. | Every scene reaches the join with the same frame rate and timebase. Tests run the real FFmpeg over the 15 combinations of cuts, fades, motion and still images: 8 of them failed before. | Fixed |
| 120 | The agent reported a video of 31 seconds that lasts 26. The app stored the sum of the scenes as the length of a video, and 8 seconds for a video of one image; the file ends with the narration. | The length is measured on the file once it is edited. Tests compare it with the real file. | Fixed |
| 121 | In the video that introduces the project the scenes fell a sentence behind the narration. The voice read at 162 words a minute, and the durations of the scenes were written for 132: it reads up to a fifth faster or slower from one run to the next, so no fixed duration fits every run. | A scene can say where in the narration it starts. The editing stage then places it when that sentence begins in the recorded narration. The example uses it, and so do the tool of the agent and the prompts that write a script file. | Fixed |
| 125 | A video made without the persona's face still ran the face check on every image. The check compares an image with the persona's face, so there was nothing to compare, and the progress of the run showed an `identity` stage that meant nothing. The agent also counted the finished images from those checks. | A script with `useIdentity: false` has no face check: its images go to the editing when the last one is stored. The job route says how many images are stored, `imagesDone`, and the agent counts them from there. | Fixed |

## Scripts

| # | What was wrong | What was done | Status |
|---|---|---|---|
| 29 | The video script waited three minutes when its first step had failed, and gave no warning for a persona without a voice. | It shows the error and stops, and warns at the start. | Fixed |
| 33 | Three scripts could not find the finished video unless a variable was exported in the terminal. | They read the storage folder from `.env`. | Fixed |
| 43 | Two scripts, run with no argument, looked for a folder that does not exist. | They print how to use them and stop. | Fixed |
| 57 | The batch script skipped the last line of a file with no newline at the end, and said "Done" when it had found no prompt. | Both fixed. | Fixed |
| 65 | The batch script listed images of earlier runs, said "Done" before the images were finished, and printed a time per image that was not true. | It lists the images of this run and says which are not finished. | Fixed |
| 67 | With the app stopped, five scripts printed nothing at all. | Each one checks the app first and says how to start it. | Fixed |
| 77 | One script printed an option as on when the file said off. Only the message was wrong. | Corrected. | Fixed |
| 108 | The script that creates a persona said "Done" when both of its steps had failed: it sent relative paths, which the app looks for in its own folder. The persona was left with no face and no voice, the script could not be run again for it, and it showed 0 photos saved also when they were saved. | It sends absolute paths, stops with the reason the app gives, and completes a persona that already exists. Tests cover each case. | Fixed |
| 112 | The script of the long video took the newest idea of the persona without waiting for its own, and the first script of that idea. For a persona that already had ideas it made the video of an older script, with none of the options of the run, and the script it had asked for was written after the video was done. | It waits for the new idea and for the new script, and reads the scenes of that script. A test covers a persona with an older idea. | Fixed |
| 92 | An MCP client starts the launcher with a `PATH` of its own, which found an old Node.js of the system. The server stopped with a syntax error that said nothing. | The launcher checks the version and says what it found and where. The guide shows how to give the client the right folder. | Fixed |
| 96 | A job cannot be cancelled. An assistant that wanted to change a video started a second one, and both ran to the end on one GPU. | The tools tell the model so, and to start one job at a time. Cancelling is in the roadmap. | Documented |

## What the docs claim

Places where a doc said more than the code does.

| # | What was wrong | What was done | Status |
|---|---|---|---|
| 34 | Two docs named a default storage folder that does not exist. | Corrected. | Fixed |
| 60 | No sentence said where the project fits among the tools it uses. | Added. | Fixed |
| 61 | The scalability doc described the target design in the present tense. | A note at the top says what runs today. | Fixed |
| 62 | A doc asked for images side by side and did not say how to join them. | Added the command. | Fixed |
| 63 | The old description of the project was still in `package.json`. | Updated. | Fixed |
| 68 | The README mentioned one of the records the app keeps and not the others. | A section, "What the app records", with a command for each. | Fixed |
| 69 | The README said every change of a prompt gets a version. The versions were kept in memory and lost at each restart. | Corrected at once; the versions are now stored in Postgres. | Fixed |
| 89 | The docs and a comment recommended running the API and the workers as two services. The job queue lives in the memory of one process, so that never worked, and the setting for another queue was accepted and did nothing. | The app refuses that setting and warns when it starts without its workers. A durable queue is in the roadmap. | Documented |
| 102 | The Postgres guide still said that only five tables are stored and the rest is kept in memory. | Rewritten: every record is stored. | Fixed |
| 106 | The README still said that longer videos were to be verified, after one was made. | Removed. | Fixed |
| 107 | The README called the niche of a persona an optional tag. It steers every idea: a topic on AI, given to a persona with the niche travel, became a video on travel guides. | The README says so, with that example. | Fixed |
| 115 | After finding 114 the README said a video is at most a few seconds longer than asked for. The next video had its text within the budget and lasted 36 seconds for 30: the voice read at 107 words a minute, where it had read at 131 to 163. | The README says that the pace of the voice changes too, and that the length can be a quarter off either way. | Fixed |
| 95 | The README said spending caps are in place. The check exists and no call asks for it, so nothing is stopped. | The README says the cost of each call is recorded and that the caps do not act yet. | Documented |

## API and security

| # | What was wrong | What was done | Status |
|---|---|---|---|
| 84 | The app listened on every network interface, with a login in which a request declared its own roles, and two routes that read a file by its path. Someone on the same network could have read files. | The app listens on this computer only, and the login is two API keys. | Fixed |
| 85 | When Postgres was not running, the app stopped with a raw error. | It says that Postgres cannot be reached and how to start it. | Fixed |
| 88 | When the API refused a request, the answer did not say which field was wrong, and seven routes answered an invalid request with a server error. | The answer is 400, with the fields that are wrong. | Fixed |
| 90 | The guides of the MCP server and of the agent explained how to use them and not which standards they follow or what protects them. | Two sections in each: Standards and Security. | Fixed |
| 91 | No package said what it is for. | A description in each of the 15, and a README for the agent, the tools and the MCP server. | Fixed |
| 118 | The new tests of the editing stage are skipped where FFmpeg is not installed, and the CI did not install it. | The workflow installs it. | Fixed |
| 122 | Installing the project from a clean copy reported 19 vulnerabilities in its dependencies: four critical ones in the test tools, and four high ones in what the app runs, among them a way around authentication in the web framework and an SQL injection in the database layer. | Every one is upgraded across its major version: Fastify 5, Zod 4, Drizzle 0.45, Vitest 5, typescript-eslint 8 and ESLint 10. The audit finds nothing, checked again from a clean copy. | Fixed |
| 101 | The readiness route said the records are kept in memory also when they are in Postgres. | It says which of the two is in use, and whether Postgres answers. | Fixed |
| 109 | Two scripts printed the API key inside a command to copy, so it ended up in a pasted log. | The messages name the script that prints the key instead, and a check fails when a script prints one. | Fixed |
| — | The trace of an agent run was stored whole, and the log of the app showed nothing of it. | The app writes each step of a run as it happens. | Fixed |

## Agent and MCP server

Found while using the two with a real client.

| # | What was wrong | What was done | Status |
|---|---|---|---|
| 94 | A waiting job answered only "running". An assistant could not tell a slow job from a stuck one, and looked at the machine to find out. | The answer says the stage, how long it has been running and how many images are made. | Fixed |
| — | The MCP server spoke stdio only, so a client that connects to an address could not use it. | It also speaks Streamable HTTP, with a key of its own. | Fixed |
| — | The MCP server wrote nothing about the calls it received. | It writes a line for each tool call and each request. | Fixed |
| — | The HTTP transport of the MCP server does not run on Node.js 18. | The minimum is 20, and the launcher checks it. | Fixed |
| — | A field of a log line had the name the logger uses for the level of the line, and replaced it. | Renamed, and a test refuses that kind of name. | Fixed |
| — | The error for a persona that does not exist sent the model to a script, from before a tool could create one. | It names the tool. | Fixed |
| — | The agent script cut each step to 160 characters, with no way to see it whole. | `FULL=1` prints every step whole. | Fixed |
| — | The example of the progress message in the guide showed a count that a video never gives. | Corrected with the real message. | Fixed |
| 117 | While the editing stage failed and was tried again, the tool that waits for a job told the agent only that the run was running. And a job whose attempts ran out stayed "running" for ever, so the run never ended. | A job is "retrying", with its error, while the app tries it again, and "failed" when the attempts run out. The API returns the error, and the tool tells the model how many times the job failed, why, and to stop waiting if the same error comes back. | Fixed |
| 119 | The agent chose a caption style that shows the words one by one. It needs the Whisper service, which was off, so the video lost its captions at the last stage. Nothing told the model, or a person with a script file, which styles need it. | The app refuses such a style when the script is saved and when the video is started, and says that "classic" works. The tool says which styles need Whisper, and a run whose captions failed gives the error. | Fixed |
| 124 | The agent script printed the cost of a run as the app adds it up, with a tail of digits: `cost=$0.0009060499999999999`. | It prints six decimals at most and drops the zeros at the end: `cost=$0.000906`. | Fixed |

## What this showed

- **Most findings were in the docs, not in the code.** A doc that is not run
  drifts: a default changes, a file is renamed, a step moves into a script.
  The fix that lasts is a check, and several of these became one: the scripts
  are tested in CI, the launcher checks its Node.js, the app checks its queue
  setting.
- **The worst ones were at the start.** A missing build step, an image that
  does not start and a default that listens on the network are found only by
  someone who starts from zero.
- **Using the tools with a real assistant found what tests did not.** The
  tests said the tools worked. A real assistant showed that it could not tell
  a slow job from a stuck one, that it would start a second video to fix the
  first, and that the default negative prompt worked against a group.
- **Running each path to its end found the rest.** A long video, a batch, a
  persona with another niche and the agent with a real model each found what
  no shorter test had: a narration cut off, a script that reused an older
  idea, a video that could not be edited, scenes a sentence behind the voice.
