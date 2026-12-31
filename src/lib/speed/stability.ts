import type { BBox } from "./types.ts";

// Compare with the frame at calibration, so slow pans cannot accumulate.
// A one-cell search tolerates compression artifacts and small tripod vibrations.
export const GRID_W = 96;
export const GRID_H = 54;
const TILE = 6;

function matches(a: Uint8Array, b: Uint8Array, start: number, shift: number) {
  let sum = 0;
  let square = 0;
  for (let y = 0; y < TILE; y++) {
    for (let x = 0; x < TILE; x++) {
      const i = start + y * GRID_W + x;
      const diff = b[i + shift] - a[i];
      sum += diff;
      square += diff * diff;
    }
  }
  // Subtract mean brightness difference to allow auto-exposure changes.
  const n = TILE * TILE;
  return square / n - (sum / n) ** 2 < 23 ** 2;
}

const shifts = [0, -1, 1, -GRID_W, GRID_W, -GRID_W - 1, -GRID_W + 1, GRID_W - 1, GRID_W + 1];

export function sceneMoved(reference: Uint8Array, current: Uint8Array, boxes: BBox[]) {
  let count = 0;
  let changed = 0;
  for (let y = 1; y + TILE < GRID_H; y += TILE) {
    for (let x = 1; x + TILE < GRID_W; x += TILE) {
      if (
        boxes.some(
          (b) =>
            x < (b.x + b.w) * GRID_W &&
            x + TILE > b.x * GRID_W &&
            y < (b.y + b.h) * GRID_H &&
            y + TILE > b.y * GRID_H,
        )
      )
        continue;
      let low = 255;
      let high = 0;
      for (let j = 0; j < TILE; j++) {
        for (let i = 0; i < TILE; i++) {
          const a = reference[(y + j) * GRID_W + x + i];
          low = Math.min(low, a);
          high = Math.max(high, a);
        }
      }
      if (high - low < 45) continue;
      count++;
      if (!shifts.some((shift) => matches(reference, current, y * GRID_W + x, shift))) changed++;
    }
  }
  return count >= 8 && changed > count * 0.55;
}
