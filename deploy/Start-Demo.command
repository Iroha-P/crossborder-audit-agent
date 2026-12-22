#!/bin/bash
# Local reproducibility harness for the v7.1 acceptance build on this Mac.
set -euo pipefail
export PATH="/usr/local/bin:/opt/homebrew/bin:$HOME/.docker/bin:$PATH"
cd "$(dirname "$0")/.."
ROOT="$PWD"
export NEXT_TELEMETRY_DISABLED=1
export NEXT_PUBLIC_API_MODE=live NEXT_PUBLIC_API_BASE_URL=http://127.0.0.1:19711 NEXT_PUBLIC_OPS_API_BASE_URL=http://127.0.0.1:19713
export OPS_DB_PATH="$ROOT/tmp/demo71/demo.sqlite" OPS_PORT=19713 OPS_HOST=127.0.0.1 HARNESS_API_URL="$NEXT_PUBLIC_API_BASE_URL"
export VISION_WORKER_URL=http://127.0.0.1:19712
unset OPS_LLM_API_URL OPS_LLM_API_KEY OPS_LLM_MODEL OPENAI_API_KEY
mkdir -p tmp/demo71
D="$ROOT/tmp/demo71"
url=http://127.0.0.1:19710/ops
if curl -fsS --noproxy '*' "$url" >/dev/null 2>&1 && curl -fsS --noproxy '*' "$HARNESS_API_URL/health" >/dev/null 2>&1 && curl -fsS --noproxy '*' "$NEXT_PUBLIC_OPS_API_BASE_URL/health" >/dev/null 2>&1; then
  echo "工作台已启动 $url"
  if [[ "${1:-}" != "--check" ]]; then open "$url"; fi
  exit 0
fi
for port in 19710 19711 19713; do
  if lsof -nP -iTCP:"$port" -sTCP:LISTEN >/dev/null; then echo "端口 $port 已被占用，请保留现有服务并检查原启动窗口。"; exit 1; fi
done
node -e "require('node:sqlite')"
test -f benchmarks/o2/local/predictions.json || { echo '缺少 O2 本机预测文件'; exit 1; }
echo '正在核对演示库和本机构建，首次启动约半分钟。'
node services/ops-api/scripts/init-db.mjs >"$D/init.log"
(cd packages/pi-audit-harness && ./node_modules/.bin/tsc)
# Keep the demo build separate from the developer's .next workspace.
W="$D/web"
stamp=$( (cd apps/web && find src public -type f -exec shasum {} + && shasum *.json *.mjs *.ts) | LC_ALL=C sort | shasum)
if [[ ! -f "$W/.next/standalone/server.js" || "$(cat "$D/build.stamp" 2>/dev/null || true)" != "$stamp" ]]; then
  W=$(mktemp -d "$D/build.XXXXXX")
  rsync -a --exclude=.next --exclude=node_modules --exclude='.env*' apps/web/ "$W/"
  cp -Rc apps/web/node_modules "$W/"
  (cd "$W" && npm run build >"$D/build.log" 2>&1 && cp -R public .next/standalone/ && cp -R .next/static .next/standalone/.next/) || { tail -30 "$D/build.log"; exit 1; }
  if [[ -e "$D/web" && ! -L "$D/web" ]]; then echo '已有同名目录，已保留'; exit 1; fi
  ln -sfn "$W" "$D/web"
  echo "$stamp" >"$D/build.stamp"
fi
vision=""
pids=""
cleanup() {
  for pid in $pids; do kill "$pid" 2>/dev/null || true; done
  if [[ -n "$vision" ]]; then docker stop -t 1 "$vision" >/dev/null 2>&1 || true; fi
}
trap cleanup EXIT
trap 'exit 0' INT TERM HUP
if curl --noproxy '*' -fsS --max-time 2 "$VISION_WORKER_URL/health" 2>/dev/null | grep -q 'vision-worker'; then
  echo '复用已运行的本机视觉服务。'
elif docker image inspect crossborder-local-vision:latest >/dev/null 2>&1; then
  vision=$(docker run --rm -d -p 127.0.0.1:19712:8001 -v "$ROOT/services/vision-worker/app:/opt/crossborder/services/vision-worker/app:ro" crossborder-local-vision:latest) || echo "视觉服务未启动，单签 OCR 暂不可用。"
else
  echo 'Docker 视觉服务未就绪，单签 OCR 不可用。整案依照合成预标注回退。'
fi
node --input-type=module -e 'import {createHarnessServer} from "./packages/pi-audit-harness/dist/src/server.js"; createHarnessServer(process.cwd(), {deterministic:true}).listen(19711,"127.0.0.1")' >"$D/core.log" 2>&1 &
pids="$!"
node services/ops-api/src/server.mjs >"$D/ops.log" 2>&1 &
pids="$pids $!"
HOSTNAME=127.0.0.1 PORT=19710 node "$W/.next/standalone/server.js" >"$D/web.log" 2>&1 &
pids="$pids $!"
for endpoint in "$HARNESS_API_URL/health" "$NEXT_PUBLIC_OPS_API_BASE_URL/health" "$url"; do
  curl --noproxy '*' -fs --retry 6 --retry-all-errors --retry-delay 1 "$endpoint" >/dev/null || { echo "启动失败，请查阅 $D 下日志"; exit 1; }
done
echo "运营演示 $url ｜ Agent http://127.0.0.1:19710/ ｜ 请保留本窗口，Ctrl+C 可停止。"
if [[ "${1:-}" != "--check" ]]; then open "$url"; fi
wait
