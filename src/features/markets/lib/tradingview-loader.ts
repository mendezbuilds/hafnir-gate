export interface TradingViewWidgetInstance {
  remove: () => void;
  onChartReady?: (cb: () => void) => void;
}

export interface TradingViewWidgetOptions {
  symbol: string;
  interval: string;
  container: HTMLElement;
  datafeed: unknown;
  library_path: string;
  locale?: string;
  theme?: "light" | "dark";
  autosize?: boolean;
  fullscreen?: boolean;
  toolbar_bg?: string;
  disabled_features?: string[];
  enabled_features?: string[];
  overrides?: Record<string, string | number | boolean>;
  studies_overrides?: Record<string, string | number | boolean>;
  loading_screen?: { backgroundColor: string; foregroundColor: string };
  client_id?: string;
  user_id?: string;
  custom_css_url?: string;
}

export interface TradingViewGlobal {
  widget: new (options: TradingViewWidgetOptions) => TradingViewWidgetInstance;
}

declare global {
  interface Window {
    TradingView?: TradingViewGlobal;
  }
}

const DEFAULT_LIBRARY_PATH = "/charting_library/";

export function getTradingViewLibraryPath(): string {
  const raw = process.env.NEXT_PUBLIC_TRADINGVIEW_LIBRARY_PATH?.trim();
  if (!raw) return DEFAULT_LIBRARY_PATH;
  return raw.endsWith("/") ? raw : `${raw}/`;
}

/**
 * Avoids 404 console spam and test failures before the licensed library bundle is dropped
 * into `public/charting_library/`. Automatically activates when either:
 * 1) `window.TradingView.widget` is already loaded on the page, or
 * 2) `NEXT_PUBLIC_TRADINGVIEW_ADVANCED_ENABLED="true"` is set.
 */
export function isTradingViewAdvancedConfigured(): boolean {
  if (typeof window !== "undefined" && typeof window.TradingView?.widget === "function") {
    return true;
  }
  return (
    process.env.NEXT_PUBLIC_TRADINGVIEW_ADVANCED_ENABLED?.trim().toLowerCase() ===
    "true"
  );
}

let loaderPromise: Promise<TradingViewGlobal> | null = null;

function appendScript(src: string): Promise<void> {
  return new Promise((resolve, reject) => {
    const existing = document.querySelector<HTMLScriptElement>(
      `script[data-hafnir-tv-src="${src}"]`,
    );
    if (existing) {
      if (typeof window.TradingView?.widget === "function") {
        resolve();
        return;
      }
      existing.addEventListener("load", () => resolve(), { once: true });
      existing.addEventListener(
        "error",
        () => reject(new Error(`Failed to load ${src}`)),
        { once: true },
      );
      return;
    }

    const script = document.createElement("script");
    script.src = src;
    script.async = true;
    script.dataset.hafnirTvSrc = src;
    script.onload = () => resolve();
    script.onerror = () => reject(new Error(`Failed to load ${src}`));
    document.head.appendChild(script);
  });
}

/**
 * Loads the self-hosted TradingView Charting Library once per browser session.
 * Supports both modern `charting_library.standalone.js` and legacy `charting_library.js`.
 */
export function loadTradingViewLibrary(): Promise<TradingViewGlobal> {
  if (typeof window === "undefined") {
    return Promise.reject(new Error("TradingView requires a browser environment."));
  }
  if (typeof window.TradingView?.widget === "function") {
    return Promise.resolve(window.TradingView);
  }
  if (loaderPromise) {
    return loaderPromise;
  }

  const basePath = getTradingViewLibraryPath();
  const candidates = [
    `${basePath}charting_library.standalone.js`,
    `${basePath}charting_library.js`,
  ];

  loaderPromise = (async () => {
    let lastError: Error | null = null;
    for (const src of candidates) {
      try {
        await appendScript(src);
        if (typeof window.TradingView?.widget === "function") {
          return window.TradingView;
        }
      } catch (err) {
        lastError = err instanceof Error ? err : new Error(String(err));
      }
    }
    loaderPromise = null;
    throw (
      lastError ??
      new Error(
        `TradingView Charting Library not found under ${basePath}. Drop the licensed library files into public${basePath}.`,
      )
    );
  })();

  return loaderPromise;
}
