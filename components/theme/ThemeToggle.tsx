"use client";

import { useTheme } from "next-themes";
import { useEffect, useState, type MouseEvent } from "react";
import { flushSync } from "react-dom";

type ThemeName = "light" | "dark";

type ViewTransitionLike = { ready: Promise<void>; finished?: Promise<void> };
type DocumentWithStartViewTransition = Document & {
  startViewTransition?: (update: () => void) => ViewTransitionLike;
};
type AnimationOptionsWithPseudoElement = KeyframeAnimationOptions & {
  pseudoElement: string;
};

const THEME_TRANSITION_DURATION_MS = 500;
const THEME_TRANSITION_EASING = "cubic-bezier(0.22, 1, 0.36, 1)";

function canAnimateThemeChange() {
  return (
    typeof document !== "undefined" &&
    typeof window !== "undefined" &&
    "startViewTransition" in document &&
    !window.matchMedia("(prefers-reduced-motion: reduce)").matches
  );
}

function applyThemeClass(theme: ThemeName) {
  const root = document.documentElement;
  root.classList.remove("light", "dark");
  root.classList.add(theme);
  root.style.colorScheme = theme;
}

// Percentage-based geometry: Chromium can misplace pixel clip-path coordinates
// by 1/devicePixelRatio when compositing the root snapshot on high-DPI displays,
// so both the origin and radius are expressed relative to the viewport.
function getRevealGeometry(button: HTMLElement) {
  const rect = button.getBoundingClientRect();
  const x = rect.left + rect.width / 2;
  const y = rect.top + rect.height / 2;
  const xPercent = (x / window.innerWidth) * 100;
  const yPercent = (y / window.innerHeight) * 100;
  const radius = Math.hypot(
    Math.max(x, window.innerWidth - x),
    Math.max(y, window.innerHeight - y),
  );
  const percentageReference = Math.hypot(window.innerWidth, window.innerHeight) / Math.SQRT2;
  const radiusPercent = (radius / percentageReference) * 100;
  return { xPercent, yPercent, radiusPercent };
}

export function ThemeToggle() {
  const { resolvedTheme, setTheme } = useTheme();
  const [mounted, setMounted] = useState(false);

  useEffect(() => {
    setMounted(true);
  }, []);

  if (!mounted || !resolvedTheme) {
    return <div className="h-9 w-9" aria-hidden="true" />;
  }

  const isDark = resolvedTheme === "dark";
  const nextTheme: ThemeName = isDark ? "light" : "dark";

  const toggleTheme = (event: MouseEvent<HTMLButtonElement>) => {
    if (!canAnimateThemeChange()) {
      setTheme(nextTheme);
      return;
    }

    // Anchor on the button's center, not the pointer: keyboard activation
    // reports (0,0) and clicks can land off-center.
    const { xPercent, yPercent, radiusPercent } = getRevealGeometry(event.currentTarget);
    const documentWithTransition = document as DocumentWithStartViewTransition;
    const transition = documentWithTransition.startViewTransition?.(() => {
      flushSync(() => {
        // next-themes applies the html class in an effect; set it immediately so
        // the view transition snapshots the target palette instead of the old one.
        applyThemeClass(nextTheme);
        setTheme(nextTheme);
      });
    });

    if (!transition) {
      setTheme(nextTheme);
      return;
    }

    // Suppress descendant color/hover transitions while the reveal repaints the
    // whole page; restored when the view transition settles (or on a timeout
    // fallback slightly longer than the animation).
    const root = document.documentElement;
    root.setAttribute("data-theme-anim", "");
    let cleared = false;
    const clearAnimFlag = () => {
      if (cleared) return;
      cleared = true;
      root.removeAttribute("data-theme-anim");
    };
    const animFlagTimeout = window.setTimeout(clearAnimFlag, THEME_TRANSITION_DURATION_MS + 150);
    void transition.finished
      ?.then(() => {
        window.clearTimeout(animFlagTimeout);
        clearAnimFlag();
      })
      .catch(() => {
        window.clearTimeout(animFlagTimeout);
        clearAnimFlag();
      });

    void transition.ready
      .then(() => {
        document.documentElement.animate(
          {
            clipPath: [
              `circle(0% at ${xPercent}% ${yPercent}%)`,
              `circle(${radiusPercent}% at ${xPercent}% ${yPercent}%)`,
            ],
          },
          {
            duration: THEME_TRANSITION_DURATION_MS,
            easing: THEME_TRANSITION_EASING,
            pseudoElement: "::view-transition-new(root)",
          } as AnimationOptionsWithPseudoElement,
        );
      })
      .catch(() => {
        // Ignore browsers that expose the API but reject custom pseudo-element animation.
      });
  };

  return (
    <button
      type="button"
      onClick={toggleTheme}
      className="relative flex h-9 w-9 items-center justify-center text-[var(--color-muted)] transition-colors hover:text-[var(--color-fg)] active:scale-[0.96]"
      aria-label="toggle theme"
      title="toggle light / dark"
    >
      {/* crossfade sun <-> moon, no framer-motion */}
      <span className="sx-themeicon" data-show={isDark ? "sun" : "moon"} aria-hidden="true">
        <svg
          className="sx-sun"
          xmlns="http://www.w3.org/2000/svg"
          width="16"
          height="16"
          viewBox="0 0 24 24"
          fill="none"
          stroke="currentColor"
          strokeWidth="1.5"
          strokeLinecap="round"
          strokeLinejoin="round"
        >
          <circle cx="12" cy="12" r="4" />
          <path d="M12 2v2" />
          <path d="M12 20v2" />
          <path d="m4.93 4.93 1.41 1.41" />
          <path d="m17.66 17.66 1.41 1.41" />
          <path d="M2 12h2" />
          <path d="M20 12h2" />
          <path d="m6.34 17.66-1.41 1.41" />
          <path d="m19.07 4.93-1.41 1.41" />
        </svg>
        <svg
          className="sx-moon"
          xmlns="http://www.w3.org/2000/svg"
          width="16"
          height="16"
          viewBox="0 0 24 24"
          fill="none"
          stroke="currentColor"
          strokeWidth="1.5"
          strokeLinecap="round"
          strokeLinejoin="round"
        >
          <path d="M12 3a6 6 0 0 0 9 9 9 9 0 1 1-9-9Z" />
        </svg>
      </span>
    </button>
  );
}
