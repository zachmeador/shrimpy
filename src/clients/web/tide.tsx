/*
 * The tide over the list of agents: water that drifts, and a lighthouse. Its
 * lamp is lit while the client is connected and flickers while any agent works,
 * and its beam turns while something is new to you. It is drawn on the stitch
 * and redrawn twice a second.
 */
import type { ComponentChildren } from "preact";
import { useEffect, useRef, useState } from "preact/hooks";
import { type Mode, WOOLS } from "../look/index.ts";
import { lighthouseWords } from "../view/index.ts";
import { drawLighthouse, FROM_RIGHT, rockOf } from "./lighthouse.ts";
import { STITCH } from "./stitches.ts";

/** A count that goes up twice a second while the page is on show and motion is welcome. */
function useTick(): number {
  const [tick, setTick] = useState(0);
  useEffect(() => {
    const still = matchMedia("(prefers-reduced-motion: reduce)");
    const timer = setInterval(() => {
      if (!still.matches && !document.hidden) setTick((n) => n + 1);
    }, 500);
    return () => clearInterval(timer);
  }, []);
  return tick;
}

interface Size {
  width: number;
  height: number;
  band: number;
  wordmark: number;
}

const STRIP = 100;

function draw(canvas: HTMLCanvasElement, size: Size, sign: { connected: boolean; working: boolean; fresh: boolean }, mode: Mode, tick: number): void {
  const dpr = Math.max(1, Math.round(window.devicePixelRatio));
  const px = STITCH * dpr;
  const W = Math.ceil(size.width / STITCH);
  const H = Math.ceil(size.height / STITCH);
  if (canvas.width !== W * px || canvas.height !== H * px) {
    canvas.width = W * px;
    canvas.height = H * px;
  }
  const g = canvas.getContext("2d");
  if (g === null) return;
  g.clearRect(0, 0, canvas.width, canvas.height);
  const put = (x: number, y: number, color: string, alpha = 1): void => {
    if (x < 0 || y < 0 || x >= W || y >= H) return;
    g.globalAlpha = alpha;
    g.fillStyle = color;
    g.fillRect(x * px, y * px, px, px);
  };
  const wool = WOOLS[mode];
  const hz = H - 15;
  for (let row = 0, y = hz + 2; y < H; row++, y += 2) {
    const depth = (y - hz) / (H - hz);
    const drift = Math.floor(tick / 2) * (row % 2 ? 1 : -1);
    const period = 9 + ((row * 5) % 7);
    const dash = 2 + Math.round(depth * (period - 5));
    for (let x = 0; x < W; x++) {
      const u = (((x + drift + row * 7) % period) + period) % period;
      if (u < dash) put(x, y, depth > 0.55 ? wool.tide2 : wool.tide);
    }
  }
  const strip = size.width < STRIP;
  const cx = W - FROM_RIGHT - Math.round(size.band / STITCH);
  const rock = rockOf(cx);
  for (let x = 0; x < W; x += 2) if (strip || x <= rock.from || x >= rock.to) put(x, hz, wool.tide2);
  if (strip) return;
  const reach = { left: cx - Math.ceil(size.wordmark / STITCH) - 2, right: W - cx - 4 };
  drawLighthouse(put, wool, { cx, hz, ...sign, tick, reach });
}

interface TideProps {
  connected: boolean;
  /** How many agents work. */
  working: number;
  /** How many messages are new to the person. */
  fresh: number;
  mode: Mode;
  children: ComponentChildren;
}

export function Tide({ connected, working, fresh, mode, children }: TideProps) {
  const box = useRef<HTMLDivElement>(null);
  const canvas = useRef<HTMLCanvasElement>(null);
  const [size, setSize] = useState<Size>({ width: 0, height: 0, band: 0, wordmark: 0 });
  const tick = useTick();

  useEffect(() => {
    const element = box.current;
    if (element === null) return;
    const seen = new ResizeObserver(() => {
      const brand = element.querySelector(".brand");
      setSize({
        width: element.clientWidth,
        height: element.clientHeight,
        band: parseFloat(getComputedStyle(element).paddingRight) || 0,
        wordmark: brand === null ? 0 : brand.getBoundingClientRect().right - element.getBoundingClientRect().left,
      });
    });
    seen.observe(element);
    return () => seen.disconnect();
  }, []);

  const lit = working > 0;
  const turning = fresh > 0;
  useEffect(() => {
    if (canvas.current === null || size.width === 0) return;
    draw(canvas.current, size, { connected, working: lit, fresh: turning }, mode, tick);
  }, [size, connected, lit, turning, mode, tick]);

  const words = lighthouseWords(connected, working, fresh);
  return (
    <div class="tide" ref={box}>
      <canvas ref={canvas} role="img" aria-label={words} title={words} />
      {children}
    </div>
  );
}
