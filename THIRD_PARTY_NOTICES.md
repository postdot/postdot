# Third-party licenses and release checks

Original Postdot material: Copyright (c) 2026 Hakim Saoudi.

Postdot's AGPL-3.0-only declaration applies to original project material, not to
third-party components. Their licenses and copyright notices remain applicable.
This inventory is a preparation record, not a certificate of distribution compliance.

## Explicitly retained material

| Material                                | License / provenance                                    | Existing notice                                                                                                    |
| --------------------------------------- | ------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------ |
| Adapted shadcn/ui toast code            | MIT                                                     | `packages/ui/LICENSE.shadcn.md`                                                                                    |
| Bluesky preview symbols                 | MIT                                                     | `packages/post-look/assets/LICENSE.bluesky.txt`                                                                    |
| Material preview symbols                | Apache-2.0                                              | `packages/post-look/assets/LICENSE.material.txt`                                                                   |
| MP4Box.js                               | BSD-3-Clause                                            | `licenses/MP4Box.LICENSE`; copied into the runtime image                                                           |
| Skia, inside `@napi-rs/canvas`          | BSD-3-Clause                                            | `licenses/Skia.LICENSE`; copied into the runtime image                                                             |
| FFmpeg poster executable                | LGPL-2.1-or-later in the current minimal build          | Runtime `/app/licenses/FFmpeg.LICENSE`; source checksum and build flags in Dockerfile                              |
| Recursive variable font                 | OFL-1.1                                                 | `licenses/Recursive.LICENSE`; copied into the runtime image                                                        |
| Host Grotesk variable font              | OFL-1.1                                                 | `licenses/HostGrotesk.LICENSE`; shipped by the web UI package and bundled with the mobile app                      |
| DiceBear Lorelei and Shapes definitions | CC0-1.0                                                 | License/creator/source metadata inside the installed JSON definitions                                              |
| Postiz Compose measurement snapshot     | Upstream AGPL, modified image pin and JWT configuration | `apps/docs/public/research/idle-memory-2026-11-12/postiz/LICENSE`; also included in the downloadable source bundle |

DiceBear's aggregate styles package includes other licenses. Postdot imports only
Lorelei and Shapes; do not treat the entire catalog as CC0. The installed package
code and definition licenses must be considered separately.

## Packaged notice snapshot

Full available notice texts are retained in [distribution notices](licenses/README.md)
and copied into the runtime image. The conservative production dependency closure
contains 738 installed package versions. 714 ship notice files.
The distribution notes list packages whose installed archives lack notice files.
Use the inventory with the release bundle verification.

The portrait source was recovered from the UX-247 worklog:
<https://images.unsplash.com/photo-1568602471122-7832951cc4c5>.
It remains an illustrative stock photo, not a connected user's identity. The
[Unsplash license](https://unsplash.com/license) permits redistribution as part
of this use, subject to its restrictions; this is not a clearance of personality
or trademark rights. The photographer and original photo page remain unverified.

The 16 empty-state SVGs are selected exports from
[Empty State Illustrations](https://www.figma.com/community/file/1348310526654272437/empty-state-illustrations)
by [ravi kumar](https://www.figma.com/@ravirafa), licensed under CC BY 4.0.
Attribution and integration details are retained in
[illustration attribution](licenses/Empty-state-illustrations.md),
alongside the full license text, and copied into the runtime image.

## Direct production dependencies

Snapshot from the alpha.14 candidate installation on 2026-11-30, with the alpha.16 patch
updates. This table covers external workspace production dependencies; the collected notices
also cover installed transitive and optional dependencies.

| Package                                    | Installed version | Declared license          |
| ------------------------------------------ | ----------------- | ------------------------- |
| `@atproto/api`                             | 0.22.0            | MIT                       |
| `@atproto/common-web`                      | 0.5.21            | MIT                       |
| `@atproto/jwk-jose`                        | 0.2.5             | MIT                       |
| `@atproto/jwk-webcrypto`                   | 0.3.5             | MIT                       |
| `@atproto/oauth-client`                    | 0.8.8             | MIT                       |
| `@atproto/oauth-types`                     | 0.7.7             | MIT                       |
| `@base-ui/react`                           | 1.9.0             | MIT                       |
| `@better-auth/api-key`                     | 1.7.29            | MIT                       |
| `@better-auth/passkey`                     | 1.7.29            | MIT                       |
| `@date-fns/tz`                             | 1.5.0             | MIT                       |
| `@dicebear/core`                           | 10.7.0            | MIT                       |
| `@dicebear/styles`                         | 10.6.0            | SEE LICENSE IN LICENSE.md |
| `@earendil-works/chord`                    | 1.7.0             | MIT                       |
| `@earendil-works/pi-ai`                    | 1.7.0             | MIT                       |
| `@earendil-works/pi-durable`               | 1.7.0             | MIT                       |
| `@earendil-works/pi-schema`                | 1.7.0             | MIT                       |
| `@elysia/eden`                             | 2.0.0-beta.2      | MIT                       |
| `@elysia/static`                           | 2.0.0-beta.2      | MIT                       |
| `@elysiajs/openapi`                        | 2.0.0-exp.0       | MIT                       |
| `@fontsource-variable/archivo`             | 5.3.1             | OFL-1.1                   |
| `@fontsource-variable/bricolage-grotesque` | 5.3.2             | OFL-1.1                   |
| `@fontsource-variable/cairo`               | 5.3.1             | OFL-1.1                   |
| `@fontsource-variable/caveat`              | 5.3.1             | OFL-1.1                   |
| `@fontsource-variable/dancing-script`      | 5.3.1             | OFL-1.1                   |
| `@fontsource-variable/dm-sans`             | 5.3.1             | OFL-1.1                   |
| `@fontsource-variable/fraunces`            | 5.3.2             | OFL-1.1                   |
| `@fontsource-variable/inter`               | 5.3.2             | OFL-1.1                   |
| `@fontsource-variable/jetbrains-mono`      | 5.3.1             | OFL-1.1                   |
| `@fontsource-variable/lora`                | 5.3.1             | OFL-1.1                   |
| `@fontsource-variable/manrope`             | 5.3.2             | OFL-1.1                   |
| `@fontsource-variable/montserrat`          | 5.3.1             | OFL-1.1                   |
| `@fontsource-variable/noto-sans-thai`      | 5.3.1             | OFL-1.1                   |
| `@fontsource-variable/nunito`              | 5.3.1             | OFL-1.1                   |
| `@fontsource-variable/oswald`              | 5.3.1             | OFL-1.1                   |
| `@fontsource-variable/outfit`              | 5.3.1             | OFL-1.1                   |
| `@fontsource-variable/playfair-display`    | 5.3.1             | OFL-1.1                   |
| `@fontsource-variable/recursive`           | 5.3.0             | OFL-1.1                   |
| `@fontsource-variable/reem-kufi`           | 5.3.1             | OFL-1.1                   |
| `@fontsource-variable/space-grotesk`       | 5.3.1             | OFL-1.1                   |
| `@fontsource/abril-fatface`                | 5.3.1             | OFL-1.1                   |
| `@fontsource/amiri`                        | 5.3.1             | OFL-1.1                   |
| `@fontsource/archivo-black`                | 5.3.1             | OFL-1.1                   |
| `@fontsource/bangers`                      | 5.3.1             | OFL-1.1                   |
| `@fontsource/bebas-neue`                   | 5.3.1             | OFL-1.1                   |
| `@fontsource/dm-serif-display`             | 5.3.1             | OFL-1.1                   |
| `@fontsource/lalezar`                      | 5.3.1             | OFL-1.1                   |
| `@fontsource/noto-sans-kr`                 | 5.3.2             | OFL-1.1                   |
| `@fontsource/pacifico`                     | 5.3.1             | OFL-1.1                   |
| `@fontsource/permanent-marker`             | 5.3.1             | Apache-2.0                |
| `@fontsource/poppins`                      | 5.3.1             | OFL-1.1                   |
| `@iconify-icons/flag`                      | 2.0.4             | MIT                       |
| `@iconify-icons/logos`                     | 2.0.8             | CC0-1.0                   |
| `@iconify/react`                           | 6.0.4             | MIT                       |
| `@napi-rs/canvas`                          | 1.2.1             | MIT                       |
| `@opentelemetry/api`                       | 1.10.0            | Apache-2.0                |
| `@opentelemetry/context-async-hooks`       | 3.1.2             | Apache-2.0                |
| `@opentelemetry/core`                      | 3.1.2             | Apache-2.0                |
| `@opentelemetry/exporter-logs-otlp-http`   | 0.301.2           | Apache-2.0                |
| `@opentelemetry/exporter-logs-otlp-proto`  | 0.301.2           | Apache-2.0                |
| `@opentelemetry/exporter-trace-otlp-http`  | 0.301.2           | Apache-2.0                |
| `@opentelemetry/exporter-trace-otlp-proto` | 0.301.2           | Apache-2.0                |
| `@opentelemetry/resources`                 | 3.1.2             | Apache-2.0                |
| `@opentelemetry/sdk-logs`                  | 3.1.2             | Apache-2.0                |
| `@opentelemetry/sdk-trace`                 | 3.1.2             | Apache-2.0                |
| `@prometheus-io/client`                    | 0.16.1            | Apache-2.0                |
| `@react-email/body`                        | 0.3.0             | MIT                       |
| `@react-email/button`                      | 0.2.1             | MIT                       |
| `@react-email/container`                   | 0.0.16            | MIT                       |
| `@react-email/font`                        | 0.0.10            | MIT                       |
| `@react-email/head`                        | 0.0.13            | MIT                       |
| `@react-email/heading`                     | 0.0.16            | MIT                       |
| `@react-email/html`                        | 0.0.12            | MIT                       |
| `@react-email/link`                        | 0.0.13            | MIT                       |
| `@react-email/preview`                     | 0.0.14            | MIT                       |
| `@react-email/render`                      | 2.3.1             | MIT                       |
| `@react-email/section`                     | 0.0.17            | MIT                       |
| `@react-email/text`                        | 0.1.6             | MIT                       |
| `@simplewebauthn/browser`                  | 13.3.0            | MIT                       |
| `@sinclair/typebox`                        | 0.34.52           | MIT                       |
| `@solar-icons/react`                       | 2.8.0             | MIT                       |
| `@tanstack/hotkeys`                        | 0.10.1            | MIT                       |
| `@tanstack/react-hotkeys`                  | 0.12.1            | MIT                       |
| `@tanstack/react-query`                    | 5.108.4           | MIT                       |
| `@tanstack/react-router`                   | 1.170.46          | MIT                       |
| `@tanstack/react-start`                    | 1.170.0           | MIT                       |
| `@tanstack/start-static-server-functions`  | 1.167.44          | MIT                       |
| `@tiptap/core`                             | 3.35.1            | MIT                       |
| `@tiptap/extension-image`                  | 3.35.1            | MIT                       |
| `@tiptap/markdown`                         | 3.35.1            | MIT                       |
| `@tiptap/pm`                               | 3.35.1            | MIT                       |
| `@tiptap/react`                            | 3.35.1            | MIT                       |
| `@tiptap/starter-kit`                      | 3.35.1            | MIT                       |
| `@uppy/core`                               | 6.3.2             | MIT                       |
| `@uppy/golden-retriever`                   | 6.0.1             | MIT                       |
| `@uppy/react`                              | 6.1.1             | MIT                       |
| `@wrksz/themes`                            | 1.1.0             | MIT                       |
| `@wrksz/themes`                            | 2.1.2             | MIT                       |
| `better-auth`                              | 1.7.29            | MIT                       |
| `class-variance-authority`                 | 0.7.1             | Apache-2.0                |
| `clsx`                                     | 2.1.1             | MIT                       |
| `cmdk`                                     | 1.1.1             | MIT                       |
| `date-fns`                                 | 4.4.0             | MIT                       |
| `elysia`                                   | 2.0.0-exp.64      | MIT                       |
| `entities`                                 | 9.0.0             | BSD-2-Clause              |
| `exact-mirror`                             | 1.2.8             | MIT                       |
| `frimousse`                                | 0.4.0             | MIT                       |
| `fumadocs-core`                            | 16.19.11          | MIT                       |
| `fumadocs-mdx`                             | 15.6.6            | MIT                       |
| `fumadocs-openapi`                         | 12.6.11           | MIT                       |
| `fumadocs-ui`                              | 16.19.11          | MIT                       |
| `json-schema-typed`                        | 9.0.0             | BSD-3-Clause              |
| `marked`                                   | 17.0.6            | MIT                       |
| `mdast-util-gfm-strikethrough`             | 2.0.1             | MIT                       |
| `micromark-extension-gfm-strikethrough`    | 2.1.0             | MIT                       |
| `mp4box`                                   | 2.6.0             | BSD-3-Clause              |
| `nodemailer`                               | 10.6.3            | MIT-0                     |
| `oauth4webapi`                             | 3.8.9             | MIT                       |
| `openapi-types`                            | 12.1.3            | MIT                       |
| `pino`                                     | 10.4.0            | MIT                       |
| `react-day-picker`                         | 10.0.2            | MIT                       |
| `react-dom`                                | 19.3.1            | MIT                       |
| `react-full-screen`                        | 1.1.1             | MIT                       |
| `react-markdown`                           | 10.1.0            | MIT                       |
| `react-zoom-pan-pinch`                     | 4.4.0             | MIT                       |
| `react`                                    | 19.3.1            | MIT                       |
| `remark-inline-spoiler`                    | 2.1.0             | MIT                       |
| `shiki`                                    | 4.6.0             | MIT                       |
| `tailwind-merge`                           | 3.7.3             | MIT                       |
| `tw-animate-css`                           | 1.4.0             | MIT                       |
| `twitter-text`                             | 3.1.0             | Unspecified               |
| `typebox`                                  | 1.4.8             | MIT                       |
| `uqr`                                      | 0.1.3             | MIT                       |

## Before any public source or image release

- Assemble full notices for the actual bundled transitive dependencies and fonts,
  preserving upstream copyrights. Check modules with missing license files rather
  than inferring rights from a package name or registry label.
- Preserve the original licenses of adapted components and copied assets. Ensure
  source releases and images carry the appropriate license and notice files.
- Preserve the empty-state illustration attribution, source and CC BY 4.0 text
  in the release, including any later modifications. The portrait source URL is
  recovered above; non-copyright rights remain outside this inventory.
- Supply source corresponding to the released Postdot executable, including build
  scripts, and a source-access mechanism appropriate to AGPL obligations. Agree on
  the public source location before implementing links in the application.
- Preserve the FFmpeg source/build information and fulfill the separate LGPL
  distribution obligations; a current upstream download URL is not a permanent
  source-availability guarantee maintained by Postdot.
- Review the Bun base image and its system component notices separately from the
  JavaScript inventory. No all-platform or all-component clearance is claimed.

Changing a package manifest does not relicense dependencies. Nothing in this file
licenses user-uploaded content, provider brands, or unrelated third-party material.
