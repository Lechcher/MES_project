/**
 * Configuration tests.
 *
 * A half-configured server looks like an outage to the agent that tried to
 * connect, so each missing value must fail at startup naming what to set.
 */

import { describe, expect, test } from "bun:test";
import { ConfigError, loadConfig } from "./config";

describe("loadConfig", () => {
  test("reads the API URL and agent token from the environment", () => {
    const config = loadConfig({
      MES_API_URL: "http://localhost:3001/",
      MES_AGENT_TOKEN: " token-123 ",
    });
    expect(config.apiUrl).toBe("http://localhost:3001");
    expect(config.agentToken).toBe("token-123");
  });

  test("a missing API URL fails naming the variable", () => {
    expect(() => loadConfig({ MES_AGENT_TOKEN: "token-123" })).toThrow(
      ConfigError,
    );
    expect(() => loadConfig({ MES_AGENT_TOKEN: "token-123" })).toThrow(
      /MES_API_URL/,
    );
  });

  test("a missing agent token fails naming the variable", () => {
    expect(() => loadConfig({ MES_API_URL: "http://localhost:3001" })).toThrow(
      /MES_AGENT_TOKEN/,
    );
  });
});
