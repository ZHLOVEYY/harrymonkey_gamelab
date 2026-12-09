import {
  BlendFunction,
  BloomEffect,
  ChromaticAberrationEffect,
  EffectComposer,
  EffectPass,
  HueSaturationEffect,
  NoiseEffect,
  RenderPass,
  ShockWaveEffect,
  SMAAEffect,
  ToneMappingEffect,
  ToneMappingMode,
  VignetteEffect,
} from "postprocessing";
import * as THREE from "three";
import type { Game } from "../game.ts";

/**
 * Post stack (pmndrs postprocessing, one merged EffectPass): bloom for the neon and the
 * effects (emissive > 1 glows), chromatic aberration kicked by hits, desaturate + vignette
 * during perfect-dodge slow motion, a screen-space shock wave on the ultimate / perfect dodge,
 * light film grain. Driven only by combat events. ?nopost turns it off (perf comparisons).
 */

export interface Post {
  composer: EffectComposer;
  bloom: BloomEffect;
  setEnabled(on: boolean): void;
}

export function installPost(game: Game): Post | null {
  if (game.flags.nopost) return null;
  const { renderer, scene, camera } = game;
  // tone mapping moves into the pass chain: the composer renders in linear HDR
  renderer.toneMapping = THREE.NoToneMapping;
  const composer = new EffectComposer(renderer, {
    frameBufferType: THREE.HalfFloatType,
    // no MSAA here: the street's planar reflection (wet_ground onBeforeRender) swaps render
    // targets mid-pass, which corrupts a multisampled input buffer (whole frame washed grey);
    // SMAA at the end does the anti-aliasing
    multisampling: 0,
  });
  composer.addPass(new RenderPass(scene, camera));

  const bloom = new BloomEffect({
    intensity: 1.15,
    luminanceThreshold: 0.9,
    luminanceSmoothing: 0.2,
    mipmapBlur: true,
    radius: 0.6,
  });
  const ca = new ChromaticAberrationEffect({
    offset: new THREE.Vector2(0, 0),
    radialModulation: true,
    modulationOffset: 0.2,
  });
  const hue = new HueSaturationEffect({ saturation: 0 });
  const vignette = new VignetteEffect({ offset: 0.3, darkness: 0.55 });
  const shock = new ShockWaveEffect(camera, new THREE.Vector3(), {
    speed: 1.6,
    maxRadius: 0.6,
    waveSize: 0.25,
    amplitude: 0.06,
  });
  const noise = new NoiseEffect({ blendFunction: BlendFunction.OVERLAY });
  noise.blendMode.opacity.value = 0.06;
  // Neutral: the street and skins were authored under three's NeutralToneMapping
  const tone = new ToneMappingEffect({ mode: ToneMappingMode.NEUTRAL });
  composer.addPass(new EffectPass(camera, shock));
  composer.addPass(new EffectPass(camera, bloom, hue, vignette, noise, tone));
  // chromatic aberration after tone mapping keeps the fringes crisp
  composer.addPass(new EffectPass(camera, ca));
  composer.addPass(new EffectPass(camera, new SMAAEffect()));

  let caKick = 0;
  let slow = 0; // 0..1 slow-mo grade
  let slowTarget = 0;
  const kickCA = (px: number) => {
    caKick = Math.max(caKick, px);
  };
  const wave = (pos: THREE.Vector3, amp = 0.06) => {
    shock.position.copy(pos);
    shock.amplitude = amp;
    shock.explode();
  };

  game.events.on("combat:hit", (h) => kickCA(h.target === "player" ? 2.4 : h.crit ? 1.6 : 0.8));
  game.events.on("player:dodge", (d) => {
    if (d.perfect) wave(new THREE.Vector3(...d.position).setY(d.position[1] + 1), 0.05);
  });
  game.events.on("ult:cutin", () => kickCA(3));
  game.events.on("player:move", (m) => {
    if (m.move === "ult") setTimeout(() => wave(new THREE.Vector3(...m.position), 0.12), 900);
  });
  game.events.on("fx:slowmo", ({ on }) => {
    slowTarget = on ? 1 : 0;
  });

  let last = performance.now();
  const plain = game.renderFrame;
  const composed = () => {
    const now = performance.now();
    const dt = Math.min(0.1, (now - last) / 1000);
    last = now;
    caKick = Math.max(0, caKick - dt * 14);
    const px = (0.35 + caKick) / Math.max(1, renderer.domElement.height);
    ca.offset.set(px, px * 0.6);
    slow += (slowTarget - slow) * (1 - Math.exp(-dt * 10));
    hue.saturation = -0.65 * slow;
    vignette.darkness = 0.55 + 0.35 * slow;
    composer.render(dt);
  };
  game.renderFrame = composed;
  const resize = () =>
    composer.setSize(
      renderer.domElement.width / renderer.getPixelRatio(),
      renderer.domElement.height / renderer.getPixelRatio(),
      false,
    );
  new ResizeObserver(resize).observe(renderer.domElement);
  resize();
  game.probes.set("post", () => ({ on: true, bloom: bloom.intensity, slow: +slow.toFixed(2) }));
  return {
    composer,
    bloom,
    setEnabled(on: boolean) {
      game.renderFrame = on ? composed : plain;
    },
  };
}
