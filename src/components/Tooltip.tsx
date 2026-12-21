import React, {
  useCallback,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
} from "react";
import { createPortal } from "react-dom";
import { HelpCircle } from "lucide-react";

export interface TooltipProps {
  title?: string;
  content: React.ReactNode;
  delayMs?: number;
  preferredPlacement?: "top" | "bottom";
  className?: string;
  children: React.ReactNode;
}

interface TooltipCoords {
  top: number;
  left: number;
  arrowLeft: number;
  placement: "top" | "bottom";
}

export const Tooltip: React.FC<TooltipProps> = ({
  title,
  content,
  delayMs = 220,
  preferredPlacement = "top",
  className = "",
  children,
}) => {
  const [mounted, setMounted] = useState(false);
  const [visible, setVisible] = useState(false);
  const [coords, setCoords] = useState<TooltipCoords>({
    top: 0,
    left: 0,
    arrowLeft: 24,
    placement: preferredPlacement,
  });

  const anchorRef = useRef<HTMLSpanElement | null>(null);
  const tipRef = useRef<HTMLDivElement | null>(null);
  const openTimerRef = useRef<number | null>(null);
  const closeTimerRef = useRef<number | null>(null);

  const clearTimers = useCallback(() => {
    if (openTimerRef.current !== null) {
      window.clearTimeout(openTimerRef.current);
      openTimerRef.current = null;
    }
    if (closeTimerRef.current !== null) {
      window.clearTimeout(closeTimerRef.current);
      closeTimerRef.current = null;
    }
  }, []);

  const updateCoords = useCallback(() => {
    const anchor = anchorRef.current;
    if (!anchor) return;

    const aRect = anchor.getBoundingClientRect();
    const tRect = tipRef.current?.getBoundingClientRect();
    const tipW = tRect?.width || 240;
    const tipH = tRect?.height || 64;

    const gap = 9;
    const margin = 12;

    const spaceAbove = aRect.top - margin - gap;
    const spaceBelow = window.innerHeight - margin - gap - aRect.bottom;

    let placement: "top" | "bottom" = preferredPlacement;
    if (preferredPlacement === "top" && spaceAbove < tipH && spaceBelow > spaceAbove) {
      placement = "bottom";
    } else if (preferredPlacement === "bottom" && spaceBelow < tipH && spaceAbove > spaceBelow) {
      placement = "top";
    }

    const rawTop = placement === "top" ? aRect.top - gap - tipH : aRect.bottom + gap;
    const top = Math.max(margin, Math.min(window.innerHeight - tipH - margin, rawTop));

    const centerX = aRect.left + aRect.width / 2;
    const left = Math.max(
      margin,
      Math.min(window.innerWidth - tipW - margin, centerX - tipW / 2)
    );
    const arrowLeft = Math.max(14, Math.min(tipW - 14, centerX - left));

    setCoords({ top, left, arrowLeft, placement });
  }, [preferredPlacement]);

  const show = useCallback(() => {
    clearTimers();
    openTimerRef.current = window.setTimeout(() => {
      openTimerRef.current = null;
      setMounted(true);
      window.requestAnimationFrame(() => {
        updateCoords();
        window.requestAnimationFrame(() => {
          setVisible(true);
        });
      });
    }, delayMs);
  }, [clearTimers, delayMs, updateCoords]);

  const hide = useCallback(() => {
    clearTimers();
    setVisible(false);
    closeTimerRef.current = window.setTimeout(() => {
      closeTimerRef.current = null;
      setMounted(false);
    }, 160);
  }, [clearTimers]);

  useEffect(() => clearTimers, [clearTimers]);

  useLayoutEffect(() => {
    if (!mounted) return;
    updateCoords();
  }, [mounted, title, content, updateCoords]);

  useEffect(() => {
    if (!mounted) return;
    const onScrollOrResize = () => hide();
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") hide();
    };
    window.addEventListener("scroll", onScrollOrResize, { capture: true, passive: true });
    window.addEventListener("resize", onScrollOrResize);
    window.addEventListener("keydown", onKeyDown);
    return () => {
      window.removeEventListener("scroll", onScrollOrResize, { capture: true });
      window.removeEventListener("resize", onScrollOrResize);
      window.removeEventListener("keydown", onKeyDown);
    };
  }, [mounted, hide]);

  const isTop = coords.placement === "top";

  return (
    <>
      <span
        ref={anchorRef}
        onMouseEnter={show}
        onMouseLeave={hide}
        onFocus={show}
        onBlur={hide}
        className={`inline-flex items-center ${className}`}
      >
        {children}
      </span>

      {mounted &&
        createPortal(
          <div
            ref={tipRef}
            role="tooltip"
            className="liquid-glass-tooltip pointer-events-none fixed z-[10000] max-w-[280px] rounded-xl px-3 py-2 text-left"
            style={{
              top: `${coords.top}px`,
              left: `${coords.left}px`,
              transformOrigin: isTop ? "bottom center" : "top center",
              opacity: visible ? 1 : 0,
              transform: visible
                ? "translateY(0) scale(1)"
                : isTop
                  ? "translateY(4px) scale(0.95)"
                  : "translateY(-4px) scale(0.95)",
              transition:
                "opacity 150ms cubic-bezier(0.16, 1, 0.3, 1), transform 150ms cubic-bezier(0.16, 1, 0.3, 1)",
            }}
          >
            {title && (
              <div className="mb-0.5 text-[11px] font-semibold tracking-tight text-white">
                {title}
              </div>
            )}
            <div className="text-[11px] leading-snug text-white/75">{content}</div>

            {/* Arrow pointing cleanly toward trigger */}
            <span
              className={`absolute h-2.5 w-2.5 -translate-x-1/2 rotate-45 bg-[#0c1121] ${
                isTop
                  ? "-bottom-[5px] border-r border-b border-[#64D2FF]/28"
                  : "-top-[5px] border-l border-t border-[#64D2FF]/28"
              }`}
              style={{ left: `${coords.arrowLeft}px` }}
            />
          </div>,
          document.body
        )}
    </>
  );
};

interface InfoHintProps {
  title?: string;
  content: React.ReactNode;
  preferredPlacement?: "top" | "bottom";
  iconClassName?: string;
}

export const InfoHint: React.FC<InfoHintProps> = ({
  title,
  content,
  preferredPlacement = "top",
  iconClassName = "",
}) => (
  <Tooltip title={title} content={content} preferredPlacement={preferredPlacement}>
    <span
      tabIndex={0}
      aria-label={title || "Help"}
      className={`inline-flex h-4 w-4 items-center justify-center rounded-full text-white/40 hover:text-[#64D2FF] focus:text-[#64D2FF] focus:outline-none transition-colors cursor-help ${iconClassName}`}
    >
      <HelpCircle className="h-3.5 w-3.5" />
    </span>
  </Tooltip>
);
