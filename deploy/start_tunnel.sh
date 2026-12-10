#!/usr/bin/env bash
set -euo pipefail

PORT="${1:-8000}"

echo "============================================================"
echo " Starting HTTPS Tunnel -> http://localhost:${PORT}"
echo " Once the https://*.trycloudflare.com URL appears below:"
echo "   1. Open <URL>/openapi.json in browser to verify"
echo "   2. Paste that URL into contracts/openapi.yaml servers[0]"
echo "   3. Import into Huawei Cloud AgentArts -> Custom Plugins"
echo "============================================================"

if ! command -v cloudflared >/dev/null 2>&1; then
  echo "[ERROR] 'cloudflared' is not installed."
  echo "  macOS:   brew install cloudflared"
  echo "  Ubuntu:  curl -L https://github.com/cloudflare/cloudflared/releases/latest/download/cloudflared-linux-amd64 -o /usr/local/bin/cloudflared && chmod +x /usr/local/bin/cloudflared"
  exit 1
fi

cloudflared tunnel --url "http://localhost:${PORT}"
