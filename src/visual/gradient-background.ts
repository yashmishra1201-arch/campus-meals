import { prepareShader } from '@vgpu/wgsl/prepare';
import { effect, frameLoop, init, surface, uniforms } from 'vgpu';
import { canUseWebGpu, observeElementVisibility, prefersReducedMotion } from './gpu-fallback.js';

// Adapted from vgpu-examples/gradient (shader.wgsl + renderer.ts) for Campus Meals palette:
// Warm cream (#FFF5EB) -> Peach (#FFC49E) -> Coral (#FF7043) -> Swiggy Orange (#FC8019)
const HERO_GRADIENT_WGSL = /* wgsl */ `
struct HeroUniforms {
  time: f32,
  pointerX: f32,
  pointerY: f32,
  intensity: f32,
};

@group(0) @binding(0) var<uniform> u: HeroUniforms;

@fragment
fn fs_main(@location(0) uv: vec2f) -> @location(0) vec4f {
  let t = u.time * 0.18;
  let wave1 = sin(uv.x * 3.1 + t) * cos(uv.y * 2.4 - t * 0.7) * 0.5 + 0.5;
  let wave2 = sin((uv.x + uv.y) * 2.6 - t * 0.9) * 0.5 + 0.5;

  let cream = vec3f(1.0, 0.961, 0.922);     // #FFF5EB
  let peach = vec3f(1.0, 0.824, 0.706);     // #FFD2B4
  let coral = vec3f(1.0, 0.561, 0.420);     // #FF8F6B
  let swiggy = vec3f(0.988, 0.502, 0.098);  // #FC8019
  let warmWhite = vec3f(1.0, 0.984, 0.969); // #FFFBF7

  var col = mix(cream, peach, smoothstep(0.05, 0.95, uv.x * 0.6 + wave1 * 0.35));
  col = mix(col, coral, smoothstep(0.35, 0.95, uv.y * 0.45 + wave2 * 0.3) * 0.28);

  let pointerPos = vec2f(u.pointerX, u.pointerY);
  let glow = smoothstep(0.75, 0.0, distance(uv, pointerPos)) * 0.18 * u.intensity;
  col = mix(col, swiggy, glow);

  // Seamless bottom dissolve into #FFFBF7 so hero flows into #how-it-works
  let bottomFade = smoothstep(0.58, 1.0, uv.y);
  col = mix(col, warmWhite, bottomFade);

  return vec4f(col, 1.0);
}
`;

export interface HeroGradientHandle {
  dispose: () => void;
}

export async function mountHeroGradient(
  canvas: HTMLCanvasElement,
  container: HTMLElement
): Promise<HeroGradientHandle> {
  const reduced = prefersReducedMotion();
  const hasGpu = await canUseWebGpu();
  if (!hasGpu) {
    container.classList.add('cm-hero-css-fallback');
    return { dispose: () => {} };
  }

  let disposed = false;
  let isVisible = true;
  let pointerX = 0.78;
  let pointerY = 0.32;

  const onPointerMove = (e: PointerEvent) => {
    const rect = container.getBoundingClientRect();
    if (rect.width > 0 && rect.height > 0) {
      pointerX = Math.min(1, Math.max(0, (e.clientX - rect.left) / rect.width));
      pointerY = Math.min(1, Math.max(0, (e.clientY - rect.top) / rect.height));
    }
  };
  container.addEventListener('pointermove', onPointerMove, { passive: true });

  const stopObserver = observeElementVisibility(container, (visible) => {
    isVisible = visible;
  });

  try {
    const gpu = await init();
    if (disposed) {
      gpu.dispose();
      return { dispose: () => {} };
    }

    const dprMax = typeof navigator !== 'undefined' && (navigator.hardwareConcurrency || 4) <= 4 ? 1.25 : 1.5;
    const output = surface(gpu, canvas, { dpr: [1, dprMax] });
    const shader = effect(gpu, prepareShader(HERO_GRADIENT_WGSL));
    const heroUniforms = uniforms(gpu, {
      time: 0,
      pointerX,
      pointerY,
      intensity: reduced ? 0.5 : 1.0,
    });
    shader.set({ u: heroUniforms });

    const startTime = performance.now();
    const loop = frameLoop(gpu, (currentFrame) => {
      if (disposed || !isVisible) return;
      const elapsed = reduced ? 0 : (performance.now() - startTime) / 1000;
      heroUniforms.set({
        time: elapsed,
        pointerX,
        pointerY,
        intensity: reduced ? 0.5 : 1.0,
      });
      currentFrame.pass(output, shader);
    });

    container.classList.add('cm-hero-gpu-active');

    return {
      dispose: () => {
        disposed = true;
        stopObserver();
        container.removeEventListener('pointermove', onPointerMove);
        loop.stop();
        gpu.dispose();
      },
    };
  } catch {
    container.classList.add('cm-hero-css-fallback');
    stopObserver();
    container.removeEventListener('pointermove', onPointerMove);
    return { dispose: () => {} };
  }
}
