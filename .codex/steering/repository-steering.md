# Compatibility

- Preserve BlockHash parameters, golden hashes, algorithm IDs and schema-v1 records.
  Changes need explicit approval and a migration plan. See [ADR 0001](../../docs/architecture/0001-versioned-image-fingerprints.md).
- Keep normalized decoding the default. Only Node BlockHash supports `image-hash-v7`.
  Preserve stored values without reviving callbacks, remote requests or deep imports.
- Compare only compatible records. Keep PDQ quality and distance policy explicit.
  Exactness starts at identical normalized pixels, which different decoders may not produce.
- Keep Crop-Local on its [experimental subpath](../../docs/architecture/0008-crop-local-experimental-package-surface.md).
  Preserve source-first ordering and all three outcomes. Retrieval and card fallback stay internal.
