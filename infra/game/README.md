# 遊戲網站部署（單一容器、單一 port）

把前端（Next.js）與後端（FastAPI）打包成一個 Docker image，對外只開 **8080**。
瀏覽器打開 `http://<校機>:8080` 即可遊玩，不需要 SSH 帳號。

```
瀏覽器 → :8080（nginx）
          ├─ /api/*  → 後端 FastAPI（容器內 18300）
          └─ 其他    → 前端 Next.js（容器內 13200）
                         後端 → 模型 Gateway（主機 127.0.0.1:8003，既有容器）
```

## 啟動

在 repo 根目錄：

```bash
docker compose -f infra/game/compose.yaml up -d --build
```

- 第一次建置需要下載 npm 與 pip 套件，約數分鐘。
- 檢查：`curl http://127.0.0.1:8080/health` 回傳 `"status":"ok"`。
- 停止：`docker compose -f infra/game/compose.yaml down`（存檔保留在 volume `game-data`）。

## 前提

- 模型容器已在執行：`rag-npc-llm`（vLLM，8001）與 `rag-npc-gateway-preview`（Gateway，8003）。
  未執行時遊戲仍可玩，NPC 改用規則式回覆。
- 主機的 8080 沒有被占用：`ss -tlnp | grep ':8080'` 沒有輸出。

## 可調整的設定（環境變數）

| 變數 | 預設 | 用途 |
| --- | --- | --- |
| `GAME_PORT` | `8080` | 對外的 port |
| `MODEL_GATEWAY_BASE_URL` | `http://127.0.0.1:8003` | 模型 Gateway 位址 |
| `GAME_BACKEND_PORT`／`GAME_FRONTEND_PORT` | `18300`／`13200` | 容器內部用的 port，避開主機上的 3200／8300 |
| `OPENAI_API_KEY` | 空 | 角色語音（TTS）；不設定時語音不可用 |

例：改用 9090 → `GAME_PORT=9090 docker compose -f infra/game/compose.yaml up -d --build`

## 限制

- 模型只有一張 GPU，多人同時遊玩時回應會變慢，逾時會顯示「角色無法回應」。
- 容器使用主機網路（`network_mode: host`），才能連到只綁在主機 127.0.0.1 的模型 Gateway。
