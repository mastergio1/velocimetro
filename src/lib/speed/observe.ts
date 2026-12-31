import { rgbaToGray } from "./motion";
import { SectionMeter, type Passage, type Section, type Target, type Vehicle } from "./section";
import { GRID_H, GRID_W, sceneMoved } from "./stability";

type Events = {
  ready: () => void;
  frame: (targets: Target[], passes: Passage[]) => void;
  moved: () => void;
  error: () => void;
};
type Result = { type: "ready" | "error" } | { type: "frame"; vehicles: Vehicle[]; time: number };

export function observe(video: HTMLVideoElement, events: Events) {
  const canvas = document.createElement("canvas");
  const ctx = canvas.getContext("2d");
  const small = document.createElement("canvas");
  small.width = GRID_W;
  small.height = GRID_H;
  const gray = small.getContext("2d", { willReadFrequently: true });
  if (!ctx || !gray) throw new Error("Canvas unavailable");
  gray.imageSmoothingQuality = "high";
  const worker = new Worker(new URL("./vehicle.worker.ts", import.meta.url), { type: "module" });
  const useVideoTime = typeof video.requestVideoFrameCallback === "function";
  let closed = false;
  let busy = false;
  let handle = 0;
  let decoded = -1;
  let lastTime = -Infinity;
  let meter: SectionMeter | null = null;
  let reference: Uint8Array | null = null;
  let pending: SectionMeter | null = null;
  let background: Uint8Array | null = null;

  function close() {
    closed = true;
    clearTimeout(timeout);
    if (useVideoTime) video.cancelVideoFrameCallback(handle);
    else cancelAnimationFrame(handle);
    worker.terminate();
  }

  function fail() {
    if (closed) return;
    close();
    events.error();
  }

  const timeout = window.setTimeout(fail, 75000);
  worker.onerror = fail;
  worker.onmessageerror = fail;
  worker.onmessage = ({ data }: MessageEvent<Result>) => {
    if (closed) return;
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
          meter = null;
          events.moved();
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
  };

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
      createImageBitmap(canvas)
        .then((frame) => {
          if (closed) return frame.close();
          worker.postMessage({ frame, time }, [frame]);
        })
        .catch(fail);
    } catch {
      fail();
    }
  }

  return {
    close,
    configure(section: Section | null) {
      meter = section ? new SectionMeter(section) : null;
      reference = section ? snapshot() : null;
      lastTime = -Infinity;
    },
  };
}
