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
  readAllSessionBlobs,
  readSessionBlob,
  sessionKey,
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

/** A session announcement from the isolated frame, as postMessage delivers it. */
function announceFrameSession(slot: number, blob: string): void {
  for (const listener of listeners.get("message") ?? []) {
    listener({ data: { type: "mes:telegram:session", slot, blob } });
  }
}

beforeEach(() => {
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
