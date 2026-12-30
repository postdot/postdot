import blueskyIcon from '@iconify-icons/logos/bluesky'
import discordIcon from '@iconify-icons/logos/discord-icon'
import facebookIcon from '@iconify-icons/logos/facebook'
import ghostIcon from '@iconify-icons/logos/ghost'
import hashnodeIcon from '@iconify-icons/logos/hashnode-icon'
import instagramIcon from '@iconify-icons/logos/instagram-icon'
import linkedinIcon from '@iconify-icons/logos/linkedin-icon'
import mastodonIcon from '@iconify-icons/logos/mastodon-icon'
import mediumIcon from '@iconify-icons/logos/medium-icon'
import pinterestIcon from '@iconify-icons/logos/pinterest'
import redditIcon from '@iconify-icons/logos/reddit-icon'
import slackIcon from '@iconify-icons/logos/slack-icon'
import telegramIcon from '@iconify-icons/logos/telegram'
import tiktokIcon from '@iconify-icons/logos/tiktok-icon'
import wordpressIcon from '@iconify-icons/logos/wordpress'
import xIcon from '@iconify-icons/logos/x'
import youtubeIcon from '@iconify-icons/logos/youtube-icon'
// cspell:ignore devdotto
import devIcon from '@iconify-icons/simple-icons/devdotto'
import lemmyIcon from '@iconify-icons/simple-icons/lemmy'
import misskeyIcon from '@iconify-icons/simple-icons/misskey'
import pixelfedIcon from '@iconify-icons/simple-icons/pixelfed'

/**
 * The provider marks the public share pages draw beside an entry, a chart bar
 * or a best post. The same icon sets and the same ink rule the Studio uses
 * (apps/web/src/providers/identity-logos.ts): a mark sits on a white tile in
 * both themes, so a glyph the icon set leaves on `currentColor` takes the
 * page's ink and would turn white on white in the dark theme. Every mark
 * carries its own paint instead, and looks the same wherever it is placed.
 *
 * The pages ship no JavaScript and their CSP loads no external images, so a
 * mark is inlined as SVG markup inside the document.
 */

export interface ProviderMark {
    readonly body: string
    readonly width: number
    readonly height: number
}

const MARK_INK = '#171717'

/** The icon sets declare width and height optional; every mark here carries both. */
function inked(icon: {
    readonly body: string
    readonly width?: number
    readonly height?: number
}): ProviderMark {
    return {
        body: icon.body.replaceAll('currentColor', MARK_INK),
        width: icon.width ?? 24,
        height: icon.height ?? 24,
    }
}

/** Threads glyph (Simple Icons, CC0), vendored because the installed icon sets predate it. */
const threadsIcon = {
    body: '<path d="M18.263 11.097c-.03-3.486-1.92-5.586-5.111-5.586-2.13 0-3.922.963-4.863 2.499l2.062 1.438c.535-.843 1.272-1.543 2.628-1.543 1.528 0 2.318.85 2.544 2.431a15 15 0 0 0-2.236-.173c-4.125 0-6.068 1.867-6.068 4.336s1.943 3.99 4.804 3.99c3.139 0 5.013-2.115 5.781-4.735.798.361 1.348 1.204 1.348 2.47 0 3.387-3.907 5.232-7.22 5.232-4.885 0-8.077-3.207-8.077-8.424 0-6.392 4.223-10.487 9.9-10.487 3.808 0 5.69 1.671 6.97 3.914l2.108-1.475C21.44 2.078 18.331 0 13.663 0 6.227 0 1.168 5.277 1.168 12.934c0 7 4.953 11.066 10.856 11.066 4.878 0 9.809-2.846 9.809-7.716 0-2.545-1.46-4.231-3.569-5.187m-6.33 4.855c-1.077 0-2.026-.512-2.026-1.453 0-1.483 1.822-1.934 3.606-1.934.678 0 1.34.045 1.927.173-.422 1.927-1.671 3.215-3.508 3.214Z" fill="currentColor"/>',
    width: 24,
    height: 24,
}

/** Nostr wordmark (the N of the njump mark, MIT), vendored because no installed icon set carries the brand. */
const nostrIcon = {
    body: '<path d="M185.3 0v212.2h-25.6c-3.8 0-7-.6-9.5-1.8-2.6-1.2-5.1-3.3-7.6-6.3L42.3 77.5c.4 3.8.7 7.5.8 11 .1 3.5.2 6.9.2 10v113.8H0V0h25.9c2.1 0 3.9.1 5.4.3 1.5.2 2.8.6 3.9 1.1 1.2.5 2.3 1.3 3.4 2.3 1.1 1 2.3 2.3 3.6 3.9l101 127.5c-.5-4.1-.8-8-1-11.9-.2-3.8-.3-7.5-.3-10.9V0z" fill="currentColor"/>',
    width: 186,
    height: 213,
}

/** Minimal geometric monogram for daily.dev; avoids copying platform brand assets. */
const dailydevIcon = {
    body: '<rect x="2" y="2" width="20" height="20" rx="5" fill="none" stroke="currentColor" stroke-width="2.2"/><text x="12" y="16" text-anchor="middle" font-family="system-ui,sans-serif" font-size="11" font-weight="700" fill="currentColor">d.</text>',
    width: 24,
    height: 24,
}

const marks: Readonly<Record<string, ProviderMark>> = {
    bluesky: inked(blueskyIcon),
    dailydev: inked(dailydevIcon),
    devto: inked(devIcon),
    ghost: inked(ghostIcon),
    hashnode: inked(hashnodeIcon),
    wordpress: inked(wordpressIcon),
    discord: inked(discordIcon),
    facebook: inked(facebookIcon),
    instagram: inked(instagramIcon),
    telegram: inked(telegramIcon),
    linkedin: inked(linkedinIcon),
    mastodon: inked(mastodonIcon),
    misskey: inked(misskeyIcon),
    pinterest: inked(pinterestIcon),
    pixelfed: inked(pixelfedIcon),
    reddit: inked(redditIcon),
    medium: inked(mediumIcon),
    slack: inked(slackIcon),
    threads: inked(threadsIcon),
    x: inked(xIcon),
    youtube: inked(youtubeIcon),
    tiktok: inked(tiktokIcon),
    lemmy: inked(lemmyIcon),
    nostr: inked(nostrIcon),
}

/** The mark for a platform contract id, or null when the platform has none. */
export function providerMark(platform: string | null): ProviderMark | null {
    if (platform === null) return null
    return marks[platform] ?? null
}

/**
 * The mark as inline SVG markup on its white tile, the way the Studio draws a
 * channel avatar. `className` lets the page size it from the stylesheet; the
 * caller escapes nothing because every body comes from the icon sets above.
 */
export function markMarkup(platform: string | null, className: string): string {
    const mark = providerMark(platform)
    if (mark === null) return ''
    return `<span class="${className}" aria-hidden="true"><svg viewBox="0 0 ${mark.width} ${mark.height}" width="${mark.width}" height="${mark.height}" focusable="false">${mark.body}</svg></span>`
}

/**
 * The mark as a nested SVG element for inside a chart's own SVG document,
 * on its white tile. `x` and `y` position the tile in the chart's coordinates.
 */
export function markSvgMarkup(platform: string | null, x: number, y: number, size: number): string {
    const mark = providerMark(platform)
    if (mark === null) return ''
    const inset = Math.max(1, Math.round(size * 0.12))
    const inner = size - inset * 2
    return `<rect class="mark-tile" x="${x}" y="${y}" width="${size}" height="${size}" rx="3"/><svg x="${x + inset}" y="${y + inset}" width="${inner}" height="${inner}" viewBox="0 0 ${mark.width} ${mark.height}" preserveAspectRatio="xMidYMid meet" aria-hidden="true" focusable="false">${mark.body}</svg>`
}
