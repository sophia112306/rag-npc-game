# 完整系統部署（模型＋遊戲網站）

一台有 NVIDIA GPU 的機器即可跑起整套《龍夢》：8 個角色 LoRA、敘事 AI、艾倫連線與遊戲網站。

```
瀏覽器 → :8080 遊戲網站容器（前端＋後端）
                  └─ http://runtime:8000 模型容器（Gateway＋vLLM，Qwen2.5-7B-Instruct-AWQ＋8 個 LoRA）
```

## 機器需求

- NVIDIA GPU，顯示記憶體 16 GB 以上（實測約使用 14 GB）
- Docker、Docker Compose v2，以及 NVIDIA Container Toolkit 並啟用 CDI
  （`sudo nvidia-ctk cdi generate --output=/etc/cdi/nvidia.yaml`；compose 使用 `nvidia.com/gpu=all`）
- 可連線 GitHub（下載 LoRA）與 Hugging Face（第一次啟動下載基礎模型，約 5.5 GB）
- 硬碟空間約 30 GB（映像檔、基礎模型、LoRA）

## 啟動

在 repo 根目錄：

```bash
bash scripts/download_lora_weights.sh                    # 下載 8 個 LoRA（約 1.3 GB）到 training/outputs/
docker compose -f infra/full/compose.yaml up -d --build
```

- 遊戲網站：`http://<這台機器>:8080`
- 模型第一次啟動需下載基礎模型並載入 LoRA，約 5–15 分鐘；期間遊戲可開啟，但 NPC 會回覆失敗。
- 查看進度：`docker compose -f infra/full/compose.yaml ps`，`rag-npc-full-llm` 顯示 `healthy` 即就緒。
- 確認已接上模型：`curl http://127.0.0.1:8080/api/capabilities` 的 `generation_mode` 為 `external_model`。
- 停止：`docker compose -f infra/full/compose.yaml down`（模型快取與遊戲存檔保留在 volume）。

## LoRA 權重

- 權重放在 GitHub Release [`lora-v1`](https://github.com/sophia112306/rag-npc-game/releases/tag/lora-v1)，每個角色一個 zip。
- `training/lora_weights.sha256` 記錄每個 zip 的檢查碼；下載腳本會驗證，不符就停止。
- 已下載的 LoRA 會略過；要重新下載加 `--force`。

| 角色 | 資料夾 |
| --- | --- |
| 艾倫 | `alan_walker_lora_model` |
| 安德烈 | `andre_lora_model` |
| 達索 | `dhaso_lora_model` |
| 門梅司文托 | `menmesvento_lora_model` |
| 塞特 | `seth_lora_model` |
| 希拉 | `syra_lora_model` |
| 維塔 | `veta_lora_model` |
| 維達利亞 | `vidalia_lora_model` |

## 對外開放的 port

| port | 綁定 | 用途 |
| --- | --- | --- |
| 8080 | 所有介面 | 遊戲網站（可用 `GAME_PORT` 變更） |
| 8000 | 僅 127.0.0.1 | 模型 Gateway（除錯用） |
| 8001 | 僅 127.0.0.1 | vLLM（除錯用） |

## 只跑網頁、不跑模型

沒有 GPU 時改用 `infra/game/compose.yaml`，NPC 會使用規則式回覆，詳見 `infra/game/README.md`。
