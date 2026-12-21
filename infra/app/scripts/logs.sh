#!/usr/bin/env bash
# Follow the application logs. Ctrl+C to stop following.
set -euo pipefail
docker logs -f --tail 200 aivg-app
