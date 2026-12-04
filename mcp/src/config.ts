/**
 * MCP service configuration.
 *
 * The service talks to the MES API over HTTP with a per-agent bearer
 * credential, so both values come from the environment and never from a
 * committed file. A missing value fails at startup with the name of what to
 * set — an agent that connects half-configured would otherwise look like a
 * server outage.
 */

export interface McpConfig {
  /** Base URL of the MES API, for example `http://localhost:3001`. */
  apiUrl: string;
  /** Bearer token identifying the agent's principal (a MES account). */
  agentToken: string;
}

export class ConfigError extends Error {}

export function loadConfig(
  env: Record<string, string | undefined> = process.env,
): McpConfig {
  const apiUrl = env.MES_API_URL?.trim();
  if (!apiUrl) {
    throw new ConfigError(
      "MES_API_URL is not set. Point it at the MES API, for example http://localhost:3001.",
    );
  }
  const agentToken = env.MES_AGENT_TOKEN?.trim();
  if (!agentToken) {
    throw new ConfigError(
      "MES_AGENT_TOKEN is not set. Set it to a MES session token for the agent's account.",
    );
  }
  return { apiUrl: apiUrl.replace(/\/+$/, ""), agentToken };
}