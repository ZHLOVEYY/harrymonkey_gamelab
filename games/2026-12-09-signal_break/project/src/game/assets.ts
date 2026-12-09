import type * as THREE from "three";
import { MeshoptDecoder } from "three/addons/libs/meshopt_decoder.module.js";
import { type GLTF, GLTFLoader } from "three/addons/loaders/GLTFLoader.js";
import { clone as cloneSkinned } from "three/addons/utils/SkeletonUtils.js";

/**
 * glTF loading with a cache: each file is fetched and parsed once, every user gets a clone
 * (SkeletonUtils.clone, so skinned meshes get their own skeleton). Paths are relative to
 * public/assets/, e.g. "characters/hero/hero.glb". Meshopt-compressed files from
 * tools/ (gltf-transform) decode out of the box.
 */

const loader = new GLTFLoader().setMeshoptDecoder(MeshoptDecoder);
const cache = new Map<string, Promise<GLTF>>();

export function assetUrl(path: string): string {
  return `${import.meta.env.BASE_URL}assets/${path}`;
}

export function loadGLTF(path: string): Promise<GLTF> {
  let p = cache.get(path);
  if (!p) {
    p = loader.loadAsync(assetUrl(path));
    cache.set(path, p);
    // a failed load must not stay cached
    p.catch(() => cache.delete(path));
  }
  return p;
}

/** A fresh copy of the model's scene plus the (shared, read-only) animation clips. */
export async function instanceGLTF(
  path: string,
): Promise<{ scene: THREE.Object3D; animations: THREE.AnimationClip[] }> {
  const gltf = await loadGLTF(path);
  const scene = cloneSkinned(gltf.scene);
  // geometry and materials are shared with the cache: disposeObject() must skip them
  scene.traverse((o) => {
    const mesh = o as THREE.Mesh;
    if (mesh.geometry) mesh.geometry.userData.shared = true;
    const mats = Array.isArray(mesh.material) ? mesh.material : mesh.material ? [mesh.material] : [];
    for (const m of mats) m.userData.shared = true;
  });
  return { scene, animations: gltf.animations };
}
