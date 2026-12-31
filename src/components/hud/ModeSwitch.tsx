import { useVelox } from "@/lib/speed/store";
import { cn } from "@/lib/utils";

export function ModeSwitch() {
  const mode = useVelox((s) => s.settings.gunMode);
  const setSettings = useVelox((s) => s.setSettings);
  return (
    <div
      role="group"
      aria-label="Medición"
      className="mode-switch flex gap-0.5 rounded-md border border-line bg-bg/75 p-0.5"
    >
      {(["auto", "tramo", "pista", "disparo"] as const).map((id) => (
        <button
          key={id}
          type="button"
          aria-pressed={mode === id}
          className={cn(
            "hud-chip min-h-8 border-0 bg-transparent px-2 tracking-wider",
            mode === id ? "hud-chip-lock" : "text-hud",
          )}
          onClick={() => setSettings({ gunMode: id })}
        >
          {id === "auto" ? "Auto" : id === "tramo" ? "Tramo" : id === "pista" ? "Pista" : "Disparo"}
        </button>
      ))}
    </div>
  );
}
