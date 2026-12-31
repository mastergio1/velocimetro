import { MAX_GAP_MS, VehicleTracker, type Target, type Vehicle } from "./section.ts";

type Sample = { car: boolean; t: number; x: number; y: number; w: number; h: number };
export type AutoReading = {
  id: number;
  speedMps: number;
  view: "side" | "approach" | "away";
  samples: number;
  time: number;
};
export type AutoFrame = { targets: Target[]; reading: AutoReading | null };

// These are physical priors, not device calibration. Never apply car scale to heavy vehicles.
const LENGTH_M = 4.4;
const WIDTH_M = 1.8;
const FOCAL_LONG_EDGE = 0.78; // approx. 65° on the long side at normal zoom
const HISTORY_MS = 1250;
const MIN_SPAN_MS = 360;

function median(values: number[]) {
  const sorted = values.slice().sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  return (sorted[mid] + sorted[sorted.length - 1 - mid]) / 2;
}

// Fit with long-baseline pairs. Short adjacent differences amplify detector jitter.
function fit(samples: Sample[], delta: (a: Sample, b: Sample) => number) {
  const slopes: number[] = [];
  const span = samples[samples.length - 1].t - samples[0].t;
  for (let i = 0; i < samples.length - 1; i++) {
    for (let j = i + 1; j < samples.length; j++) {
      const a = samples[i],
        b = samples[j];
      const dt = b.t - a.t;
      if (dt >= Math.max(150, span * 0.28)) slopes.push((delta(a, b) * 1000) / dt);
    }
  }
  const value = median(slopes);
  const scatter = median(slopes.map((s) => Math.abs(s - value)));
  return { value, scatter };
}

function estimate(samples: Sample[], id: number): AutoReading | null {
  const n = samples.length;
  const a = samples[0],
    b = samples[n - 1];
  if (n < 6 || b.t - a.t < MIN_SPAN_MS) return null;
  // The detector can briefly relabel a distant car. Require agreement near
  // the moment of reporting without throwing away its position history.
  if (!b.car || samples.slice(-6).filter((s) => s.car).length < 5) return null;
  const aspect = median(samples.map((s) => s.w / s.h));
  const width = median(samples.map((s) => s.w));
  const change = Math.max(a.w, b.w) / Math.min(a.w, b.w);
  const dx = Math.abs(b.x - a.x);
  if (Math.abs(b.y - a.y) > dx * 0.8 + width * 0.3) return null;

  let speedMps: number;
  let view: AutoReading["view"];
  if (aspect >= 2 && aspect <= 3.7 && change < 1.32 && dx > width * 0.55) {
    // Near profile, the horizontal scale cancels the focal length and range.
    const side = fit(samples, (p, q) => (2 * (q.x - p.x)) / (p.w + q.w));
    if (side.scatter > 0.2 * Math.abs(side.value)) return null;
    speedMps = Math.abs(side.value) * LENGTH_M;
    view = "side";
  } else if (aspect >= 1.02 && aspect < 1.95 && change >= 1.65 && Math.max(a.w, b.w) >= 0.19) {
    // A nearly frontal vehicle changes both size and position. A little of its
    // flank becomes visible at an angle. Cap the correction to the width prior.
    const spanM = WIDTH_M + Math.max(0, Math.min(0.65, (aspect - 1.1) * 0.9));
    const depth = fit(samples, (p, q) => 1 / q.w - 1 / p.w);
    const lateral = fit(samples, (p, q) => q.x / q.w - p.x / p.w);
    const height = fit(samples, (p, q) => 1 / q.h - 1 / p.h);
    // Width changes alone can also be a turning car or drifting box.
    if (
      depth.value * height.value <= 0 ||
      depth.scatter > 0.23 * Math.abs(depth.value) ||
      Math.abs(height.value / depth.value) < 0.55 ||
      Math.abs(height.value / depth.value) > 2.7 ||
      Math.abs(lateral.value) > Math.abs(depth.value) * 0.95
    )
      return null;
    speedMps = spanM * Math.hypot(depth.value * FOCAL_LONG_EDGE, lateral.value);
    view = depth.value < 0 ? "approach" : "away";
  } else {
    return null;
  }
  if (!Number.isFinite(speedMps) || speedMps < 1.5 || speedMps > 55) return null;
  return { id, speedMps, view, samples: n, time: b.t };
}

export class AutoMeter {
  private tracker = new VehicleTracker();
  private history = new Map<number, Sample[]>();
  private currentId = 0;
  private lastTime = -Infinity;
  private scaleX: number;
  private scaleY: number;

  constructor(width: number, height: number) {
    if (!(width > 0 && height > 0)) throw new Error("Invalid frame size");
    // x, y, w and h must all be in units of the same edge, including in portrait.
    this.scaleX = width / Math.max(width, height);
    this.scaleY = height / Math.max(width, height);
  }

  push(vehicles: Vehicle[], time: number): AutoFrame {
    const targets: Target[] = [];
    let reading: AutoReading | null = null;
    if (!Number.isFinite(time) || time <= this.lastTime) return { targets, reading };
    this.lastTime = time;
    for (const [id, samples] of this.history) {
      if (time - samples[samples.length - 1].t > MAX_GAP_MS) this.history.delete(id);
    }
    let nearest = Infinity;
    for (const track of this.tracker.push(vehicles, time)) {
      const {
        id,
        last: { box },
      } = track;
      const target = { ...box, id, measuring: false };
      targets.push(target);
      const w = box.w * this.scaleX,
        h = box.h * this.scaleY;
      if (
        box.score < 0.4 ||
        box.x < 0.035 ||
        box.x + box.w > 0.965 ||
        box.y < 0.025 ||
        box.y + box.h > 0.96 ||
        w < 0.08 ||
        h < 0.037
      ) {
        this.history.delete(id);
        continue;
      }
      const x = (box.x + box.w / 2 - 0.5) * this.scaleX;
      const y = (box.y + box.h / 2 - 0.5) * this.scaleY;
      const samples = this.history.get(id) ?? [];
      samples.push({ car: box.kind === "car", t: time, x, y, w, h });
      while (time - samples[0].t > HISTORY_MS || samples.length > 48) samples.shift();
      this.history.set(id, samples);
      const candidate = estimate(samples, id);
      if (!candidate) continue;
      const distance = Math.hypot(x, y);
      if (
        !reading ||
        id === this.currentId ||
        (reading.id !== this.currentId && distance < nearest)
      ) {
        nearest = distance;
        reading = candidate;
      }
    }
    if (reading) {
      this.currentId = reading.id;
      for (const target of targets) target.measuring = target.id === reading.id;
    }
    return { targets, reading };
  }
}
