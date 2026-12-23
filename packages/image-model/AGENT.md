# AGENT: packages/image-model

- What an edited image is, and what every gesture and setting does to it. Studio draws it with a
  canvas and the phone app with Skia; both read the documents the other saved.
- Nothing here touches the DOM, React or a drawing library: text is measured through `FaceMetrics`.
- Hermes runs it on phones, without the array methods of ES2023.
- A stored document must stay readable: `parseDocument` upgrades older versions, and a font id is
  never renamed.
