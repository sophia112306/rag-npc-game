"use client";

import Image from "next/image";
import styles from "./EndingCard.module.css";

export const ENDING_ART = {
  "長眠": { image: "/game/endings/long-sleep-v1.png", summary: "維塔繼續沉睡，世界原有的規則與輪迴得以延續。", alt: "維塔在平靜的命脈之泉旁繼續沉睡，古樹根與石岸泛起柔和金光" },
  "醒來": { image: "/game/endings/wake-v1.png", summary: "維塔醒來，世界仍在，但舊有的輪迴與復活就此停止。", alt: "維塔從命脈之泉旁甦醒，遠方的結界迎來新的天光" },
  "新夢": { image: "/game/endings/new-dream-v1.png", summary: "你與維塔一起創造新的夢，讓原有世界向未知的疆域延伸。", alt: "旅人與維塔望向洞穴外逐漸展開的新林地與水脈" },
  "塵歸": { image: "/game/endings/dust-return-v1.png", summary: "你抹除自己，切斷外界入侵的通道；世界回復平靜。", alt: "塵歸令與旅人的身影化為微光，通往外界的裂縫閉合" },
  "篡夢": { image: "/game/endings/usurp-v1.png", summary: "外部組織奪取維塔的力量，世界的規則落入外界掌控。", alt: "冷白色觀測光束與幾何鎖鏈束縛維塔，泉源出現扭曲" },
} as const;

export type EndingName = keyof typeof ENDING_ART;
export function isEndingName(value: string | null | undefined): value is EndingName {
  return Boolean(value && value in ENDING_ART);
}

type Props = {
  ending: EndingName;
  onClose: () => void;
};

export default function EndingCard({ ending, onClose }: Props) {
  const art = ENDING_ART[ending];
  return (
    <div className={styles.backdrop}>
      <section className={styles.card} role="dialog" aria-modal="true" aria-labelledby="ending-title">
        <Image
          className={styles.art}
          src={art.image}
          alt={art.alt}
          fill
          priority
          sizes="100vw"
        />
        <div className={styles.shade} aria-hidden="true" />
        <div className={styles.content}>
          <span>旅程終章 · 遊戲已完成</span>
          <h2 id="ending-title">{ending}</h2>
          <p>{art.summary}</p>
          <button type="button" onClick={onClose} autoFocus>重看最後對話</button>
        </div>
      </section>
    </div>
  );
}
