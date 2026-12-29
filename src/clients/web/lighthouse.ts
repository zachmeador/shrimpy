import type { Wool } from "../look/index.ts";
import { bayer } from "./stitches.ts";

const BEACON = [
  "...............r...............",
  "..............rrr..............",
  ".............rrrrr.............",
  "............rrrrrrr............",
  ".............rlllr.............",
  ".............rlllr.............",
  ".............rlllr.............",
  "............rrrrrrr............",
  ".............ttttt.............",
  ".............ttttt.............",
  ".............bbbbb.............",
  ".............bbbbb.............",
  ".............ttttt.............",
  "............ttttttt............",
  "............ttttttt............",
  "............bbbbbbb............",
  "............bbbbbbb............",
  "............ttttttt............",
  "............ttttttt............",
  ".........kk.ttttttt.kk.........",
  ".......kkkkkkkkkkkkkkkkk.k.....",
  "....kkkkskkkkkkkkskkkkkkkkk....",
  "..kkkkkkkkkskkkkkkkkkkskkkkkk..",
  "kkkskkkkkkkkkkkkskkkkkkkkkkkskk",
];

const WIDTH = BEACON[0]?.length ?? 0;

const SWEEP = ["left", "front", "right", "away", "away", "away"] as const;

export const FROM_RIGHT = 34;

export type Put = (x: number, y: number, color: string, alpha?: number) => void;

export interface Lighthouse {
  cx: number;
  hz: number;
  /** Whether the client is connected to the gateway. The lamp is dark only when it isn't. */
  connected: boolean;
  working: boolean;
  fresh: boolean;
  tick: number;
  reach: { left: number; right: number };
}

export const rockOf = (cx: number): { from: number; to: number } => ({ from: cx - (WIDTH - 1) / 2, to: cx + (WIDTH - 1) / 2 });

function mix(a: string, b: string, t: number): string {
  const rgb = (hex: string): number[] => [1, 3, 5].map((at) => parseInt(hex.slice(at, at + 2), 16));
  const [x, y] = [rgb(a), rgb(b)];
  return `#${x.map((v, i) => Math.round(v + ((y[i] ?? v) - v) * t).toString(16).padStart(2, "0")).join("")}`;
}

export function drawLighthouse(put: Put, wool: Wool, at: Lighthouse): void {
  const { cx, hz, working, tick } = at;
  const lit = wool.pigments.ochre.mark;
  const hail = wool.pigments.coral.mark;
  const left = rockOf(cx).from;
  const top = hz - (BEACON.length - 1);
  const lamp = top + 5;
  const turn = at.fresh ? (SWEEP[tick % SWEEP.length] ?? "away") : "away";

  const glow = (color: string, reach: number): void => {
    for (let dy = -12; dy <= 12; dy++) {
      for (let dx = -12; dx <= 12; dx++) {
        const dist = Math.hypot(dx, dy);
        if (dist < reach && bayer(cx + dx, lamp + dy) < (1 - dist / reach) * 0.8) put(cx + dx, lamp + dy, color, 0.5);
      }
    }
  };
  const beam = (side: -1 | 1): void => {
    const reach = Math.min(64, side < 0 ? at.reach.left : at.reach.right);
    for (let d = 3; d <= reach; d++) {
      for (let y = Math.round(lamp - 1 + d * 0.06); y <= Math.round(lamp + 1 + d * 0.3); y++) {
        if (y < hz && bayer(cx + side * d, y) < (1 - d / reach) * 0.85) put(cx + side * d, y, hail, 0.8);
      }
    }
  };
  if (turn === "front") glow(hail, 11);
  if (working) glow(lit, [7.2, 9, 8][tick % 3] ?? 8);
  if (turn === "left") beam(-1);
  if (turn === "right") beam(1);

  const tones: Record<string, string> = {
    t: mix(wool.ground, wool.ink, 0.5),
    b: mix(wool.ground, wool.ink3, 0.5),
    r: mix(wool.ground, wool.ink3, 0.5),
    k: mix(wool.ground, wool.ink3, 0.42),
    s: mix(wool.ground, wool.ink3, 0.24),
  };
  const shining = working ? lit : turn === "away" ? undefined : hail;
  const steady = at.connected && shining === undefined;
  BEACON.forEach((line, dy) => {
    for (let dx = 0; dx < line.length; dx++) {
      const letter = line.charAt(dx);
      const color = letter === "l" ? (shining ?? (steady ? wool.lamp : tones.b)) : tones[letter];
      if (color !== undefined) put(left + dx, top + dy, color);
    }
  });
  if (working) put(cx, lamp - 1 + (tick % 3), wool.pigments.sand.mark);
  if (steady) {
    for (let k = 2; k <= 6; k += 2) {
      const half = k < 6 ? 2 : 1;
      for (let dx = -half; dx <= half; dx++) put(cx + dx, hz + k, wool.lamp, 0.62 - k * 0.07);
    }
  }
  if (shining === undefined) return;
  for (let k = 2; k <= 12; k += 2) {
    const sway = (k / 2 + tick) % 3 === 0 ? 1 : 0;
    const half = k < 6 ? 3 : k < 10 ? 2 : 1;
    for (let dx = -half; dx <= half; dx++) put(cx + dx + sway, hz + k, shining, 1 - k * 0.055);
  }
}
