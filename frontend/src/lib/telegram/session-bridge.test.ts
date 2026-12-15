/**
 * Session bridge tests — the MES ↔ embedded Telegram client seam.
 *
 * The bridge now keeps session material off MES's origin: MES reads and clears
 * only legacy localStorage slots, while live sessions travel to the isolated
 * frame over postMessage. These tests pin that contract with a minimal
 * window/document stub: no MES write, no localStorage scan, and postMessage
 * announcements are what the watcher backs up.
 */

import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import {
  clearSessionBlob,
  clearSlot,
  clearSlotCaches,
  hasStoredSession,
  isPasscodeLocked,
  postSessionToFrame,
  readAllSessionBlobs,
  readSessionBlob,
  sessionKey,
  telegramWebBase,
  telegramWebOrigin,
  watchAllSessionSlots,
  writeSessionBlob,
} from "./session-bridge";

class FakeStorage {
  private readonly values = new Map<string, string>();

  get length(): number {
    return this.values.size;
  }

  key(index: number): string | null {
    return [...this.values.keys()][index] ?? null;
  }

  getItem(key: string): string | null {
    return this.values.get(key) ?? null;
  }

  setItem(key: string, value: string): void {
    this.values.set(key, value);
  }

  removeItem(key: string): void {
    this.values.delete(key);
  }
}

let store: FakeStorage;
let listeners: Map<string, Set<(event: unknown) => void>>;
/** Live fake timers, as ids → handler; `runTimers` fires the live ones. */
let liveTimers: Map<number, () => void>;
let nextTimerId: number;

function runTimers(): void {
  for (const timer of [...liveTimers.values()]) timer();
}

/** The isolated frame's origin in tests (2026-12 audit N12). */
const FRAME_ORIGIN = "https://telegram.test";

/** A session announcement from the isolated frame, as postMessage delivers it. */
function announceFrameSession(
  slot: number,
  blob: string,
  extras: { origin?: string; source?: unknown } = {},
): void {
  for (const listener of listeners.get("message") ?? []) {
    listener({
      data: { type: "mes:telegram:session", slot, blob },
      origin: extras.origin ?? FRAME_ORIGIN,
      source: extras.source ?? null,
    });
  }
}

beforeEach(() => {
  process.env.NEXT_PUBLIC_TELEGRAM_WEB_ORIGIN = FRAME_ORIGIN;
  store = new FakeStorage();
  listeners = new Map();
  liveTimers = new Map();
  nextTimerId = 1;
  const addEventListener = (
    type: string,
    listener: (event: unknown) => void,
  ) => {
    const set = listeners.get(type) ?? new Set();
    set.add(listener);
    listeners.set(type, set);
  };
  const removeEventListener = (
    type: string,
    listener: (event: unknown) => void,
  ) => {
    listeners.get(type)?.delete(listener);
  };
  // biome-ignore lint/suspicious/noExplicitAny: minimal window stub
  (globalThis as any).window = {
    localStorage: store,
    location: { origin: "https://mes.test" },
    addEventListener,
    removeEventListener,
    setInterval: (handler: () => void) => {
      const id = nextTimerId;
      nextTimerId += 1;
      liveTimers.set(id, handler);
      return id;
    },
    clearInterval: (id: number) => {
      liveTimers.delete(id);
    },
  };
  // biome-ignore lint/suspicious/noExplicitAny: minimal document stub
  (globalThis as any).document = {
    visibilityState: "visible",
    addEventListener,
    removeEventListener,
  };
});

afterEach(() => {
  delete process.env.NEXT_PUBLIC_TELEGRAM_WEB_ORIGIN;
  // biome-ignore lint/suspicious/noExplicitAny: resetting the stub
  (globalThis as any).window = undefined;
  // biome-ignore lint/suspicious/noExplicitAny: resetting the stub
  (globalThis as any).document = undefined;
});

describe("session material on MES's origin", () => {
  test("uses the client's per-slot key", () => {
    expect(sessionKey(7)).toBe("account7");
  });

  test("MES never writes a session blob to its own origin", () => {
    writeSessionBlob(3, '{"dcId":2}');
    expect(readSessionBlob(3)).toBeNull();
    expect(hasStoredSession(3)).toBe(false);
  });

  test("legacy slots are still readable until cleared", () => {
    store.setItem("account4", "legacy-blob");
    expect(readSessionBlob(4)).toBe("legacy-blob");
    expect(hasStoredSession(4)).toBe(true);

    clearSessionBlob(4);
    expect(readSessionBlob(4)).toBeNull();
  });

  test("an empty stored value reads as no session", () => {
    store.setItem("account5", "");
    expect(readSessionBlob(5)).toBeNull();
    expect(hasStoredSession(5)).toBe(false);
  });

  test("no slot is listed for backup from MES storage", () => {
    store.setItem("account2", "legacy-2");
    store.setItem("account4242", "legacy-4242");
    store.setItem("tt-is-screen-locked", "true");

    expect(readAllSessionBlobs()).toEqual([]);
  });
});

describe("effective Telegram Web origin (loopback dev port)", () => {
  const DEV_ENV = "http://telegram-web.localhost:3000/telegram-web";

  test("adopts the page port on a custom dev port", () => {
    process.env.NEXT_PUBLIC_TELEGRAM_WEB_ORIGIN = DEV_ENV;
    const page = { hostname: "localhost", port: "3100" };
    expect(telegramWebOrigin(page)).toBe("http://telegram-web.localhost:3100");
    expect(telegramWebBase(page)).toBe(
      "http://telegram-web.localhost:3100/telegram-web",
    );
  });

  test("adopts the port for a mes.localhost page too", () => {
    process.env.NEXT_PUBLIC_TELEGRAM_WEB_ORIGIN = DEV_ENV;
    expect(telegramWebOrigin({ hostname: "mes.localhost", port: "3100" })).toBe(
      "http://telegram-web.localhost:3100",
    );
  });

  test("a default-port page drops the port", () => {
    process.env.NEXT_PUBLIC_TELEGRAM_WEB_ORIGIN = DEV_ENV;
    const page = { hostname: "localhost", port: "" };
    expect(telegramWebOrigin(page)).toBe("http://telegram-web.localhost");
    expect(telegramWebBase(page)).toBe(
      "http://telegram-web.localhost/telegram-web",
    );
  });

  test("a non-localhost configured origin is used verbatim", () => {
    process.env.NEXT_PUBLIC_TELEGRAM_WEB_ORIGIN =
      "https://telegram.example.com:8443/app";
    const page = { hostname: "localhost", port: "3100" };
    expect(telegramWebOrigin(page)).toBe("https://telegram.example.com:8443");
    expect(telegramWebBase(page)).toBe("https://telegram.example.com:8443/app");
  });

  test("a non-loopback page uses the configured origin verbatim", () => {
    process.env.NEXT_PUBLIC_TELEGRAM_WEB_ORIGIN = DEV_ENV;
    const page = { hostname: "mes.example.com", port: "8443" };
    expect(telegramWebOrigin(page)).toBe("http://telegram-web.localhost:3000");
    expect(telegramWebBase(page)).toBe(
      "http://telegram-web.localhost:3000/telegram-web",
    );
  });

  test("unconfigured stays empty (fails closed)", () => {
    delete process.env.NEXT_PUBLIC_TELEGRAM_WEB_ORIGIN;
    const page = { hostname: "localhost", port: "3100" };
    expect(telegramWebOrigin(page)).toBe("");
    expect(telegramWebBase(page)).toBe("");
  });

  test("an unparsable configured value keeps the raw fallback", () => {
    process.env.NEXT_PUBLIC_TELEGRAM_WEB_ORIGIN = "not-a-url";
    const page = { hostname: "localhost", port: "3100" };
    expect(telegramWebOrigin(page)).toBe("not-a-url");
    expect(telegramWebBase(page)).toBe("not-a-url");
  });
});

describe("isPasscodeLocked", () => {
  test("the recorded lock states block hydration", () => {
    for (const state of ["true", "enabling", "disabling", "false"]) {
      store.setItem("tt-is-screen-locked", state);
      expect(isPasscodeLocked()).toBe(true);
    }
  });

  test("no flag means the plaintext store hydrates", () => {
    expect(isPasscodeLocked()).toBe(false);
    store.setItem("tt-is-screen-locked", "unknown");
    expect(isPasscodeLocked()).toBe(false);
  });
});

describe("watchAllSessionSlots", () => {
  test("reports the slot and blob when the isolated frame announces it", () => {
    const seen: Array<[number, string]> = [];
    const stop = watchAllSessionSlots((slot, blob) => seen.push([slot, blob]));

    announceFrameSession(5, "login-blob");

    expect(seen).toEqual([[5, "login-blob"]]);
    stop();
  });

  test("ignores announcements from a foreign origin (2026-12 audit N12)", () => {
    const seen: Array<[number, string]> = [];
    const stop = watchAllSessionSlots((slot, blob) => seen.push([slot, blob]));

    announceFrameSession(5, "attacker-blob", {
      origin: "https://evil.example",
    });

    expect(seen).toEqual([]);
    stop();
  });

  test("matches the runtime-resolved origin on a custom dev port (N12)", () => {
    process.env.NEXT_PUBLIC_TELEGRAM_WEB_ORIGIN =
      "http://telegram-web.localhost:3000/telegram-web";
    // biome-ignore lint/suspicious/noExplicitAny: stub page location
    (globalThis as any).window.location = {
      origin: "http://localhost:3100",
      hostname: "localhost",
      port: "3100",
    };
    const seen: Array<[number, string]> = [];
    const stop = watchAllSessionSlots((slot, blob) => seen.push([slot, blob]));

    // The stale configured port is rejected; the page's port is accepted.
    announceFrameSession(5, "stale-port-blob", {
      origin: "http://telegram-web.localhost:3000",
    });
    expect(seen).toEqual([]);

    announceFrameSession(5, "custom-port-blob", {
      origin: "http://telegram-web.localhost:3100",
    });
    expect(seen).toEqual([[5, "custom-port-blob"]]);
    stop();
  });

  test("ignores announcements from a different window than the frame (N12)", () => {
    const seen: Array<[number, string]> = [];
    const frameWindow = { name: "frame" };
    const stop = watchAllSessionSlots((slot, blob) => seen.push([slot, blob]), {
      // biome-ignore lint/suspicious/noExplicitAny: stub window
      sourceWindow: () => frameWindow as any,
    });

    announceFrameSession(5, "foreign-window-blob", {
      source: { name: "other" },
    });
    expect(seen).toEqual([]);

    announceFrameSession(5, "frame-blob", { source: frameWindow });
    expect(seen).toEqual([[5, "frame-blob"]]);
    stop();
  });

  test("a slot the client's own switcher added is reported too", () => {
    const seen: Array<[number, string]> = [];
    const stop = watchAllSessionSlots((slot, blob) => seen.push([slot, blob]));

    // A login the client performed at a slot MES never allocated.
    announceFrameSession(1, "native-blob");

    expect(seen).toEqual([[1, "native-blob"]]);
    stop();
  });

  test("the poll never backs up cross-origin storage", () => {
    const seen: Array<[number, string]> = [];
    const stop = watchAllSessionSlots((slot, blob) => seen.push([slot, blob]), {
      pollIntervalMs: 10,
    });

    store.setItem(sessionKey(6), "storage-blob");
    runTimers();

    expect(seen).toEqual([]);
    stop();
  });

  test("after unsubscribe nothing is reported", () => {
    const seen: Array<[number, string]> = [];
    const stop = watchAllSessionSlots((slot, blob) => seen.push([slot, blob]));
    stop();

    announceFrameSession(8, "late-blob");
    expect(seen).toEqual([]);
  });

  test("a blob already in storage before the session is not reported", () => {
    // A previous MES viewer's legacy account, left in a shared browser's
    // storage: it must not be backed up against the signed-in viewer.
    store.setItem(sessionKey(9), "stale-blob");
    const seen: Array<[number, string]> = [];
    const stop = watchAllSessionSlots((slot, blob) => seen.push([slot, blob]));

    runTimers();
    expect(seen).toEqual([]);
    stop();
  });

  test("a change during the session is reported by its own announcement", () => {
    store.setItem(sessionKey(9), "legacy-blob");
    const seen: Array<[number, string]> = [];
    const stop = watchAllSessionSlots((slot, blob) => seen.push([slot, blob]));

    // A rotation of a restored account, announced by the frame.
    announceFrameSession(9, "rotated-blob");

    expect(seen).toEqual([[9, "rotated-blob"]]);
    stop();
  });

  test("a failed capture is retried by the next announcement", async () => {
    const seen: Array<[number, string]> = [];
    let failures = 2;
    const stop = watchAllSessionSlots(
      async (slot, blob) => {
        seen.push([slot, blob]);
        if (failures > 0) {
          failures -= 1;
          throw new Error("api down");
        }
      },
      { pollIntervalMs: 10 },
    );

    announceFrameSession(6, "retry-blob");
    await settle();
    announceFrameSession(6, "retry-blob");
    await settle();
    expect(seen).toEqual([
      [6, "retry-blob"],
      [6, "retry-blob"],
    ]);

    announceFrameSession(6, "retry-blob");
    await settle();
    expect(seen).toHaveLength(3);
    stop();
  });
});

/** Let the watcher's async scan drain (the poll has no real clock). */
function settle(): Promise<void> {
  return new Promise((resolve) => queueMicrotask(resolve));
}

describe("postSessionToFrame (2026-12 audit N20)", () => {
  test("targets the exact configured Telegram Web origin, never a wildcard", () => {
    const posts: Array<{ message: unknown; targetOrigin: string }> = [];
    const frame = {
      contentWindow: {
        postMessage: (message: unknown, targetOrigin: string) => {
          posts.push({ message, targetOrigin });
        },
      },
      // biome-ignore lint/suspicious/noExplicitAny: stub frame
    } as any;
    postSessionToFrame(frame, 3, "blob-3");
    expect(posts).toHaveLength(1);
    expect(posts[0]?.targetOrigin).toBe(FRAME_ORIGIN);
  });

  test("targets the runtime-resolved origin on a custom dev port (N20)", () => {
    process.env.NEXT_PUBLIC_TELEGRAM_WEB_ORIGIN =
      "http://telegram-web.localhost:3000/telegram-web";
    // biome-ignore lint/suspicious/noExplicitAny: stub page location
    (globalThis as any).window.location = {
      origin: "http://localhost:3100",
      hostname: "localhost",
      port: "3100",
    };
    const posts: Array<{ message: unknown; targetOrigin: string }> = [];
    const frame = {
      contentWindow: {
        postMessage: (message: unknown, targetOrigin: string) => {
          posts.push({ message, targetOrigin });
        },
      },
      // biome-ignore lint/suspicious/noExplicitAny: stub frame
    } as any;
    postSessionToFrame(frame, 3, "blob-3");
    expect(posts).toHaveLength(1);
    expect(posts[0]?.targetOrigin).toBe("http://telegram-web.localhost:3100");
  });

  test("posts nothing when no Telegram Web origin is configured", () => {
    delete process.env.NEXT_PUBLIC_TELEGRAM_WEB_ORIGIN;
    const posts: unknown[] = [];
    const frame = {
      contentWindow: {
        postMessage: (message: unknown) => {
          posts.push(message);
        },
      },
      // biome-ignore lint/suspicious/noExplicitAny: stub frame
    } as any;
    postSessionToFrame(frame, 3, "blob-3");
    expect(posts).toEqual([]);
  });
});

describe("clearSlot", () => {
  test("drops the session material", async () => {
    store.setItem(sessionKey(9), "blob");
    await clearSlot(9);
    expect(readSessionBlob(9)).toBeNull();
  });

  test("cache cleanup skips silently without IndexedDB", async () => {
    await clearSlotCaches(9);
    expect(readSessionBlob(9)).toBeNull();
  });
});
