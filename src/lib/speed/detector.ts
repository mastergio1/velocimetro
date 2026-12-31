import type { Vehicle } from "./section";
import { ObjectDetector } from "@mediapipe/tasks-vision";
import workerLoader from "@mediapipe/tasks-vision/vision_wasm_module_internal.js?url";
import workerBinary from "@mediapipe/tasks-vision/vision_wasm_module_internal.wasm?url";

import pageLoader from "@mediapipe/tasks-vision/vision_wasm_internal.js?url";
import pageBinary from "@mediapipe/tasks-vision/vision_wasm_internal.wasm?url";

// MediaPipe injects a classic script in the page and imports an ES module
// inside the worker. Each loader has its own matched WebAssembly binary.
const inWorker = typeof document === "undefined";
const wasmLoaderPath = inWorker ? workerLoader : pageLoader;
const wasmBinaryPath = inWorker ? workerBinary : pageBinary;
const classes = ["car", "truck", "bus"];

// Some preview servers send .wasm as octet-stream. Use a correctly typed
// local URL to avoid a second download after a failed streaming compilation.
async function loadDetector() {
  const [runtime, model] = await Promise.all([
    fetch(wasmBinaryPath),
    fetch("/models/efficientdet-lite0-int8-v1.tflite"),
  ]);
  if (!runtime.ok || !model.ok) throw new Error("Detector assets unavailable");
  const [wasm, weights] = await Promise.all([runtime.blob(), model.arrayBuffer()]);
  const url = URL.createObjectURL(wasm.slice(0, wasm.size, "application/wasm"));
  try {
    return await ObjectDetector.createFromOptions(
      { wasmLoaderPath, wasmBinaryPath: url },
      {
        baseOptions: { modelAssetBuffer: new Uint8Array(weights), delegate: "CPU" },
        runningMode: "VIDEO",
        scoreThreshold: 0.38,
        categoryAllowlist: classes,
        maxResults: 12,
      },
    );
  } finally {
    URL.revokeObjectURL(url);
  }
}

/** Share the same weights and filtering on the worker and the WebKit fallback. */
export async function createVehicleDetector() {
  const detector = await loadDetector();
  let clock = -1;
  return {
    close: () => detector.close(),
    detect(frame: ImageBitmap | HTMLCanvasElement, time: number): Vehicle[] {
      const { width, height } = frame;
      // Use a monotonic inference clock even when a file restarts. The speed
      // estimator always receives the original media time.
      clock = Math.max(clock + 1, Math.round(time));
      const { detections } = detector.detectForVideo(frame, clock);
      return detections.flatMap(({ categories, boundingBox: b }) => {
        const kind = categories[0]?.categoryName;
        if (!b || (kind !== "car" && kind !== "truck" && kind !== "bus")) return [];
        return [
          {
            kind,
            score: categories[0].score,
            x: b.originX / width,
            y: b.originY / height,
            w: b.width / width,
            h: b.height / height,
          },
        ];
      });
    },
  };
}
