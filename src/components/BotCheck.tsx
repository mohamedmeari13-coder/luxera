"use client";

import {
  createContext,
  useContext,
  useEffect,
  useRef,
  useState,
  type ReactNode,
} from "react";

/*
 * Cloudflare Turnstile on a form. Usually nothing shows: the check runs in the background and
 * fills a hidden field. Cloudflare shows its box only when it needs the visitor to click.
 *
 * Its script is added by this code (which carries the page's nonce), so the page's script policy
 * trusts it ('strict-dynamic'). Nothing loads while the bot check is off.
 */

type Turnstile = {
  render: (container: HTMLElement, options: Record<string, unknown>) => string;
  reset: (widgetId: string) => void;
  remove: (widgetId: string) => void;
};

declare global {
  interface Window {
    turnstile?: Turnstile;
  }
}

const SCRIPT =
  "https://challenges.cloudflare.com/turnstile/v0/api.js?render=explicit";
let loading: Promise<Turnstile> | null = null;

function loadTurnstile(): Promise<Turnstile> {
  if (window.turnstile) return Promise.resolve(window.turnstile);
  loading ??= new Promise<Turnstile>((resolve, reject) => {
    const script = document.createElement("script");
    script.src = SCRIPT;
    script.async = true;
    script.onload = () =>
      window.turnstile
        ? resolve(window.turnstile)
        : reject(new Error("Turnstile missing"));
    script.onerror = () => {
      loading = null;
      reject(new Error("Turnstile did not load"));
    };
    document.head.appendChild(script);
  });
  return loading;
}

const Settings = createContext<{ siteKey: string | null; lang: string }>({
  siteKey: null,
  lang: "auto",
});

/** Given once, in the store's layout: the public site key, or null while the check is off. */
export function BotCheckProvider({
  siteKey,
  lang,
  children,
}: {
  siteKey: string | null;
  lang: string;
  children: ReactNode;
}) {
  return (
    <Settings.Provider value={{ siteKey, lang }}>{children}</Settings.Provider>
  );
}

export function BotCheck({
  action,
  resetSignal,
  lazy = false,
}: {
  /** The form's name; the server refuses a token made for another form. */
  action: string;
  /** Changes after each try, so the used token is replaced by a fresh one. */
  resetSignal?: unknown;
  /** Start only when the visitor first uses the form (for a form on every page). */
  lazy?: boolean;
}) {
  const { siteKey, lang } = useContext(Settings);
  const box = useRef<HTMLDivElement>(null);
  const widget = useRef<string | null>(null);
  const [token, setToken] = useState("");
  const [active, setActive] = useState(!lazy);

  useEffect(() => {
    if (!siteKey || active) return;
    const form = box.current?.closest("form");
    if (!form) return;
    const start = () => setActive(true);
    form.addEventListener("focusin", start, { once: true });
    return () => form.removeEventListener("focusin", start);
  }, [siteKey, active]);

  useEffect(() => {
    if (!siteKey || !active) return;
    let cancelled = false;
    loadTurnstile()
      .then((turnstile) => {
        if (cancelled || !box.current) return;
        widget.current = turnstile.render(box.current, {
          sitekey: siteKey,
          action,
          language: lang,
          theme: "light",
          appearance: "interaction-only",
          "response-field": false,
          callback: (value: string) => setToken(value),
          "expired-callback": () => setToken(""),
          "error-callback": () => setToken(""),
        });
      })
      .catch(() => setToken(""));
    return () => {
      cancelled = true;
      if (widget.current) window.turnstile?.remove(widget.current);
      widget.current = null;
    };
  }, [siteKey, active, action, lang]);

  useEffect(() => {
    if (resetSignal === undefined || !widget.current) return;
    setToken("");
    window.turnstile?.reset(widget.current);
  }, [resetSignal]);

  if (!siteKey) return null;
  return (
    <>
      <div ref={box} className="empty:hidden" />
      <input type="hidden" name="botcheck" value={token} />
    </>
  );
}
