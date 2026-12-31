import { createVehicleDetector } from "./detector";

async function start() {
  // WebKit can expose OffscreenCanvas but only support WebGL in the page.
  // MediaPipe uses a GL texture for input even with the CPU delegate.
  const gl =
    typeof OffscreenCanvas !== "undefined" && new OffscreenCanvas(2, 2).getContext("webgl2");
  if (!gl) {
    self.postMessage({ type: "main" });
    return;
  }
  gl.getExtension("WEBGL_lose_context")?.loseContext();
  const detector = await createVehicleDetector();
  self.onmessage = ({ data }: MessageEvent<{ frame: ImageBitmap; time: number }>) => {
    const { frame, time } = data;
    try {
      self.postMessage({ type: "frame", vehicles: detector.detect(frame, time), time });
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
