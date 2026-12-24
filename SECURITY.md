# Security

## Reporting a vulnerability

Please report security problems privately. Do not open a public issue for them.

Open the **Security** tab of this repository and click **Report a vulnerability**, or go straight to the [private report form](https://github.com/pabloped/studio-media-factory/security/advisories/new). Only the maintainer can read what you send.

Include what you found, the steps to reproduce it, and the commit you tested.

This is a personal project. Reports are read, but there is no guaranteed response time.

## Supported versions

Only the latest commit on `main` receives fixes.

## Scope

Studio Media Factory is built to run on your own machine. Access to the API is controlled by two API keys, with no user accounts, no rate limit and no encryption of the connection, so the API must not be exposed to the internet or to a network you do not trust. A problem that only appears when the API is exposed that way is a known limit, not a vulnerability.

Report problems in the tools it connects to, such as ComfyUI, Ollama, XTTS-v2 and FFmpeg, to those projects.
