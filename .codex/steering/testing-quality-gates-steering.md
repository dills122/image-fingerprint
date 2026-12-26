# Verification

Start with focused tests. Run `pnpm check` for code changes (lint, types, coverage, build
and packed consumers). Check links and examples for docs. Report skipped or failing checks.

| Change | Additional evidence |
| --- | --- |
| BlockHash or historical decoding | Golden fixtures and `pnpm compat:image-hash-v7` |
| Decoders | Invalid, oversized, truncated, unsupported and failed inputs. Keep tests offline. |
| Matching or thresholds | Labeled transformations and negatives, provenance, licenses, reproducible metrics and commands |
| Portable code or exports | `pnpm test:browser` for real engines and workers, plus `pnpm pack:check` |
| Release | `pnpm release:notes:check`, `pnpm pack:check` and full `pnpm audit` |
| CI | Preserve [required check names](../../.github/REQUIRED_CHECKS.md) and test path selection |
