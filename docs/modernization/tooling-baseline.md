# Tooling and CI

Use the [development instructions](../../README.md#development) and the versions pinned in
[package.json](../../package.json). The [lockfile](../../pnpm-lock.yaml) covers both the library
and the [Astro site](../../site/package.json). Run `pnpm site:build` for the site.

[CI](../../.github/workflows/ci.yml) selects jobs by [changed paths](../../.github/scripts/classify-ci-paths.sh).
Scheduled and manual runs request all jobs. Preserve the [required check names](../../.github/REQUIRED_CHECKS.md).

- Source checks run on Node 22 and 24. [Vitest](../../vitest.config.mts) defines the coverage floors.
  If fixture generation times out under load, try `VITEST_MAX_WORKERS=3 pnpm check` to reduce
  concurrency while preserving the same assertions, timeouts and coverage floors.
- Package checks exercise runtime exports and declarations from a tarball and check the npm file list.
  The browser job adds Chromium, Firefox, WebKit and module workers.
- Dependency checks run `pnpm audit --audit-level=high` across the locked graph.
  [Dependabot](../../.github/dependabot.yml) manages updates and
  [CodeQL](../../.github/workflows/codeql.yml) runs separately.
- [Release tags](../../README.md#releasing) trigger verification, npm trusted publishing and a
  GitHub release. The [initial setup](./trusted-publishing-bootstrap.md) is complete.
