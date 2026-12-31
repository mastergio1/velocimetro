import { AutoMeter, type AutoFrame } from "./automatic";
import { rgbaToGray } from "./motion";
import { SectionMeter, type Passage, type Section, type Target, type Vehicle } from "./section";
import { GRID_H, GRID_W, sceneMoved } from "./stability";

type Events = {
  ready: () => void;
  frame: (targets: Target[], passes: Passage[]) => void;
  automatic: (frame: AutoFrame, time: number) => void;
  moved: () => void;
  error: () => void;
};
type Result =
  { type: "ready" | "error" | "main" } | { type: "frame"; vehicles: Vehicle[]; time: number };
type Detector = Awaited<ReturnType<typeof import("./detector").createVehicleDetector>>;

export function observe(video: HTMLVideoElement, events: Events) {
  const canvas = document.createElement("canvas");
  const ctx = canvas.getContext("2d");
  const small = document.createElement("canvas");
  small.width = GRID_W;
  small.height = GRID_H;
  const gray = small.getContext("2d", { willReadFrequently: true });
  if (!ctx || !gray) throw new Error("Canvas unavailable");
  gray.imageSmoothingQuality = "high";
  let worker: Worker | null = null;
  let detector: Detector | null = null;
  let loadingMain = false;
  const useVideoTime = typeof video.requestVideoFrameCallback === "function";
  let closed = false;
  let busy = false;
  let handle = 0;
  let decoded = -1;
  let lastTime = -Infinity;
  let meter: AutoMeter | SectionMeter | null = null;
  let reference: Uint8Array | null = null;
  let pending: AutoMeter | SectionMeter | null = null;
  let background: Uint8Array | null = null;

  function close() {
    if (closed) return;
    closed = true;
    clearTimeout(timeout);
    if (useVideoTime) video.cancelVideoFrameCallback(handle);
    else cancelAnimationFrame(handle);
    worker?.terminate();
    detector?.close();
  }

  function fail() {
    if (closed) return;
    close();
    events.error();
  }

  const timeout = window.setTimeout(fail, 75000);
  async function inPage() {
    if (closed || loadingMain) return;
    loadingMain = true;
    worker?.terminate();
    worker = null;
    try {
      const { createVehicleDetector } = await import("./detector");
      if (closed) return;
      const instance = await createVehicleDetector();
      if (closed) return instance.close();
      detector = instance;
      receive({ type: "ready" });
    } catch (error) {
      console.error(error);
      fail();
    }
  }

  function receive(data: Result) {
    if (closed) return;
    if (data.type === "main") return void inPage();
    if (data.type === "error") return fail();
    if (data.type === "ready") {
      clearTimeout(timeout);
      events.ready();
      schedule();
    } else if (data.type === "frame") {
      busy = false;
      if (pending !== meter) return;
      if (meter && reference && background) {
        if (sceneMoved(reference, background, data.vehicles)) {
          // Auto needs a stationary view for one short track only. Discard
          // old measurements and automatically acquire the new field of view.
          if (meter instanceof AutoMeter) {
            reference = background;
            meter = new AutoMeter(video.videoWidth, video.videoHeight);
          } else {
            meter = null;
          }
          events.moved();
          return;
        }
        if (meter instanceof AutoMeter) {
          events.automatic(meter.push(data.vehicles, data.time), data.time);
          return;
        }
        const { targets, passages } = meter.push(data.vehicles, data.time);
        events.frame(targets, passages);
      } else {
        events.frame(
          data.vehicles.map((b) => ({ ...b, id: 0, measuring: false })),
          [],
        );
      }
    }
  }

  try {
    worker = new Worker(new URL("./vehicle.worker.ts", import.meta.url), { type: "module" });
    worker.onerror = () => {
      if (busy) fail();
      else void inPage();
    };
    worker.onmessageerror = fail;
    worker.onmessage = ({ data }: MessageEvent<Result>) => receive(data);
  } catch {
    void inPage();
  }

  function snapshot() {
    gray!.drawImage(video, 0, 0, GRID_W, GRID_H);
    const pixels = new Uint8Array(GRID_W * GRID_H);
    rgbaToGray(gray!.getImageData(0, 0, GRID_W, GRID_H).data, pixels);
    return pixels;
  }

  function schedule() {
    handle = useVideoTime
      ? video.requestVideoFrameCallback((_, info) => tick(info.mediaTime * 1000))
      : requestAnimationFrame(() => tick(video.currentTime * 1000));
  }

  function tick(time: number) {
    if (closed) return;
    schedule();
    // At most one frame in flight. A slow phone drops frames instead of
    // accumulating latency. Never substitute render time for capture time.
    if (busy || video.readyState < 2 || video.paused || time <= lastTime || !video.videoWidth)
      return;
    if (!useVideoTime) {
      const total = video.getVideoPlaybackQuality?.().totalVideoFrames;
      if (total && total === decoded) return;
      decoded = total ?? -1;
    }
    lastTime = time;
    pending = meter;
    busy = true;
    try {
      const scale = Math.min(1, 640 / Math.max(video.videoWidth, video.videoHeight));
      const w = Math.round(video.videoWidth * scale);
      const h = Math.round(video.videoHeight * scale);
      if (canvas.width !== w) canvas.width = w;
      if (canvas.height !== h) canvas.height = h;
      ctx!.drawImage(video, 0, 0, w, h);
      background = meter ? snapshot() : null;
      if (detector) {
        receive({ type: "frame", vehicles: detector.detect(canvas, time), time });
        return;
      }
      createImageBitmap(canvas)
        .then((frame) => {
          if (closed || !worker) return frame.close();
          worker.postMessage({ frame, time }, [frame]);
        })
        .catch(fail);
    } catch {
      fail();
    }
  }

  return {
    close,
    configure(mode: Section | "auto" | null) {
      meter =
        mode === "auto"
          ? new AutoMeter(video.videoWidth, video.videoHeight)
          : mode
            ? new SectionMeter(mode)
            : null;
      reference = mode ? snapshot() : null;
      lastTime = -Infinity;
    },
  };
}
