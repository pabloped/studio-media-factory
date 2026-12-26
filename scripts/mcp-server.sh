#!/usr/bin/env bash
# Start the MCP server of Studio Media Factory.
#
# An MCP client runs this script and talks to it over standard input and
# standard output, so everything meant for a person goes to standard error.
# In the configuration of the client:
#
#   "command": "/absolute/path/to/studio-media-factory/scripts/mcp-server.sh"
#
# With --http the server listens on an address instead, for a client that
# connects to one. Start it yourself and leave it running:
#
#   ./scripts/mcp-server.sh --http
#
# The client then needs the address, http://127.0.0.1:3333/mcp, and the header
# "Authorization: Bearer <MCP_HTTP_KEY from .env>".
#
# The server gets the operator key from .env, and with --http the key of its
# own HTTP door. It never gets the admin key.
#
# Environment:
#   SMF_API_URL   address of the app. Default: http://localhost:3000
#   SMF_API_KEY   use this key instead of API_KEY_OPERATOR from .env
#   SMF_ENV_FILE  read the key from another env file
#   SMF_MCP_LEVEL create (default), review or publish: how much the tools may do
#   SMF_VOICE_SAMPLES_DIR  folder of recordings a voice may be cloned from
#   SMF_MCP_LOG_LEVEL  how much the server writes on standard error. Default:
#                 info, one line for each tool call
#   SMF_MCP_MAIN  path of the built server. Default: services/mcp/dist/main.js
# Only with --http:
#   SMF_MCP_HTTP_KEY  use this key instead of MCP_HTTP_KEY from .env
#   SMF_MCP_HOST      address to listen on. Default: 127.0.0.1
#   SMF_MCP_PORT      port to listen on. Default: 3333
set -euo pipefail

TRANSPORT=stdio
case "${1:-}" in
  "") ;;
  --http) TRANSPORT=http ;;
  *)
    echo "usage: $0 [--http]" >&2
    exit 2
    ;;
esac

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

# An older Node.js stops with a syntax error that says nothing, so check the
# version first. A client starts this script with a PATH of its own: with nvm
# that is often the Node.js of the system and not the one of your terminal.
NODE_VERSION="$(node --version 2>/dev/null || true)"
NODE_MAJOR="${NODE_VERSION#v}"
NODE_MAJOR="${NODE_MAJOR%%.*}"
if ! [[ "$NODE_MAJOR" =~ ^[0-9]+$ ]] || [ "$NODE_MAJOR" -lt 20 ]; then
  echo "The MCP server needs Node.js 20 or later. Found ${NODE_VERSION:-an unknown version} at $(command -v node)." >&2
  echo "The client starts this script with its own PATH, which may not be the one of your terminal." >&2
  echo "Put the folder of a newer Node.js first on that PATH. See \"Connect a client\" in docs/setup/mcp-server.md." >&2
  exit 1
fi

unset API_KEY_ADMIN

if [ "$TRANSPORT" = "http" ]; then
  HTTP_KEY="${SMF_MCP_HTTP_KEY:-}"
  if [ -z "$HTTP_KEY" ] && ! HTTP_KEY="$(read_env_value MCP_HTTP_KEY)"; then
    echo "No MCP_HTTP_KEY found in $(api_env_file)." >&2
    echo "It is the key a client sends to the MCP server over HTTP." >&2
    echo "Create it with: ./scripts/setup-api-keys.sh" >&2
    exit 1
  fi
  SMF_API_KEY="$KEY" SMF_MCP_TRANSPORT=http SMF_MCP_HTTP_KEY="$HTTP_KEY" exec node "$MAIN"
fi

# A value left in the terminal must not turn a client's stdio server into an
# HTTP one.
unset SMF_MCP_TRANSPORT
SMF_API_KEY="$KEY" exec node "$MAIN"
