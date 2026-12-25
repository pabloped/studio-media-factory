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

The MCP server gives its tools to the AI assistant of the client you connect. It holds the operator key only, it has no tool to administer or delete, and it can approve a review or publish only when `SMF_MCP_LEVEL` allows it. Over HTTP it asks every request for a key of its own, `MCP_HTTP_KEY`, and listens on this computer only. It speaks plain HTTP and has no OAuth, so do not expose it to a network without HTTPS in front of it. A way to make it do more than that is in scope.

Report problems in the tools it connects to, such as ComfyUI, Ollama, XTTS-v2 and FFmpeg, to those projects.
