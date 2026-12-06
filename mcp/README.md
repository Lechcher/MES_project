# MES Bug Reports MCP server

A standalone [Model Context Protocol](https://modelcontextprotocol.io/) server
that lets AI agents work the MES bug-report module: list the reports still
open, read a report's detail, fetch an evidence image, claim a report for
fixing, and record a resolution with its fix record.

The server holds **no authority of its own**. Every call is sent to the MES
API with the agent's own bearer token, and the API authorizes it against the
same permission matrix the web app uses — a token without review permissions
is refused by the API, not by this wrapper.

## Requirements

- [Bun](https://bun.sh) 1.x (the service is a Bun program, like the rest of
  this repository's backend)
- A reachable MES API (the backend, by default on port 3001)
- A MES account for the agent. The review tools need review permissions:
  `TECH_LEAD` or `SUPER_ADMIN`, or a role the RBAC matrix has granted them.

## Install

From this directory:

```bash
bun install
```

## Configure

Two environment variables, never a committed file:

| Variable | Meaning |
| --- | --- |
| `MES_API_URL` | Base URL of the MES API, for example `http://localhost:3001`. |
| `MES_AGENT_TOKEN` | Bearer token of the agent's MES account. |

Use a **dedicated account for the agent** with only the permissions it needs
(the three `bug-reports.review.*` codes), and rotate the token like any other
credential. The token identifies an account: it can read and change exactly
what that account may.

## Connect a client

Add the server to your MCP client's configuration. For a stdio client
(for example a coding agent), the entry names the command and passes the
environment:

```json
{
  "mcpServers": {
    "mes-bug-reports": {
      "command": "bun",
      "args": ["/path/to/MES_project/mcp/src/index.ts"],
      "env": {
        "MES_API_URL": "http://localhost:3001",
        "MES_AGENT_TOKEN": "<the agent account's token>"
      }
    }
  }
}
```

### From the container stack

When the stack runs as a Podman pod (`docker/pod-up.sh --env prod`, see
`docs/DEVELOPMENT.md` §14), the service runs as the pod's `mcp` member and the
client on the same host connects through the container runtime instead:

```json
{
  "mcpServers": {
    "mes-bug-reports": {
      "command": "podman",
      "args": ["exec", "-i", "mcp", "bun", "run", "start"]
    }
  }
}
```

The container carries its own environment — `MES_API_URL` (the API at
`http://backend:3001` inside the pod) and `MES_AGENT_TOKEN` from the stack's
`docker/.env.prod` (or the legacy `docker/.env`) — so the client entry passes no secret, and nothing secret goes
on the command line. The service publishes no port: this exec is the only way
in. One exec is one session, so a client that reconnects starts a fresh one.

The pod member itself runs an idle keeper rather than the server: a detached
stdio server receives EOF on its stdin as soon as nothing is attached and exits
cleanly, and the restart policy would turn that into a restart loop. The server
therefore starts per exec, against the container's environment, and exits when
the client's session ends — a missing `MES_AGENT_TOKEN` then fails that startup
loudly, naming the variable, instead of running anonymously.

On start the client lists the tools; on call each tool executes against the
API and returns its payload. A failure is a tool error whose text is JSON with
a stable `code` — branch on it, never on prose:

| Code | Meaning |
| --- | --- |
| `FORBIDDEN` | The token's account lacks the permission the operation needs. |
| `UNAUTHENTICATED` | The token is missing or invalid. |
| `NOT_FOUND` | The report (or image) does not exist, or is outside the caller's scope. |
| `VALIDATION_FAILED` | A fix record is incomplete, or an image is not the caller's own pending upload. |
| `STATE_TRANSITION_INVALID` | The transition the report's state does not allow (for example claiming a fixed report). |
| `BACKEND_UNAVAILABLE` | The API is unreachable or answered without data. |

## Tools

All five require review permissions except where noted.

### `list_open_bug_reports`

List the reports still open, newest first. No input.

Returns each report's `id`, `title`, `location`, `state`, `reporter`,
`createdAt`, and the `evidence` ids — enough to pick one to work on.

### `get_bug_report`

Read one report's full detail: title, location, state, the lifecycle trail
(`claimedBy`/`claimedAt`, `fixedTitle`/`fixedContent`/`resolvedBy`/`resolvedAt`),
and its evidence images' ids.

Input: `{ "id": "<report id>" }`. Also permitted to the report's own reporter.

### `get_bug_report_image`

Fetch one evidence image as base64, with its content type — a screenshot is
the evidence; read it before deciding what to fix.

Input: `{ "reportId": "<report id>", "attachmentId": "<evidence id>" }`.
Also permitted to the report's own reporter.

### `claim_bug_report`

Claim an `OPEN` report, moving it to `IN_PROGRESS` with your principal
recorded as its claimant. Claim before fixing, so the queue shows the report
is being worked on.

Input: `{ "id": "<report id>" }`.

### `resolve_bug_report`

Resolve a report with its fix record: the fix's title, what was fixed, and the
attachment ids of the after-fix images. The after-fix images must first be
uploaded to the caller's pending slot on the files route
(`POST {MES_API_URL}/api/v1/files` with `pending=true` and the files), exactly
as the app's resolve dialog does; name the returned attachment ids here.

Input:

```json
{
  "id": "<report id>",
  "fixedTitle": "<the fix's title>",
  "fixedContent": "<what was fixed>",
  "afterFixAttachmentIds": ["<attachment id>"]
}
```

## The workflow an agent follows

1. `list_open_bug_reports` — pick the newest report you can reproduce.
2. `get_bug_report` and `get_bug_report_image` — read the detail and look at
   the evidence before touching code.
3. `claim_bug_report` — take ownership so no other agent duplicates the work.
4. Fix the code (outside this server).
5. `resolve_bug_report` — record the fix with an after-fix image, so the
   reporter can see the outcome.

## Development

```bash
bun test src/     # the tool and configuration tests
bun run typecheck # tsc over the service
```

The service reads `MES_API_URL` and `MES_AGENT_TOKEN` at startup and fails
loudly, naming the missing variable, when either is unset.