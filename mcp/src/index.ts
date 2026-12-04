/**
 * The MCP server: a stdio service that exposes the bug-report workflow.
 *
 * It runs next to whichever MCP-capable client an agent uses (a coding agent,
 * a chat client with tool support), and every call it serves is authorized by
 * the MES API against the agent's own bearer token — this process holds no
 * authority of its own. The tool surface lives in `./tools`; this file only
 * wires it onto the protocol.
 *
 * Configure through the environment:
 *   MES_API_URL      base URL of the MES API (for example http://localhost:3001)
 *   MES_AGENT_TOKEN  bearer token of the agent's MES account
 */

import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import { createApi } from "./api";
import { loadConfig } from "./config";
import { createBugReportTools } from "./tools";

async function main(): Promise<void> {
  const config = loadConfig();
  const api = createApi(config);

  const server = new McpServer(
    {
      name: "mes-bug-reports",
      version: "1.0.0",
    },
    {
      capabilities: { tools: {} },
      instructions:
        "Work the MES bug-report module: list open reports, read a report's " +
        "detail and evidence images, claim a report for fixing, and record " +
        "its resolution. Every call is authorized by the MES API against " +
        "your bearer token — the review tools need review permissions " +
        "(TECH_LEAD or SUPER_ADMIN). Failures carry stable codes: " +
        "FORBIDDEN, NOT_FOUND, VALIDATION_FAILED, STATE_TRANSITION_INVALID, " +
        "BACKEND_UNAVAILABLE.",
    },
  );

  for (const tool of createBugReportTools(api)) {
    server.registerTool(
      tool.name,
      {
        title: tool.title,
        description: tool.description,
        inputSchema: tool.inputSchema,
      },
      // biome-ignore lint/suspicious/noExplicitAny: the SDK's callback types mirror the registered schema.
      tool.handler as any,
    );
  }

  await server.connect(new StdioServerTransport());
}

main().catch((cause: unknown) => {
  // A startup failure must be loud on stderr (the protocol owns stdout) and
  // must exit non-zero so the client reports a dead server rather than a
  // silent one.
  process.stderr.write(
    `mes-bug-reports failed to start: ${(cause as Error).message}\n`,
  );
  process.exitCode = 1;
});