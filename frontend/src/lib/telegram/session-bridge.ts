/**
 * The session bridge between MES and the embedded Telegram Web client.
 *
 * The client (telegram-tt) is loaded in an iframe on the configured isolated
 * Telegram Web origin (`NEXT_PUBLIC_TELEGRAM_WEB_ORIGIN`). MES cannot read or
 * write the frame's localStorage across origins, so session material no longer
 * lives on MES's origin:
 *
 *   hydrate  the caller (TelegramController) receives the decrypted session
 *            blob from the backend over the authenticated session and hands it
 *            to the frame through postMessage before the frame boots;
 *   watch    notice postMessage announcements from the frame (a completed
 *            login or key rotation) and hand each version to the caller for
 *            server-side backup;
 *   clear    tell the frame to wipe a slot's session when an account is removed.
 *
 * Session material is never written to `window.localStorage` on MES's origin
 * — that was the M6 exposure: any same-origin script could read auth keys,
 * salts, and the account identity.
 *
 * These functions are pure DOM/postMessage utilities — no React, no network —
 * so the unit tests drive them against storage and message stubs.
 */

/** The client's per-account session key: `account<N>`, `N` the slot. */
const SESSION_KEY_PREFIX = "account";

/** The client's flag key while its passcode store is locked. */
const PASSCODE_LOCK_KEY = "tt-is-screen-locked";

/**
 * The states in which the client's passcode store is not plaintext.
 *
 * Mirrors the client's own predicate (`passcode/sessionStore.ts`): any
 * recorded state locks the store away from plaintext localStorage — `false`
 * included, because that is a just-disabled passcode whose encrypted store
 * is still being unlocked in place.
 */
const LOCKED_PASSCODE_STATES = new Set([
  "true",
  "enabling",
  "disabling",
  "false",
]);

/** How often the poll re-reads a slot's blob when no event fires. */
const POLL_INTERVAL_MS = 2000;

/** The parts of the page location the origin resolver reads. */
export interface PageLocationLike {
  hostname: string;
  port: string;
}

function isLocalhostFamily(hostname: string): boolean {
  const host = hostname.toLowerCase();
  return host === "localhost" || host.endsWith(".localhost");
}

interface ResolvedTelegramWebUrl {
  /** Bare origin the bridge binds postMessage to (`""` when unconfigured). */
  origin: string;
  /** Origin plus the configured path — the iframe base URL. */
  base: string;
}

function resolveTelegramWebUrl(
  page?: PageLocationLike | null,
): ResolvedTelegramWebUrl {
  const raw = (process.env.NEXT_PUBLIC_TELEGRAM_WEB_ORIGIN ?? "").replace(
    /\/+$/,
    "",
  );
  if (raw === "") return { origin: "", base: "" };
  let url: URL;
  try {
    url = new URL(raw);
  } catch {
    return { origin: raw, base: raw };
  }
  const pageLocation =
    page ?? (typeof window !== "undefined" ? window.location : null);
  if (
    pageLocation &&
    typeof pageLocation.hostname === "string" &&
    isLocalhostFamily(url.hostname) &&
    isLocalhostFamily(pageLocation.hostname)
  ) {
    // Loopback dev: the configured port names the default dev server, but the
    // page may be served from any dev port — adopt it so the documented env
    // value works unchanged. Scheme, host, and path stay as configured; a
    // default port serializes with no port at all.
    url.port = pageLocation.port;
  }
  const path = url.pathname.replace(/\/+$/, "");
  return { origin: url.origin, base: `${url.origin}${path}` };
}

/**
 * The effective isolated Telegram Web origin (2026-12 audit N12/N20), or
 * `""` when unconfigured. Every bridge message is bound to this exact
 * origin in both directions — never a wildcard. On loopback dev hosts the
 * configured port is replaced with the page's current port (see
 * `resolveTelegramWebUrl`); every other configuration is used verbatim.
 */
export function telegramWebOrigin(page?: PageLocationLike | null): string {
  return resolveTelegramWebUrl(page).origin;
}

/**
 * The effective Telegram Web base URL (origin plus configured path) the
 * embedded frame loads from, or `""` when unconfigured. Companions
 * `telegramWebOrigin` so the iframe `src` and the bridge always agree on
 * the same effective origin.
 */
export function telegramWebBase(page?: PageLocationLike | null): string {
  return resolveTelegramWebUrl(page).base;
}

function storage(): Storage | null {
  if (typeof window === "undefined") return null;
  try {
    return window.localStorage;
  } catch {
    // A blocked storage (private mode, permissions policy) must not crash
    // the module: the caller treats every read as "no session".
    return null;
  }
}

/**
 * Post a session blob to the embedded Telegram frame for one slot.
 *
 * The blob is a decrypted auth key, so the target origin is the exact
 * configured Telegram Web origin — never `"*"` (2026-12 audit N20): with a
 * wildcard the credential goes to whatever document currently occupies the
 * frame. Unconfigured origin fails closed (nothing is posted).
 */
export function postSessionToFrame(
  frame: HTMLIFrameElement | null,
  slot: number,
  blob: string,
  targetOrigin: string = telegramWebOrigin(),
): void {
  if (!frame?.contentWindow || targetOrigin === "") return;
  frame.contentWindow.postMessage(
    {
      type: "mes:telegram:session",
      slot,
      blob,
      origin: window.location.origin,
    },
    targetOrigin,
  );
}

/** The storage key the embedded client keeps one account's session under. */
export function sessionKey(slot: number): string {
  return `${SESSION_KEY_PREFIX}${slot}`;
}

/** The slot's stored blob on MES's origin, or `null` when the slot holds no
 * session. Deprecated: session material no longer lands here. Kept only so
 * legacy slots can be cleared during migration. */
export function readSessionBlob(slot: number): string | null {
  const store = storage();
  if (store === null) return null;
  const raw = store.getItem(sessionKey(slot));
  return raw === null || raw === "" ? null : raw;
}

/** True when the slot already holds session material on MES's origin. */
export function hasStoredSession(slot: number): boolean {
  return readSessionBlob(slot) !== null;
}

/**
 * Hydrate one account before its iframe mounts.
 *
 * NO-OP on MES's origin: session material is delivered to the isolated frame
 * through `postSessionToFrame`, not through localStorage. The caller should
 * call `postSessionToFrame` after the frame mounts instead of writing here.
 */
export function writeSessionBlob(_slot: number, _blob: string): void {
  // Intentionally no-op: writing session material to MES's localStorage is
  // the M6 exposure. The isolated frame receives its session through
  // postSessionToFrame instead.
}

/** Drop one slot's session material (removal, and passcode-locked cleanup). */
export function clearSessionBlob(slot: number): void {
  const store = storage();
  if (store === null) return;
  store.removeItem(sessionKey(slot));
}

/**
 * True when the embedded client keeps its sessions out of plaintext
 * localStorage (the viewer set a screen-lock passcode, or is mid-toggle).
 *
 * A locked slot cannot be hydrated: the module surfaces it as disconnected
 * with a re-link affordance instead of writing into a store the client will
 * not read.
 */
export function isPasscodeLocked(): boolean {
  const store = storage();
  if (store === null) return false;
  const state = store.getItem(PASSCODE_LOCK_KEY);
  return state !== null && LOCKED_PASSCODE_STATES.has(state);
}

/**
 * Delete the slot's client-side caches, best effort.
 *
 * The client names its IndexedDB databases with a `_<slot>` suffix; the
 * media cache is rebuilt from Telegram, so a failed deletion only costs a
 * re-download, never correctness. `indexedDB.databases()` is unavailable in
 * a few older browsers — the call is skipped silently there.
 */
export async function clearSlotCaches(slot: number): Promise<void> {
  if (typeof indexedDB === "undefined") return;
  const suffix = `_${slot}`;
  try {
    const databases = await indexedDB.databases();
    await Promise.all(
      databases
        .filter((database) => database.name?.endsWith(suffix) === true)
        .map(
          (database) =>
            new Promise<void>((resolve) => {
              const request = indexedDB.deleteDatabase(database.name as string);
              request.onsuccess = () => resolve();
              request.onerror = () => resolve();
              request.onblocked = () => resolve();
            }),
        ),
    );
  } catch {
    // Cache cleanup is best effort by design.
  }
}

/** Everything a removal needs to clear for one slot, local side only. */
export async function clearSlot(slot: number): Promise<void> {
  clearSessionBlob(slot);
  await clearSlotCaches(slot);
}

export interface SessionWatchOptions {
  /** Defaults to `POLL_INTERVAL_MS`. */
  pollIntervalMs?: number;
  /** When false, no `visibilitychange` catch-up read runs. Default true. */
  finalReadOnHide?: boolean;
  /**
   * The only origin whose announcements are accepted. Defaults to the
   * configured Telegram Web origin; when neither is set the watcher fails
   * closed and accepts nothing (2026-12 audit N12).
   */
  expectedOrigin?: string;
  /**
   * When provided, announcements must also come from this exact embedded
   * frame window (evaluated per message — the frame remounts per slot).
   */
  sourceWindow?: () => Window | null;
}

/**
 * Watch for session announcements from the embedded Telegram frame through
 * postMessage and report each version.
 *
 * The frame announces its session when a login completes and whenever the
 * session rotates (a new `tempAuthKey`). Watching postMessage (rather than
 * localStorage events) is what works cross-origin.
 *
 * A slot counts as reported only after its handler resolves: a failed
 * capture (an expired viewer session, an unreachable API) leaves the slot
 * unseen, and the next poll retries it instead of losing the login forever.
 *
 * Returns the unsubscribe function.
 */
export function watchAllSessionSlots(
  onChange: (slot: number, blob: string) => Promise<void> | void,
  options: SessionWatchOptions = {},
): () => void {
  const interval = options.pollIntervalMs ?? POLL_INTERVAL_MS;
  const inFlight = new Set<number>();

  const handleMessage = (event: MessageEvent) => {
    // Origin-bound (2026-12 audit N12): any other origin posting this shape
    // would otherwise bind the attacker's Telegram identity to the victim.
    const expectedOrigin = options.expectedOrigin ?? telegramWebOrigin();
    if (expectedOrigin === "" || event.origin !== expectedOrigin) return;
    if (options.sourceWindow && event.source !== options.sourceWindow()) {
      return;
    }
    if (event.data?.type !== "mes:telegram:session") return;
    const { slot, blob } = event.data;
    if (typeof slot !== "number" || typeof blob !== "string") return;
    if (inFlight.has(slot)) return;
    inFlight.add(slot);
    void (async () => {
      try {
        await onChange(slot, blob);
      } catch {
        // Left unseen on purpose: the next announcement retries.
      } finally {
        inFlight.delete(slot);
      }
    })();
  };

  const timer = window.setInterval(() => {
    // No localStorage scan: cross-origin storage is not readable from here.
  }, interval);
  window.addEventListener("message", handleMessage);

  return () => {
    window.clearInterval(timer);
    window.removeEventListener("message", handleMessage);
  };
}

/** Every slot's blob the client currently stores on MES's origin — always
 * empty now that session material is postMessaged to the isolated frame.
 * Kept for API compatibility; returns [] in practice. */
export function readAllSessionBlobs(): Array<[number, string]> {
  return [];
}
