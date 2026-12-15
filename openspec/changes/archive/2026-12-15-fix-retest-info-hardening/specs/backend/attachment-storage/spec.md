# Spec Delta

## ADDED Requirements

### Requirement: Upload requests have a hard total ceiling
A single upload request's total declared size SHALL NOT exceed a hard ceiling at the frontend proxy — 130MB by default, configurable via `MES_UPLOAD_MAX_TOTAL_BYTES` — regardless of the per-file size and per-request file-count settings; a request declaring more is refused with `413` before any file is parsed or stored.

#### Scenario: Request within the total ceiling
- **WHEN** a caller uploads files whose combined declared size is at or below the total ceiling and each file respects the per-file ceiling
- **THEN** the request proceeds to the backend's per-file validation unchanged

#### Scenario: Request over the total ceiling
- **WHEN** a caller declares a request body larger than the total ceiling, even though every individual file would respect the per-file ceiling
- **THEN** the proxy refuses the request with `413` before contacting the backend

#### Scenario: Invalid ceiling configuration
- **WHEN** `MES_UPLOAD_MAX_TOTAL_BYTES` is unset, non-numeric, or not positive
- **THEN** the proxy applies the 130MB default ceiling
