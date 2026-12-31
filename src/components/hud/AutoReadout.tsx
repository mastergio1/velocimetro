import { Repeat2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { formatSpeed, speedUnit } from "@/lib/speed/format";
import type { AutoReading } from "@/lib/speed/automatic";
import type { Target } from "@/lib/speed/section";
import type { Units } from "@/lib/speed/types";

const views = { approach: "Se acerca", away: "Se aleja", side: "De perfil" };

type Props = {
  ready: boolean;
  blocked: boolean;
  file: boolean;
  ended: boolean;
  notice: string;
  reading: AutoReading | null;
  targets: Target[];
  units: Units;
  replay: () => void;
};

export function AutoReadout({
  ready,
  blocked,
  file,
  ended,
  notice,
  reading,
  targets,
  units,
  replay,
}: Props) {
  const tracking = targets.some((t) => t.measuring);
  const seesCar = targets.some((t) => t.kind === "car");
  const state = !ready
    ? "Cargando detector…"
    : ended
      ? "Fin del video"
      : notice
        ? "En pausa"
        : tracking
          ? "Estimación en vivo"
          : reading
            ? "Última estimación"
            : seesCar
              ? "Siguiendo auto"
              : "Buscando autos";
  const guidance = !ready
    ? "La primera carga puede tardar unos segundos."
    : ended
      ? "Sin lectura estable. Prueba otro encuadre."
      : seesCar
        ? "Mantén el encuadre. El auto debe verse completo y en movimiento."
        : targets.length
          ? "Auto mide autos de pasajeros. Para buses y camiones usa Tramo."
          : "Apunta hacia la vía y deja que el auto pase sin seguirlo con la cámara.";
  return (
    <>
      <div className="flex items-center justify-between gap-1 text-xs text-hud">
        <span className="hud-kicker text-[#8ce6d7]" role="status">
          {state}
        </span>
        <span>{file ? "Video ×0,25" : "Cámara"}</span>
      </div>
      <div className="flex items-center gap-3">
        <div className="flex shrink-0 items-baseline gap-1">
          {reading && <span className="self-center text-2xl text-[#8ce6d7]">≈</span>}
          <span
            className="font-condensed text-6xl leading-none font-semibold tabular-nums"
            data-testid="auto-speed"
          >
            {reading ? formatSpeed(reading.speedMps, units) : "—"}
          </span>
          <span className="text-sm text-hud">{speedUnit(units)}</span>
        </div>
        {reading ? (
          <div className="text-sm leading-tight text-hud">
            <p>Auto #{reading.id}</p>
            <p>{views[reading.view]}</p>
          </div>
        ) : (
          <p className="text-sm text-hud">{notice || guidance}</p>
        )}
      </div>
      <p className="text-xs text-muted">
        Estimación por tamaño aparente. La perspectiva, el zoom y el modelo del auto afectan la
        lectura.
      </p>
      {file && (ended || blocked) && (
        <Button className="w-full" onClick={replay}>
          <Repeat2 />
          {ended ? "Repetir" : "Reproducir"}
        </Button>
      )}
    </>
  );
}
