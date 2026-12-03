import { useEffect, useRef } from "react";
import { cn } from "@/lib/utils";

/**
 * Small procedural animation of a world, used as card art and as the idle launch viewport.
 * Purely decorative: it is not the engine and shows no run data. Pauses offscreen and
 * draws a single still frame under prefers-reduced-motion.
 */

type Sim = { step: () => void; draw: (ctx: CanvasRenderingContext2D) => void };
type Factory = (w: number, h: number) => Sim;

const BG = "#0a0e0b";
const rand = (a: number, b: number) => a + Math.random() * (b - a);
const TAU = Math.PI * 2;

function antColony(w: number, h: number): Sim {
  const nest = { x: w * 0.5, y: h * 0.56 };
  const reach = Math.min(w, h);
  const newFood = () => {
    const a = rand(0, TAU), d = rand(0.28, 0.44) * reach;
    return { x: nest.x + Math.cos(a) * d * 1.4, y: nest.y + Math.sin(a) * d, left: 26 };
  };
  const foods = Array.from({ length: 3 }, newFood);
  const ants = Array.from({ length: Math.round(Math.max(24, (w * h) / 5200)) }, () => ({
    x: nest.x, y: nest.y, a: rand(0, TAU), carrying: false,
  }));
  const trail = document.createElement("canvas");
  trail.width = w; trail.height = h;
  const t = trail.getContext("2d")!;

  const steer = (ant: { a: number }, dx: number, dy: number, k: number) => {
    let d = Math.atan2(dy, dx) - ant.a;
    d = Math.atan2(Math.sin(d), Math.cos(d));
    ant.a += d * k;
  };

  return {
    step() {
      t.globalCompositeOperation = "destination-out";
      t.fillStyle = "rgba(0,0,0,0.018)";
      t.fillRect(0, 0, w, h);
      t.globalCompositeOperation = "source-over";
      for (const ant of ants) {
        ant.a += rand(-0.35, 0.35);
        if (ant.carrying) {
          steer(ant, nest.x - ant.x, nest.y - ant.y, 0.12);
          if (Math.hypot(nest.x - ant.x, nest.y - ant.y) < 8) { ant.carrying = false; ant.a += Math.PI; }
        } else {
          const f = foods.find((f) => f.left > 0 && Math.hypot(f.x - ant.x, f.y - ant.y) < reach * 0.22);
          if (f) {
            steer(ant, f.x - ant.x, f.y - ant.y, 0.08);
            if (Math.hypot(f.x - ant.x, f.y - ant.y) < 6) { ant.carrying = true; f.left -= 1; ant.a += Math.PI; }
          }
        }
        ant.x += Math.cos(ant.a) * 1.1;
        ant.y += Math.sin(ant.a) * 1.1;
        if (ant.x < 4 || ant.x > w - 4) { ant.a = Math.PI - ant.a; ant.x = Math.min(w - 4, Math.max(4, ant.x)); }
        if (ant.y < 4 || ant.y > h - 4) { ant.a = -ant.a; ant.y = Math.min(h - 4, Math.max(4, ant.y)); }
        t.fillStyle = ant.carrying ? "rgba(74,222,238,0.22)" : "rgba(160,170,150,0.05)";
        t.fillRect(ant.x - 1, ant.y - 1, 2, 2);
      }
      foods.forEach((f, i) => { if (f.left <= 0) foods[i] = newFood(); });
    },
    draw(ctx) {
      ctx.fillStyle = BG;
      ctx.fillRect(0, 0, w, h);
      ctx.drawImage(trail, 0, 0);
      for (const f of foods) {
        const r = 3 + Math.sqrt(f.left) * 2.2;
        const g = ctx.createRadialGradient(f.x, f.y, 0, f.x, f.y, r * 2.4);
        g.addColorStop(0, "rgba(132,204,22,0.35)");
        g.addColorStop(1, "rgba(132,204,22,0)");
        ctx.fillStyle = g;
        ctx.beginPath(); ctx.arc(f.x, f.y, r * 2.4, 0, TAU); ctx.fill();
        ctx.fillStyle = "#a3e635";
        ctx.beginPath(); ctx.arc(f.x, f.y, r * 0.55, 0, TAU); ctx.fill();
      }
      ctx.strokeStyle = "rgba(251,191,36,0.7)";
      ctx.lineWidth = 1.5;
      ctx.beginPath(); ctx.arc(nest.x, nest.y, 9, 0, TAU); ctx.stroke();
      ctx.fillStyle = "rgba(251,191,36,0.18)";
      ctx.fill();
      for (const ant of ants) {
        ctx.strokeStyle = ant.carrying ? "#67e8f9" : "rgba(231,229,228,0.75)";
        ctx.lineWidth = 1.6;
        ctx.beginPath();
        ctx.moveTo(ant.x - Math.cos(ant.a) * 2.5, ant.y - Math.sin(ant.a) * 2.5);
        ctx.lineTo(ant.x + Math.cos(ant.a) * 2.5, ant.y + Math.sin(ant.a) * 2.5);
        ctx.stroke();
        if (ant.carrying) {
          ctx.fillStyle = "#a3e635";
          ctx.fillRect(ant.x + Math.cos(ant.a) * 3 - 1, ant.y + Math.sin(ant.a) * 3 - 1, 2, 2);
        }
      }
    },
  };
}

function tumor(w: number, h: number): Sim {
  const c = { x: w * 0.5, y: h * 0.52 };
  const R = Math.min(w, h) * 0.33;
  const gap = Math.max(7, R / 11);
  const cells: Array<{ x: number; y: number; hp: number }> = [];
  for (let y = -R; y <= R; y += gap * 0.87) {
    for (let x = -R; x <= R; x += gap) {
      const ox = x + (Math.round(y / (gap * 0.87)) % 2 ? gap / 2 : 0);
      const wobble = 1 + 0.12 * Math.sin(Math.atan2(y, ox) * 5);
      if (Math.hypot(ox, y) < R * wobble) cells.push({ x: c.x + ox + rand(-1.5, 1.5), y: c.y + y + rand(-1.5, 1.5), hp: 1 });
    }
  }
  const vessels = [
    [{ x: 0, y: h * 0.2 }, { x: w * 0.3, y: h * 0.1 }, { x: w * 0.55, y: h * 0.0 }],
    [{ x: w, y: h * 0.75 }, { x: w * 0.75, y: h * 0.95 }, { x: w * 0.4, y: h }],
  ];
  const spawn = () => {
    const v = vessels[Math.random() < 0.5 ? 0 : 1];
    const s = Math.random();
    const p = { x: (1 - s) ** 2 * v[0].x + 2 * (1 - s) * s * v[1].x + s * s * v[2].x, y: (1 - s) ** 2 * v[0].y + 2 * (1 - s) * s * v[1].y + s * s * v[2].y };
    return { ...p, target: -1, cool: 0 };
  };
  const bots = Array.from({ length: 14 }, spawn);
  const pulses: Array<{ x: number; y: number; life: number }> = [];

  return {
    step() {
      const alive = cells.filter((cell) => cell.hp > 0).length;
      if (alive < cells.length * 0.3) {
        for (const cell of cells) if (cell.hp <= 0 && Math.random() < 0.02) cell.hp = 1;
      }
      for (const b of bots) {
        if (b.cool > 0) { b.cool -= 1; continue; }
        if (b.target < 0 || cells[b.target].hp <= 0) {
          let best = -1, bestD = Infinity;
          for (let i = 0; i < cells.length; i += 1) {
            if (cells[i].hp <= 0) continue;
            const d = Math.hypot(cells[i].x - b.x, cells[i].y - b.y) + rand(0, R * 0.6);
            if (d < bestD) { bestD = d; best = i; }
          }
          b.target = best;
          if (best < 0) continue;
        }
        const tc = cells[b.target];
        const dx = tc.x - b.x, dy = tc.y - b.y, d = Math.hypot(dx, dy);
        if (d < 3) {
          pulses.push({ x: b.x, y: b.y, life: 1 });
          for (const cell of cells) {
            const k = Math.hypot(cell.x - b.x, cell.y - b.y);
            if (k < gap * 2.2) cell.hp -= 0.45 * (1 - k / (gap * 2.2)) + 0.1;
          }
          b.target = -1;
          b.cool = 25;
        } else {
          b.x += (dx / d) * 1.3 + rand(-0.4, 0.4);
          b.y += (dy / d) * 1.3 + rand(-0.4, 0.4);
        }
      }
      for (const p of pulses) p.life -= 0.02;
      while (pulses.length && pulses[0].life <= 0) pulses.shift();
    },
    draw(ctx) {
      ctx.fillStyle = BG;
      ctx.fillRect(0, 0, w, h);
      ctx.lineCap = "round";
      for (const v of vessels) {
        ctx.strokeStyle = "rgba(220,38,38,0.22)";
        ctx.lineWidth = 7;
        ctx.beginPath(); ctx.moveTo(v[0].x, v[0].y); ctx.quadraticCurveTo(v[1].x, v[1].y, v[2].x, v[2].y); ctx.stroke();
      }
      for (const p of pulses) {
        const r = gap * 2.6 * (1.2 - p.life * 0.4);
        const g = ctx.createRadialGradient(p.x, p.y, 0, p.x, p.y, r);
        g.addColorStop(0, `rgba(103,232,249,${0.35 * p.life})`);
        g.addColorStop(1, "rgba(103,232,249,0)");
        ctx.fillStyle = g;
        ctx.beginPath(); ctx.arc(p.x, p.y, r, 0, TAU); ctx.fill();
      }
      for (const cell of cells) {
        ctx.fillStyle = cell.hp > 0 ? `rgba(244,114,182,${0.35 + 0.55 * cell.hp})` : "rgba(87,83,78,0.55)";
        ctx.beginPath(); ctx.arc(cell.x, cell.y, gap * 0.36, 0, TAU); ctx.fill();
      }
      for (const b of bots) {
        ctx.fillStyle = "#67e8f9";
        ctx.shadowColor = "#22d3ee";
        ctx.shadowBlur = 6;
        ctx.beginPath(); ctx.arc(b.x, b.y, 2.2, 0, TAU); ctx.fill();
      }
      ctx.shadowBlur = 0;
    },
  };
}

const FACTORIES: Record<string, Factory> = { ant_colony: antColony, tumor };

export function WorldPreview({ world, className }: { world: string; className?: string }) {
  const ref = useRef<HTMLCanvasElement>(null);

  useEffect(() => {
    const canvas = ref.current;
    const factory = FACTORIES[world];
    if (!canvas || !factory) return;
    const ctx = canvas.getContext("2d");
    if (!ctx) return;
    const still = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    let sim: Sim | null = null;
    let frame = 0;
    let visible = true;

    const setup = () => {
      const { width, height } = canvas.getBoundingClientRect();
      if (width < 2 || height < 2) return;
      const dpr = Math.min(2, window.devicePixelRatio || 1);
      canvas.width = Math.round(width * dpr);
      canvas.height = Math.round(height * dpr);
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      sim = factory(width, height);
      for (let i = 0; i < 160; i += 1) sim.step();
      sim.draw(ctx);
    };
    const loop = () => {
      frame = requestAnimationFrame(loop);
      if (!sim || !visible || document.hidden) return;
      sim.step();
      sim.draw(ctx);
    };

    const resize = new ResizeObserver(setup);
    resize.observe(canvas);
    const seen = new IntersectionObserver(([entry]) => { visible = entry.isIntersecting; });
    seen.observe(canvas);
    if (!still) frame = requestAnimationFrame(loop);
    return () => {
      cancelAnimationFrame(frame);
      resize.disconnect();
      seen.disconnect();
    };
  }, [world]);

  return <canvas ref={ref} aria-hidden className={cn("block size-full bg-[#0a0e0b]", className)} />;
}
