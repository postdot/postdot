/**
 * Renders the Open Graph images at build time. The site is static, so there
 * is no server to draw them on request: the home page and every documentation
 * page get a PNG in `public/og`, at the address their `og:image` tag uses.
 */
import { mkdir, readFile, writeFile } from 'node:fs/promises'
import { dirname, join } from 'node:path'

import logos from '@iconify-json/logos/icons.json'
import { getIconData } from '@iconify/utils'
import { PostdotLogo } from '@postdot/ui/components/postdot-logo'
import { Resvg } from '@resvg/resvg-js'
import satori, { type SatoriOptions } from 'satori'

import { isRtlLocale, translatedLocales, type DocsLanguage } from '../src/lib/i18n'
import {
    appRoot,
    collectDocsSlugs,
    collectEditorialPages,
    collectLocalizedDocsSlugs,
} from './docs-paths'

/** Network logos from the same Iconify set the pages use, read from the local package. */
const logo = (name: string) => {
    const data = getIconData(logos, name)
    if (!data) throw new Error(`Missing logo: ${name}`)
    return data
}
const bluesky = logo('bluesky')
const discord = logo('discord-icon')
const linkedin = logo('linkedin-icon')
const mastodon = logo('mastodon-icon')
const x = logo('x')

const outputRoot = join(appRoot, 'public/og')
const fontFile = (name: string) =>
    readFile(join(appRoot, 'node_modules/@fontsource/host-grotesk/files', name))
const dataUri = async (name: string) =>
    `data:image/png;base64,${(await readFile(join(appRoot, '.og', name))).toString('base64')}`

const [regular, semibold, material, homeMaterial] = await Promise.all([
    fontFile('host-grotesk-latin-400-normal.woff'),
    fontFile('host-grotesk-latin-600-normal.woff'),
    dataUri('material.png'),
    dataUri('home-material.png'),
])

interface Card {
    title: string
    description?: string
    section: string
    home?: boolean
    /** Locale of the card, which picks the face its script needs; Latin uses Host Grotesk. */
    locale?: DocsLanguage
}

/**
 * Single-file Noto faces for the scripts Host Grotesk does not cover (dev-only,
 * build time).
 *
 * Host Grotesk ships the Latin subset alone, so a Cyrillic, Thai, Devanagari,
 * Vietnamese or Turkish title rendered with it alone is a row of tofu boxes.
 * The `@fontsource` Noto packages ship hundreds of unicode-range subset files,
 * and satori picks one face per weight instead of falling back per glyph, so
 * subsets still tofu. The Expo packages ship one full TTF per weight, which
 * satori renders; a comma-separated family lists them after Host Grotesk so
 * Latin text keeps its own face and only the missing glyphs fall through.
 */
const scriptFamilies: Partial<
    Record<DocsLanguage, { family: string; regular: string; semibold: string }>
> = {
    ja: {
        family: 'Noto Sans JP',
        regular: 'noto-sans-jp/400Regular/NotoSansJP_400Regular.ttf',
        semibold: 'noto-sans-jp/600SemiBold/NotoSansJP_600SemiBold.ttf',
    },
    zh: {
        family: 'Noto Sans SC',
        regular: 'noto-sans-sc/400Regular/NotoSansSC_400Regular.ttf',
        semibold: 'noto-sans-sc/600SemiBold/NotoSansSC_600SemiBold.ttf',
    },
    ko: {
        family: 'Noto Sans KR',
        regular: 'noto-sans-kr/400Regular/NotoSansKR_400Regular.ttf',
        semibold: 'noto-sans-kr/600SemiBold/NotoSansKR_600SemiBold.ttf',
    },
    // Cyrillic, Vietnamese and the Turkish dotted letters are all in Noto Sans.
    ru: {
        family: 'Noto Sans',
        regular: 'noto-sans/400Regular/NotoSans_400Regular.ttf',
        semibold: 'noto-sans/600SemiBold/NotoSans_600SemiBold.ttf',
    },
    tr: {
        family: 'Noto Sans',
        regular: 'noto-sans/400Regular/NotoSans_400Regular.ttf',
        semibold: 'noto-sans/600SemiBold/NotoSans_600SemiBold.ttf',
    },
    vi: {
        family: 'Noto Sans',
        regular: 'noto-sans/400Regular/NotoSans_400Regular.ttf',
        semibold: 'noto-sans/600SemiBold/NotoSans_600SemiBold.ttf',
    },
    th: {
        family: 'Noto Sans Thai',
        regular: 'noto-sans-thai/400Regular/NotoSansThai_400Regular.ttf',
        semibold: 'noto-sans-thai/600SemiBold/NotoSansThai_600SemiBold.ttf',
    },
    hi: {
        family: 'Noto Sans Devanagari',
        regular: 'noto-sans-devanagari/400Regular/NotoSansDevanagari_400Regular.ttf',
        semibold: 'noto-sans-devanagari/600SemiBold/NotoSansDevanagari_600SemiBold.ttf',
    },
    // Arabic, Persian and Urdu share the Arabic script and one face, so they
    // share the cache key and the font file is read once for all three.
    ar: {
        family: 'Noto Sans Arabic',
        regular: 'noto-sans-arabic/400Regular/NotoSansArabic_400Regular.ttf',
        semibold: 'noto-sans-arabic/600SemiBold/NotoSansArabic_600SemiBold.ttf',
    },
    fa: {
        family: 'Noto Sans Arabic',
        regular: 'noto-sans-arabic/400Regular/NotoSansArabic_400Regular.ttf',
        semibold: 'noto-sans-arabic/600SemiBold/NotoSansArabic_600SemiBold.ttf',
    },
    ur: {
        family: 'Noto Sans Arabic',
        regular: 'noto-sans-arabic/400Regular/NotoSansArabic_400Regular.ttf',
        semibold: 'noto-sans-arabic/600SemiBold/NotoSansArabic_600SemiBold.ttf',
    },
}

type CardFonts = {
    family: string
    fonts: NonNullable<SatoriOptions['fonts']>
}
const fontCache = new Map<string, Promise<CardFonts>>()

/** The font faces of one card: Host Grotesk, plus the Noto face of its script. */
function fontsFor(locale: Card['locale']): Promise<CardFonts> {
    const base: CardFonts['fonts'] = [
        { name: 'Host Grotesk', data: regular, weight: 400 },
        { name: 'Host Grotesk', data: semibold, weight: 600 },
    ]
    const spec = locale ? scriptFamilies[locale] : undefined
    if (!spec) return Promise.resolve({ family: 'Host Grotesk', fonts: base })
    // ru, tr, vi and the three Arabic-script locales share a face each, so the
    // cache is keyed by family, not by locale.
    const cached = fontCache.get(spec.family)
    if (cached) return cached
    const promise = Promise.all([
        readFile(join(appRoot, 'node_modules/@expo-google-fonts', spec.regular)),
        readFile(join(appRoot, 'node_modules/@expo-google-fonts', spec.semibold)),
    ]).then(([notoRegular, notoSemibold]): CardFonts => ({
        family: `Host Grotesk, ${spec.family}`,
        fonts: [
            ...base,
            { name: spec.family, data: notoRegular, weight: 400 },
            { name: spec.family, data: notoSemibold, weight: 600 },
        ],
    }))
    fontCache.set(spec.family, promise)
    return promise
}

/** The title is dark text on the light left half; a layer painted over it leaves only background. */
function assertTitleVisible(rgba: Uint8Array, title: string) {
    let dark = 0
    for (let y = 150; y < 500; y++) {
        for (let x = 64; x < 560; x++) {
            const i = (y * 1200 + x) * 4
            if (rgba[i]! < 90 && rgba[i + 1]! < 90 && rgba[i + 2]! < 90) dark++
        }
    }
    if (dark < 500) throw new Error(`OG image title is not visible: ${title}`)
}

async function render(card: Card) {
    const { title, description, section, home = false, locale } = card
    const { family, fonts } = await fontsFor(locale)
    const size = home ? 72 : title.length > 65 ? 50 : title.length > 42 ? 58 : 72
    // Arabic-script cards are shaped right to left: `direction` is what joins
    // the cursive letters and orders the words. The block itself stays on the
    // left, over the light half of the material, so the title keeps its
    // contrast; shrinking it to 620 keeps a right-aligned line off the pigment.
    // Negative tracking breaks a cursive join, so it is Latin-only.
    const rtl = isRtlLocale(locale)
    const titleStyle = {
        direction: rtl ? ('rtl' as const) : undefined,
        alignSelf: rtl ? ('flex-start' as const) : undefined,
        letterSpacing: rtl ? 0 : '-2.5px',
        lineHeight: rtl ? 1.3 : 1.05,
        maxWidth: rtl ? 620 : 870,
    }
    const svg = await satori(
        <div
            style={{
                display: 'flex',
                flexDirection: 'column',
                width: '100%',
                height: '100%',
                padding: '52px 64px',
                backgroundColor: '#f4f4f4',
                // A background, not a sibling image: satori paints an absolute child above the text.
                backgroundImage: `url(${home ? homeMaterial : material})`,
                backgroundSize: '1200px 630px',
                color: '#1c1c1c',
                fontFamily: family,
                position: 'relative',
            }}>
            <div style={{ display: 'flex', alignItems: 'center', gap: 12 }}>
                {PostdotLogo({ width: 44, height: 44, style: { color: '#1c1c1c' } })}
                <span style={{ display: 'flex', fontSize: 34, letterSpacing: '-1.5px' }}>
                    <span style={{ fontWeight: 600 }}>post</span>
                    <span style={{ opacity: 0.6 }}>dot</span>
                </span>
            </div>
            <div
                style={{
                    display: 'flex',
                    flexDirection: 'column',
                    justifyContent: 'center',
                    flexGrow: 1,
                    width: 870,
                    paddingBottom: 12,
                }}>
                <div
                    style={{
                        display: 'flex',
                        fontSize: size,
                        fontWeight: 600,
                        ...titleStyle,
                        whiteSpace: 'pre-wrap',
                    }}>
                    {title}
                </div>
                {home ? (
                    <div style={{ display: 'flex', gap: 24, alignItems: 'center', marginTop: 34 }}>
                        {[
                            { name: 'X', icon: x },
                            { name: 'LinkedIn', icon: linkedin },
                            { name: 'Discord', icon: discord },
                            { name: 'Bluesky', icon: bluesky },
                            { name: 'Mastodon', icon: mastodon },
                        ].map(({ name, icon }) => (
                            <div
                                key={name}
                                style={{
                                    display: 'flex',
                                    alignItems: 'center',
                                    justifyContent: 'center',
                                    width: 64,
                                    height: 64,
                                }}>
                                <img
                                    alt={name}
                                    width={44}
                                    height={44}
                                    src={`data:image/svg+xml;base64,${Buffer.from(`<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${icon.width ?? 256} ${icon.height ?? 256}">${icon.body}</svg>`).toString('base64')}`}
                                />
                            </div>
                        ))}
                        <span style={{ fontSize: 24, color: '#555555', marginLeft: 2 }}>
                            + more
                        </span>
                    </div>
                ) : null}
                {description ? (
                    <div
                        style={{
                            display: 'flex',
                            marginTop: 26,
                            fontSize: 27,
                            lineHeight: 1.35,
                            color: '#555555',
                            maxWidth: rtl ? 620 : 740,
                            direction: rtl ? 'rtl' : undefined,
                        }}>
                        {description}
                    </div>
                ) : null}
            </div>
            <div style={{ display: 'flex', fontSize: 21, color: '#555555' }}>{section}</div>
        </div>,
        {
            width: 1200,
            height: 630,
            fonts,
        }
    )
    const image = new Resvg(svg).render()
    assertTitleVisible(image.pixels, title)
    return image.asPng()
}

async function write(file: string, card: Card) {
    const path = join(outputRoot, file)
    await mkdir(dirname(path), { recursive: true })
    await writeFile(path, await render(card))
}

const contentRoot = join(appRoot, 'content/docs')

/** Locates the MDX file of a slug, wherever its folders are grouped. */
async function frontmatterOf(slug: string, locale: DocsLanguage = 'en') {
    const names = new Bun.Glob('**/*.mdx').scanSync({ cwd: contentRoot })
    // Longest tag first: `pt-pt` must be matched as itself, never as `pt`.
    const localeSuffix = new RegExp(
        `\\.(${[...translatedLocales].sort((a, b) => b.length - a.length).join('|')})$`
    )
    for (const name of names) {
        const bare = name.replace(/\([^)/]+\)\//g, '').replace(/\.mdx$/, '')
        const fileLocale = localeSuffix.exec(bare)?.[1] ?? 'en'
        const resolved = bare
            .replace(localeSuffix, '')
            .replace(/(^|\/)index$/, '')
            .replace(/\/$/, '')
        if (resolved !== slug || fileLocale !== locale) continue
        const source = await readFile(join(contentRoot, name), 'utf8')
        const block = /^---\n([\s\S]*?)\n---/.exec(source)?.[1] ?? ''
        const data = Bun.YAML.parse(block) as { title?: string; description?: string } | null
        return { path: name, title: data?.title, description: data?.description }
    }
    throw new Error(`No document for ${slug || '/docs'}`)
}

function sectionOf(path: string) {
    if (path.startsWith('(self-hosting)')) return 'Self-hosting'
    if (path.startsWith('(developers)')) return 'Development'
    if (path.startsWith('reference/')) return 'API reference'
    return 'Guides'
}

await write('home.png', {
    title: 'Social publishing.\nFor you and your agents.',
    home: true,
    section: 'Self-hosted. Open source.',
})
const slugs = collectDocsSlugs()
for (const slug of slugs) {
    const { path, title, description } = await frontmatterOf(slug)
    const segments = slug ? slug.split('/').map(encodeURIComponent) : []
    await write(`docs/${[...segments, 'image.png'].join('/')}`, {
        title: title ?? 'Documentation',
        description,
        section: `Documentation / ${sectionOf(path)}`,
    })
}
/** Every localized page gets the card its `og:image` tag points at, in its own folder. */
for (const locale of translatedLocales) {
    for (const slug of collectLocalizedDocsSlugs(locale)) {
        const { path, title, description } = await frontmatterOf(slug, locale)
        const segments = slug ? slug.split('/').map(encodeURIComponent) : []
        await write(`${locale}/docs/${[...segments, 'image.png'].join('/')}`, {
            title: title ?? 'Documentation',
            description,
            section: `Documentation / ${sectionOf(path)}`,
            locale,
        })
    }
}
console.log(
    `OG images: home, ${slugs.length} documentation pages and ${translatedLocales
        .map(locale => `${collectLocalizedDocsSlugs(locale).length} ${locale}`)
        .join(', ')} translated pages.`
)

for (const section of ['blog', 'alternatives', 'features']) {
    await write(`${section}/image.png`, {
        title:
            section === 'blog'
                ? 'The Postdot blog'
                : section === 'alternatives'
                  ? 'Compare Postdot'
                  : 'Publishing with Postdot',
        section:
            section === 'blog'
                ? 'Measurements and publishing workflows'
                : 'Self-hosted social publishing',
    })
}
for (const page of collectEditorialPages()) {
    const text = await readFile(page.file, 'utf8')
    const block = /^---\n([\s\S]*?)\n---/.exec(text)?.[1]
    if (!block) throw new Error(`Missing editorial metadata: ${page.file}`)
    const data = Bun.YAML.parse(block) as { title: string; description: string }
    await write(`${page.section}/${page.slug}/image.png`, {
        title: data.title,
        description: data.description,
        section:
            page.section === 'blog'
                ? 'Postdot blog'
                : page.section === 'alternatives'
                  ? 'Compare Postdot'
                  : 'Publishing with Postdot',
    })
}
