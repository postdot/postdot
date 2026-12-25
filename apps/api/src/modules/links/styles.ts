import { linksPageAccents, type LinksPageAccent, type LinksPageAppearance } from '@postdot/core'

import { reviewFontFacesCss } from '../review/fonts'

/**
 * The stylesheet of a public links page, inline in the document.
 *
 * The page belongs to the person, so it carries little of Studio: its typeface, its neutral
 * tones, and nothing else. Type and space do the work. There are three tones to a page, the
 * ground, the rows that can be pressed, and the ink, and one accent for the link held forward.
 * It is read in the browsers inside other apps, so it keeps to what old engines understand.
 */

type Tones = Readonly<
    Record<'ground' | 'row' | 'press' | 'ink' | 'soft' | 'accent' | 'onAccent', string>
>

const channels = (hex: string) => [1, 3, 5].map(at => Number.parseInt(hex.slice(at, at + 2), 16))

function mix(from: string, to: string, share: number): string {
    const [a, b] = [channels(from), channels(to)]
    return `#${a
        .map((value, at) => Math.round(value + (b[at]! - value) * share))
        .map(value => value.toString(16).padStart(2, '0'))
        .join('')}`
}

function luminance(hex: string): number {
    const [r, g, b] = channels(hex).map(value => {
        const part = value / 255
        return part <= 0.03928 ? part / 12.92 : ((part + 0.055) / 1.055) ** 2.4
    }) as [number, number, number]
    return 0.2126 * r + 0.7152 * g + 0.0722 * b
}

export function contrast(one: string, other: string): number {
    const [light, dark] = [luminance(one), luminance(other)].sort((a, b) => b - a) as [
        number,
        number,
    ]
    return (light + 0.05) / (dark + 0.05)
}

const light = (accent: string): Tones => ({
    ground: '#f4f4f4',
    row: '#ffffff',
    press: '#e9e9e9',
    ink: '#1c1c1c',
    soft: '#626262',
    accent,
    onAccent: '#ffffff',
})

const dark = (name: LinksPageAccent): Tones => ({
    ground: '#171717',
    row: '#242424',
    press: '#303030',
    ink: '#f4f4f4',
    soft: '#a6a6a6',
    // Black on black would hide the link held forward.
    ...(name === 'ink'
        ? { accent: '#f4f4f4', onAccent: '#1c1c1c' }
        : { accent: linksPageAccents[name], onAccent: '#ffffff' }),
})

/** The accent as the ground: white ink on it, and a softer white only as far as it stays legible. */
function filled(accent: string): Tones {
    const soft = [0.7, 0.75, 0.8, 0.85, 0.9, 0.95]
        .map(share => mix(accent, '#ffffff', share))
        .find(tone => contrast(tone, accent) >= 4.5)
    return {
        ground: accent,
        row: mix(accent, '#000000', 0.2),
        press: mix(accent, '#000000', 0.32),
        ink: '#ffffff',
        soft: soft ?? '#ffffff',
        accent: '#ffffff',
        onAccent: accent,
    }
}

const declare = (tones: Tones) =>
    `--ground:${tones.ground};--row:${tones.row};--press:${tones.press};--ink:${tones.ink};--soft:${tones.soft};--accent:${tones.accent};--on-accent:${tones.onAccent}`

export interface LinksPageLook {
    readonly css: string
    /** What the browser paints around the page, by scheme. */
    readonly ground: { readonly light: string; readonly dark: string }
    readonly scheme: 'light dark' | 'light' | 'dark'
}

/** Every pair of tones a look puts together, for the test that measures them. */
export function linksPageTones(appearance: LinksPageAppearance, accent: LinksPageAccent) {
    if (appearance === 'color') return [filled(linksPageAccents[accent])]
    const both = [light(linksPageAccents[accent]), dark(accent)]
    return appearance === 'auto' ? both : [both[appearance === 'light' ? 0 : 1]!]
}

export function linksPageLook(
    appearance: LinksPageAppearance,
    accent: LinksPageAccent
): LinksPageLook {
    const [first, second] = linksPageTones(appearance, accent)
    const night = second ?? first!
    const scheme =
        appearance === 'auto' ? 'light dark' : appearance === 'light' ? 'light' : ('dark' as const)
    return {
        scheme,
        ground: { light: first!.ground, dark: night.ground },
        css: `${reviewFontFacesCss}
:root{color-scheme:${scheme};${declare(first!)}}
${second === undefined ? '' : `@media (prefers-color-scheme:dark){:root{${declare(second)}}}`}
${rules}`,
    }
}

const rules = `
*{box-sizing:border-box}
html{-webkit-text-size-adjust:100%;text-size-adjust:100%}
body{margin:0;background:var(--ground);color:var(--ink);font-family:'Host Grotesk','Noto Sans Arabic',ui-sans-serif,system-ui,sans-serif;font-size:1rem;line-height:1.5;-webkit-font-smoothing:antialiased;-webkit-tap-highlight-color:transparent}
:lang(fa){font-family:'Host Grotesk','Vazirmatn',ui-sans-serif,system-ui,sans-serif}
a{color:inherit;text-decoration:none}
a:focus-visible{outline:2px solid var(--ink);outline-offset:3px}
ul{list-style:none;margin:0;padding:0}
main{max-width:38rem;margin-inline:auto;padding:3.5rem 1.5rem 2.5rem}
.picture{display:block;width:5rem;height:5rem;border-radius:.5rem;object-fit:cover;margin-bottom:1.5rem;background:var(--row)}
h1{font-size:2.25rem;line-height:1.08;font-weight:600;letter-spacing:-.03em;margin:0;overflow-wrap:anywhere;text-wrap:balance}
.about{font-size:1.125rem;line-height:1.45;margin:.875rem 0 0;max-width:32rem;overflow-wrap:anywhere;white-space:pre-line;text-wrap:pretty}
.profiles{display:flex;flex-wrap:wrap;gap:.5rem;margin-top:1.5rem}
.profiles a{display:grid;place-items:center;width:2.75rem;height:2.75rem;border-radius:.375rem;background:#fff}
.mark{display:grid;place-items:center;width:1.5rem;height:1.5rem;border-radius:.1875rem;background:#fff}
.mark svg{display:block;width:1.0625rem;height:1.0625rem}
.profiles svg{display:block;width:1.375rem;height:1.375rem}
.links{margin-top:2.25rem}
.links li+li{margin-top:2px}
.links li.apart+li,.links li+li.apart{margin-top:.5rem}
.links a{display:flex;align-items:center;gap:1rem;min-height:3.625rem;padding:.875rem 1.125rem;background:var(--row);font-size:1.0625rem;font-weight:500;line-height:1.3;border-radius:.125rem}
.links .first a{border-start-start-radius:.5rem;border-start-end-radius:.5rem}
.links .last a{border-end-start-radius:.5rem;border-end-end-radius:.5rem}
.links .apart a{background:var(--accent);color:var(--on-accent);min-height:4rem}
.links .label{flex:1;min-width:0;overflow-wrap:anywhere}
.links svg{flex:none;width:1.125rem;height:1.125rem;color:var(--soft)}
.links .apart svg{color:inherit}
[dir=rtl] .links svg{transform:scaleX(-1)}
.latest{margin-top:3.5rem}
h2{font-size:1.375rem;line-height:1.2;font-weight:600;letter-spacing:-.02em;margin:0 0 1.125rem}
.posts{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:1.75rem 1rem}
.posts .lead{grid-column:1/-1}
.post{display:block}
.tile{display:block;width:100%;height:auto;aspect-ratio:1;object-fit:cover;border-radius:.375rem;background:var(--row)}
.words{display:block;padding:1.125rem;overflow:hidden}
.words>span{display:-webkit-box;-webkit-box-orient:vertical;-webkit-line-clamp:6;overflow:hidden;font-size:1.0625rem;line-height:1.35;font-weight:500;letter-spacing:-.01em;overflow-wrap:anywhere}
.brief>span{font-size:1.375rem;line-height:1.2;letter-spacing:-.02em}
.lead .words{aspect-ratio:auto;padding:1.5rem}
.lead .words>span{font-size:1.5rem;line-height:1.25;letter-spacing:-.02em}
.name{display:-webkit-box;-webkit-box-orient:vertical;-webkit-line-clamp:3;overflow:hidden;margin-top:.75rem;font-size:.9375rem;line-height:1.35;font-weight:500;overflow-wrap:anywhere}
.lead .name{font-size:1.25rem;line-height:1.25;letter-spacing:-.015em;margin-top:.875rem}
.meta{display:flex;align-items:center;justify-content:space-between;gap:.5rem;margin-top:.5rem;color:var(--soft);font-size:.8125rem;line-height:1.5rem}
.meta time::first-letter{text-transform:uppercase}
.places{display:flex;flex-wrap:wrap;gap:.375rem;justify-content:flex-end}
.credit{margin-top:4rem;font-size:.8125rem;color:var(--soft)}
.credit a{display:inline-block;padding-block:.5rem}
.gone{padding-top:30vh;font-size:1.375rem;line-height:1.3;letter-spacing:-.02em}
.unseen{position:absolute;width:1px;height:1px;overflow:hidden;clip:rect(0 0 0 0);white-space:nowrap}
@media (hover:hover){
.links a{transition:background-color .12s}
.links li:not(.apart) a:hover{background:var(--press)}
.links .apart a:hover,.post:hover .name,.post:hover .words>span,.credit a:hover{text-decoration:underline;text-decoration-thickness:1px;text-underline-offset:.2em}
}
@media (min-width:40rem){
main{padding-top:5.5rem}
h1{font-size:2.75rem}
}
@media (max-width:21.5rem){
main{padding-inline:1rem}
.posts{gap:1.5rem .75rem}
.words{padding:.875rem}
}
@media (prefers-reduced-motion:reduce){*{transition:none!important}}
`.trim()
