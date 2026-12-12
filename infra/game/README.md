# 遊戲網站部署（單一容器、單一 port）

前端（Next.js）與後端（FastAPI）打包成一個 Docker image，對外只開一個 port（預設 **8080**）。
任何裝有 Docker 與 Docker Compose 的機器都能執行，**不需要 GPU**。

```
瀏覽器 → :8080（容器內 nginx）
          ├─ /api/*  → 後端 FastAPI
          └─ 其他    → 前端 Next.js
                         後端 → 模型 Gateway（另一台有 GPU 的機器，可選）
```

## 啟動

在 repo 根目錄：

```bash
cp infra/game/.env.example infra/game/.env    # 第一次；不接模型可直接用預設值
docker compose -f infra/game/compose.yaml up -d --build
```

- 第一次建置會下載 npm 與 pip 套件，約數分鐘。
- 檢查：`curl http://127.0.0.1:8080/health` 回傳 `"status":"ok"`，瀏覽器開 `http://<這台機器>:8080` 即可遊玩。
- 更新版本：`git pull` 後再執行一次上面的 `up -d --build`。
- 停止：`docker compose -f infra/game/compose.yaml down`（遊戲存檔保留在 volume `game-data`）。

## 模型連線（`infra/game/.env`）

| 情況 | 設定 | 結果 |
| --- | --- | --- |
| 不接模型 | `MODEL_GATEWAY_URL=` 留空 | NPC 使用規則式回覆，劇情、數值、結局完整可玩 |
| 連到既有的模型主機 | `MODEL_GATEWAY_URL=http://<模型主機>:8003/generate` | NPC 由角色 LoRA 生成，敘事 AI 與艾倫連線一併啟用 |

- 敘事 AI（`/narrate`）與艾倫（`/alan/generate`）的位址會由 `MODEL_GATEWAY_URL` 自動推出，不需另外設定。
- 模型 Gateway 需要能被這台機器連到；Gateway 若設定了金鑰，填入 `MODEL_GATEWAY_API_KEY`。
- 改完 `.env` 後執行 `docker compose -f infra/game/compose.yaml up -d` 套用。
- 確認模式：`curl http://127.0.0.1:8080/api/capabilities`，`generation_mode` 為 `external_model` 表示已接上模型，`rule_based` 表示未接。

## 其他設定

| 變數 | 預設 | 用途 |
| --- | --- | --- |
| `GAME_PORT` | `8080` | 對外的 port |
| `MODEL_GATEWAY_TIMEOUT_SECONDS` | `60` | 等待 NPC 回應的秒數 |
| `NARRATIVE_GATEWAY_TIMEOUT_SECONDS` | `40` | 等待敘事 AI 判讀的秒數 |
| `OPENAI_API_KEY` | 空 | 角色語音（TTS）；不設定時語音不可用 |

## 限制

- 模型只有一張 GPU，多人同時遊玩時回應會變慢；逾時會顯示「角色無法回應」，可調高逾時秒數。
- 遊戲存檔使用 SQLite，適合單一容器；不支援同時開多個容器分流。
