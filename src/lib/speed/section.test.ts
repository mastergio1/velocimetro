import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { calibrate, SectionMeter, type Vehicle } from "./section.ts";
import { GRID_H, GRID_W, sceneMoved } from "./stability.ts";

const p = (x: number, y: number) => ({ x, y });
const lines = [p(0.3, 0.35), p(0.3, 0.8), p(0.7, 0.35), p(0.7, 0.8)];
const section = calibrate(lines, 10)!;
const car = (x: number, y = 0.6): Vehicle => ({
  x: x - 0.08,
  y: y - 0.12,
  w: 0.16,
  h: 0.12,
  kind: "car",
  score: 0.8,
});
const times = [0, 63, 105, 156, 233, 326, 388, 461, 545, 633, 690];
const xAt = (t: number) => 0.24 + t * 0.0008;

describe("road calibration", () => {
  it("requires two distinct finite segments and a measured distance", () => {
    for (const m of [0, -1, 1, 201, NaN, Infinity]) assert.equal(calibrate(lines, m), null);
    for (const invalid of [
      lines.slice(1),
      [p(2, 0), ...lines.slice(1)],
      [p(NaN, 0), ...lines.slice(1)],
      [lines[1], ...lines.slice(1)],
      [lines[0], lines[1], p(0.31, 0.2), p(0.31, 0.5)],
      [lines[0], lines[1], p(0.2, 0.4), p(0.4, 0.7)],
    ])
      assert.equal(calibrate(invalid, 10), null);
    assert.ok(calibrate(lines, 10.25));
  });

  it("allows tilted lines and perspective, with either tap order", () => {
    const gates = [p(0.46, 0.3), p(0.59, 0.32), p(0.91, 0.73), p(0.11, 0.72)];
    const m = new SectionMeter(calibrate(gates, 9)!);
    const trips = times.flatMap((t) => m.push([car(0.5, xAt(t))], t).passages);
    assert.equal(trips.length, 1);
    assert.equal(trips[0].from, "A");
    assert.ok(trips[0].speedMps > 16 && trips[0].speedMps < 18);
  });
});

describe("vehicle passages", () => {
  it("interpolates both crossings from media time, regardless of render rate", () => {
    const m = new SectionMeter(section);
    const passages = times.flatMap((t) => {
      const result = m.push([car(xAt(t))], t);
      assert.deepEqual(m.push([car(0.9)], t).passages, []);
      return result.passages;
    });
    assert.equal(passages.length, 1);
    assert.equal(passages[0].from, "A");
    assert.ok(Math.abs(passages[0].seconds - 0.5) < 1e-9);
    assert.ok(Math.abs(passages[0].speedMps * 3.6 - 72) < 1e-9);
  });

  it("separates two opposing cars, even with reordered detections and a parked car", () => {
    const m = new SectionMeter(section);
    const results = times.flatMap((t, i) => {
      const cars = [car(xAt(t), 0.4), car(1 - xAt(t), 0.7), car(0.5, 0.55)];
      return m.push(i % 2 ? cars.reverse() : cars, t).passages;
    });
    assert.equal(new Set(results.map((pass) => pass.id)).size, 2);
    assert.deepEqual(results.map((pass) => pass.from).sort(), ["A", "B"]);
  });

  it("permits a short dropout and truck/car reclassification on a continuous track", () => {
    const m = new SectionMeter(section);
    const trips = times.flatMap(
      (t, i) =>
        m.push(i === 5 ? [] : [{ ...car(xAt(t)), kind: i % 2 ? "car" : "truck" }], t).passages,
    );
    assert.equal(trips.length, 1);
    assert.ok(Math.abs(trips[0].speedMps - 20) < 1e-9);
  });

  it("rejects stationary boxes, clipped vehicles, pedestrians, weak scores and crossings outside the lane", () => {
    for (const factory of [
      () => car(0.3),
      (x: number) => car(x, 0.92),
      (x: number) => ({ ...car(x), kind: "person" }) as unknown as Vehicle,
      (x: number) => ({ ...car(x), score: 0.12 }),
      (x: number) => ({ ...car(x), h: 1 }),
    ]) {
      const m = new SectionMeter(section);
      assert.deepEqual(
        times.flatMap((t) => m.push([factory(xAt(t))], t).passages),
        [],
      );
    }
  });

  it("rejects a U-turn, a large time gap, too few frames and an ambiguous identity", () => {
    const cases = [
      (t: number) => [car(xAt(Math.min(t, 660 - t)))],
      (t: number) => (t > 160 && t < 450 ? [] : [car(xAt(t))]),
      (t: number) => ([0, 156, 326, 388, 545, 633].includes(t) ? [] : [car(xAt(t))]),
      (t: number) => (t === 326 ? [car(xAt(t)), car(xAt(t) + 0.006)] : [car(xAt(t))]),
    ];
    for (const boxes of cases) {
      const m = new SectionMeter(section);
      assert.deepEqual(
        times.flatMap((t) => m.push(boxes(t), t).passages),
        [],
      );
    }
  });

  it("discards a pass too fast to resolve and never reuses a completed track", () => {
    const fast = new SectionMeter(section);
    assert.deepEqual(
      times.flatMap((t) => fast.push([car(xAt(t))], t / 3).passages),
      [],
    );
    const m = new SectionMeter(section);
    const first = times.flatMap((t) => m.push([car(xAt(t))], t).passages);
    const reverse = times.flatMap((t) => m.push([car(xAt(690 - t))], t + 750).passages);
    assert.equal(first.length, 1);
    assert.deepEqual(reverse, []);
  });
});

describe("camera stability", () => {
  it("tolerates brightness changes and a passing vehicle but catches a displaced background", () => {
    const ref = Uint8Array.from(
      { length: GRID_W * GRID_H },
      (_, i) => 20 + ((i * i + 13 * i) % 211),
    );
    const light = ref.map((v) => v + 12);
    assert.equal(sceneMoved(ref, light, []), false);
    const moved = ref.map((_, i) => ref[(i + 6) % ref.length]);
    assert.equal(sceneMoved(ref, moved, []), true);
    const foreground = ref.map((v, i) => (i % GRID_W < GRID_W * 0.65 ? moved[i] : v));
    assert.equal(sceneMoved(ref, foreground, [{ x: 0, y: 0, w: 0.65, h: 1 }]), false);
  });
});
