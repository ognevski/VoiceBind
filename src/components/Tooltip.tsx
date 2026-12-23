import React, {
  useCallback,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
} from "react";
import { createPortal } from "react-dom";
import { HelpCircle } from "lucide-react";

export type TooltipPlacement = "top" | "bottom" | "left" | "right";

export interface TooltipProps {
  title?: string;
  content: React.ReactNode;
  delayMs?: number;
  side?: TooltipPlacement;
  preferredPlacement?: TooltipPlacement;
  className?: string;
  children: React.ReactNode;
}

interface TooltipCoords {
  top: number;
  left: number;
  arrowPos: number;
  placement: TooltipPlacement;
}

const DEFAULT_DELAY_MS = 350;
const EDGE_MARGIN = 10;
const TRIGGER_GAP = 8;

export const Tooltip: React.FC<TooltipProps> = ({
  title,
  content,
  delayMs = DEFAULT_DELAY_MS,
  side,
  preferredPlacement = "top",
  className = "",
  children,
}) => {
  const targetSide = side ?? preferredPlacement;
  const [mounted, setMounted] = useState(false);
  const [visible, setVisible] = useState(false);
  const [coords, setCoords] = useState<TooltipCoords>({
    top: 0,
    left: 0,
    arrowPos: 24,
    placement: targetSide,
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
    const tipW = tRect?.width || 220;
    const tipH = tRect?.height || 40;

    const spaceAbove = aRect.top - EDGE_MARGIN - TRIGGER_GAP;
    const spaceBelow = window.innerHeight - EDGE_MARGIN - TRIGGER_GAP - aRect.bottom;
    const spaceLeft = aRect.left - EDGE_MARGIN - TRIGGER_GAP;
    const spaceRight = window.innerWidth - EDGE_MARGIN - TRIGGER_GAP - aRect.right;

    let placement: TooltipPlacement = targetSide;
    if (placement === "top" && spaceAbove < tipH && spaceBelow > spaceAbove) {
      placement = "bottom";
    } else if (placement === "bottom" && spaceBelow < tipH && spaceAbove > spaceBelow) {
      placement = "top";
    } else if (placement === "right" && spaceRight < tipW && spaceLeft > spaceRight) {
      placement = "left";
    } else if (placement === "left" && spaceLeft < tipW && spaceRight > spaceLeft) {
      placement = "right";
    }

    const centerX = aRect.left + aRect.width / 2;
    const centerY = aRect.top + aRect.height / 2;

    if (placement === "left" || placement === "right") {
      const rawLeft =
        placement === "right" ? aRect.right + TRIGGER_GAP : aRect.left - TRIGGER_GAP - tipW;
      const left = Math.max(
        EDGE_MARGIN,
        Math.min(window.innerWidth - tipW - EDGE_MARGIN, rawLeft)
      );
      const top = Math.max(
        EDGE_MARGIN,
        Math.min(window.innerHeight - tipH - EDGE_MARGIN, centerY - tipH / 2)
      );
      const arrowPos = Math.max(10, Math.min(tipH - 10, centerY - top));
      setCoords({ top, left, arrowPos, placement });
      return;
    }

    const rawTop =
      placement === "top" ? aRect.top - TRIGGER_GAP - tipH : aRect.bottom + TRIGGER_GAP;
    const top = Math.max(
      EDGE_MARGIN,
      Math.min(window.innerHeight - tipH - EDGE_MARGIN, rawTop)
    );
    const left = Math.max(
      EDGE_MARGIN,
      Math.min(window.innerWidth - tipW - EDGE_MARGIN, centerX - tipW / 2)
    );
    const arrowPos = Math.max(12, Math.min(tipW - 12, centerX - left));
    setCoords({ top, left, arrowPos, placement });
  }, [targetSide]);

  const show = useCallback(() => {
    if (!content) return;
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
  }, [clearTimers, content, delayMs, updateCoords]);

  const hide = useCallback(
    (immediate = false) => {
      clearTimers();
      setVisible(false);
      if (immediate) {
        setMounted(false);
        return;
      }
      closeTimerRef.current = window.setTimeout(() => {
        closeTimerRef.current = null;
        setMounted(false);
      }, 140);
    },
    [clearTimers]
  );

  useEffect(() => clearTimers, [clearTimers]);

  useLayoutEffect(() => {
    if (!mounted) return;
    updateCoords();
  }, [mounted, title, content, updateCoords]);

  useEffect(() => {
    if (!mounted) return;
    const onScrollOrResize = () => hide(true);
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") hide(true);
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

  if (!content) {
    return <>{children}</>;
  }

  const originMap: Record<TooltipPlacement, string> = {
    top: "bottom center",
    bottom: "top center",
    left: "right center",
    right: "left center",
  };

  const hiddenOffsetMap: Record<TooltipPlacement, string> = {
    top: "translateY(4px) scale(0.95)",
    bottom: "translateY(-4px) scale(0.95)",
    left: "translateX(4px) scale(0.95)",
    right: "translateX(-4px) scale(0.95)",
  };

  const arrowStyle: React.CSSProperties =
    coords.placement === "top" || coords.placement === "bottom"
      ? { left: `${coords.arrowPos}px` }
      : { top: `${coords.arrowPos}px` };

  const arrowClassMap: Record<TooltipPlacement, string> = {
    top: "-bottom-[5px] -translate-x-1/2 border-r border-b",
    bottom: "-top-[5px] -translate-x-1/2 border-l border-t",
    left: "-right-[5px] -translate-y-1/2 border-r border-t",
    right: "-left-[5px] -translate-y-1/2 border-l border-b",
  };

  return (
    <>
      <span
        ref={anchorRef}
        onMouseEnter={show}
        onMouseLeave={() => hide(false)}
        onMouseDown={() => hide(true)}
        onFocus={show}
        onBlur={() => hide(true)}
        className={`inline-flex items-center ${className}`}
      >
        {children}
      </span>

      {mounted &&
        createPortal(
          <div
            ref={tipRef}
            role="tooltip"
            className={`liquid-glass-tooltip pointer-events-none fixed z-[9999] rounded-xl text-left ${
              title ? "max-w-[280px] px-3 py-2" : "max-w-[250px] px-2.5 py-1.5"
            }`}
            style={{
              top: `${coords.top}px`,
              left: `${coords.left}px`,
              transformOrigin: originMap[coords.placement],
              opacity: visible ? 1 : 0,
              transform: visible
                ? "translate3d(0, 0, 0) scale(1)"
                : hiddenOffsetMap[coords.placement],
              transition:
                "opacity 140ms cubic-bezier(0.16, 1, 0.3, 1), transform 140ms cubic-bezier(0.16, 1, 0.3, 1)",
            }}
          >
            {title && (
              <div className="mb-0.5 text-[11px] font-semibold tracking-tight text-white">
                {title}
              </div>
            )}
            <div className="text-[11px] leading-snug text-white/80">{content}</div>

            <span
              className={`absolute h-2.5 w-2.5 rotate-45 bg-[#0c1121] border-[#64D2FF]/28 ${
                arrowClassMap[coords.placement]
              }`}
              style={arrowStyle}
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
  side?: TooltipPlacement;
  preferredPlacement?: TooltipPlacement;
  iconClassName?: string;
}

export const InfoHint: React.FC<InfoHintProps> = ({
  title,
  content,
  side,
  preferredPlacement = "top",
  iconClassName = "",
}) => (
  <Tooltip
    title={title}
    content={content}
    side={side}
    preferredPlacement={preferredPlacement}
  >
    <span
      tabIndex={0}
      aria-label={title || "Help"}
      className={`inline-flex h-4 w-4 items-center justify-center rounded-full text-white/40 hover:text-[#64D2FF] focus:text-[#64D2FF] focus:outline-none transition-colors cursor-help ${iconClassName}`}
    >
      <HelpCircle className="h-3.5 w-3.5" />
    </span>
  </Tooltip>
);
