import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { AutoMeter } from "./automatic.ts";
import type { Vehicle } from "./section.ts";

const times = [0, 55, 122, 200, 272, 345, 412, 489, 546, 600];

// Synthetic ideal projections expressed in fractions of the long edge.
function project(x: number, w: number, aspect: number, portrait = false): Vehicle {
  const sx = portrait ? 9 / 16 : 1;
  const sy = portrait ? 1 : 9 / 16;
  const h = w / aspect;
  return {
    kind: "car",
    score: 0.85,
    x: 0.5 + (x - w / 2) / sx,
    y: 0.5 - h / 2 / sy,
    w: w / sx,
    h: h / sy,
  };
}
const side = (t: number, portrait = false) => project((t - 300) * 0.0004, 0.16, 2.7, portrait);
const front = (t: number, portrait = false) =>
  project(0, (1.8 * 0.78) / (16 - 0.016 * t), 1.1, portrait);
const meter = (portrait = false) => (portrait ? new AutoMeter(360, 640) : new AutoMeter(640, 360));
const close = (value: number | undefined, expected: number) => {
  assert.ok(
    value && Math.abs(value - expected) < 0.0001,
    `expected ${expected}, received ${value}`,
  );
};

describe("Auto, without distance or road markers", () => {
  for (const portrait of [false, true]) {
    it(`uses an unchanged physical scale in ${portrait ? "portrait" : "landscape"} with irregular timestamps`, () => {
      for (const backwards of [false, true]) {
        const lateral = meter(portrait),
          axial = meter(portrait);
        for (const t of times) {
          const offset = backwards ? 600 - t : t;
          const a = lateral.push([side(offset, portrait)], t);
          const b = axial.push([front(offset, portrait)], t);
          if (t < 360) {
            assert.equal(a.reading, null);
            assert.equal(b.reading, null);
          }
          if (t !== 600) continue;
          close(a.reading?.speedMps, 11);
          assert.equal(a.reading?.view, "side");
          close(b.reading?.speedMps, 16);
          assert.equal(b.reading?.view, backwards ? "away" : "approach");
          assert.equal(b.targets.filter((s) => s.measuring).length, 1);
        }
      }
    });
  }
  it("withholds guesses for parked cars, heavy vehicles, clipped views and changing shape", () => {
    for (const factory of [
      (t: number) => side(300 + (t % 10)),
      (t: number) => ({ ...side(t), kind: "bus" as const }),
      (t: number) => ({ ...front(t), kind: "truck" as const }),
      (t: number) => ({ ...side(t), score: 0.2 }),
      (t: number) => ({ ...side(t), y: 0.01 }),
      (t: number) => project(0.00035 * t, 0.12, 1.4),
      (t: number) => ({ ...front(t), h: 0.18 }),
      (t: number) => project((t - 300) * 0.0005, 0.06, 2.4),
    ]) {
      const m = meter();
      for (const t of times) assert.equal(m.push([factory(t)], t).reading, null);
    }
  });
  it("rejects repeated and old timestamps, large dropouts and uncertain matches", () => {
    const m = meter();
    for (const t of [0, 55, 122, 200, 200, 160, NaN, 412, 489, 546, 600]) {
      assert.equal(m.push([side(t)], t).reading, null);
    }
    const ambiguous = meter();
    for (const t of times) {
      const vehicles = t === 345 ? [side(t), side(t + 3)] : [side(t)];
      assert.equal(ambiguous.push(vehicles, t).reading, null);
    }
  });
  it("keeps a moving car separate from a parked one, including a single misclassification", () => {
    const m = meter();
    for (const [i, t] of times.entries()) {
      const moving = side(t);
      if (i === 5) moving.kind = "truck";
      const vehicles = [moving, { ...side(300), y: 0.19 }];
      const frame = m.push(i % 2 ? vehicles.reverse() : vehicles, t);
      if (t === 600) {
        assert.equal(frame.reading?.id, 1);
        close(frame.reading?.speedMps, 11);
        assert.deepEqual(
          frame.targets.filter((b) => b.measuring).map((b) => b.id),
          [1],
        );
      }
    }
  });
  it("uses elapsed time rather than frame count", () => {
    const m = meter();
    const frame = times.map((t) => m.push([side(t)], t * 2)).at(-1)!;
    close(frame.reading?.speedMps, 5.5);
  });
});
