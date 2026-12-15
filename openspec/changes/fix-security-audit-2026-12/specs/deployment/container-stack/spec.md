# Spec Delta

## ADDED Requirements

### Requirement: Every reverse-proxy site applies security headers and request-body limits

Every reverse-proxy site block, including a fallback site used when the public domain is unset, SHALL apply the baseline security headers to responses it serves or redirects, and SHALL enforce a maximum request-body size for uploads and JSON requests before forwarding to the web client.

#### Scenario: Fallback site without public domain
- **WHEN** the stack runs without a configured public domain and a browser requests the fallback site
- **THEN** its response still carries the baseline security headers rather than an empty header set

#### Scenario: Oversized body rejected at the edge
- **WHEN** a caller sends an upload or JSON body larger than the configured limit to the reverse proxy
- **THEN** the proxy rejects the request with 413 before forwarding it to the web tier
