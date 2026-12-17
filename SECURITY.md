# Security policy

## Reporting a vulnerability

Please report security issues privately by opening a **draft security
advisory** on GitHub (Security → Advisories → Report a vulnerability) rather
than a public issue. You should receive an acknowledgement within a few days.

## Scope notes for reporters

Catlas's security posture is documented in
[docs/architecture.md](docs/architecture.md#security-model): loopback-only
binding, per-project path sandboxing, no code execution, secret-file
exclusion with credential redaction, and a strictly local SQLite store.

Reports are especially valuable for:

- Path traversal escaping the selected project root
- Secret leakage through evidence snippets, exports or logs
- Anything causing the analyzer to execute project code
- Update-feed or launcher checksum-install paths that could be spoofed

## Supported versions

Only the latest stable release receives security fixes. Beta-channel builds
are for early testing — report issues against them too, but fixes land in the
next stable.
