/**
 * Proxy body-bound tests (2026-12 audit N27).
 *
 * The files/graphql/session handlers must refuse a declared-oversized body
 * with 413 before parsing it (and, for the authenticated proxies, before any
 * session work), so an anonymous caller cannot make the web tier buffer an
 * unbounded multipart or JSON payload.
 */

import { describe, expect, test } from "bun:test";
import {
  declaredLengthExceeds,
  maxTotalUploadBodyBytes,
  maxUploadBodyBytes,
  POST as postFiles,
} from "./files/route";
import { POST as postGraphql } from "./graphql/route";
import { POST as postSession } from "./session/route";

function declaredRequest(path: string, declaredBytes: number): Request {
  return new Request(`http://localhost${path}`, {
    method: "POST",
    headers: { "content-length": String(declaredBytes) },
  });
}

describe("proxy request body bounds", () => {
  test("files route refuses an oversized declared upload before parsing", async () => {
    const response = await postFiles(
      declaredRequest("/api/mes/files", maxUploadBodyBytes() + 1),
    );
    expect(response.status).toBe(413);
    expect(await response.json()).toMatchObject({
      error: expect.any(String),
    });
  });

  test("the default total ceiling caps the derived per-file bound at 130MB", () => {
    // The derived default (20 files x 25MB plus headroom) exceeds the hard
    // total ceiling, so the ceiling is the effective bound (retest I-4).
    expect(maxTotalUploadBodyBytes()).toBe(130 * 1024 * 1024);
    expect(maxUploadBodyBytes()).toBe(130 * 1024 * 1024);
  });

  test("a smaller configured total ceiling wins over the derived bound", () => {
    const previous = process.env.MES_UPLOAD_MAX_TOTAL_BYTES;
    process.env.MES_UPLOAD_MAX_TOTAL_BYTES = "1048576";
    try {
      expect(maxUploadBodyBytes()).toBe(1024 * 1024);
    } finally {
      if (previous === undefined) {
        delete process.env.MES_UPLOAD_MAX_TOTAL_BYTES;
      } else {
        process.env.MES_UPLOAD_MAX_TOTAL_BYTES = previous;
      }
    }
  });

  test("an invalid total ceiling falls back to the 130MB default", () => {
    const previous = process.env.MES_UPLOAD_MAX_TOTAL_BYTES;
    process.env.MES_UPLOAD_MAX_TOTAL_BYTES = "not-a-number";
    try {
      expect(maxTotalUploadBodyBytes()).toBe(130 * 1024 * 1024);
    } finally {
      if (previous === undefined) {
        delete process.env.MES_UPLOAD_MAX_TOTAL_BYTES;
      } else {
        process.env.MES_UPLOAD_MAX_TOTAL_BYTES = previous;
      }
    }
  });

  test("a declared length at the ceiling passes, one byte over does not", () => {
    const ceiling = maxUploadBodyBytes();
    expect(
      declaredLengthExceeds(
        declaredRequest("/api/mes/files", ceiling),
        ceiling,
      ),
    ).toBe(false);
    expect(
      declaredLengthExceeds(
        declaredRequest("/api/mes/files", ceiling + 1),
        ceiling,
      ),
    ).toBe(true);
  });

  test("graphql route refuses an oversized declared JSON body before parsing", async () => {
    const response = await postGraphql(
      declaredRequest("/api/mes/graphql", 8 * 1024 * 1024),
    );
    expect(response.status).toBe(413);
    const body = (await response.json()) as {
      errors: { extensions: { code: string } }[];
    };
    expect(body.errors[0].extensions.code).toBe("VALIDATION_FAILED");
  });

  test("session route refuses an oversized declared JSON body before parsing", async () => {
    const response = await postSession(
      declaredRequest("/api/mes/session", 1024 * 1024),
    );
    expect(response.status).toBe(413);
    const body = (await response.json()) as {
      error: { code: string };
    };
    expect(body.error.code).toBe("VALIDATION_FAILED");
  });
});
