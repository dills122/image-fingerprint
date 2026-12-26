# Trusted publishing setup

The [0.1.0 release record](./release-notes-0.1.0.md) documents the one-time manual package
creation and subsequent OIDC verification. For new versions, follow the
[release instructions](../../README.md#releasing).

The npm trusted publisher for `image-fingerprint` uses the GitHub repository
`dills122/image-fingerprint`, workflow filename `release.yml`, a blank environment and
the `npm publish` action. The [publish job](../../.github/workflows/release.yml) requests
`id-token: write` on a GitHub-hosted runner. Keep the repository URL in
[package.json](../../package.json) aligned with that configuration and keep npm write
tokens out of the repository and workflow.
