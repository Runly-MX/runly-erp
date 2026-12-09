// Shared Runly Games sound controls (F06-P U5): one switch, the general volume and, for games that have them, music and
// effects levels. Everything lives in the existing MirAI sound preference (runly.mirai.sound.v1), so Saltos, Orbit and
// Bump follow the same values; nothing here plays a sound or creates an AudioContext.
import { SliderRow, SwitchField } from "@runly/ui";
import { miraiSounds, useMiraiSoundPrefs } from "../../lib/mirai/soundsBrowser";

const LABELS = { music: "Música", effects: "Efectos" };
const pct = (v) => `${Math.round(v)}%`;

// Same rule as the in-game sound buttons: on = sounds + game channel on; off = sounds off.
export function setGameSound(on) {
  if (!on) { miraiSounds.setEnabled(false); return; }
  miraiSounds.setEnabled(true); miraiSounds.setChannel("game", true);
}

export default function GameSoundControls({ id = "games-sound", kinds = ["effects"], description = "Se aplica a todos los juegos de MirAI.", onToggle = setGameSound }) {
  const prefs = useMiraiSoundPrefs();
  const audible = prefs.enabled && prefs.channels.game;
  return (
    <div className="flex flex-col gap-2" data-testid={`${id}-controls`}>
      <SwitchField id={`${id}-switch`} label="Sonido de los juegos" description={description} checked={audible} onChange={onToggle} touchTarget />
      <SliderRow label="Volumen general" value={Math.round(prefs.volume * 100)} min={0} max={100} step={5} zero={35} format={pct} onChange={(v) => miraiSounds.setVolume(v / 100)} />
      {kinds.length > 1 && kinds.map((k) => (
        <SliderRow key={k} label={LABELS[k]} value={Math.round((prefs.mix?.[k] ?? 1) * 100)} min={0} max={100} step={5} zero={100} format={pct} onChange={(v) => miraiSounds.setMix(k, v / 100)} />
      ))}
    </div>
  );
}
