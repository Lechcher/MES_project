"use client";

/**
 * The embedded Telegram Web client, mounted in an iframe.
 *
 * The client loads from the configured isolated Telegram Web origin
 * (`NEXT_PUBLIC_TELEGRAM_WEB_ORIGIN`), never from the MES origin itself.
 * `?account=<slot>` tells it which of its own account slots to load, and the
 * slot's session material was hydrated into that origin's storage before
 * this frame mounts (the controller's `selectAccount`), so a restored account
 * connects with no login step.
 *
 * `?theme=<light|dark>` tells it which theme to paint in — the resolved MES
 * theme, captured once per mount (the frame is keyed by slot, so a new frame
 * boots in the current theme). A later theme change never touches the URL:
 * the live bridge re-themes the open client in place, because changing `src`
 * would reload the frame and reconnect the account.
 *
 * The frame is keyed by slot: switching accounts remounts it, which is the
 * client's own multi-account model — one tab per slot, each re-reading its
 * own stored session.
 *
 * When the isolated origin is not configured, the module renders a
 * configuration error instead of falling back to a same-origin embed — the
 * same-origin fallback would put Telegram session material on MES's origin
 * and re-introduce the localStorage exposure (M6).
 */

import { forwardRef, useImperativeHandle, useRef } from "react";
import type { ResolvedTheme } from "@/lib/mes/theme/config";
import { telegramWebBase } from "@/lib/telegram/session-bridge";

export interface ClientFrameProps {
  /** The mounted account's slot; `null` renders nothing. */
  slot: number | null;
  /** Accessible name for the frame, e.g. the account's name. */
  label: string;
  /** The resolved MES theme this frame boots in. */
  theme: ResolvedTheme;
}

/**
 * Cache-bust version for the frame URL. Bump whenever response headers for
 * the framed document change (e.g. its CSP): already-open tabs keep their
 * frame element (keyed by slot), and changing `src` is what forces the
 * browser to navigate the frame to a freshly-fetched document instead of
 * spinning on the stale one. The vendored client's service worker keys its
 * cache by full URL, query included, so a new version also bypasses any
 * poisoned cached shell. (v2: connect-src/script-src relaxation for the
 * Telegram data-center legs.)
 */
const TELEGRAM_FRAME_VERSION = "2";

export interface ClientFrameHandle {
  /** The underlying iframe element, or `null` when unmounted. */
  frame: HTMLIFrameElement | null;
}

const ClientFrameInner = forwardRef<ClientFrameHandle, ClientFrameProps>(
  ({ slot, label, theme }, ref) => {
    // Captured before the early return so the hook order is stable: a theme
    // change must not rebuild the URL of an already-mounted frame.
    const bootTheme = useRef(theme).current;

    // The effective client base, resolved through the same resolver the
    // session bridge binds postMessage to: on loopback dev hosts the page's
    // current port is adopted, so a non-default dev port still reaches the
    // client. Stable for the page's lifetime, so computing it per render
    // never changes an already-mounted frame's URL.
    const telegramBase = telegramWebBase();

    useImperativeHandle(ref, () => ({
      get frame() {
        return frameRef.current;
      },
    }));

    const frameRef = useRef<HTMLIFrameElement | null>(null);

    if (slot === null) return null;

    if (!telegramBase) {
      return (
        <div
          role="alert"
          className="py-8 text-sm text-destructive border border-destructive rounded bg-destructive/10 p-4"
        >
          Telegram module is not configured: the isolated Telegram Web origin
          (NEXT_PUBLIC_TELEGRAM_WEB_ORIGIN) is not set.
        </div>
      );
    }

    return (
      <iframe
        ref={frameRef}
        key={slot}
        data-telegram-frame=""
        src={`${telegramBase}/index.html?account=${slot}&theme=${bootTheme}&v=${TELEGRAM_FRAME_VERSION}`}
        title={label}
        // Telegram Web asks for camera and microphone for calls and for the
        // QR-login scan; without these the embedded client degrades.
        allow="camera; microphone; autoplay; clipboard-read; clipboard-write; display-capture; fullscreen"
        className="h-full min-h-[70vh] w-full border-0 bg-background"
        // Cross-origin embedding: MES cannot read the frame's storage, and the
        // frame cannot read MES's localStorage — session material never crosses
        // origins through DOM storage.
        sandbox="allow-scripts allow-same-origin allow-popups allow-forms"
      />
    );
  },
);

export const ClientFrame = ClientFrameInner;
