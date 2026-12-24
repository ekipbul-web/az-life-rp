#!/usr/bin/env bash
# İstifadə: AZ_DATABASE_URL=... ./scripts/backup.sh [qovluq]   (pg_dump lazımdır)
set -euo pipefail
umask 077
dir="${1:-backups}"; mkdir -p "$dir"; stamp="$(date +%Y%m%d-%H%M%S)"
pg_dump --format=custom --file="$dir/az-$stamp.dump" "${AZ_DATABASE_URL:-${DATABASE_URL:?DATABASE_URL lazımdır}}"
if [ -n "${TR_DATABASE_URL:-}" ]; then pg_dump --format=custom --file="$dir/tr-$stamp.dump" "$TR_DATABASE_URL"; fi
find "$dir" -name '*.dump' -mtime +14 -delete
echo "Yedək hazırdır: $dir"
