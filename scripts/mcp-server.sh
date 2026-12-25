#!/usr/bin/env bash
# Start the MCP server of Studio Media Factory.
#
# An MCP client runs this script and talks to it over standard input and
# standard output, so everything meant for a person goes to standard error.
# In the configuration of the client:
#
#   "command": "/absolute/path/to/studio-media-factory/scripts/mcp-server.sh"
#
# The server gets the operator key and nothing else from .env. It never gets
# the admin key.
#
# Environment:
#   SMF_API_URL   address of the app. Default: http://localhost:3000
#   SMF_API_KEY   use this key instead of API_KEY_OPERATOR from .env
#   SMF_ENV_FILE  read the key from another env file
#   SMF_MCP_LEVEL create (default), review or publish: how much the tools may do
#   SMF_VOICE_SAMPLES_DIR  folder of recordings a voice may be cloned from
#   SMF_MCP_MAIN  path of the built server. Default: services/mcp/dist/main.js
set -euo pipefail

ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
# shellcheck source=scripts/lib/api-auth.sh
source "$ROOT/scripts/lib/api-auth.sh"

if ! KEY="$(api_key operator)"; then
  echo "No API key found in $(api_env_file)." >&2
  echo "Create the keys with: ./scripts/setup-api-keys.sh" >&2
  echo "Then restart the app, which reads them when it starts." >&2
  exit 1
fi

MAIN="${SMF_MCP_MAIN:-$ROOT/services/mcp/dist/main.js}"
if [ ! -f "$MAIN" ]; then
  echo "The MCP server is not built: $MAIN does not exist." >&2
  echo "Build it with: npm run build" >&2
  exit 1
fi

if ! command -v node >/dev/null 2>&1; then
  echo "node was not found. The MCP client must start this script with Node.js on its PATH." >&2
  exit 1
fi

unset API_KEY_ADMIN
SMF_API_KEY="$KEY" exec node "$MAIN"
