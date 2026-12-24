<!-- cspell:words napi -->

# AGENT: packages/design-renderer

- **Role:** Draws and measures designs where no screen is open. `client.ts` is what the server
  imports; `process.ts` runs in a process of its own.
- **Isolation:** The process gets no environment, draws one design at a time, is killed when a design
  takes too long and ends when idle. Never import `@napi-rs/canvas` from the server itself: a loaded
  library keeps its memory.
- **Same picture as Studio:** the painter is `packages/image-paint`, the fonts are Studio's own files
  (`fonts.ts` reads them from its style sheets). A face needs the weight the style sheet gives it.
- **Build:** `bun run build` writes `dist/`, which needs nothing but Bun. Emoji and Chinese, Japanese
  and Korean come from two packages of the system.
