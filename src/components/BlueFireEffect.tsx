import React, { useEffect, useRef } from "react";

interface BlueFireEffectProps {
  active: boolean;
  className?: string;
}

const VERT_SRC = `
attribute vec2 a_pos;
varying vec2 v_uv;
void main() {
  v_uv = a_pos * 0.5 + 0.5;
  gl_Position = vec4(a_pos, 0.0, 1.0);
}
`;

// Procedural WebGL GLSL fragment shader for realistic electric blue flames:
// - 2D rotated Value FBM noise scrolling upward with domain warping
// - Stronger corner plumes at left/right upper edges tapering across the top contour
// - Hot white-ice core (#E6FBFF/#99F6FF) -> cyan (#00E5FF) -> blue (#0A84FF) -> cobalt/indigo (#2541FF)
// - Outputs premultiplied alpha so flames fade seamlessly into transparent background
const FRAG_SRC = `
precision mediump float;
varying vec2 v_uv;

uniform float u_time;
uniform vec2 u_res;
uniform float u_intensity;

float hash21(vec2 p) {
  p = fract(p * vec2(123.34, 456.21));
  p += dot(p, p + 45.32);
  return fract(p.x * p.y);
}

float vnoise(vec2 p) {
  vec2 i = floor(p);
  vec2 f = fract(p);
  vec2 u = f * f * (3.0 - 2.0 * f);
  float a = hash21(i);
  float b = hash21(i + vec2(1.0, 0.0));
  float c = hash21(i + vec2(0.0, 1.0));
  float d = hash21(i + vec2(1.0, 1.0));
  return mix(mix(a, b, u.x), mix(c, d, u.x), u.y);
}

const mat2 ROT = mat2(0.80, -0.60, 0.60, 0.80);

float fbm(vec2 p) {
  float value = 0.0;
  float amp = 0.52;
  for (int i = 0; i < 5; i++) {
    value += amp * vnoise(p);
    p = ROT * p * 2.06 + vec2(17.1, 31.7);
    amp *= 0.48;
  }
  return value;
}

void main() {
  if (u_intensity <= 0.002) {
    gl_FragColor = vec4(0.0);
    return;
  }

  vec2 uv = v_uv; // x: 0..1 left-right, y: 0 (card border) -> 1 (top edge fading out)
  float aspect = max(1.0, u_res.x / max(1.0, u_res.y));

  // Taper horizontally so flames never clip sharply at left/right canvas edges
  float xFade = smoothstep(0.0, 0.055, uv.x) * smoothstep(1.0, 0.945, uv.x);

  // Expressive height envelope: taller plumes on left & right upper corners, lively tongues in center
  float edgeDist = abs(uv.x - 0.5) * 2.0; // 0 in middle, 1 at ends
  float cornerPeak = smoothstep(0.18, 0.88, edgeDist) * (1.0 - smoothstep(0.92, 1.0, edgeDist));
  float baseHeight = mix(0.46, 0.84, cornerPeak);

  // World-space noise coordinates (stretched gently vertically so tongues lick upward)
  vec2 np = vec2(uv.x * aspect * 0.46, uv.y * 2.35);

  // Domain warp creates swirling, curling licks instead of flat vertical stripes
  float t = u_time;
  float warpX = fbm(np * 1.15 + vec2(0.0, -t * 2.4)) - 0.5;
  float warpY = fbm(np * 1.35 + vec2(4.2, -t * 2.9)) - 0.5;

  vec2 flow = np + vec2(warpX * 1.35, -t * 3.15 + warpY * 0.42);
  float n1 = fbm(flow);
  float n2 = fbm(flow * 2.05 + vec2(-2.7, -t * 4.4));
  float turb = n1 * 0.68 + n2 * 0.32;

  // Sharpen flickering tongue tips while keeping full fuel along the card top edge
  float heightField = baseHeight * (0.72 + 0.58 * turb);
  float fuel = heightField - uv.y;

  // Add subtle high-frequency tip erosion
  float tipMask = smoothstep(0.0, 0.68, uv.y);
  fuel -= tipMask * (1.0 - n2) * 0.24;

  // Smooth flame intensity with soft vertical top fade so it never clips at canvas top
  float yTopFade = 1.0 - smoothstep(0.72, 0.99, uv.y);
  float intensity = smoothstep(-0.04, 0.48, fuel) * xFade * yTopFade;

  // Bright base ember ribbon hugging the upper card contour
  float baseGlow = exp(-uv.y * 7.2) * (0.38 + 0.62 * cornerPeak) * xFade * (0.75 + 0.25 * n1);
  intensity = clamp(max(intensity, baseGlow * 0.92), 0.0, 1.0);

  // Subtle upward drifting blue sparks computed procedurally in the shader
  vec2 sp = vec2(uv.x * aspect * 0.65, uv.y * 1.9 - t * 2.6);
  vec2 cell = floor(sp);
  vec2 f = fract(sp) - 0.5;
  float rnd = hash21(cell);
  float spark = 0.0;
  if (rnd > 0.86) {
    vec2 jitter = vec2(hash21(cell + 3.1) - 0.5, hash21(cell + 7.9) - 0.5) * 0.55;
    float d = length(f - jitter);
    float twinkle = 0.45 + 0.55 * sin(t * 9.0 + rnd * 40.0);
    spark = smoothstep(0.11, 0.015, d) * twinkle * smoothstep(0.12, 0.42, uv.y) * (1.0 - smoothstep(0.72, 0.98, uv.y)) * xFade;
  }

  // Real blue flame palette:
  // deep cobalt/indigo -> rich blue -> electric cyan -> hot white-ice core
  vec3 cIndigo = vec3(0.145, 0.255, 1.0);   // #2541FF
  vec3 cBlue   = vec3(0.039, 0.518, 1.0);   // #0A84FF
  vec3 cCyan   = vec3(0.0,   0.898, 1.0);   // #00E5FF
  vec3 cCore   = vec3(0.902, 0.984, 1.0);   // #E6FBFF

  float heat = clamp(intensity * (0.85 + 0.35 * (1.0 - uv.y)), 0.0, 1.0);
  vec3 col = mix(cIndigo, cBlue, smoothstep(0.04, 0.36, heat));
  col = mix(col, cCyan, smoothstep(0.34, 0.66, heat));
  col = mix(col, cCore, smoothstep(0.68, 0.96, heat));

  // Add subtle cyan-white sparks
  col += vec3(0.60, 0.96, 1.0) * spark * 1.15;

  float alpha = clamp((intensity * 0.92 + spark * 0.85) * u_intensity, 0.0, 1.0);

  // Premultiplied alpha output
  gl_FragColor = vec4(col * alpha, alpha);
}
`;

function compileShader(
  gl: WebGLRenderingContext,
  type: number,
  source: string
): WebGLShader | null {
  const shader = gl.createShader(type);
  if (!shader) return null;
  gl.shaderSource(shader, source);
  gl.compileShader(shader);
  if (!gl.getShaderParameter(shader, gl.COMPILE_STATUS)) {
    gl.deleteShader(shader);
    return null;
  }
  return shader;
}

function drawCanvas2DFallback(
  ctx: CanvasRenderingContext2D,
  w: number,
  h: number,
  timeSec: number,
  intensity: number
) {
  ctx.clearRect(0, 0, w, h);
  if (intensity <= 0.005) return;

  ctx.save();
  ctx.globalCompositeOperation = "lighter";
  ctx.globalAlpha = intensity;

  const count = Math.max(12, Math.floor(w / 24));
  for (let i = 0; i < count; i++) {
    const xNorm = count > 1 ? i / (count - 1) : 0.5;
    const x = xNorm * w;
    const edgeDist = Math.abs(xNorm - 0.5) * 2;
    const cornerBoost = 0.45 + 0.55 * Math.pow(edgeDist, 1.3);
    const wave =
      Math.sin(timeSec * 5.2 + i * 1.7) * 0.14 +
      Math.cos(timeSec * 8.1 + i * 2.9) * 0.08;
    const flameH = Math.max(h * 0.25, h * cornerBoost * (0.68 + wave));
    const sway = Math.sin(timeSec * 4.3 + i * 2.1) * 5;
    const radius = Math.max(10, (w / count) * 0.95);

    const grad = ctx.createRadialGradient(
      x + sway * 0.35,
      h - flameH * 0.25,
      1,
      x + sway,
      h - flameH * 0.48,
      Math.max(radius, flameH * 0.72)
    );
    grad.addColorStop(0, "rgba(230, 251, 255, 0.75)");
    grad.addColorStop(0.28, "rgba(0, 229, 255, 0.58)");
    grad.addColorStop(0.62, "rgba(10, 132, 255, 0.34)");
    grad.addColorStop(1, "rgba(37, 65, 255, 0)");

    ctx.fillStyle = grad;
    ctx.beginPath();
    ctx.ellipse(x + sway * 0.5, h - flameH * 0.35, radius, flameH * 0.72, 0, 0, Math.PI * 2);
    ctx.fill();
  }

  ctx.restore();
}

/**
 * Procedural WebGL (GLSL FBM fragment shader) electric blue fire rising from the upper edge
 * and corners of the active Awakening card, with Canvas2D fallback.
 *
 * - Strictly respects `.animations-paused` (cancels rAF immediately when unfocused/minimized)
 * - Strictly respects `.simple-glass` (cancels rAF, hides canvas, leaves static blue contour glow)
 * - Smooth ~350 ms ignition & fade-out transition
 * - Bounded render scale (dpr <= 1.25) for minimal GPU cost
 */
export const BlueFireEffect: React.FC<BlueFireEffectProps> = ({
  active,
  className = "",
}) => {
  const wrapRef = useRef<HTMLDivElement | null>(null);
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const activeRef = useRef(active);
  activeRef.current = active;
  const wakeRef = useRef<(() => void) | null>(null);

  useEffect(() => {
    wakeRef.current?.();
  }, [active]);

  useEffect(() => {
    const wrap = wrapRef.current;
    const canvas = canvasRef.current;
    if (!wrap || !canvas) return;

    const isPausedOrSimple = (): boolean => {
      return Boolean(
        wrap.closest(".animations-paused") || wrap.closest(".simple-glass")
      );
    };

    const isSimpleGlass = (): boolean => Boolean(wrap.closest(".simple-glass"));

    // Try WebGL 1.0 first (widely supported in WebView2), otherwise fall back to Canvas2D.
    const gl = canvas.getContext("webgl", {
      alpha: true,
      premultipliedAlpha: true,
      antialias: false,
      depth: false,
      stencil: false,
      powerPreference: "low-power",
    });

    let ctx2d: CanvasRenderingContext2D | null = null;
    let program: WebGLProgram | null = null;
    let vbo: WebGLBuffer | null = null;
    let uTimeLoc: WebGLUniformLocation | null = null;
    let uResLoc: WebGLUniformLocation | null = null;
    let uIntLoc: WebGLUniformLocation | null = null;
    let useWebGL = false;

    if (gl) {
      const vs = compileShader(gl, gl.VERTEX_SHADER, VERT_SRC);
      const fs = compileShader(gl, gl.FRAGMENT_SHADER, FRAG_SRC);
      if (vs && fs) {
        const prog = gl.createProgram();
        if (prog) {
          gl.attachShader(prog, vs);
          gl.attachShader(prog, fs);
          gl.linkProgram(prog);
          if (gl.getProgramParameter(prog, gl.LINK_STATUS)) {
            program = prog;
            useWebGL = true;
            gl.useProgram(program);

            vbo = gl.createBuffer();
            gl.bindBuffer(gl.ARRAY_BUFFER, vbo);
            gl.bufferData(
              gl.ARRAY_BUFFER,
              new Float32Array([-1, -1, 1, -1, -1, 1, 1, 1]),
              gl.STATIC_DRAW
            );
            const aPos = gl.getAttribLocation(program, "a_pos");
            gl.enableVertexAttribArray(aPos);
            gl.vertexAttribPointer(aPos, 2, gl.FLOAT, false, 0, 0);

            uTimeLoc = gl.getUniformLocation(program, "u_time");
            uResLoc = gl.getUniformLocation(program, "u_res");
            uIntLoc = gl.getUniformLocation(program, "u_intensity");

            gl.disable(gl.DEPTH_TEST);
            gl.clearColor(0, 0, 0, 0);
          } else {
            gl.deleteProgram(prog);
          }
        }
        gl.deleteShader(vs);
        gl.deleteShader(fs);
      }
    }

    if (!useWebGL) {
      ctx2d = canvas.getContext("2d");
    }

    let cssWidth = 0;
    let cssHeight = 0;
    const resize = () => {
      const rect = canvas.getBoundingClientRect();
      const w = Math.max(1, Math.round(rect.width));
      const h = Math.max(1, Math.round(rect.height));
      // Keep fill-rate lightweight: cap DPR at 1.25 and scale softly at ~0.85x
      const dpr = Math.min(window.devicePixelRatio || 1, 1.25) * 0.85;
      const bw = Math.max(1, Math.round(w * dpr));
      const bh = Math.max(1, Math.round(h * dpr));
      if (canvas.width !== bw || canvas.height !== bh) {
        canvas.width = bw;
        canvas.height = bh;
      }
      cssWidth = w;
      cssHeight = h;
      if (useWebGL && gl) {
        gl.viewport(0, 0, bw, bh);
      }
    };
    resize();

    const ro = new ResizeObserver(() => resize());
    ro.observe(canvas);

    let rafId = 0;
    let intensity = activeRef.current ? 0.01 : 0;
    let simTime = 0;
    let lastTs = performance.now();
    let disposed = false;

    const clearCanvas = () => {
      if (useWebGL && gl) {
        gl.clear(gl.COLOR_BUFFER_BIT);
      } else if (ctx2d) {
        ctx2d.clearRect(0, 0, canvas.width, canvas.height);
      }
    };

    const renderFrame = (dt: number) => {
      const target = activeRef.current ? 1 : 0;
      // Smooth ~350 ms ignition and fade-out
      const rate = dt / 0.35;
      if (intensity < target) {
        intensity = Math.min(1, intensity + rate);
      } else if (intensity > target) {
        intensity = Math.max(0, intensity - rate);
      }

      simTime += dt;

      if (intensity <= 0.002) {
        clearCanvas();
        return;
      }

      if (useWebGL && gl && program) {
        gl.useProgram(program);
        gl.clear(gl.COLOR_BUFFER_BIT);
        gl.uniform1f(uTimeLoc, simTime);
        gl.uniform2f(uResLoc, Math.max(1, cssWidth), Math.max(1, cssHeight));
        gl.uniform1f(uIntLoc, intensity);
        gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
      } else if (ctx2d) {
        ctx2d.setTransform(
          canvas.width / Math.max(1, cssWidth),
          0,
          0,
          canvas.height / Math.max(1, cssHeight),
          0,
          0
        );
        drawCanvas2DFallback(ctx2d, cssWidth, cssHeight, simTime, intensity);
      }
    };

    const stopLoop = () => {
      if (rafId !== 0) {
        window.cancelAnimationFrame(rafId);
        rafId = 0;
      }
    };

    const tick = (now: number) => {
      rafId = 0;
      if (disposed) return;

      if (isPausedOrSimple()) {
        if (isSimpleGlass()) {
          clearCanvas();
        }
        return;
      }

      const dt = Math.min(0.05, Math.max(0.001, (now - lastTs) / 1000));
      lastTs = now;
      renderFrame(dt);

      if (activeRef.current || intensity > 0.002) {
        rafId = window.requestAnimationFrame(tick);
      } else {
        clearCanvas();
      }
    };

    const wake = () => {
      if (disposed) return;
      if (isSimpleGlass()) {
        stopLoop();
        clearCanvas();
        intensity = activeRef.current ? 1 : 0;
        return;
      }
      if (isPausedOrSimple()) {
        stopLoop();
        return;
      }
      if (activeRef.current || intensity > 0.002) {
        if (rafId === 0) {
          lastTs = performance.now();
          rafId = window.requestAnimationFrame(tick);
        }
      } else {
        stopLoop();
        clearCanvas();
      }
    };

    wakeRef.current = wake;

    // Watch ancestor class changes (.animations-paused / .simple-glass on App root)
    const rootTarget =
      wrap.closest(".animations-paused, .simple-glass") ??
      wrap.closest("[data-vb-root='true']") ??
      document.body;
    const mo = new MutationObserver(() => wake());
    mo.observe(rootTarget, { attributes: true, attributeFilter: ["class"] });

    // Kick off immediately if mounted active
    wake();

    return () => {
      disposed = true;
      wakeRef.current = null;
      stopLoop();
      ro.disconnect();
      mo.disconnect();
      if (useWebGL && gl) {
        if (vbo) gl.deleteBuffer(vbo);
        if (program) gl.deleteProgram(program);
      }
    };
  }, []);

  return (
    <div
      ref={wrapRef}
      className={`pointer-events-none absolute inset-0 overflow-visible transition-opacity duration-300 ${
        active ? "opacity-100" : "opacity-0"
      } ${className}`}
      aria-hidden="true"
    >
      {/* Glowing electric blue contour border (remains visible as static glow in .simple-glass) */}
      <div
        className={`blue-fire-aura absolute inset-0 rounded-2xl transition-opacity duration-300 ${
          active ? "opacity-100" : "opacity-0"
        }`}
      />

      {/* Procedural WebGL GLSL blue fire rising cleanly along the upper edge & corners */}
      <canvas
        ref={canvasRef}
        className="blue-fire-canvas pointer-events-none absolute -top-[26px] -left-[12px] -right-[12px] h-[36px] w-[calc(100%+24px)]"
      />
    </div>
  );
};
