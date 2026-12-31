import type { BBox } from "./types.ts";

// All coordinates refer to the full, uncropped video, independent of screen orientation.
export type Point = { x: number; y: number };
export type Vehicle = BBox & { kind: "car" | "bus" | "truck"; score: number };
type Gate = [Point, Point];
export type Section = { gates: [Gate, Gate]; meters: number };
export type Passage = {
  id: number;
  kind: Vehicle["kind"];
  from: "A" | "B";
  seconds: number;
  meters: number;
  speedMps: number;
  samples: number;
};
export type Target = Vehicle & { id: number; measuring: boolean };

export const MAX_GAP_MS = 200;
const MIN_DURATION_MS = 220;
const MIN_SAMPLES = 5;

const midpoint = ([a, b]: Gate) => ({ x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 });
export const contact = (b: BBox): Point => ({ x: b.x + b.w / 2, y: b.y + b.h });
const length = ([a, b]: Gate) => Math.hypot(b.x - a.x, b.y - a.y);
const side = ([a, b]: Gate, p: Point) => (b.x - a.x) * (p.y - a.y) - (b.y - a.y) * (p.x - a.x);

export function calibrate(points: Point[], meters: number): Section | null {
  if (points.length !== 4 || !Number.isFinite(meters) || meters < 2 || meters > 200) return null;
  if (!points.every(({ x, y }) => x >= 0 && x <= 1 && y >= 0 && y <= 1)) return null;
  const [a, b, c, d] = points;
  const gates: [Gate, Gate] = [
    [a, b],
    [c, d],
  ];
  for (const [i, gate] of gates.entries()) {
    const other = gates[1 - i];
    if (length(gate) < 0.05 || side(gate, other[0]) * side(gate, other[1]) <= 0) return null;
    // Orient both lines inward. Their ends may be marked in either order.
    if (side(gate, midpoint(other)) < 0) gate.reverse();
    if (other.some((p) => side(gate, p) / length(gate) < 0.05)) return null;
  }
  return { gates, meters };
}

type Observation = { box: Vehicle; time: number };
type Track = {
  id: number;
  last: Observation;
  previous?: Observation;
  start?: { index: number; time: number; samples: number };
  done?: boolean;
};

// Interpolate the crossing time only on the visible segment, not its infinite extension.
function crossing(gate: Gate, a: Observation, b: Observation) {
  const p = contact(a.box);
  const q = contact(b.box);
  const before = side(gate, p);
  const after = side(gate, q);
  if (before < 0 === after < 0) return null;
  if (side([p, q], gate[0]) * side([p, q], gate[1]) > 0) return null;
  return {
    entering: before < 0,
    time: a.time + (b.time - a.time) * (before / (before - after)),
  };
}

function advance(track: Track, section: Section): Passage | null {
  const { previous, last: next } = track;
  if (!previous || track.done) return null;
  const crossings = section.gates.map((gate) => crossing(gate, previous, next));
  if (crossings[0] && crossings[1]) {
    track.done = true; // No intermediate observations.
    return null;
  }
  if (track.start) track.start.samples++;
  for (const [i, hit] of crossings.entries()) {
    if (!hit) continue;
    if (hit.entering) {
      track.start = { index: i, time: hit.time, samples: 2 };
      continue;
    }
    const start = track.start;
    track.start = undefined;
    if (!start || start.index === i) continue;
    track.done = true;
    const elapsed = hit.time - start.time;
    if (elapsed < MIN_DURATION_MS || elapsed > 30000 || start.samples < MIN_SAMPLES) return null;
    const seconds = elapsed / 1000;
    const speedMps = section.meters / seconds;
    if (speedMps > 100) return null;
    return {
      id: track.id,
      kind: next.box.kind,
      from: start.index === 0 ? "A" : "B",
      seconds,
      meters: section.meters,
      speedMps,
      samples: start.samples,
    };
  }
  return null;
}

// Match by predicted ground position and scale. Never update from a predicted box.
function cost(track: Track, next: Vehicle, time: number) {
  const { last, previous } = track;
  const a = last.box;
  const scale = Math.max(a.w / next.w, next.w / a.w, a.h / next.h, next.h / a.h);
  if (scale > 1.8) return Infinity;
  const p = contact(a);
  const q = contact(next);
  if (previous) {
    const r = contact(previous.box);
    const dt = Math.min(2, (time - last.time) / (last.time - previous.time));
    p.x += (p.x - r.x) * dt;
    p.y += (p.y - r.y) * dt;
  }
  const residual = Math.hypot(
    (p.x - q.x) / Math.max(a.w, next.w),
    (p.y - q.y) / Math.max(a.h, next.h),
  );
  return residual + 0.25 * (scale - 1);
}

function best(values: number[]) {
  let first = Infinity;
  let second = Infinity;
  let index = -1;
  for (const [i, value] of values.entries()) {
    if (value < first) {
      second = first;
      first = value;
      index = i;
    } else if (value < second) second = value;
  }
  return first < 0.86 && second - first >= 0.16 ? index : -1;
}

function usable(b: Vehicle) {
  return (
    ["car", "bus", "truck"].includes(b.kind) &&
    b.score >= 0.38 &&
    b.w >= 0.024 &&
    b.h >= 0.024 &&
    b.x > 0 &&
    b.x + b.w < 1 &&
    b.y >= 0 &&
    b.y + b.h < 1
  );
}

/** Both measurement modes use the same identities and ambiguity rejection. */
export class VehicleTracker {
  private tracks: Track[] = [];
  private nextId = 1;
  private lastTime = -Infinity;
  push(vehicles: Vehicle[], time: number) {
    const visible: Track[] = [];
    if (!Number.isFinite(time) || time <= this.lastTime) return visible;
    this.lastTime = time;
    const tracks = this.tracks.filter((t) => time - t.last.time <= MAX_GAP_MS);
    const boxes = vehicles.filter(usable);
    const scores = tracks.map((t) => boxes.map((b) => cost(t, b, time)));
    const matches = scores.map(best);
    // Mutual unique matches only. Retire both histories if two cars could be one.
    this.tracks = tracks.filter((_, i) => scores[i].every((s) => s >= 0.86));
    for (const [j, box] of boxes.entries()) {
      const observation = { box, time };
      const i = best(scores.map((row) => row[j]));
      let track: Track;
      if (i !== -1 && matches[i] === j) {
        track = tracks[i];
        track.previous = track.last;
        track.last = observation;
      } else {
        track = { id: this.nextId++, last: observation };
      }
      this.tracks.push(track);
      visible.push(track);
    }
    return visible;
  }
}

export class SectionMeter {
  private tracker = new VehicleTracker();
  private section: Section;

  constructor(section: Section) {
    this.section = section;
  }

  push(vehicles: Vehicle[], time: number) {
    const passages: Passage[] = [];
    const targets: Target[] = this.tracker.push(vehicles, time).map((track) => {
      const passage = advance(track, this.section);
      if (passage) passages.push(passage);
      return { ...track.last.box, id: track.id, measuring: !!track.start && !track.done };
    });
    return { targets, passages };
  }
}
