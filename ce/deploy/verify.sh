#!/usr/bin/env bash
# CE 5.1 轻量部署验证：health → put → get → delete
set -euo pipefail

PORT="${CE_FS_PORT:-5341}"
BASE="http://127.0.0.1:${PORT}"

curl -fsS "${BASE}/health"
echo
curl -fsS -X PUT --data-binary 'ce-deploy-smoke' "${BASE}/artifacts/smoke"
echo

GOT="$(curl -fsS "${BASE}/artifacts/smoke")"
if [ "${GOT}" != "ce-deploy-smoke" ]; then
  echo "artifact mismatch: ${GOT}" >&2
  exit 1
fi
echo "CE_DEPLOY_VERIFY=PASS"

curl -fsS -X DELETE "${BASE}/artifacts/smoke" -o /dev/null -w "delete_status=%{http_code}\n"
