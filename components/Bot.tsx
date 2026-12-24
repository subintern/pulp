import type { CSSProperties } from "react";
import s from "./bot.module.css";

export type BotTint = "blue" | "yellow" | "green" | "rose";
export type BotMood = "idle" | "work" | "done";

// Each colour is one bot, and each bot has its own silhouette (bot.module.css):
// sumi a squircle with one antenna, subi a round head with two, kiti a head
// with ears, voxi a speech bubble with a mouth.
const NAME: Record<BotTint, string> = { yellow: "sumi", blue: "subi", green: "kiti", rose: "voxi" };

// A CSS-drawn bot. `size` is the head edge in px; antennae and ears reach up to
// 15/64 of it above. BotEyes (one per page) makes the face follow the pointer
// through --ex/--ey.
export default function Bot({
  tint,
  size = 64,
  mood = "idle",
  index = 0,
  className = "",
}: {
  tint: BotTint;
  size?: number;
  mood?: BotMood;
  index?: number;
  className?: string;
}) {
  return (
    <span
      data-bot={NAME[tint]}
      data-mood={mood}
      aria-hidden="true"
      className={`${s.bot} ${className}`}
      style={{ "--s": `${size}px`, "--tint": `var(--tint-${tint})`, "--i": index } as CSSProperties}
    >
      <span className={s.top} />
      <span className={s.head} />
      <span className={s.eyes}>
        <span />
        <span />
      </span>
    </span>
  );
}
