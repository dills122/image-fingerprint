# TypeScript boundaries

- Use Node 24 for development and the pnpm version in `package.json`. Preserve Node >=22.14
  and CI on 22 and 24. Follow the checked-in TypeScript and ESLint configs.
- Define shared types before changing multiple layers. Keep `src/core/` and `src/block-hash.ts`
  independent of I/O, decoders, Node and DOM APIs.
- Share preparation logic in `src/adapters/`. Keep runtime decoding in `src/node/` and `src/browser/`.
- Preserve CommonJS at the root and `/node` and browser-safe ESM for `/core`, `/browser` and
  `/experimental/crop-local`. Change exports or runtime support only by explicit agreement.
