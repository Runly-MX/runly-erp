// /color: pick MirAI's tint from presets or any color, plus a surprise look. Saved per device (miraiCostume).
import { Dices, Palette, RotateCcw } from "lucide-react";
import { Button, Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle, MiraiAvatar } from "@runly/ui";
import { COLORS, randomCostume, setColoring, setCostume, useMiraiCostume } from "../../lib/miraiCostume";

export default function MiraiColorDialog() {
  const costume = useMiraiCostume();
  return (
    <Dialog open onOpenChange={(v) => { if (!v) setColoring(false); }}>
      <DialogContent size="md">
        <DialogHeader icon={Palette}>
          <DialogTitle>Color de MirAI</DialogTitle>
          <DialogDescription>Elige un color para MirAI. Se guarda en este dispositivo.</DialogDescription>
        </DialogHeader>
        <div className="flex flex-col items-center gap-4 py-2">
          <MiraiAvatar size={96} animated accessory={costume.hat} glasses={costume.glasses} extra={costume.extra} color={costume.color} />
          <div className="flex flex-wrap justify-center gap-2">
            {COLORS.map((c) => (
              <button
                key={c}
                type="button"
                aria-label={`Color ${c}`}
                aria-pressed={costume.color === c}
                onClick={() => setCostume({ color: c })}
                className="size-8 rounded-full border-2 border-transparent transition-transform hover:scale-110 aria-pressed:border-foreground"
                style={{ backgroundColor: c }}
              />
            ))}
            <label className="flex h-8 cursor-pointer items-center gap-1.5 rounded-full border px-3 text-xs text-muted-foreground">
              Otro
              <input type="color" value={costume.color ?? "#7c3aed"} onChange={(e) => setCostume({ color: e.target.value })} className="size-5 cursor-pointer border-0 bg-transparent p-0" />
            </label>
          </div>
          <div className="flex gap-2">
            <Button type="button" variant="outline" className="gap-1.5" onClick={() => setCostume(randomCostume())}><Dices size={15} aria-hidden />Sorpresa</Button>
            <Button type="button" variant="outline" className="gap-1.5" onClick={() => setCostume({ color: null })}><RotateCcw size={15} aria-hidden />Color original</Button>
          </div>
        </div>
      </DialogContent>
    </Dialog>
  );
}
