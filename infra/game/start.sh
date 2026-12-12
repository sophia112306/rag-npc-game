#!/usr/bin/env bash
# 在同一個容器裡啟動後端、前端與 nginx；任何一個停止，整個容器就結束，
# 交給 compose 的 restart 重新啟動。
set -euo pipefail

GAME_PORT="${GAME_PORT:-8080}"
BACKEND_PORT="${GAME_BACKEND_PORT:-18300}"
FRONTEND_PORT="${GAME_FRONTEND_PORT:-13200}"

sed -i \
    -e "s/__GAME_PORT__/${GAME_PORT}/" \
    -e "s/__BACKEND_PORT__/${BACKEND_PORT}/" \
    -e "s/__FRONTEND_PORT__/${FRONTEND_PORT}/" \
    /etc/nginx/nginx.conf

cd /app
/opt/venv/bin/uvicorn backend.main:app --host 127.0.0.1 --port "${BACKEND_PORT}" &

cd /app/frontend-server
HOSTNAME=127.0.0.1 PORT="${FRONTEND_PORT}" node server.js &

nginx -g 'daemon off;' &

echo "遊戲網站已啟動：http://0.0.0.0:${GAME_PORT}"
wait -n
exit 1
