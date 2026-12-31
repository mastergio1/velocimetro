import { useCallback, useEffect, useRef, useState } from "react";
import { Camera, Film, LayoutGrid, Repeat2, RotateCcw, Undo2, X } from "lucide-react";
import { Link } from "@tanstack/react-router";
import { Button } from "@/components/ui/button";
import { attachStream, cameraErrorMessage, openCamera } from "@/lib/speed/camera";
import { formatSpeed, speedUnit } from "@/lib/speed/format";
import { observe } from "@/lib/speed/observe";
import { calibrate, type Passage, type Point, type Target } from "@/lib/speed/section";
import { useVelox } from "@/lib/speed/store";
import type { AutoReading } from "@/lib/speed/automatic";
import { AutoReadout } from "./AutoReadout";
import { ModeSwitch } from "./ModeSwitch";
import { SettingsDrawer } from "./SettingsDrawer";

type Source = "camera" | File;
const vehicleNames = { car: "Auto", truck: "Camión", bus: "Bus" };
const colors = ["#8ce6d7", "#ffcf86"];
const percent = (v: number) => `${v * 100}%`;

/** Shared coordinate space with the entire visible video (including portrait capture). */
function Markings({ points, targets }: { points: Point[]; targets: Target[] }) {
  return (
    <div className="pointer-events-none absolute inset-0" aria-hidden>
      <svg className="absolute inset-0 size-full overflow-visible drop-shadow-md">
        {[0, 2].map((i) => {
          const a = points[i];
          const b = points[i + 1];
          if (!a) return null;
          return (
            <g key={i} stroke={colors[i / 2]} strokeWidth="2.5" fill={colors[i / 2]}>
              {b && (
                <line x1={percent(a.x)} y1={percent(a.y)} x2={percent(b.x)} y2={percent(b.y)} />
              )}
              {[a, b].map(
                (p, j) =>
                  p && (
                    <circle
                      key={j}
                      cx={percent(p.x)}
                      cy={percent(p.y)}
                      r="4"
                      stroke="#08090b"
                      strokeWidth="1.5"
                    />
                  ),
              )}
              <text
                x={percent(a.x)}
                y={percent(a.y)}
                dx="0"
                dy="-9"
                textAnchor="middle"
                fontSize="14"
                fontWeight="bold"
                stroke="#08090b"
                paintOrder="stroke"
              >
                {i ? "B" : "A"}
              </text>
            </g>
          );
        })}
      </svg>
      {targets.map((b, i) => {
        const color = b.measuring ? colors[0] : "#e7eff7";
        return (
          <div
            key={b.id || -i}
            className="absolute rounded-sm border-2"
            style={{
              borderColor: color,
              left: percent(b.x),
              top: percent(b.y),
              width: percent(b.w),
              height: percent(b.h),
            }}
          >
            <span
              className="absolute -left-0.5 bottom-full whitespace-nowrap rounded-t-sm bg-black/80 px-1.5 text-[11px] font-semibold"
              style={{ color }}
            >
              {vehicleNames[b.kind]}
              {b.id ? ` #${b.id}` : ""}
            </span>
            <span
              className="absolute -bottom-1.5 left-1/2 size-2.5 -translate-x-1/2 rounded-full border border-black"
              style={{ backgroundColor: color }}
            />
          </div>
        );
      })}
    </div>
  );
}

export function SectionView() {
  const [source, setSource] = useState<Source | null>(null);
  const fileRef = useRef<HTMLInputElement>(null);
  const auto = useVelox((s) => s.settings.gunMode === "auto");
  const count = useVelox((s) => s.collection.length);
  return (
    <main className="hud-shell relative isolate flex h-dvh flex-col gap-2 overflow-hidden bg-bg text-fg">
      <header className="relative z-10 flex items-center justify-between gap-1">
        <span className="font-condensed text-lg font-bold tracking-[0.2em]">VELOX</span>
        <ModeSwitch />
        {source ? (
          <Button
            variant="hud"
            size="icon"
            aria-label="Cerrar medición"
            onClick={() => setSource(null)}
          >
            <X />
          </Button>
        ) : (
          <Link
            aria-label={`Catálogo, ${count} vehículos`}
            data-testid="catalog-link"
            to="/catalogo"
            className="flex size-10 items-center justify-center rounded-md border border-line bg-bg/75 text-hud"
          >
            <LayoutGrid className="size-4" />
          </Link>
        )}
      </header>
      {source ? (
        <Session auto={auto} source={source} close={() => setSource(null)} />
      ) : (
        <div className="flex min-h-0 flex-1 flex-col justify-end">
          <div
            className="absolute inset-0 -z-10 bg-cover bg-center"
            style={{
              backgroundImage:
                "linear-gradient(#08090b88, #08090b00 35%, #08090b66 56%, #08090b 91%), url(/demo/night.jpg)",
            }}
          />
          <div className="mx-auto w-full max-w-md overflow-y-auto pb-2">
            <p className="hud-kicker text-[#8ce6d7]">
              {auto ? "Detección automática" : "Cámara fija  /  A → B"}
            </p>
            <h1 className="mt-1 font-condensed text-4xl leading-tight font-semibold">
              {auto ? "Apunta y mide" : "Velocidad por tramo"}
            </h1>
            <p className="mt-1 max-w-sm text-sm text-hud">
              {auto
                ? "Apunta hacia la vía y mantén el teléfono quieto, sin zoom. Al pasar un auto, verás su velocidad estimada."
                : "Marca dos líneas en un carril e indica la distancia real entre ellas. VELOX detecta cada vehículo y estima su velocidad media."}
            </p>
            <div className="mt-4 flex gap-2">
              <Button className="flex-1" onClick={() => setSource("camera")}>
                <Camera />
                Activar cámara
              </Button>
              <SettingsDrawer />
            </div>
            <input
              type="file"
              hidden
              accept="video/*"
              ref={fileRef}
              aria-label="Elegir video"
              onChange={(e) => {
                const file = e.target.files?.[0];
                if (file) setSource(file);
              }}
            />
            <Button
              variant="ghost"
              className="mt-2 w-full"
              onClick={() => fileRef.current?.click()}
            >
              <Film />
              Abrir video
            </Button>
            <p className="mt-3 text-center text-xs text-muted">
              Las imágenes se procesan en tu dispositivo.
            </p>
          </div>
        </div>
      )}
    </main>
  );
}

function Session({ source, close, auto }: { source: Source; close: () => void; auto: boolean }) {
  const videoRef = useRef<HTMLVideoElement>(null);
  const observer = useRef<ReturnType<typeof observe> | null>(null);
  const settings = useVelox((s) => s.settings);
  const [loaded, setLoaded] = useState(false);
  const [aspect, setAspect] = useState(0);
  const [points, setPoints] = useState<Point[]>([]);
  const [meters, setMeters] = useState("");
  const [ready, setReady] = useState(false);
  const [running, setRunning] = useState(false);
  const [ended, setEnded] = useState(false);
  const [targets, setTargets] = useState<Target[]>([]);
  const [passes, setPasses] = useState<Passage[]>([]);
  const [reading, setReading] = useState<AutoReading | null>(null);
  const [blocked, setBlocked] = useState(false);
  const [notice, setNotice] = useState("");
  const [error, setError] = useState("");
  const file = source !== "camera";
  const distance = Number(meters.trim().replace(",", "."));
  const section = calibrate(points, distance);
  const last = passes[0];

  const reset = useCallback(
    (message = "") => {
      observer.current?.configure(null);
      const video = videoRef.current;
      if (file && video) {
        video.pause();
        video.currentTime = 0;
      }
      setReading(null);
      setPoints([]);
      setNotice(message);
      setTargets([]);
      setPasses([]);
      setRunning(false);
      setEnded(false);
    },
    [file],
  );

  useEffect(() => {
    const video = videoRef.current!;
    let stream: MediaStream | undefined;
    let url: string | undefined;
    let disposed = false;
    let dimensions = "";

    function stop() {
      disposed = true;
      observer.current?.close();
      observer.current = null;
      stream?.getTracks().forEach((t) => t.stop());
      video.pause();
      video.srcObject = null;
      video.removeAttribute("src");
      video.load();
      if (url) URL.revokeObjectURL(url);
    }

    function fail(message: string) {
      if (disposed) return;
      setError(message);
      stop();
    }

    function size() {
      if (!video.videoWidth || disposed) return;
      if (video.readyState >= 2) setLoaded(true);
      const key = `${video.videoWidth}x${video.videoHeight}`;
      if (dimensions && dimensions !== key) {
        if (auto) {
          setReading(null);
          setTargets([]);
          observer.current?.configure("auto");
        } else reset("Cambió el encuadre. Vuelve a marcar las líneas.");
      }
      dimensions = key;
      setAspect(video.videoWidth / video.videoHeight);
    }

    const unavailable = () =>
      fail(
        "No se pudo iniciar el detector. Comprueba la conexión y prueba con un navegador actualizado.",
      );
    async function open() {
      if (source === "camera") {
        stream = await openCamera(settings.cameraFacing, settings.highFps);
        if (disposed) {
          stream.getTracks().forEach((t) => t.stop());
          return;
        }
        stream
          .getVideoTracks()[0]
          ?.addEventListener("ended", () => fail("Se interrumpió la cámara."));
        attachStream(video, stream);
        await video.play();
      } else {
        url = URL.createObjectURL(source);
        video.src = url;
        video.load();
      }
      if (disposed) return;
      size();
      try {
        observer.current = observe(video, {
          ready: () => setReady(true),
          frame: (boxes, results) => {
            setTargets(boxes);
            if (results.length) setPasses((previous) => [...results, ...previous].slice(0, 5));
          },
          automatic: ({ targets: boxes, reading: update }, time) => {
            setNotice("");
            setTargets(boxes);
            setReading(
              (previous) =>
                update ?? (previous && (file || time - previous.time < 3500) ? previous : null),
            );
          },
          moved: () => {
            if (!auto) return reset("Cambió el fondo. Fija la cámara y vuelve a calibrar.");
            setReading(null);
            setTargets([]);
            setNotice("Mantén el teléfono quieto. La medición se reanudará sola.");
          },
          error: unavailable,
        });
      } catch {
        unavailable();
      }
    }
    const failed = () =>
      fail(
        file
          ? "Este video no se puede reproducir. Prueba con un MP4."
          : "Se interrumpió la cámara.",
      );
    video.addEventListener("error", failed);
    video.addEventListener("resize", size);
    video.addEventListener("loadeddata", size);
    void open().catch((err) => fail(cameraErrorMessage(err)));
    return () => {
      video.removeEventListener("error", failed);
      video.removeEventListener("resize", size);
      video.removeEventListener("loadeddata", size);
      stop();
    };
  }, [source, file, reset, settings.cameraFacing, settings.highFps, auto]);

  const startAuto = useCallback(async () => {
    const video = videoRef.current;
    if (!video || !observer.current || !video.videoWidth || video.readyState < 2) return;
    setNotice("");
    setReading(null);
    setTargets([]);
    setEnded(false);
    setBlocked(false);
    setRunning(true);
    try {
      if (file) {
        if (video.ended) {
          await new Promise<void>((resolve) => {
            video.addEventListener("seeked", () => resolve(), { once: true });
            video.currentTime = 0;
          });
          if (video !== videoRef.current || !observer.current) return;
        }
        video.playbackRate = 0.25;
      }
      observer.current.configure("auto");
      await video.play();
    } catch {
      if (!observer.current) return;
      if (file) setBlocked(true);
      setNotice(file ? "Pulsa Reproducir para iniciar el video." : "Se interrumpió la cámara.");
    }
  }, [file]);

  useEffect(() => {
    if (auto && ready && loaded && aspect && !running) void startAuto();
  }, [auto, ready, loaded, aspect, running, startAuto]);

  async function start() {
    const video = videoRef.current;
    if (!video || !section || !observer.current || !ready) return;
    setNotice("");
    setPasses([]);
    setTargets([]);
    setEnded(false);
    setRunning(true);
    try {
      if (file) {
        if (video.currentTime > 0) {
          await new Promise<void>((resolve) => {
            video.addEventListener("seeked", () => resolve(), { once: true });
            video.currentTime = 0;
          });
          if (video !== videoRef.current || !observer.current) return;
        }
        video.playbackRate = 0.25;
      }
      observer.current.configure(section);
      await video.play();
    } catch {
      reset("No pude iniciar el análisis. Vuelve a intentarlo.");
    }
  }

  if (error)
    return (
      <div className="m-auto max-w-sm space-y-4 text-center">
        <p role="alert">{error}</p>
        <Button onClick={close}>Volver</Button>
      </div>
    );

  const prompts = [
    "Toca un borde del carril donde empieza el tramo.",
    "Toca el otro borde para completar la línea A.",
    "Toca un borde del carril donde termina el tramo.",
    "Completa la línea B en el borde opuesto.",
  ];
  const detecting = targets.some((t) => t.measuring);
  const invalid = points.length === 4 && !calibrate(points, 10);
  return (
    <div className="section-layout flex min-h-0 flex-1 flex-col gap-3">
      <div className="relative flex min-h-0 flex-1 items-center justify-center rounded-md bg-black [container-type:size]">
        <div
          data-testid="section-frame"
          className="relative touch-manipulation overflow-hidden rounded-sm"
          style={{ width: `min(100cqw, ${100 * (aspect || 1)}cqh)`, aspectRatio: aspect || 1 }}
          onClick={(e) => {
            if (auto || !aspect || running || points.length >= 4) return;
            const r = e.currentTarget.getBoundingClientRect();
            if (r.width && r.height) {
              setNotice("");
              setPoints([
                ...points,
                { x: (e.clientX - r.left) / r.width, y: (e.clientY - r.top) / r.height },
              ]);
            }
          }}
        >
          <video
            ref={videoRef}
            playsInline
            muted
            preload="auto"
            className="size-full object-contain"
            onEnded={() => {
              setEnded(true);
              setTargets([]);
            }}
          />
          <Markings points={points} targets={targets} />
          {auto && !!aspect && !ready && (
            <div className="pointer-events-none absolute inset-0 grid place-items-center bg-black/50 px-4 text-center">
              <div className="rounded-md bg-black/80 px-5 py-4">
                <p className="text-sm font-semibold text-[#8ce6d7]">
                  {file ? "Preparando video" : "Preparando la cámara"}
                </p>
                <p className="mt-1 text-xs text-hud">La medición comenzará automáticamente.</p>
              </div>
            </div>
          )}
        </div>
        {!aspect && (
          <p className="absolute text-sm text-hud">
            {file ? "Abriendo video…" : "Abriendo cámara…"}
          </p>
        )}
      </div>
      <div className="section-controls mx-auto w-full max-w-md shrink-0 space-y-2 overflow-y-auto">
        {auto ? (
          <AutoReadout
            ready={ready}
            file={file}
            ended={ended}
            blocked={blocked}
            notice={notice}
            reading={reading}
            targets={targets}
            units={settings.units}
            replay={startAuto}
          />
        ) : (
          <>
            <div className="flex items-center justify-between gap-2 text-xs text-hud">
              <span className="hud-kicker text-[#8ce6d7]">
                {!ready
                  ? "Cargando detector…"
                  : !running
                    ? "Calibración"
                    : ended
                      ? "Fin del video"
                      : detecting
                        ? "Midiendo"
                        : "En espera"}
              </span>
              <span>
                {running
                  ? `${String(distance).replace(".", ",")} m · ${file ? "Video ×0,25" : "Cámara fija"}`
                  : `${points.length} / 4 puntos`}
              </span>
            </div>
            {notice && (
              <p className="text-sm text-warn" role="status">
                {notice}
              </p>
            )}
            {running ? (
              <>
                <div className="flex items-center gap-4" role="status">
                  <div className="shrink-0">
                    <span
                      className="font-condensed text-6xl leading-none font-semibold tabular-nums"
                      data-testid="section-speed"
                    >
                      {last ? formatSpeed(last.speedMps, settings.units) : "—"}
                    </span>
                    <span className="ml-1.5 text-sm text-hud">{speedUnit(settings.units)}</span>
                  </div>
                  {last ? (
                    <div className="text-sm leading-tight text-hud">
                      <p>Último paso · #{last.id}</p>
                      <p>
                        {last.from === "A" ? "A → B" : "B → A"} ·{" "}
                        {last.seconds.toFixed(2).replace(".", ",")} s
                      </p>
                    </div>
                  ) : (
                    <p className="text-sm text-hud">
                      {ended
                        ? "Sin pasos completos. Revisa las líneas."
                        : "Se necesita el cruce de ambas líneas por el mismo vehículo."}
                    </p>
                  )}
                </div>
                {passes.length > 1 && (
                  <p className="truncate text-xs text-muted">
                    Anteriores ·{" "}
                    {passes
                      .slice(1)
                      .map((p) => `#${p.id}  ${formatSpeed(p.speedMps, settings.units)}`)
                      .join("   ·   ")}{" "}
                    {speedUnit(settings.units)}
                  </p>
                )}
                <div className="flex gap-2">
                  <Button className="flex-1" variant="ghost" onClick={() => reset()}>
                    <RotateCcw />
                    Recalibrar
                  </Button>
                  {file && ended && (
                    <Button className="flex-1" onClick={start}>
                      <Repeat2 />
                      Repetir
                    </Button>
                  )}
                </div>
              </>
            ) : (
              <>
                <p className="text-sm text-fg">
                  {invalid
                    ? "Separa las líneas sin cruzarlas y abarca todo el ancho del carril."
                    : (prompts[points.length] ??
                      "Indica la distancia entre A y B a lo largo del carril.")}
                </p>
                <div className="flex items-center gap-2">
                  <Button
                    variant="ghost"
                    size="icon"
                    className="shrink-0"
                    aria-label="Deshacer punto"
                    disabled={!points.length}
                    onClick={() => setPoints(points.slice(0, -1))}
                  >
                    <Undo2 />
                  </Button>
                  {points.length === 4 ? (
                    <>
                      <label className="flex h-11 min-w-0 flex-1 items-center gap-2 rounded-md border border-line bg-surface px-3">
                        <input
                          inputMode="decimal"
                          aria-label="Distancia en metros"
                          placeholder="2–200"
                          className="min-w-0 flex-1 outline-none"
                          value={meters}
                          onChange={(e) => setMeters(e.target.value)}
                        />
                        <span className="text-sm text-hud">m</span>
                      </label>
                      <Button disabled={!section || !ready} onClick={start}>
                        Medir
                      </Button>
                    </>
                  ) : (
                    <p className="text-xs text-muted">
                      Usa referencias visibles con separación conocida. Mantén la cámara fija y deja
                      espacio antes y después del tramo.
                    </p>
                  )}
                </div>
              </>
            )}
          </>
        )}
      </div>
    </div>
  );
}
