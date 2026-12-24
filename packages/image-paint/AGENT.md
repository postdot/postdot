# AGENT: packages/image-paint

- **Role:** Draws an `ImageDocument` on a 2D canvas. Studio, its saved files and the server's
  renderer all come from here, so that what is saved is what was shown.
- **Constraint:** Nothing here names `document`, `window` or a font file: `platform.ts` receives a
  canvas, image data and font stacks. No WebGL and no browser-only shortcut without a fallback.
- **The phone:** draws with Skia itself (`apps/mobile/src/components/image-editor/paint.ts`). A change of look here
  belongs there too.
