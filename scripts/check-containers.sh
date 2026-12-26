#!/usr/bin/env bash
# Check that each container of the project sees the folders of this
# repository.
#
# Usage:
#   ./scripts/check-containers.sh
#
# A container reads its models, or keeps its data, in a folder of this
# repository. When Docker Desktop restarts under WSL, it can start the
# containers before the folders of WSL are available. A container then gets an
# empty folder in their place: Postgres creates a new, empty database, and
# ComfyUI has no models. Nothing is lost. The folders are intact, and
# restarting the containers gives them back.
#
# The check compares each folder as this computer sees it with the same
# folder as the container sees it. On a good mount they are the same folder,
# with the same inode number.
#
# Exit code: 0 when every container sees its folders, 1 when one does not,
# 2 when Docker cannot be reached.
set -uo pipefail

if ! command -v docker >/dev/null 2>&1 || ! docker info >/dev/null 2>&1; then
  echo "Docker is not running, or this terminal cannot reach it." >&2
  exit 2
fi

NAMES="$(docker ps --format '{{.Names}}' | grep -E '^aivg-' || true)"
if [ -z "$NAMES" ]; then
  echo "No container of the project is running."
  exit 0
fi

WRONG=""
for NAME in $NAMES; do
  BAD=0
  CHECKED=0
  while IFS='|' read -r SOURCE DESTINATION; do
    [ -n "$SOURCE" ] || continue
    CHECKED=$((CHECKED + 1))
    HERE="$(stat -c %i "$SOURCE" 2>/dev/null || true)"
    INSIDE="$(docker exec "$NAME" stat -c %i "$DESTINATION" 2>/dev/null || true)"
    if [ -z "$HERE" ]; then
      echo "  $NAME: the folder $SOURCE does not exist on this computer"
      BAD=1
    elif [ "$HERE" != "$INSIDE" ]; then
      echo "  $NAME: does not see $SOURCE"
      BAD=1
    fi
  done < <(docker inspect -f '{{range .Mounts}}{{if eq .Type "bind"}}{{.Source}}|{{.Destination}}{{"\n"}}{{end}}{{end}}' "$NAME")
  if [ "$BAD" -eq 1 ]; then
    echo "WRONG  $NAME"
    WRONG="$WRONG $NAME"
  else
    echo "ok     $NAME ($CHECKED folders)"
  fi
done

if [ -n "$WRONG" ]; then
  echo ""
  echo "These containers were started before their folders were available, and" >&2
  echo "see empty ones instead. Your files are intact. Stop the app, then:" >&2
  echo "  docker restart$WRONG" >&2
  echo "Run this check again, then start the app." >&2
  exit 1
fi
