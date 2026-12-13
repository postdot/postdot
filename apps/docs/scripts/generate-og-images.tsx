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
import satori from 'satori'

import {
    appRoot,
    collectDeDocsSlugs,
    collectDocsSlugs,
    collectEditorialPages,
    collectEsDocsSlugs,
    collectFrDocsSlugs,
    collectItDocsSlugs,
    collectNlDocsSlugs,
    collectPlDocsSlugs,
    collectPtDocsSlugs,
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
    const { title, description, section, home = false } = card
    const size = home ? 72 : title.length > 65 ? 50 : title.length > 42 ? 58 : 72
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
                fontFamily: 'Host Grotesk',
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
                        lineHeight: 1.05,
                        letterSpacing: '-2.5px',
                        whiteSpace: 'pre-wrap',
                        maxWidth: 870,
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
                            maxWidth: 740,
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
            fonts: [
                { name: 'Host Grotesk', data: regular, weight: 400 },
                { name: 'Host Grotesk', data: semibold, weight: 600 },
            ],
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
async function frontmatterOf(
    slug: string,
    locale: 'en' | 'fr' | 'es' | 'de' | 'it' | 'pt' | 'nl' | 'pl' = 'en'
) {
    const names = new Bun.Glob('**/*.mdx').scanSync({ cwd: contentRoot })
    for (const name of names) {
        const bare = name.replace(/\([^)/]+\)\//g, '').replace(/\.mdx$/, '')
        const fileLocale = /\.(fr|es|de|it|pt|nl|pl)$/.exec(bare)?.[1] ?? 'en'
        const resolved = bare
            .replace(/\.(fr|es|de|it|pt|nl|pl)$/, '')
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
const frSlugs = collectFrDocsSlugs()
for (const slug of frSlugs) {
    const { path, title, description } = await frontmatterOf(slug, 'fr')
    const segments = slug ? slug.split('/').map(encodeURIComponent) : []
    await write(`fr/docs/${[...segments, 'image.png'].join('/')}`, {
        title: title ?? 'Documentation',
        description,
        section: `Documentation / ${sectionOf(path)}`,
    })
}
const esSlugs = collectEsDocsSlugs()
for (const slug of esSlugs) {
    const { path, title, description } = await frontmatterOf(slug, 'es')
    const segments = slug ? slug.split('/').map(encodeURIComponent) : []
    await write(`es/docs/${[...segments, 'image.png'].join('/')}`, {
        title: title ?? 'Documentation',
        description,
        section: `Documentation / ${sectionOf(path)}`,
    })
}
const deSlugs = collectDeDocsSlugs()
for (const slug of deSlugs) {
    const { path, title, description } = await frontmatterOf(slug, 'de')
    const segments = slug ? slug.split('/').map(encodeURIComponent) : []
    await write(`de/docs/${[...segments, 'image.png'].join('/')}`, {
        title: title ?? 'Documentation',
        description,
        section: `Documentation / ${sectionOf(path)}`,
    })
}
const itSlugs = collectItDocsSlugs()
const ptSlugs = collectPtDocsSlugs()
const nlSlugs = collectNlDocsSlugs()
const plSlugs = collectPlDocsSlugs()
for (const slug of itSlugs) {
    const { path, title, description } = await frontmatterOf(slug, 'it')
    const segments = slug ? slug.split('/').map(encodeURIComponent) : []
    await write(`it/docs/${[...segments, 'image.png'].join('/')}`, {
        title: title ?? 'Documentation',
        description,
        section: `Documentation / ${sectionOf(path)}`,
    })
}
for (const slug of ptSlugs) {
    const { path, title, description } = await frontmatterOf(slug, 'pt')
    const segments = slug ? slug.split('/').map(encodeURIComponent) : []
    await write(`pt/docs/${[...segments, 'image.png'].join('/')}`, {
        title: title ?? 'Documentation',
        description,
        section: `Documentation / ${sectionOf(path)}`,
    })
}
for (const slug of plSlugs) {
    const { path, title, description } = await frontmatterOf(slug, 'pl')
    const segments = slug ? slug.split('/').map(encodeURIComponent) : []
    await write(`pl/docs/${[...segments, 'image.png'].join('/')}`, {
        title: title ?? 'Documentation',
        description,
        section: `Documentation / ${sectionOf(path)}`,
    })
}
for (const slug of nlSlugs) {
    const { path, title, description } = await frontmatterOf(slug, 'nl')
    const segments = slug ? slug.split('/').map(encodeURIComponent) : []
    await write(`nl/docs/${[...segments, 'image.png'].join('/')}`, {
        title: title ?? 'Documentation',
        description,
        section: `Documentation / ${sectionOf(path)}`,
    })
}
console.log(
    `OG images: home, ${slugs.length} documentation pages, ${frSlugs.length} French pages, ${esSlugs.length} Spanish pages, ${deSlugs.length} German pages, ${itSlugs.length} Italian pages, ${ptSlugs.length} Portuguese pages, ${nlSlugs.length} Dutch pages and ${plSlugs.length} Polish pages.`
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
