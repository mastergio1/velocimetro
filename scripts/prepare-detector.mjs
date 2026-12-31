// Keep inference assets on the app origin. Reuse a verified copy for offline builds.
import { createHash } from "node:crypto";
import { mkdir, readFile, rename, writeFile } from "node:fs/promises";

const url =
  "https://storage.googleapis.com/mediapipe-models/object_detector/efficientdet_lite0/int8/1/efficientdet_lite0.tflite";
const checksum = "0720bf247bd76e6594ea28fa9c6f7c5242be774818997dbbeffc4da460c723bb";
const target = new URL("../public/models/efficientdet-lite0-int8-v1.tflite", import.meta.url);
const valid = (bytes) => createHash("sha256").update(bytes).digest("hex") === checksum;

const installed = await readFile(target).catch((error) => {
  if (error.code !== "ENOENT") throw error;
});
if (!installed || !valid(installed)) {
  const response = await fetch(url, { signal: AbortSignal.timeout(60000) });
  if (!response.ok) throw new Error(`EfficientDet download failed (HTTP ${response.status})`);
  const data = new Uint8Array(await response.arrayBuffer());
  if (!valid(data)) throw new Error("Unexpected EfficientDet checksum");
  await mkdir(new URL(".", target), { recursive: true });
  const temp = new URL(`${target.href}.${process.pid}`);
  await writeFile(temp, data);
  await rename(temp, target);
}
