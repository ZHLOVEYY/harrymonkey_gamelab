import * as THREE from "three";

// Colours are authored in sRGB (hex, as in Blender / Figma / the Godot inspector). three.js
// Color(r, g, b) takes LINEAR values, so never pass sRGB numbers to it directly.

/** "#ff8800" or 0xff8800 -> THREE.Color (converted to linear). */
export function srgb(hex: string | number): THREE.Color {
  return new THREE.Color(hex);
}

/** sRGB components 0..1 -> THREE.Color. */
export function srgbRGB(r: number, g: number, b: number): THREE.Color {
  return new THREE.Color().setRGB(r, g, b, THREE.SRGBColorSpace);
}
