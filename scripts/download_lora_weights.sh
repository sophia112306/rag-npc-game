#!/usr/bin/env bash
# 從 GitHub Release 下載 8 個 NPC LoRA 權重，驗證 SHA-256 後解壓到 training/outputs/。
# 已存在的 LoRA 會略過；加 --force 重新下載。
#
#   bash scripts/download_lora_weights.sh
#
# 需要：curl、python3（解壓用，不需要 unzip）
set -euo pipefail

PROJECT_ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
REPO="${LORA_RELEASE_REPO:-sophia112306/rag-npc-game}"
TAG="${LORA_RELEASE_TAG:-lora-v1}"
CHECKSUMS="${PROJECT_ROOT}/training/lora_weights.sha256"
OUTPUT_DIR="${PROJECT_ROOT}/training/outputs"
FORCE=0
[[ "${1:-}" == "--force" ]] && FORCE=1

if [[ ! -f "${CHECKSUMS}" ]]; then
  echo "找不到 ${CHECKSUMS}" >&2
  exit 1
fi
for tool in curl python3 sha256sum; do
  command -v "${tool}" >/dev/null || { echo "需要先安裝 ${tool}" >&2; exit 1; }
done

mkdir -p "${OUTPUT_DIR}"
tmp_dir="$(mktemp -d)"
trap 'rm -rf "${tmp_dir}"' EXIT

while read -r expected archive; do
  archive="${archive%$'\r'}"  # 檔案在 Windows 存過時可能帶 CRLF
  [[ -z "${archive}" || "${expected}" == \#* ]] && continue
  name="${archive%.zip}"
  if [[ ${FORCE} -eq 0 && -f "${OUTPUT_DIR}/${name}/adapter_model.safetensors" ]]; then
    echo "略過 ${name}（已存在）"
    continue
  fi

  url="https://github.com/${REPO}/releases/download/${TAG}/${archive}"
  echo "下載 ${archive}"
  curl --fail --location --retry 3 --progress-bar -o "${tmp_dir}/${archive}" "${url}"

  actual="$(sha256sum "${tmp_dir}/${archive}" | cut -d' ' -f1)"
  if [[ "${actual}" != "${expected}" ]]; then
    echo "${archive} 檢查碼不符，檔案可能不完整，請重新執行" >&2
    exit 1
  fi

  rm -rf "${OUTPUT_DIR:?}/${name}"
  python3 -m zipfile -e "${tmp_dir}/${archive}" "${OUTPUT_DIR}/"
  rm -f "${tmp_dir}/${archive}"
  echo "完成 ${name}"
done < "${CHECKSUMS}"

echo "全部 LoRA 已就緒：${OUTPUT_DIR}"
