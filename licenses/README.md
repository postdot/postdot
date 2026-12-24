<!-- cspell:ignore Wischofsky Bereket Engida -->

# Distribution notices

These files preserve upstream license texts and notices without changing their
terms. Root LICENSE covers original Postdot material. The collection below
includes the 2026-12-13 installation inventory and supplementary upstream texts.

## Collected files

- `JavaScript-dependencies.LICENSE`: full shipped notice files from 714 of 738
  installed production dependency packages (distinct name/version pairs).
  Collection starts at every workspace's `dependencies`, walks installed
  `dependencies` and `optionalDependencies` using the declaring package's actual
  resolution location, and excludes peer-only and development-only edges.
  This conservative closure includes code that bundlers may remove; it is not
  proof that every listed package occurs in the release executable.
- `Recursive.LICENSE`: the font's OFL text and upstream copyright, copied from
  `@fontsource-variable/recursive@5.3.0`.
- `NotoSansArabic.LICENSE`: the font's OFL text and upstream copyright for
  Noto Sans Arabic Version 2.012, retrieved from
  <https://github.com/google/fonts/blob/main/ofl/notosansarabic/OFL.txt>. The
  shipped `noto-sans-arabic.woff2` (Studio and docs assets) is the variable
  font `NotoSansArabic[wdth,wght].ttf` from the same `ofl/notosansarabic`
  directory, subset to the Arabic ranges.
- `Vazirmatn.LICENSE`: the font's OFL text and upstream copyright for
  Vazirmatn Version 33.003, retrieved from the
  <https://github.com/rastikerdar/vazirmatn> v33.003 release. The shipped
  `vazirmatn.woff2` (Studio and docs assets) is that release's variable font,
  subset to the Arabic ranges.
- `shadcn.LICENSE`, `Bluesky-symbols.LICENSE`, `Material-symbols.LICENSE`: exact
  copies of the notices beside the adapted toast and preview assets.
- `Skia.LICENSE`: the BSD notice of the drawing library compiled into
  `@napi-rs/canvas`, which draws designs on the server, retrieved from
  <https://raw.githubusercontent.com/google/skia/main/LICENSE>.
- `MP4Box.LICENSE`: the previously retained MP4Box BSD notice.
- `Flag-icons.LICENSE`: full MIT notice linked by `@iconify-icons/flag@2.0.0`,
  retrieved from <https://raw.githubusercontent.com/lipis/flag-icons/main/LICENSE>.
- `Provider-logos.LICENSE`: full CC0 text linked by `@iconify-icons/logos@2.0.8`,
  retrieved from <https://raw.githubusercontent.com/gilbarbara/logos/master/LICENSE.txt>.
- `CC0.LICENSE`: full CC0 text for the selected DiceBear artwork, retrieved from
  <https://creativecommons.org/publicdomain/zero/1.0/legalcode.txt>.
  Lorelei is by Lisa Wischofsky, source
  <https://www.figma.com/community/file/1198749693280469639>; Shapes is by DiceBear,
  source <https://www.dicebear.com>. Installed definition metadata establishes
  these two styles as CC0; other catalog styles retain their own terms.

The Dockerfile copies this root licenses directory to `/app/licenses`, alongside FFmpeg's
notice from its build stage. The web build already ships the emoji dataset
license with its files. Notices for branded symbols do not grant trademark rights.

- `CC-BY-4.0.LICENSE` and `Empty-state-illustrations.md`: full legal text and
  attribution for the empty-state SVG pack by ravi kumar. The Figma resource
  page independently confirmed the owner-supplied license and creator.

## 0.6.0 snapshot without shipped notice files

- `@aws-sdk/credential-provider-http@3.972.91`
- `@aws-sdk/credential-provider-login@3.972.96`
- `@aws-sdk/nested-clients@3.998.7`
- `@earendil-works/chord@1.10.0`
- `@earendil-works/pi-ai@1.10.0`
- `@earendil-works/pi-codemode@1.10.0`
- `@earendil-works/pi-durable@1.10.0`
- `@earendil-works/pi-schema@1.10.0`
- `@earendil-works/pi-telemetry@1.10.0`
- `@esbuild/linux-x64@0.28.2`
- `@fumadocs/base-ui@16.20.5`
- `@resvg/resvg-wasm@2.6.2`
- `@scalar/openapi-types@0.9.10`
- `@uppy/components@2.2.0`
- `@wrksz/themes@1.1.0`
- `data-uri-to-buffer@4.0.1`
- `fumadocs-openapi@12.6.14`
- `mdast-util-inline-spoiler@2.1.0`
- `micromark-extension-inline-spoiler@2.1.0`
- `mime-match@1.0.2`
- `proxy-agent-negotiate@1.1.0`
- `remark-inline-spoiler@2.1.0`
- `wildcard@1.1.2`

## Recovered upstream texts from the October inventory

The original 12 packages shipped no top-level license file. Nine now have full
texts recovered from their version's source repository. These are supplementary
to the original 345-package installed-file snapshot, giving 354 of 357 package
versions full texts with version-linked evidence.

| Package / version                                                                                            | Retained text             | Evidence                                                                                              |
| ------------------------------------------------------------------------------------------------------------ | ------------------------- | ----------------------------------------------------------------------------------------------------- |
| `@uppy/components@2.0.0`                                                                                     | `Uppy-components.LICENSE` | npm publication commit `3582173228dc2fa797e01df58a39def1a91708d4`                                     |
| `@wrksz/themes@2.0.2`                                                                                        | `Themes.LICENSE`          | npm publication commit `233310f99ca22c72937f647eb216165d26e43184`                                     |
| `mdast-util-inline-spoiler@2.1.0`, `micromark-extension-inline-spoiler@2.1.0`, `remark-inline-spoiler@2.1.0` | `Inline-spoiler.LICENSE`  | commit `fdb18a6287a7999d20c9be32ce04f91941dd9b50`; all three source manifests match                   |
| `mime-match@1.0.2`                                                                                           | `Mime-match.LICENSE`      | complete ISC section from README at npm publication commit `6299160272c42c3d26e56ddc444567cb985908f2` |
| `wildcard@1.1.2`                                                                                             | `Wildcard.LICENSE`        | complete MIT section from README at npm publication commit `d844aaa3ac09f35c79036178040c85b97ce74c54` |

The upstream sources are pinned:

- `Uppy-components.LICENSE`: <https://raw.githubusercontent.com/transloadit/uppy/3582173228dc2fa797e01df58a39def1a91708d4/LICENSE>
- `Themes.LICENSE`: <https://raw.githubusercontent.com/jakubwarkusz/themes/233310f99ca22c72937f647eb216165d26e43184/LICENSE>
- `Inline-spoiler.LICENSE`: <https://raw.githubusercontent.com/hlysine/remark-inline-spoiler/fdb18a6287a7999d20c9be32ce04f91941dd9b50/LICENSE>
- `Mime-match.LICENSE`: <https://raw.githubusercontent.com/DamonOehlman/mime-match/6299160272c42c3d26e56ddc444567cb985908f2/README.md>
- `Wildcard.LICENSE`: <https://raw.githubusercontent.com/DamonOehlman/wildcard/d844aaa3ac09f35c79036178040c85b97ce74c54/README.md>

## Version-specific provenance limits

- `@better-auth/utils@0.4.2` and `@better-auth/utils@0.5.0`: the release sources
  and npm manifests declare MIT and identify author Bereket Engida, but contain
  no complete license text or project copyright notice. Release README files
  state only `MIT`. This is missing notice evidence, not a claim that the
  package is unlicensed or prohibited. Do not invent a copyright year or insert
  another project's notice as though it were supplied for this package.
  Sources: <https://github.com/better-auth/utils/tree/b20329a32d78f1f9bcc088bbd6f982b28c4192f1>
  and <https://github.com/better-auth/utils/tree/f03c1c76aff7bfa3f4de4af47b112315c770a0d1>.
- `react-remove-scroll-bar@2.3.8`: MIT declared. The npm publication commit
  `b3b1287aad81def2e2ae707274b74531b61ddbaf` is unavailable in the declared
  upstream repository. A full MIT notice exists in the current repository,
  but the inspected package history reaches version 2.3.7, not 2.3.8. A current
  notice alone is not presented as version-matched evidence. Verify release
  provenance before closing this gap.

These recorded provenance limits do not establish that a package is unlicensed
or prohibited. Available supplementary notices are retained below; they do not
retroactively establish what an older source archive contained.

## Maintaining notices

Regenerate `JavaScript-dependencies.LICENSE` with `bun run notices` after `bun install`;
it prints the counts, the packages without notice files and the hash quoted here.
`bun run notices --check` fails when the file is out of date.

When distributed dependencies, assets or build inputs change, preserve their
available upstream notices and exact attribution. Do not invent copyright or
replace an unavailable notice with another project's text. The historical
inventory above does not prove every listed dependency occurs in the executable
or account for every later dependency change. FFmpeg and base-image provenance
are described separately below.

## Copied-file integrity

SHA-256 values for the retained standalone texts:

- `Bluesky-symbols.LICENSE`: `67d4cc159fec22b2c88998ed6dac344d8e1d20f55aff903686745b0c7df1e5c0`
- `CC0.LICENSE`: `a2010f343487d3f7618affe54f789f5487602331c0a8d03f49e9a7c547cf0499`
- `Flag-icons.LICENSE`: `8f1195d55a2fd315a07d812328470ca9ba2abb78c8d317ff19619d5125e00cea`
- `JavaScript-dependencies.LICENSE`: `6758d2a456e360752af557b5a51219302f156f6a22db893c82c13e21a4b0d9b9`
- `MP4Box.LICENSE`: `ebad0332150a08f37389158289d93ab2f70b0ee8717d1db9b3d002febc6c5047`
- `Material-symbols.LICENSE`: `cfc7749b96f63bd31c3c42b5c471bf756814053e847c10f3eb003417bc523d30`
- `Provider-logos.LICENSE`: `36ffd9dc085d529a7e60e1276d73ae5a030b020313e6c5408593a6ae2af39673`
- `Recursive.LICENSE`: `b4160a38a0fb152c167fada709bd6757a5785cfa4670c3106d386d5558626ce3`
- `Skia.LICENSE`: `5f787c1dee3c56547f09ccc2906ab5f5293c4d8dd6c8654e573216c38e908dbd`
- `NotoSansArabic.LICENSE`: `df5143cdf3380169f2d03bf6d2cd243e85621fd097e608c3607cf7f9c9884ae6`
- `Vazirmatn.LICENSE`: `e6f4ce7b6c830d5a25a4f8ac777c267cd7d3c180bc2a7150ca57cbb9b280c4b7`
- `shadcn.LICENSE`: `d4564b39cca777f4855f0237d06f9209d19ee781f7e8ffeb96e2f29a1f26ae9e`

- `CC-BY-4.0.LICENSE`: `9ba9550ad48438d0836ddab3da480b3b69ffa0aac7b7878b5a0039e7ab429411`

- `Uppy-components.LICENSE`: `a0bceade78956c1954caa8dc9a8a665e78792ce94021baa15af72ffd6072b793`

- `Themes.LICENSE`: `0576a0d0923e9d522619b04706ef80c124df6d4986c1defc6dd476d4a208300e`

- `Inline-spoiler.LICENSE`: `91b4e39053f42a5527b261482df85d8319922ab80184631b4992b8ff91add8e7`

- `Mime-match.LICENSE`: `246e1db8cdfb6f229c577d46b340606b0f8933530ea105a3db0599a825215fe3`

- `Wildcard.LICENSE`: `984dad806fc9843be655fdef946a57198a48f8c79fe48a7ddb5064194fad1291`

## Corresponding decoder source in the image

Candidate images now retain the exact unmodified FFmpeg 9.1 source archive at
`/app/licenses/sources/ffmpeg-9.1.tar.xz`. Its SHA-256 is
`1a4d394ae63d190a526cd052eb4415c156b5c5e2df37efab41a7de0b8fde2433`,
the same archive checked before compilation in the Dockerfile.
`FFmpeg-build.txt`, `FFmpeg-config.h` and `FFmpeg-config.mak` retain the actual
platform build settings alongside `FFmpeg.LICENSE`. The public Dockerfile records
the configure command and build environment; no FFmpeg source patch is applied.
Postdot invokes the decoder as a separate executable.

The candidate workflow verifies the archive checksum and required files inside
each built image before recovery acceptance. This follows the source/build
provenance recommendations in [FFmpeg's distribution guidance](https://ffmpeg.org/legal.html);
it does not claim that every distribution obligation has been audited.

`base-packages.tsv` records the installed Debian package versions and
`base-os-release` identifies the base operating system. Existing notices under
`/usr/share/doc` remain in place. This inventory is not a copy of all base-package
sources and does not resolve the three upstream notice gaps above.

To retrieve this material from an already available candidate image, create a
stopped container and copy its licenses directory without starting Postdot:

```sh
docker create --name postdot-notices IMAGE_REFERENCE
docker cp postdot-notices:/app/licenses ./postdot-licenses
docker rm postdot-notices
```

Replace `IMAGE_REFERENCE` with the exact local image ID or published digest.
Choose an unused container name. These commands do not run the application or
mount an installation database.

## Additional available upstream notices

The current upstream repositories supply complete MIT notices for the three
versions whose release-specific evidence is incomplete above. Preserve these
available texts without inventing a copyright notice or claiming that they were
present in the old npm archive:

- `Better-auth-utils.LICENSE`: exact text from better-auth/utils at
  `ef522888b7b2ff77ca13f0afb476dfae8f297862`, which added the repository license.
  [Pinned source](https://github.com/better-auth/utils/blob/ef522888b7b2ff77ca13f0afb476dfae8f297862/LICENSE).
- `React-remove-scroll-bar.LICENSE`: exact repository text at
  `7301c160fda44cb8cf2b9fdfde61efad35736196`.
  [Pinned source](https://github.com/theKashey/react-remove-scroll-bar/blob/7301c160fda44cb8cf2b9fdfde61efad35736196/LICENSE).

The original package versions declare MIT; these supplementary files retain the
available upstream attribution and full permission text. They do not resolve the
unavailable React publication commit or retroactively put a license file into
an older Better Auth source tag. The historical 354/357 version-linked count is
unchanged; it is distinct from the availability of supplementary repository texts.
The existing Docker copy includes both files in `/app/licenses`.

The Assistant model picker imports its model author and connection provider marks
from the installed `@iconify-icons/logos@2.0.8` package. The Logos collection is
covered by the CC0 dedication in `Provider-logos.LICENSE`. Trademarks belong to
their respective owners.
