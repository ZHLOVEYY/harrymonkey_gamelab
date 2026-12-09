import { applyTransform, registerKind } from "../game/level/kinds.ts";
import { StaticWardSet } from "./static_ward/set.ts";

// Environment kinds. The static_ward neon crossroads lives in src/environment/static_ward/
// (set.ts assembles ground, buildings, signs, billboard, props, weather).

export { REFLECT_LAYER } from "./static_ward/util.ts";
export type { StaticWardSet };

registerKind("static_ward_set", (o) => {
  const n = new StaticWardSet();
  applyTransform(n.object, o);
  return n;
});
