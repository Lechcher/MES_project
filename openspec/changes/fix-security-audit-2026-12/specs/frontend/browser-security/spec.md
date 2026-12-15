# Spec Delta

## MODIFIED Requirements

### Requirement: Application responses carry baseline security headers

Every application and proxied-file response, on every serving path including a direct Next.js server and both reverse-proxy sites, SHALL include content-sniffing protection, a restrictive framing policy, and a referrer policy. HTML responses SHALL include a content security policy limited to documented sources, forbidding `eval` in production.

#### Scenario: HTML page is framed by another site

- **WHEN** an external site attempts to embed a MES page
- **THEN** response policy prevents the page from being framed

#### Scenario: File response is sniffed

- **WHEN** a browser receives any MES file response
- **THEN** `X-Content-Type-Options: nosniff` prevents MIME sniffing beyond the declared safe type

#### Scenario: Application policy allows required features

- **WHEN** the authenticated application loads its scripts, styles, images, API connections, and documented Telegram frame
- **THEN** those features work without adding a wildcard script or frame source

#### Scenario: Direct server response carries headers

- **WHEN** the web client is served directly without the named production reverse-proxy site
- **THEN** the response still carries the baseline headers and policy

#### Scenario: CSP disallows arbitrary inline and eval scripts

- **WHEN** an HTML response's content security policy is inspected
- **THEN** the policy forbids `unsafe-eval` in production, sets `object-src 'none'`, `base-uri 'none'`, and `form-action 'self'`, and permits scripts only from `'self'` plus — as a documented exception while routes are prerendered static/PPR shells whose inline scripts are baked at build time — `'unsafe-inline'`. A nonce/`strict-dynamic` policy was implemented and verified in Chromium to block hydration on those shells (27 CSP errors/page), so nonces are deferred until app-wide dynamic rendering; the exception MUST be removed then. `'unsafe-eval'` appears only in development.

## ADDED Requirements

### Requirement: Proxy request bodies are bounded before parsing and authentication

The web tier SHALL enforce a maximum request body size from the declared content length before parsing multipart or JSON bodies or performing authentication, rejecting oversized requests with a 413 response, and the reverse proxy SHALL enforce a matching request-body ceiling.

#### Scenario: Anonymous oversized upload is rejected early
- **WHEN** an unauthenticated caller posts a multipart upload whose declared size exceeds the bound
- **THEN** the request is rejected before the form is parsed and before authentication work

#### Scenario: Oversized JSON request is rejected
- **WHEN** a caller posts a JSON API body above the declared bound
- **THEN** the request returns 413 and the route handler does not parse it
