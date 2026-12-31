import { ObjectDetector } from "@mediapipe/tasks-vision";
import wasmLoaderPath from "@mediapipe/tasks-vision/vision_wasm_module_internal.js?url";
import wasmBinaryPath from "@mediapipe/tasks-vision/vision_wasm_module_internal.wasm?url";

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

async function start() {
  const detector = await loadDetector();
  let clock = -1;
  self.onmessage = ({ data }: MessageEvent<{ frame: ImageBitmap; time: number }>) => {
    const { frame, time } = data;
    try {
      const { width, height } = frame;
      // MediaPipe needs a monotonic clock even when replaying a clip.
      clock = Math.max(clock + 1, Math.round(time));
      const { detections } = detector.detectForVideo(frame, clock);
      const vehicles = detections.flatMap(({ categories, boundingBox: b }) => {
        const top = categories[0];
        if (!b || !top || !classes.includes(top.categoryName)) return [];
        return [
          {
            kind: top.categoryName,
            score: top.score,
            x: b.originX / width,
            y: b.originY / height,
            w: b.width / width,
            h: b.height / height,
          },
        ];
      });
      self.postMessage({ type: "frame", vehicles, time });
    } catch (error) {
      console.error(error);
      self.postMessage({ type: "error" });
    } finally {
      frame.close();
    }
  };
  self.postMessage({ type: "ready" });
}

start().catch((error) => {
  console.error(error);
  self.postMessage({ type: "error" });
});
