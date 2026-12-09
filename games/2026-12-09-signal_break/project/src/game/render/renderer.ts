import * as THREE from "three";
import { settings } from "../settings.ts";

/**
 * WebGLRenderer (not WebGPU: postprocessing and three.quarks target WebGL first, and WebGL runs
 * on more phones). Output is sRGB; tone mapping neutral so authored colours stay close.
 */
export function createRenderer(container: HTMLElement): THREE.WebGLRenderer {
  // preserveDrawingBuffer: F8 feedback and screenshot tests read the canvas after the frame
  const renderer = new THREE.WebGLRenderer({
    antialias: true,
    powerPreference: "high-performance",
    preserveDrawingBuffer: true,
  });
  renderer.outputColorSpace = THREE.SRGBColorSpace;
  renderer.toneMapping = THREE.NeutralToneMapping;
  renderer.shadowMap.enabled = settings.shadows;
  renderer.shadowMap.type = THREE.PCFShadowMap; // PCFSoft was removed in three r18x (it fell back with a warning)
  renderer.setPixelRatio(Math.min(window.devicePixelRatio, settings.pixelRatio));
  container.appendChild(renderer.domElement);
  return renderer;
}

/** Keep renderer and camera sized to the container. Returns the stop function. */
export function autoResize(
  renderer: THREE.WebGLRenderer,
  camera: THREE.PerspectiveCamera,
  container: HTMLElement,
): () => void {
  const resize = () => {
    const w = container.clientWidth || window.innerWidth;
    const h = container.clientHeight || window.innerHeight;
    renderer.setSize(w, h, false);
    renderer.domElement.style.width = "100%";
    renderer.domElement.style.height = "100%";
    camera.aspect = w / h;
    camera.updateProjectionMatrix();
  };
  resize();
  const ro = new ResizeObserver(resize);
  ro.observe(container);
  return () => ro.disconnect();
}

/** WebGL renderer string (GPU name); tests fail when it is SwiftShader (software). */
export function gpuName(renderer: THREE.WebGLRenderer): string {
  const gl = renderer.getContext();
  const ext = gl.getExtension("WEBGL_debug_renderer_info");
  return ext ? String(gl.getParameter(ext.UNMASKED_RENDERER_WEBGL)) : String(gl.getParameter(gl.RENDERER));
}
