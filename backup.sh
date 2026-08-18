#!/bin/sh
set -eu
mkdir -p backups
docker exec bookkeepingbeta-db pg_dump -U bookkeeping -d bookkeeping | gzip > "backups/bookkeeping_$(date +%Y%m%d_%H%M%S).sql.gz"
find backups -type f -name '*.sql.gz' -mtime +14 -delete
echo "Backup complete."
