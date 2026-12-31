import type { RefObject } from "react";
import { useEffect, useRef } from "react";
import { attachStream, cameraErrorMessage, coverCrop, openCamera } from "./camera";
import { fleetById } from "./catalog";
import { requestMotionPermission } from "./gps";
import { BoxKalman } from "./kalman";
import { boxIou, findMovingRegions, grabPatch, isTargetLike, isVehicleLike, pickLock, pickTarget, roadScore, rgbaToGray, trackPatch } from "./motion";
import { assumedSpanM, lookupWheelbase } from "./wheelbase";
import { FlowTracker, flowSpeedMps } from "./optical-flow";
import {
  drawRoad,
  seedCars,
  tickCars,
  tickRoad,
  type RoadState,
  type SimCar,
} from "./road-sim";
import { redactPlatesFromImageData } from "./plates";
import { useVelox } from "./store";
import { HFOV, RangeTracker } from "./tracker";
import { HISTORY_LEN, type BBox, type LockedTarget, type ShotResult } from "./types";
import { summarizePass } from "./format";

const ANALYSIS_W = 320;
const ANALYSIS_H = 180;

let pendingAim: { nx: number; ny: number; at: number } | null = null;

/** Tap on the live view (normalized 0–1) to pin the lock on a car. */
export function aimAt(nx: number, ny: number) {
  pendingAim = {
    nx: Math.min(1, Math.max(0, nx)),
    ny: Math.min(1, Math.max(0, ny)),
    at: performance.now(),
  };
}

export async function playDemo(video: HTMLVideoElement | null) {
  if (!video) return;
  const leftover = video.srcObject;
  if (leftover instanceof MediaStream) {
    for (const t of leftover.getTracks()) t.stop();
    video.srcObject = null;
  }
  video.removeAttribute("src");
  video.load();
  useVelox.setState({ cameraReady: false });
}

export type EngineRefs = {
  videoRef: RefObject<HTMLVideoElement | null>;
  simRef: RefObject<HTMLCanvasElement | null>;
  overlayRef: RefObject<HTMLCanvasElement | null>;
  analysisRef: RefObject<HTMLCanvasElement | null>;
};

function resizeCanvas(canvas: HTMLCanvasElement, cssW: number, cssH: number, dpr: number) {
  const w = Math.max(1, Math.round(cssW * dpr));
  const h = Math.max(1, Math.round(cssH * dpr));
  if (canvas.width !== w) canvas.width = w;
  if (canvas.height !== h) canvas.height = h;
  canvas.style.width = `${cssW}px`;
  canvas.style.height = `${cssH}px`;
  return { w, h };
}

function guideRect(w: number, h: number): BBox {
  return { x: w * 0.08, y: h * 0.32, w: w * 0.84, h: h * 0.26 };
}

function drawGuide(ctx: CanvasRenderingContext2D, w: number, h: number) {
  const r = guideRect(w, h);
  ctx.save();
  ctx.setLineDash([7, 6]);
  ctx.strokeStyle = "rgba(197, 212, 222, 0.38)";
  ctx.lineWidth = 1.4;
  ctx.strokeRect(r.x, r.y, r.w, r.h);
  ctx.restore();
}

function drawReticle(
  ctx: CanvasRenderingContext2D,
  w: number,
  h: number,
  locked: boolean,
  at?: { x: number; y: number },
) {
  const cx = at?.x ?? w / 2;
  const cy = at?.y ?? h * 0.44;
  const r = Math.min(w, h) * 0.09;
  ctx.strokeStyle = locked ? "rgba(197, 212, 222, 0.9)" : "rgba(197, 212, 222, 0.45)";
  ctx.lineWidth = Math.max(1.5, h * 0.002);
  ctx.beginPath();
  ctx.arc(cx, cy, r, 0, Math.PI * 2);
  ctx.stroke();
  ctx.beginPath();
  ctx.moveTo(cx - r * 1.35, cy);
  ctx.lineTo(cx - r * 0.55, cy);
  ctx.moveTo(cx + r * 0.55, cy);
  ctx.lineTo(cx + r * 1.35, cy);
  ctx.moveTo(cx, cy - r * 1.35);
  ctx.lineTo(cx, cy - r * 0.55);
  ctx.moveTo(cx, cy + r * 0.55);
  ctx.lineTo(cx, cy + r * 1.35);
  ctx.stroke();
}

function drawBracket(ctx: CanvasRenderingContext2D, b: BBox, color: string) {
  const l = Math.max(6, Math.min(b.w, b.h) * 0.22);
  ctx.strokeStyle = color;
  ctx.lineWidth = 2;
  ctx.beginPath();
  ctx.moveTo(b.x, b.y + l);
  ctx.lineTo(b.x, b.y);
  ctx.lineTo(b.x + l, b.y);
  ctx.moveTo(b.x + b.w - l, b.y);
  ctx.lineTo(b.x + b.w, b.y);
  ctx.lineTo(b.x + b.w, b.y + l);
  ctx.moveTo(b.x + b.w, b.y + b.h - l);
  ctx.lineTo(b.x + b.w, b.y + b.h);
  ctx.lineTo(b.x + b.w - l, b.y + b.h);
  ctx.moveTo(b.x + l, b.y + b.h);
  ctx.lineTo(b.x, b.y + b.h);
  ctx.lineTo(b.x, b.y + b.h - l);
  ctx.stroke();
}

function drawLockCaption(ctx: CanvasRenderingContext2D, b: BBox, title: string, h: number) {
  const size = Math.max(12, Math.min(20, h * 0.018));
  ctx.font = `600 ${size}px "Barlow Condensed", sans-serif`;
  ctx.textBaseline = "top";
  const padX = 7;
  const padY = 4;
  const tw = ctx.measureText(title).width;
  const boxW = tw + padX * 2;
  const boxH = size + padY * 2;
  const x = Math.max(4, Math.min(b.x, ctx.canvas.width - boxW - 4));
  const y = Math.max(4, b.y - boxH - 4);
  ctx.fillStyle = "rgba(8, 9, 11, 0.82)";
  ctx.fillRect(x, y, boxW, boxH);
  ctx.fillStyle = "rgba(236, 239, 242, 0.95)";
  ctx.fillText(title, x + padX, y + padY);
}

export function useVeloxEngine(refs: EngineRefs) {
  const refsRef = useRef(refs);
  refsRef.current = refs;

  const cameraOn = useVelox((s) => s.cameraOn);

  useEffect(() => {
    useVelox.getState().hydrate();
  }, []);

  useEffect(() => {
    if (cameraOn) return;
    const video = refsRef.current.videoRef.current;
    void playDemo(video);
  }, [cameraOn]);

  useEffect(() => {
    const range = new RangeTracker();
    const flow = new FlowTracker(ANALYSIS_W, ANALYSIS_H);
    const kf = new BoxKalman();
    let road: RoadState = { t: 0, distance: 0, speedMps: 0, heading: 18 };
    let cars: SimCar[] = seedCars();
    let prevGray: Uint8Array | null = null;
    let lastLockId: string | null = null;
    let lastBox: BBox | null = null;
    let lastDist = 0;
    let held: LockedTarget | null = null;
    let holdUntil = 0;
    let displayMps = 0;
    let raf = 0;
    let last = performance.now();
    let lastHistory = 0;
    let tmpl: Uint8Array | null = null;
    let tmplW = 0;
    let tmplH = 0;
    let tmplBox: BBox | null = null;
    let tmplAge = 0;
    let tmplMiss = 0;
    let stillFrames = 0;
    let prevTcx = 0;
    let prevTcy = 0;
    let passSamples: number[] = [];
    let shot: ShotResult | null = null;
    let quietUntil = 0;
    let lastMode = useVelox.getState().settings.gunMode;

    const analysis = refsRef.current.analysisRef.current;
    if (analysis) {
      analysis.width = ANALYSIS_W;
      analysis.height = ANALYSIS_H;
    }

    const tick = (now: number) => {
      const dt = Math.min(0.05, Math.max(0.008, (now - last) / 1000));
      last = now;
      const store = useVelox.getState();
      const { settings } = store;
      if (lastMode !== settings.gunMode) {
        lastMode = settings.gunMode;
        tmpl = null;
        tmplBox = null;
        tmplMiss = 0;
        passSamples = [];
        shot = null;
        quietUntil = 0;
        range.reset();
        kf.reset();
        held = null;
      }
      const disparo = settings.gunMode === "disparo";
      const { videoRef, simRef, overlayRef, analysisRef } = refsRef.current;
      const video = videoRef.current;
      const sim = simRef.current;
      const overlay = overlayRef.current;
      const aCanvas = analysisRef.current;
      const aCtx = aCanvas?.getContext("2d", { willReadFrequently: true });

      const hasFrames = video != null && video.readyState >= 2 && video.videoWidth > 0;
      const channel: "demo" | "camera" = store.cameraOn ? "camera" : "demo";

      let lock: LockedTarget | null = null;
      const boxes: { id: string; bbox: BBox }[] = [];
      let canvasW = 1;
      let canvasH = 1;

      if (sim) {
        const parent = sim.parentElement;
        const cssW = parent?.clientWidth || window.innerWidth;
        const cssH = parent?.clientHeight || window.innerHeight;
        const dpr = Math.min(window.devicePixelRatio || 1, 2);
        const { w, h } = resizeCanvas(sim, cssW, cssH, dpr);
        canvasW = w;
        canvasH = h;
        const sCtx = sim.getContext("2d");
        if (sCtx) {
          if (hasFrames) {
            sCtx.clearRect(0, 0, w, h);
          } else {
            road = tickRoad(road, dt, true);
            cars = tickCars(cars, dt);
            const hits = drawRoad(sCtx, w, h, road, true, cars);
            for (const t of hits) {
              boxes.push({ id: t.id, bbox: t.bbox });
            }
            const center = { x: w / 2, y: h * 0.6 };
            const ranked = [...hits].sort((a, b) => a.distanceM - b.distanceM);
            let best = ranked.find((t) => {
              const cx = t.bbox.x + t.bbox.w / 2;
              const cy = t.bbox.y + t.bbox.h / 2;
              return Math.abs(cx - center.x) < w * 0.4 && Math.abs(cy - center.y) < h * 0.38;
            });
            if (!best) best = ranked[0];
            if (lastLockId) {
              const sticky = hits.find((t) => t.id === lastLockId);
              const jumped = sticky != null && sticky.distanceM > lastDist + 14;
              if (sticky && !jumped && sticky.bbox.h > 8) best = sticky;
            }
            if (best) {
              lock = {
                id: best.id,
                bbox: best.bbox,
                speedMps: best.speedMps,
                distanceM: best.distanceM,
                confidence: 0.92,
                fleetId: best.fleetId,
              };
            }
          }
        }
        if (overlay) resizeCanvas(overlay, cssW, cssH, dpr);
      }

      if (hasFrames && aCtx && aCanvas && video) {
        const view = coverCrop(video.videoWidth, video.videoHeight, canvasW, canvasH);
        aCtx.drawImage(video, view.x, view.y, view.w, view.h, 0, 0, ANALYSIS_W, ANALYSIS_H);
        const img = aCtx.getImageData(0, 0, ANALYSIS_W, ANALYSIS_H);
        const gray = new Uint8Array(ANALYSIS_W * ANALYSIS_H);
        rgbaToGray(img.data, gray);
        if (prevGray) {
          const found = findMovingRegions(
            prevGray,
            gray,
            ANALYSIS_W,
            ANALYSIS_H,
            disparo ? "object" : "vehicle",
          );
          const fr = flow.push(img, dt);
          const sx = canvasW / ANALYSIS_W;
          const sy = canvasH / ANALYSIS_H;
          const mapped = found.map((b, i) => ({
            id: `m${i}`,
            bbox: { x: b.x * sx, y: b.y * sy, w: b.w * sx, h: b.h * sy },
            score: b.score,
            raw: b,
          }));
          for (const m of mapped) boxes.push({ id: m.id, bbox: m.bbox });
          const sized = found.filter(
            (b) => b.w < ANALYSIS_W * 0.74 && b.h < ANALYSIS_H * (disparo ? 0.55 : 0.5),
          );
          const freshTap = pendingAim != null && now - pendingAim.at < 220;
          if (freshTap) {
            shot = null;
            quietUntil = 0;
          }
          let chosen: (typeof found)[number] | null = null;
          if (freshTap && pendingAim) {
            tmpl = null;
            tmplBox = null;
            tmplMiss = 0;
            stillFrames = 0;
            const ax = pendingAim.nx * ANALYSIS_W;
            const ay = pendingAim.ny * ANALYSIS_H;
            const near = sized
              .map((b) => {
                const dx = b.x + b.w / 2 - ax;
                const dy = b.y + b.h / 2 - ay;
                return { b, d: dx * dx + dy * dy };
              })
              .sort((a, c) => a.d - c.d);
            const hit = near[0] && near[0].d < (ANALYSIS_W * 0.22) ** 2 ? near[0].b : null;
            chosen =
              hit ?? {
                x: Math.max(0, ax - ANALYSIS_W * (disparo ? 0.07 : 0.1)),
                y: Math.max(0, ay - ANALYSIS_H * (disparo ? 0.11 : 0.05)),
                w: ANALYSIS_W * (disparo ? 0.14 : 0.2),
                h: ANALYSIS_H * (disparo ? 0.22 : 0.1),
                score: 1e6,
              };
          } else if (tmpl && tmplBox) {
            const moved = trackPatch(gray, tmpl, tmplW, tmplH, ANALYSIS_W, ANALYSIS_H, tmplBox);
            const alt = disparo
              ? pickTarget(sized, ANALYSIS_W, ANALYSIS_H, moved)
              : pickLock(sized, ANALYSIS_W, ANALYSIS_H, null, moved, null);
            if (moved) {
              const tcx = moved.x + moved.w / 2;
              const tcy = moved.y + moved.h / 2;
              if (Math.hypot(tcx - prevTcx, tcy - prevTcy) < 1.5) stillFrames++;
              else stillFrames = 0;
              prevTcx = tcx;
              prevTcy = tcy;
              const canvasMoved = {
                x: moved.x * sx,
                y: moved.y * sy,
                w: moved.w * sx,
                h: moved.h * sy,
              };
              const like = disparo
                ? isTargetLike(canvasMoved, canvasW, canvasH)
                : isVehicleLike(canvasMoved, canvasW, canvasH);
              const altCanvas = alt
                ? { x: alt.x * sx, y: alt.y * sy, w: alt.w * sx, h: alt.h * sy }
                : null;
              const altLike =
                altCanvas != null &&
                (disparo
                  ? isTargetLike(altCanvas, canvasW, canvasH)
                  : isVehicleLike(altCanvas, canvasW, canvasH));
              const altCar = altCanvas != null && isVehicleLike(altCanvas, canvasW, canvasH);
              const movedCar = isVehicleLike(canvasMoved, canvasW, canvasH);
              const altBigger = alt != null && alt.w * alt.h > moved.w * moved.h * 1.7;
              const altRoad = alt != null && roadScore(alt, ANALYSIS_H) >= 0.4;
              const steal =
                alt != null &&
                altLike &&
                altRoad &&
                boxIou(moved, alt) < 0.15 &&
                (!like || stillFrames > 6 || altBigger || (altCar && !movedCar));
              if (steal && alt) {
                tmpl = null;
                tmplBox = null;
                tmplMiss = 0;
                stillFrames = 0;
                passSamples = [];
                range.reset();
                kf.reset();
                chosen = alt;
              } else if (!like) {
                tmplMiss++;
                if (tmplMiss > 5) {
                  tmpl = null;
                  tmplBox = null;
                  chosen = null;
                } else {
                  chosen = { ...moved, score: 400 };
                  tmplBox = chosen;
                }
              } else {
                tmplMiss = 0;
                const overlap = sized.find((b) => boxIou(b, moved) > 0.12);
                chosen = overlap
                  ? {
                      x: moved.x * 0.7 + overlap.x * 0.3,
                      y: moved.y * 0.7 + overlap.y * 0.3,
                      w: moved.w * 0.75 + overlap.w * 0.25,
                      h: moved.h * 0.75 + overlap.h * 0.25,
                      score: 800,
                    }
                  : { ...moved, score: 800 };
                tmplBox = chosen;
              }
            } else {
              tmplMiss++;
              if (tmplMiss > 14) {
                tmpl = null;
                tmplBox = null;
              }
            }
          } else if (disparo && now < quietUntil) {
            chosen = null;
          } else {
            chosen = disparo
              ? pickTarget(
                  sized,
                  ANALYSIS_W,
                  ANALYSIS_H,
                  lastBox
                    ? {
                        x: lastBox.x / sx,
                        y: lastBox.y / sy,
                        w: lastBox.w / sx,
                        h: lastBox.h / sy,
                      }
                    : null,
                  pendingAim
                    ? { x: pendingAim.nx * ANALYSIS_W, y: pendingAim.ny * ANALYSIS_H }
                    : null,
                )
              : pickLock(sized, ANALYSIS_W, ANALYSIS_H, lastLockId, lastBox
              ? {
                  x: lastBox.x / sx,
                  y: lastBox.y / sy,
                  w: lastBox.w / sx,
                  h: lastBox.h / sy,
                }
              : null, null);
          }
          const bbox = chosen
            ? {
                x: chosen.x * sx,
                y: chosen.y * sy,
                w: chosen.w * sx,
                h: chosen.h * sy,
              }
            : null;
          const f = canvasW / 2 / Math.tan(HFOV / 2);
          const aspect0 = bbox ? bbox.w / Math.max(1, bbox.h) : 1;
          const spanM =
            disparo && aspect0 < 1.2 ? 0.55 : settings.assumedWidthM;
          const distGuess = bbox
            ? (spanM * f) / Math.max(8, bbox.w)
            : 0;
          const vehicle =
            bbox &&
            (freshTap ||
              tmpl != null ||
              (disparo
                ? isTargetLike(bbox, canvasW, canvasH)
                : isVehicleLike(bbox, canvasW, canvasH, distGuess)))
              ? bbox
              : null;

          if (vehicle && chosen) {
            kf.predict(dt);
            kf.update(vehicle, dt);
            const filtered = kf.box();
            const ident = store.identification;
            const wb =
              ident?.wheelbaseM ??
              (ident ? lookupWheelbase(ident.make, ident.model, ident.klass) : null);
            const span =
              disparo && filtered.w / Math.max(1, filtered.h) < 1.2
                ? 0.55
                : assumedSpanM(filtered, settings.assumedWidthM, wb);
            const jumped =
              lastBox != null &&
              Math.hypot(
                filtered.x + filtered.w / 2 - (lastBox.x + lastBox.w / 2),
                filtered.y + filtered.h / 2 - (lastBox.y + lastBox.h / 2),
              ) >
                canvasW * 0.22;
            if (jumped) {
              range.reset();
              passSamples = [];
            }
            const flowV = flowSpeedMps(
              fr.vectors,
              chosen,
              ANALYSIS_W,
              Math.max(distGuess, 4),
              dt,
              HFOV,
            );
            if (!jumped) {
              range.push(
                filtered,
                canvasW,
                span,
                settings.sensitivity,
                now,
                flowV.speedMps,
                flowV.confidence,
              );
            }
            if (!tmpl) {
              const p = grabPatch(gray, ANALYSIS_W, ANALYSIS_H, chosen);
              tmpl = p.data;
              tmplW = p.tw;
              tmplH = p.th;
              tmplBox = p.box;
              tmplAge = 0;
            } else {
              tmplAge++;
              if (tmplAge % 10 === 0) {
                const p = grabPatch(gray, ANALYSIS_W, ANALYSIS_H, chosen);
                tmpl = p.data;
                tmplW = p.tw;
                tmplH = p.th;
              }
            }
            lock = {
              id: "live",
              bbox: filtered,
              speedMps: range.speedMps,
              distanceM: range.distanceM,
              confidence: range.confidence,
              fleetId: null,
            };
            held = lock;
            holdUntil = now + 420;
          } else if (kf.inited && kf.misses < 18) {
            kf.predict(dt);
            lock = {
              id: "live",
              bbox: kf.coast(),
              speedMps: range.speedMps * 0.85,
              distanceM: range.distanceM,
              confidence: range.confidence * 0.5,
              fleetId: null,
            };
          } else {
            range.reset();
            kf.reset();
            held = null;
          }
        }
        prevGray = gray;
      } else {
        prevGray = null;
        held = null;
        flow.reset();
        kf.reset();
        range.reset();
        tmpl = null;
        tmplBox = null;
        tmplMiss = 0;
      }

      lastLockId = lock?.id ?? null;
      const lost = lastBox != null && !lock;
      lastBox = lock?.bbox ?? null;
      lastDist = lock?.distanceM ?? lastDist;

      if (lock && range.speedMps > 0.35) {
        const prevS = passSamples[passSamples.length - 1] ?? range.speedMps;
        if (range.speedMps < prevS * 2.4 + 6) {
          passSamples.push(range.speedMps);
          if (passSamples.length > 48) passSamples.shift();
        }
        shot = null;
      } else if (lost) {
        const sum = summarizePass(passSamples);
        passSamples = [];
        if (sum) {
          shot = { ...sum, until: now + 2000 };
          if (disparo) quietUntil = now + 2000;
        }
      }
      if (shot && now >= shot.until) shot = null;

      const showingShot = !lock && shot != null;
      if (showingShot && shot) {
        displayMps = shot.peakMps;
      } else {
        let target = lock?.speedMps ?? 0;
        if (displayMps > 1 && target > displayMps * 2.8 + 8) target = displayMps;
        displayMps = displayMps * 0.55 + target * 0.45;
        if (!lock) displayMps *= 0.9;
        if (displayMps < 0.2) displayMps = 0;
      }

      let history = store.history;
      if (now - lastHistory > 140) {
        history = history.length >= HISTORY_LEN ? history.slice(1) : history.slice();
        history.push(displayMps);
        lastHistory = now;
      }

      if (overlay) {
        const oCtx = overlay.getContext("2d");
        if (oCtx) {
          oCtx.clearRect(0, 0, overlay.width, overlay.height);
          if (settings.showGuide) drawGuide(oCtx, overlay.width, overlay.height);
          if (settings.showBoxes) {
            for (const b of boxes) {
              oCtx.strokeStyle = "rgba(197, 212, 222, 0.28)";
              oCtx.lineWidth = 1;
              oCtx.strokeRect(b.bbox.x, b.bbox.y, b.bbox.w, b.bbox.h);
            }
          }
          if (lock) {
            drawBracket(oCtx, lock.bbox, "rgba(197, 212, 222, 0.95)");
            const ident = store.identification;
            const spec = lock.fleetId ? fleetById(lock.fleetId) : undefined;
            if (!ident && spec) {
              drawLockCaption(oCtx, lock.bbox, `${spec.make} ${spec.model}`, overlay.height);
            }
          }
          const aim = lock
            ? { x: lock.bbox.x + lock.bbox.w / 2, y: lock.bbox.y + lock.bbox.h / 2 }
            : undefined;
          drawReticle(oCtx, overlay.width, overlay.height, !!lock, aim);
        }
      }

      useVelox.setState({
        speedMps: displayMps,
        instantMps: lock?.speedMps ?? (shot && !lock ? shot.peakMps : 0),
        history,
        activeChannel: channel,
        lock,
        boxes,
        shot,
      });

      raf = requestAnimationFrame(tick);
    };

    raf = requestAnimationFrame(tick);
    const video = refsRef.current.videoRef.current;
    return () => {
      cancelAnimationFrame(raf);
      pendingAim = null;
      void playDemo(video);
      useVelox.setState({ cameraOn: false, lock: null, shot: null, activeChannel: "demo" });
    };
  }, []);
}

export async function enableCamera(video: HTMLVideoElement | null) {
  useVelox.setState({
    cameraError: null,
    identification: null,
    identifiedLockId: null,
    identifyError: null,
    identifyStatus: "idle",
  });
  if (!video) {
    useVelox.setState({
      cameraOn: false,
      cameraReady: false,
      cameraError: "No hay visor. Recarga y pulsa Cámara otra vez.",
    });
    return;
  }
  try {
    const facing = useVelox.getState().settings.cameraFacing;
    const highFps = useVelox.getState().settings.highFps;
    const stream = await openCamera(facing, highFps);
    if (!video.isConnected) {
      for (const track of stream.getTracks()) track.stop();
      return;
    }
    video.removeAttribute("src");
    video.load();
    attachStream(video, stream);
    await video.play();
    if (!video.isConnected) return;
    useVelox.setState({ cameraOn: true, cameraReady: true, cameraError: null });
    void requestMotionPermission();
  } catch (err) {
    const leftover = video.srcObject;
    if (leftover instanceof MediaStream) {
      for (const t of leftover.getTracks()) t.stop();
      video.srcObject = null;
    }
    useVelox.setState({
      cameraOn: false,
      cameraReady: false,
      cameraError: cameraErrorMessage(err),
    });
  }
}

export function disableCamera() {
  useVelox.setState({ cameraOn: false, cameraError: null });
}

export function captureLockJpeg(
  source: HTMLVideoElement | HTMLCanvasElement,
  bbox: BBox,
  frameW: number,
  frameH: number,
): string | null {
  const srcW = "videoWidth" in source ? source.videoWidth || frameW : source.width;
  const srcH = "videoHeight" in source ? source.videoHeight || frameH : source.height;
  if (!srcW || !srcH || !frameW || !frameH) return null;
  const view = coverCrop(srcW, srcH, frameW, frameH);
  const nx = bbox.x / frameW;
  const ny = bbox.y / frameH;
  const nw = bbox.w / frameW;
  const nh = bbox.h / frameH;
  const pad = 0.08;
  const sx = view.x + Math.max(0, nx - pad) * view.w;
  const sy = view.y + Math.max(0, ny - pad) * view.h;
  const sw = view.x + Math.min(1, nx + nw + pad) * view.w - sx;
  const sh = view.y + Math.min(1, ny + nh + pad) * view.h - sy;
  if (sw < 1 || sh < 1) return null;
  const out = document.createElement("canvas");
  out.width = 320;
  out.height = Math.min(1024, Math.max(1, Math.round(320 * (sh / sw))));
  const ctx = out.getContext("2d");
  if (!ctx) return null;
  ctx.drawImage(source, sx, sy, sw, sh, 0, 0, out.width, out.height);
  const img = ctx.getImageData(0, 0, out.width, out.height);
  redactPlatesFromImageData(img, ctx);
  return out.toDataURL("image/jpeg", 0.72);
}
