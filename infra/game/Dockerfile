# 遊戲網站（前端＋後端）打包成單一 image，對外只開一個 port。
# 模型（vLLM＋LoRA＋Gateway）不在這個 image 裡，沿用校機上既有的模型容器。
#
# 建置：docker compose -f infra/game/compose.yaml up -d --build

# ---------- 1. 建置前端 ----------
FROM node:22-bookworm-slim AS frontend-build

WORKDIR /build/frontend
COPY frontend/package.json frontend/package-lock.json ./
RUN npm ci

COPY frontend/ ./
# 空字串＝前端用同網址的相對路徑（/api/...）呼叫後端，由 nginx 轉給後端。
ENV NEXT_PUBLIC_API_URL="" \
    NEXT_OUTPUT_STANDALONE=1 \
    NEXT_TELEMETRY_DISABLED=1
RUN npm run build \
    && cp -r public .next/standalone/public \
    && mkdir -p .next/standalone/.next \
    && cp -r .next/static .next/standalone/.next/static

# ---------- 2. 執行環境 ----------
FROM node:22-bookworm-slim

ENV DEBIAN_FRONTEND=noninteractive \
    PYTHONUNBUFFERED=1 \
    PYTHONDONTWRITEBYTECODE=1 \
    PIP_DISABLE_PIP_VERSION_CHECK=1 \
    PIP_NO_CACHE_DIR=1 \
    NEXT_TELEMETRY_DISABLED=1

RUN apt-get update \
    && apt-get install -y --no-install-recommends python3 python3-venv nginx tini ca-certificates \
    && rm -rf /var/lib/apt/lists/* \
    && rm -f /etc/nginx/sites-enabled/default

WORKDIR /app

COPY requirements.txt ./
RUN python3 -m venv /opt/venv \
    && /opt/venv/bin/pip install -r requirements.txt

# 後端執行需要的檔案：程式、資料庫遷移、RAG 語料
COPY alembic.ini ./
COPY migrations/ ./migrations/
COPY rag/ ./rag/
COPY backend/ ./backend/

COPY --from=frontend-build /build/frontend/.next/standalone/ ./frontend-server/

COPY infra/game/nginx.conf /etc/nginx/nginx.conf
COPY infra/game/start.sh /app/start.sh

# 遊戲存檔（SQLite）放在 /data，由 compose 掛 volume 保存
# 在 Windows 編輯過的檔案可能帶 CRLF，先轉回 LF 避免腳本無法執行
RUN mkdir -p /data \
    && sed -i 's/\r$//' /app/start.sh /etc/nginx/nginx.conf \
    && chmod +x /app/start.sh

ENTRYPOINT ["/usr/bin/tini", "--"]
CMD ["/app/start.sh"]
