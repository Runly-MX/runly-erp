// The current wardrobe, registered as legacy entries: MiraiAvatar keeps drawing them until a real asset with the same id
// is registered by another pack. Ids and anchors come from the original avatar (docs/MIRAI_ART_BRIEF.md, section 1.2).
import { EXTRAS, GLASSES, HATS } from "../miraiCostume.js";

const MOODS = ["idle", "happy", "love", "sleepy", "wow", "dizzy"];
const legacy = (kind, anchor) => (id) => ({ id, kind, anchor, legacy: true });

export const legacyPack = {
  id: "legacy",
  entries: [
    ...HATS.map(legacy("hat", "hat-base")),
    ...GLASSES.map(legacy("glasses", "eye-line")),
    ...EXTRAS.map((id) => ({ id, kind: "extra", anchor: { mustache: "mouth-top", bowtie: "neck", headphones: "ear-pair", wings: "back-pair" }[id], legacy: true })),
    ...MOODS.map(legacy("mood", null)),
  ],
};
