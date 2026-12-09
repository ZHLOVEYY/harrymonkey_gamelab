// static_ward layout in metres. A crossroads centred
// on 0,0: the east-west street |z| < 6, the north-south street |x| < 7; buildings stand outside
// the walkable rectangle; the Dead Channel billboard spans the north street.

/** Walkable area; colliders sit on this boundary. */
export const WALK = { minX: -17, maxX: 17, minZ: -19, maxZ: 17 };
/** Half widths of the two streets. */
export const STREET_EW = 6;
export const STREET_NS = 7;
/** Building faces around the plaza. */
export const FACADE = { north: -21, south: 19, east: 19, west: -19 };
/** Nothing stands inside this radius (the boss fights there). */
export const CENTRE_FREE = 12.5;
/** Billboard screen: centre x 0, face at z, bottom edge y, size w × h (16:9). */
export const BILLBOARD = { z: -21.2, y: 1.6, w: 13.2, h: 7.425 };
/** Ground plane size (fog hides its edge). */
export const GROUND_SIZE = 140;
