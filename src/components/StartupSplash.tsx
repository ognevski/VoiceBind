import React, { useEffect, useRef } from "react";
import appIconUrl from "../../src-tauri/icons/128x128@2x.png";

interface StartupSplashProps {
  onComplete: () => void;
}

const TOTAL_DURATION_MS = 1700;
const TIME_SCALE = 3200 / TOTAL_DURATION_MS;
const WAVE_PATH_D =
  "M2 13a2 2 0 0 0 2-2V7a2 2 0 0 1 4 0v13a2 2 0 0 0 4 0V4a2 2 0 0 1 4 0v13a2 2 0 0 0 4 0v-4a2 2 0 0 1 2-2";
const SPARK_COLORS = ["#00f5ff", "#38bdf8", "#2563eb", "#6366f1", "#a5f3fc"];
const TARGET_SPARKS = 32;

interface Spark {
  x: number;
  y: number;
  vx: number;
  vy: number;
  size: number;
  alpha: number;
  life: number;
  maxLife: number;
  color: string;
}

function clamp01(v: number): number {
  return Math.max(0, Math.min(1, v));
}

function lerp(a: number, b: number, t: number): number {
  return a + (b - a) * t;
}

function easeOutCubic(t: number): number {
  const x = clamp01(t);
  return 1 - Math.pow(1 - x, 3);
}

function easeInOutCubic(t: number): number {
  const x = clamp01(t);
  return x < 0.5 ? 4 * x * x * x : 1 - Math.pow(-2 * x + 2, 3) / 2;
}

export const StartupSplash: React.FC<StartupSplashProps> = ({ onComplete }) => {
  const rootRef = useRef<HTMLDivElement | null>(null);
  const frameRef = useRef<HTMLDivElement | null>(null);
  const topLeftGlowRef = useRef<HTMLDivElement | null>(null);
  const bottomRightGlowRef = useRef<HTMLDivElement | null>(null);
  const waveWrapRef = useRef<HTMLDivElement | null>(null);
  const echo1Ref = useRef<SVGPathElement | null>(null);
  const echo2Ref = useRef<SVGPathElement | null>(null);
  const echo3Ref = useRef<SVGPathElement | null>(null);
  const bloomPathRef = useRef<SVGPathElement | null>(null);
  const corePathRef = useRef<SVGPathElement | null>(null);
  const centerRef = useRef<HTMLDivElement | null>(null);
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const onCompleteRef = useRef(onComplete);
  onCompleteRef.current = onComplete;

  useEffect(() => {
    const corePath = corePathRef.current;
    const bloomPath = bloomPathRef.current;
    const echo1 = echo1Ref.current;
    const echo2 = echo2Ref.current;
    const echo3 = echo3Ref.current;
    const canvas = canvasRef.current;
    if (!corePath || !bloomPath || !echo1 || !echo2 || !echo3 || !canvas) {
      onCompleteRef.current();
      return;
    }

    const totalLen = corePath.getTotalLength();
    for (const p of [corePath, bloomPath, echo1, echo2, echo3]) {
      p.style.strokeDasharray = `${totalLen}`;
      p.style.strokeDashoffset = `${totalLen}`;
    }

    const ctx = canvas.getContext("2d");
    const resizeCanvas = () => {
      const dpr = Math.min(window.devicePixelRatio || 1, 2);
      canvas.width = Math.floor(window.innerWidth * dpr);
      canvas.height = Math.floor(window.innerHeight * dpr);
      if (ctx) {
        ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      }
    };
    resizeCanvas();
    window.addEventListener("resize", resizeCanvas);

    const sparks: Spark[] = [];
    let spawnedSparks = 0;
    let rafId = 0;
    let startTs = performance.now();
    let prevTs = startTs;
    let finished = false;
    const finishNow = () => {
      if (finished) return;
      finished = true;
      window.cancelAnimationFrame(rafId);
      onCompleteRef.current();
    };

    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        finishNow();
      }
    };
    const rootEl = rootRef.current;
    rootEl?.addEventListener("click", finishNow);
    window.addEventListener("keydown", onKeyDown);

    const spawnSparkAtWaveProgress = (progress: number) => {
      const ctm = corePath.getScreenCTM();
      if (!ctm) return;
      const sampleFrac = clamp01(progress * (0.25 + Math.random() * 0.75));
      const pt = corePath.getPointAtLength(sampleFrac * totalLen);
      const screenPt = new DOMPoint(pt.x, pt.y).matrixTransform(ctm);

      const cx = window.innerWidth / 2;
      const cy = window.innerHeight / 2;
      const dx = screenPt.x - cx;
      const dy = screenPt.y - cy;
      const dist = Math.hypot(dx, dy) || 1;
      const speed = 42 + Math.random() * 95;
      const jitterAngle = (Math.random() - 0.5) * 1.1;
      const baseAngle = Math.atan2(dy, dx) + jitterAngle;

      sparks.push({
        x: screenPt.x + (Math.random() - 0.5) * 10,
        y: screenPt.y + (Math.random() - 0.5) * 10,
        vx: Math.cos(baseAngle) * speed + (dx / dist) * 20,
        vy: Math.sin(baseAngle) * speed - 18,
        size: 1.6 + Math.random() * 2.6,
        alpha: 0.85 + Math.random() * 0.15,
        life: 0,
        maxLife: 0.65 + Math.random() * 0.85,
        color: SPARK_COLORS[Math.floor(Math.random() * SPARK_COLORS.length)],
      });
    };

    const tick = (now: number) => {
      const elapsedMs = now - startTs;
      const dt = Math.min(0.05, (now - prevTs) / 1000);
      prevTs = now;
      const t = (elapsedMs / 1000) * TIME_SCALE;

      // Global fade-out phase (2.3s - 3.2s)
      const fadeOutT = easeInOutCubic((t - 2.3) / 0.9);
      const masterOpacity = 1 - fadeOutT;

      if (rootRef.current) {
        // 0.0s - 0.3s: dark backdrop condenses; 2.3s - 3.2s: fades cleanly
        const introBg = easeOutCubic(t / 0.3);
        const bgOpacity = t < 2.3 ? introBg : masterOpacity;
        rootRef.current.style.opacity = `${bgOpacity}`;
        rootRef.current.style.pointerEvents = t >= 2.3 ? "none" : "auto";
      }

      // Perimeter neon frame intensity across all 4 phases
      let frameIntensity = 0;
      if (t < 0.3) {
        frameIntensity = easeOutCubic(t / 0.3) * 0.45;
      } else if (t < 1.4) {
        // Rises to peak brightness as wave ignites
        frameIntensity = lerp(0.45, 1.0, easeOutCubic((t - 0.3) / 0.95));
      } else if (t < 2.3) {
        // Gentle Phoenix pulse
        frameIntensity = 0.78 + Math.sin((t - 1.4) * Math.PI * 2.2) * 0.14;
      } else {
        frameIntensity = 0.78 * masterOpacity;
      }

      if (frameRef.current) {
        const cyanAlpha = (0.38 * frameIntensity).toFixed(3);
        const blueAlpha = (0.32 * frameIntensity).toFixed(3);
        const indigoAlpha = (0.28 * frameIntensity).toFixed(3);
        const borderAlpha = (0.55 * frameIntensity).toFixed(3);
        frameRef.current.style.boxShadow = [
          `inset 0 0 28px rgba(0, 245, 255, ${cyanAlpha})`,
          `inset 0 0 84px rgba(37, 99, 235, ${blueAlpha})`,
          `inset 0 0 150px rgba(99, 102, 241, ${indigoAlpha})`,
        ].join(", ");
        frameRef.current.style.borderColor = `rgba(56, 189, 248, ${borderAlpha})`;
      }

      if (topLeftGlowRef.current) {
        topLeftGlowRef.current.style.opacity = `${clamp01(frameIntensity * 0.95)}`;
      }
      if (bottomRightGlowRef.current) {
        bottomRightGlowRef.current.style.opacity = `${clamp01(frameIntensity * 0.95)}`;
      }

      // Giant energy wave-note behind icon & text (0.3s - 2.3s)
      const drawT = easeOutCubic((t - 0.3) / 0.85);
      const scaleT = easeOutCubic((t - 0.3) / 1.1);
      const waveScale =
        t < 0.3
          ? 0.75
          : t < 1.4
            ? lerp(0.75, 1.15, scaleT)
            : lerp(1.15, 1.24, easeOutCubic((t - 1.4) / 0.9));

      let waveOpacity = 0;
      if (t >= 0.3 && t < 1.4) {
        waveOpacity = easeOutCubic((t - 0.3) / 0.35);
      } else if (t >= 1.4 && t < 2.3) {
        // Gently diffuses into neon glow while letting icon & text shine
        waveOpacity = lerp(1.0, 0.28, easeInOutCubic((t - 1.4) / 0.9));
      } else if (t >= 2.3) {
        waveOpacity = 0.28 * masterOpacity;
      }

      const dashOffset = totalLen * (1 - drawT);
      corePath.style.strokeDashoffset = `${dashOffset}`;
      bloomPath.style.strokeDashoffset = `${dashOffset}`;

      // Echo trails lag slightly behind main beam and expand outward
      const echo1Draw = easeOutCubic((t - 0.34) / 0.88);
      const echo2Draw = easeOutCubic((t - 0.38) / 0.92);
      const echo3Draw = easeOutCubic((t - 0.42) / 0.96);
      echo1.style.strokeDashoffset = `${totalLen * (1 - echo1Draw)}`;
      echo2.style.strokeDashoffset = `${totalLen * (1 - echo2Draw)}`;
      echo3.style.strokeDashoffset = `${totalLen * (1 - echo3Draw)}`;

      const echoFade =
        t < 1.4 ? 1.0 : lerp(1.0, 0.18, easeInOutCubic((t - 1.4) / 0.9));
      echo1.style.opacity = `${0.5 * echoFade * (t >= 2.3 ? masterOpacity : 1)}`;
      echo2.style.opacity = `${0.34 * echoFade * (t >= 2.3 ? masterOpacity : 1)}`;
      echo3.style.opacity = `${0.2 * echoFade * (t >= 2.3 ? masterOpacity : 1)}`;

      if (waveWrapRef.current) {
        waveWrapRef.current.style.transform = `scale(${waveScale.toFixed(4)})`;
        waveWrapRef.current.style.opacity = `${clamp01(waveOpacity)}`;
      }

      // Center Icon + WELCOME TO VOICEBIND
      if (centerRef.current) {
        let centerOpacity = 0;
        let centerScale = 0.88;
        if (t >= 0.3 && t < 1.4) {
          const p = easeOutCubic((t - 0.3) / 0.8);
          centerOpacity = p;
          centerScale = lerp(0.88, 1.0, p);
        } else if (t >= 1.4 && t < 2.3) {
          centerOpacity = 1;
          centerScale = 1.0;
        } else if (t >= 2.3) {
          centerOpacity = masterOpacity;
          centerScale = lerp(1.0, 1.02, fadeOutT);
        }
        centerRef.current.style.opacity = `${clamp01(centerOpacity)}`;
        centerRef.current.style.transform = `scale(${centerScale.toFixed(4)})`;
      }

      // Spawn 32 glowing sparks along the contour during 0.32s - 1.42s
      if (t >= 0.32 && t <= 1.42 && spawnedSparks < TARGET_SPARKS) {
        const expected = Math.floor(((t - 0.32) / 1.1) * TARGET_SPARKS);
        while (spawnedSparks < expected && spawnedSparks < TARGET_SPARKS) {
          spawnSparkAtWaveProgress(drawT);
          spawnedSparks++;
        }
      }

      // Render 60 FPS Canvas sparks
      if (ctx) {
        ctx.clearRect(0, 0, window.innerWidth, window.innerHeight);
        ctx.globalCompositeOperation = "lighter";
        for (let i = sparks.length - 1; i >= 0; i--) {
          const s = sparks[i];
          s.life += dt;
          if (s.life >= s.maxLife) {
            sparks.splice(i, 1);
            continue;
          }
          s.vx *= Math.pow(0.28, dt);
          s.vy *= Math.pow(0.32, dt);
          s.x += s.vx * dt;
          s.y += s.vy * dt;

          const lifeNorm = s.life / s.maxLife;
          const fade = Math.sin(lifeNorm * Math.PI) * s.alpha * masterOpacity;
          if (fade <= 0.01) continue;

          const glowRadius = s.size * 4.5;
          const grad = ctx.createRadialGradient(s.x, s.y, 0, s.x, s.y, glowRadius);
          grad.addColorStop(0, `rgba(255, 255, 255, ${fade})`);
          grad.addColorStop(0.28, hexToRgba(s.color, fade * 0.9));
          grad.addColorStop(1, hexToRgba(s.color, 0));

          ctx.fillStyle = grad;
          ctx.beginPath();
          ctx.arc(s.x, s.y, glowRadius, 0, Math.PI * 2);
          ctx.fill();
        }
        ctx.globalCompositeOperation = "source-over";
      }

      if (elapsedMs < TOTAL_DURATION_MS) {
        rafId = window.requestAnimationFrame(tick);
      } else {
        finishNow();
      }
    };

    rafId = window.requestAnimationFrame(tick);

    return () => {
      window.cancelAnimationFrame(rafId);
      window.removeEventListener("resize", resizeCanvas);
      window.removeEventListener("keydown", onKeyDown);
      rootEl?.removeEventListener("click", finishNow);
    };
  }, []);

  return (
    <div
      ref={rootRef}
      className="fixed inset-0 z-[9999] flex items-center justify-center overflow-hidden select-none cursor-pointer"
      style={{
        backgroundColor: "rgba(4, 7, 18, 0.88)",
        opacity: 0,
      }}
      aria-hidden="true"
    >
      {/* Top-Left Electric Cyan -> Sky Blue corner glow */}
      <div
        ref={topLeftGlowRef}
        className="pointer-events-none absolute -left-28 -top-28 h-[420px] w-[420px] rounded-full blur-[110px]"
        style={{
          background:
            "radial-gradient(circle, rgba(0, 245, 255, 0.48) 0%, rgba(56, 189, 248, 0.24) 45%, rgba(37, 99, 235, 0) 75%)",
          opacity: 0,
        }}
      />

      {/* Bottom-Right Deep Blue -> Indigo corner glow */}
      <div
        ref={bottomRightGlowRef}
        className="pointer-events-none absolute -bottom-28 -right-28 h-[440px] w-[440px] rounded-full blur-[115px]"
        style={{
          background:
            "radial-gradient(circle, rgba(99, 102, 241, 0.52) 0%, rgba(37, 99, 235, 0.28) 45%, rgba(0, 245, 255, 0) 75%)",
          opacity: 0,
        }}
      />

      {/* Perimeter neon frame */}
      <div
        ref={frameRef}
        className="pointer-events-none absolute inset-0 border border-transparent"
      />

      {/* Giant Energy Wave-Note behind center icon & text */}
      <div
        ref={waveWrapRef}
        className="pointer-events-none absolute inset-0 flex items-center justify-center"
        style={{
          transform: "scale(0.75)",
          opacity: 0,
          transformOrigin: "center center",
        }}
      >
        <svg
          viewBox="-3 -1 30 26"
          className="h-[min(56vh,430px)] w-[min(86vw,780px)] overflow-visible"
          fill="none"
          preserveAspectRatio="xMidYMid meet"
        >
          <defs>
            <linearGradient id="vbPhoenixWaveGrad" x1="0%" y1="50%" x2="100%" y2="50%">
              <stop offset="0%" stopColor="#00f5ff" />
              <stop offset="35%" stopColor="#38bdf8" />
              <stop offset="70%" stopColor="#2563eb" />
              <stop offset="100%" stopColor="#6366f1" />
            </linearGradient>

            <linearGradient id="vbPhoenixCoreGrad" x1="0%" y1="50%" x2="100%" y2="50%">
              <stop offset="0%" stopColor="#e0faff" />
              <stop offset="50%" stopColor="#ffffff" />
              <stop offset="100%" stopColor="#dbeafe" />
            </linearGradient>

            <filter id="vbPhoenixBloom" x="-45%" y="-45%" width="190%" height="190%">
              <feGaussianBlur stdDeviation="0.95" result="blurWide" />
              <feGaussianBlur stdDeviation="0.32" result="blurTight" />
              <feMerge>
                <feMergeNode in="blurWide" />
                <feMergeNode in="blurTight" />
                <feMergeNode in="SourceGraphic" />
              </feMerge>
            </filter>
          </defs>

          {/* Echo Trail 3 (widest indigo-cyan aura) */}
          <g transform="translate(12 12) scale(1.18 1.15) translate(-12 -12)">
            <path
              ref={echo3Ref}
              d={WAVE_PATH_D}
              stroke="#6366f1"
              strokeWidth="0.82"
              strokeLinecap="round"
              strokeLinejoin="round"
              filter="url(#vbPhoenixBloom)"
            />
          </g>

          {/* Echo Trail 2 (mid blue wave aura) */}
          <g transform="translate(12 12) scale(1.10 1.09) translate(-12 -12)">
            <path
              ref={echo2Ref}
              d={WAVE_PATH_D}
              stroke="#2563eb"
              strokeWidth="0.62"
              strokeLinecap="round"
              strokeLinejoin="round"
              filter="url(#vbPhoenixBloom)"
            />
          </g>

          {/* Echo Trail 1 (inner electric cyan trail) */}
          <g transform="translate(12 12) scale(1.045 1.045) translate(-12 -12)">
            <path
              ref={echo1Ref}
              d={WAVE_PATH_D}
              stroke="#38bdf8"
              strokeWidth="0.48"
              strokeLinecap="round"
              strokeLinejoin="round"
              filter="url(#vbPhoenixBloom)"
            />
          </g>

          {/* Primary Neon Bloom Beam */}
          <path
            ref={bloomPathRef}
            d={WAVE_PATH_D}
            stroke="url(#vbPhoenixWaveGrad)"
            strokeWidth="0.85"
            strokeLinecap="round"
            strokeLinejoin="round"
            filter="url(#vbPhoenixBloom)"
          />

          {/* Intense White Core Beam */}
          <path
            ref={corePathRef}
            d={WAVE_PATH_D}
            stroke="url(#vbPhoenixCoreGrad)"
            strokeWidth="0.24"
            strokeLinecap="round"
            strokeLinejoin="round"
          />
        </svg>
      </div>

      {/* 60 FPS HTML5 Canvas Sparks along wave contour */}
      <canvas ref={canvasRef} className="pointer-events-none absolute inset-0" />

      {/* Center Composition: App Icon + WELCOME TO VOICEBIND */}
      <div
        ref={centerRef}
        className="relative z-10 flex flex-col items-center text-center"
        style={{
          opacity: 0,
          transform: "scale(0.88)",
        }}
      >
        <div
          className="mb-5 flex items-center justify-center rounded-[22px] p-1"
          style={{
            filter:
              "drop-shadow(0 0 18px rgba(0, 245, 255, 0.58)) drop-shadow(0 0 42px rgba(99, 102, 241, 0.48))",
          }}
        >
          <img
            src={appIconUrl}
            alt="VoiceBind"
            className="h-[76px] w-[76px] rounded-[18px] object-contain"
            draggable={false}
          />
        </div>

        <div
          className="text-[11px] font-semibold uppercase tracking-[0.42em] text-white/85"
          style={{
            textShadow:
              "0 0 14px rgba(0, 245, 255, 0.55), 0 0 28px rgba(37, 99, 235, 0.5)",
          }}
        >
          WELCOME TO
        </div>

        <div
          className="mt-1.5 text-[34px] font-extrabold uppercase tracking-[0.22em] text-white leading-none"
          style={{
            textShadow:
              "0 0 18px rgba(56, 189, 248, 0.72), 0 0 44px rgba(99, 102, 241, 0.58)",
          }}
        >
          VOICEBIND
        </div>
      </div>
    </div>
  );
};

function hexToRgba(hex: string, alpha: number): string {
  const clean = hex.replace("#", "");
  const r = parseInt(clean.slice(0, 2), 16);
  const g = parseInt(clean.slice(2, 4), 16);
  const b = parseInt(clean.slice(4, 6), 16);
  return `rgba(${r}, ${g}, ${b}, ${clamp01(alpha)})`;
}
