// oxlint-disable-next-line typescript/triple-slash-reference -- the asset imports have no declaration to import
/// <reference path="../../asset-modules.d.ts" />
import hostGroteskAsset from '@postdot/ui/assets/fonts/host-grotesk.woff2' with { type: 'file' }
import notoSansArabicAsset from '@postdot/ui/assets/fonts/noto-sans-arabic.woff2' with { type: 'file' }
import vazirmatnAsset from '@postdot/ui/assets/fonts/vazirmatn.woff2' with { type: 'file' }

/**
 * The Studio's own faces, served beside the public review page.
 *
 * The page is the product's face for a client who has no account, so it cannot
 * fall back to whatever face the machine picks: an Arabic page read on a phone
 * must take the same Arabic face Studio does. The three files are the ones
 * `packages/ui/src/styles/globals.css` declares, imported here so the bundler
 * emits them beside the API chunks and a `--compile` binary carries them too.
 *
 * Each face keeps the design system's unicode-range, so a browser downloads
 * only the file whose glyphs it needs: a Latin page fetches Host Grotesk alone,
 * and an Arabic page fetches the script face when Arabic text renders.
 */

export interface ReviewFontFace {
    /** The file name inside the page's own font directory. */
    readonly name: string
    readonly asset: string
    readonly family: string
    readonly weight: string
    readonly unicodeRange: string
}

const arabicScriptRange =
    'U+0600-06FF, U+0750-077F, U+08A0-08FF, U+FB50-FDFF, U+FE70-FEFF, U+200C, U+200D, U+200F'

export const reviewFontFaces: readonly ReviewFontFace[] = [
    {
        name: 'host-grotesk',
        asset: hostGroteskAsset,
        family: 'Host Grotesk',
        weight: '300 800',
        unicodeRange:
            'U+0000-00FF, U+0100-024F, U+1E00-1EFF, U+2000-206F, U+20A0-20BF, U+2122, U+2190-2199, U+0300-036F',
    },
    {
        name: 'noto-sans-arabic',
        asset: notoSansArabicAsset,
        family: 'Noto Sans Arabic',
        weight: '100 900',
        unicodeRange: arabicScriptRange,
    },
    {
        name: 'vazirmatn',
        asset: vazirmatnAsset,
        family: 'Vazirmatn',
        weight: '100 900',
        unicodeRange: arabicScriptRange,
    },
]

/** Where the page points at a face: stable, same origin, served by this API. */
export function reviewFontUrl(name: string): string {
    return `/review/fonts/${name}.woff2`
}

/**
 * The `@font-face` rules of the page, written once for every locale. The
 * unicode-range does the choosing: a page with no Arabic-script glyph never
 * asks for the Arabic file.
 */
export const reviewFontFacesCss = reviewFontFaces
    .map(
        face => `@font-face {
    font-family: '${face.family}';
    src: url('${reviewFontUrl(face.name)}') format('woff2');
    font-weight: ${face.weight};
    font-style: normal;
    font-display: swap;
    unicode-range: ${face.unicodeRange};
}`
    )
    .join('\n')

/**
 * The bytes of one face, or null for a name the page never mentions.
 *
 * The URL is immutable for a week: the files change with a release, and a stale
 * face for a day costs less than a revalidation on every visit.
 */
export async function serveReviewFont(name: string): Promise<Response | null> {
    const face = reviewFontFaces.find(candidate => candidate.name === name)
    if (face === undefined) return null
    const file = Bun.file(new URL(face.asset, import.meta.url))
    if (!(await file.exists())) return null
    return new Response(file, {
        headers: {
            'cache-control': 'public, max-age=604800',
            'content-type': 'font/woff2',
            'cross-origin-resource-policy': 'same-origin',
            'x-content-type-options': 'nosniff',
        },
    })
}
