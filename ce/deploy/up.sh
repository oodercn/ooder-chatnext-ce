#!/usr/bin/env bash
# CE 5.1 轻量部署：构建 vfs-standalone 并启动 compose 的 vfs 服务
set -euo pipefail

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
ROOT="$(cd "$SCRIPT_DIR/../.." && pwd)"
cd "$ROOT"

mvn -o -B -f ce/pom.xml clean package -DskipTests
docker compose -f ce/deploy/compose.yaml up -d --build vfs

PORT="${CE_FS_PORT:-5341}"
for _ in $(seq 1 30); do
  if curl -fsS "http://127.0.0.1:${PORT}/health" >/dev/null 2>&1; then
    echo "CE_DEPLOY_UP port=${PORT}"
    curl -fsS "http://127.0.0.1:${PORT}/health"
    echo
    exit 0
  fi
  sleep 1
done

echo "vfs health check failed on port ${PORT}" >&2
docker compose -f ce/deploy/compose.yaml logs vfs >&2 || true
exit 1
