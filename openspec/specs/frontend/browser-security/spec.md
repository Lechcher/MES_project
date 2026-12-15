# frontend/browser-security Specification

## Purpose

Defines browser-enforced protections for MES responses and embedded content so untrusted files, external frames, referrers, and transport downgrades cannot silently widen the application's trust boundary.

## Requirements

### Requirement: Application responses carry baseline security headers
Every application and proxied-file response SHALL include content-sniffing protection, a restrictive framing policy, and a referrer policy. HTML responses SHALL additionally carry a content security policy that limits objects, base URIs, forms, scripts, connections, images, and frames to documented sources.

#### Scenario: HTML page is framed by another site
- **WHEN** an external site attempts to embed a MES page
- **THEN** response policy prevents the page from being framed

#### Scenario: File response is sniffed
- **WHEN** a browser receives any MES file response
- **THEN** `X-Content-Type-Options: nosniff` prevents MIME sniffing beyond the declared safe type

#### Scenario: Application policy allows required features
- **WHEN** the authenticated application loads its scripts, styles, images, API connections, and documented Telegram frame
- **THEN** those features work without adding a wildcard script or frame source

### Requirement: Telegram framing is explicitly origin-bound
The MES content security policy SHALL permit only the configured Telegram Web origin as an additional frame source, and the Telegram Web response SHALL permit only the configured MES origin as its frame ancestor.

#### Scenario: Production Telegram module loads
- **WHEN** a viewer opens the Telegram module with both public origins configured
- **THEN** the isolated client can be framed by MES while unrelated origins cannot frame either surface

#### Scenario: Origin is not configured
- **WHEN** the Telegram Web origin is absent or uses an unexpected value
- **THEN** the module reports a configuration failure and no permissive wildcard frame policy is emitted

### Requirement: Production HTTPS responses use transport protection
Production HTML responses delivered over HTTPS SHALL include HSTS with the documented duration; development HTTP responses SHALL NOT advertise HSTS.

#### Scenario: Secure production response
- **WHEN** a browser loads the production application over HTTPS
- **THEN** the response includes the configured HSTS policy

#### Scenario: Local development response
- **WHEN** a developer loads the application over local HTTP
- **THEN** no HSTS policy is emitted

### Requirement: Frontend does not advertise its framework
Frontend responses SHALL NOT include an `X-Powered-By` header identifying the framework or runtime that served them.

#### Scenario: Page response carries no framework banner
- **WHEN** a browser loads any MES page or API response served by the frontend
- **THEN** the response has no `X-Powered-By` header
