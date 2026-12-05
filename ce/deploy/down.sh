#!/usr/bin/env bash
# 停止 CE 5.1 轻量部署（不删除数据卷）
set -euo pipefail
SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
docker compose -f "$SCRIPT_DIR/compose.yaml" down
