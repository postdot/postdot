import {
    firstAddressIn,
    linksPageAddress,
    linksPagePostLabel,
    type LinksPageContent,
} from '@postdot/core'
import type { LinksPageChannel, LinksPagePost } from '@postdot/db'

import { platformLabel } from '../../providers/diagnostic-hosts'
import {
    isRightToLeftLocale,
    reviewPageIntlLocale,
    reviewPageNumberingSystem,
    type ReviewPageLocale,
} from '../review/copy'
import { providerMark } from '../share/marks'
import { escapeHtml } from '../share/page'
import { linksPageText } from './copy'
import { linksPageLook } from './styles'

export interface LinksPageView {
    readonly locale: ReviewPageLocale
    readonly projectName: string
    readonly timeZone: string
    readonly content: LinksPageContent
    readonly channels: readonly LinksPageChannel[]
    readonly posts: readonly LinksPagePost[]
    /** Where the page shows its picture from, or null when the project has none. */
    readonly image: string | null
    /** The whole address of the page and of its picture, for what other sites show of it. */
    readonly address: string | null
    readonly pictureUrl: (post: LinksPagePost) => string | null
    readonly now: number
}

const rightToLeftLetters = /[\p{Script=Arabic}\p{Script=Hebrew}\p{Script=Syriac}]/gu

/** The page runs the way its owner writes, whoever visits it. */
function directionOf(view: LinksPageView): 'ltr' | 'rtl' {
    const { content } = view
    const written = [
        content.title || view.projectName,
        content.description,
        ...content.links.map(link => link.label),
    ].join('')
    const letters = written.match(/\p{L}/gu)?.length ?? 0
    if (letters === 0) return isRightToLeftLocale(view.locale) ? 'rtl' : 'ltr'
    return (written.match(rightToLeftLetters)?.length ?? 0) * 2 > letters ? 'rtl' : 'ltr'
}

/** Text somebody wrote: it reads in its own direction, and lines up with the page. */
const written = (text: string) => `<span dir="auto">${escapeHtml(text)}</span>`

const hour = 3_600_000
const day = 24 * hour

/** Hours while it is news, then days, then the date. */
export function linksPageWhen(
    publishedAt: number,
    now: number,
    locale: ReviewPageLocale,
    timeZone: string
): string {
    const numberingSystem = reviewPageNumberingSystem(locale)
    const tag = `${reviewPageIntlLocale(locale)}-u-nu-${numberingSystem}`
    const age = Math.max(0, now - publishedAt)
    if (age < 7 * day) {
        const relative = new Intl.RelativeTimeFormat(tag, { numeric: 'auto' })
        if (age < hour) return relative.format(-Math.max(1, Math.floor(age / 60_000)), 'minute')
        if (age < day) return relative.format(-Math.floor(age / hour), 'hour')
        return relative.format(-Math.floor(age / day), 'day')
    }
    const sameYear =
        new Date(publishedAt).getUTCFullYear() === new Date(now).getUTCFullYear() || age < 180 * day
    return new Intl.DateTimeFormat(tag, {
        day: 'numeric',
        month: 'short',
        ...(sameYear ? {} : { year: 'numeric' }),
        timeZone,
    }).format(publishedAt)
}

const arrow =
    '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M6 18 18 6m0 0H9m9 0v9"/></svg>'

/** Each mark is written once and pointed at, since a page repeats the same few many times. */
function markSheet(networks: readonly (string | null)[]) {
    const used = [...new Set(networks)].filter(network => providerMark(network) !== null)
    return {
        sheet:
            used.length === 0
                ? ''
                : `<svg width="0" height="0" style="position:absolute" aria-hidden="true">${used
                      .map(network => {
                          const mark = providerMark(network)!
                          return `<symbol id="m-${escapeHtml(network!)}" viewBox="0 0 ${mark.width} ${mark.height}">${mark.body}</symbol>`
                      })
                      .join('')}</svg>`,
        draw: (network: string | null) =>
            network === null || !used.includes(network)
                ? ''
                : `<svg aria-hidden="true"><use href="#m-${escapeHtml(network)}"/></svg>`,
    }
}

function frame(input: {
    readonly locale: ReviewPageLocale
    readonly direction: 'ltr' | 'rtl'
    readonly title: string
    readonly look: ReturnType<typeof linksPageLook>
    readonly head?: string
    readonly body: string
}): string {
    const { ground, scheme, css } = input.look
    const themes =
        ground.light === ground.dark
            ? `<meta name="theme-color" content="${ground.light}">`
            : `<meta name="theme-color" content="${ground.light}" media="(prefers-color-scheme:light)"><meta name="theme-color" content="${ground.dark}" media="(prefers-color-scheme:dark)">`
    const lang = reviewPageIntlLocale(input.locale)
    return `<!doctype html>
<html lang="${lang}" dir="${input.direction}">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<title>${escapeHtml(input.title)}</title>
<meta name="color-scheme" content="${scheme}">${themes}${input.head ?? ''}
<style>${css}</style>
</head>
<body>${input.body}</body>
</html>`
}

export function renderLinksPage(view: LinksPageView): string {
    const { content, locale } = view
    const text = linksPageText[locale]
    const title = content.title || view.projectName
    const chosen = view.channels.filter(
        channel => channel.problem === null && content.channelIds.includes(channel.id)
    )
    // Two channels of one network may lead to two profiles; the same profile is shown once.
    const profiles = [
        ...new Map(
            chosen
                .filter(channel => channel.profileUrl !== null && providerMark(channel.network))
                .map(channel => [channel.profileUrl!, channel])
        ).values(),
    ]
    const marks = markSheet([
        ...profiles.map(channel => channel.network),
        ...view.posts.flatMap(post => post.places.map(place => place.network)),
    ])
    const openOn = (network: string | null) => {
        const label = network === null ? null : platformLabel(network)
        return label === null ? text.openPost : text.openOn.replace('{network}', label)
    }

    const header = [
        view.image === null
            ? ''
            : `<img class="picture" src="${escapeHtml(view.image)}" alt="" width="80" height="80">`,
        `<h1>${written(title)}</h1>`,
        content.description === '' ? '' : `<p class="about">${written(content.description)}</p>`,
        profiles.length === 0
            ? ''
            : `<ul class="profiles" aria-label="${escapeHtml(text.profiles)}">${profiles
                  .map(channel => {
                      const label = platformLabel(channel.network!) ?? channel.network!
                      const same = profiles.filter(other => other.network === channel.network)
                      const named = same.length > 1 ? `${label}, ${channel.name}` : label
                      return `<li><a href="${escapeHtml(channel.profileUrl!)}" rel="noopener" aria-label="${escapeHtml(named)}">${marks.draw(channel.network)}</a></li>`
                  })
                  .join('')}</ul>`,
    ].join('')

    const links = content.links.flatMap(link => {
        const address = linksPageAddress(link.url)
        return address === null ? [] : [{ ...link, address }]
    })
    const linkList =
        links.length === 0
            ? ''
            : `<nav class="links" aria-label="${escapeHtml(text.links)}"><ul>${links
                  .map((link, at) => {
                      const places = link.featured
                          ? ['apart', 'first', 'last']
                          : [
                                ...(at === 0 || links[at - 1]!.featured ? ['first'] : []),
                                ...(at === links.length - 1 || links[at + 1]!.featured
                                    ? ['last']
                                    : []),
                            ]
                      return `<li${places.length === 0 ? '' : ` class="${places.join(' ')}"`}><a href="${escapeHtml(link.address)}" rel="noopener"><span class="label">${written(link.label)}</span>${arrow}</a></li>`
                  })
                  .join('')}</ul></nav>`

    // An odd number would leave a hole at the end of two columns: the first one takes the width.
    const led = view.posts.length % 2 === 1
    const posts =
        view.posts.length === 0
            ? ''
            : `<section class="latest"><h2>${escapeHtml(text.latest)}</h2><ul class="posts">${view.posts
                  .map((post, at) => postCard(post, led && at === 0))
                  .join('')}</ul></section>`

    function postCard(post: LinksPagePost, lead: boolean): string {
        const first = post.places[0]!
        const named = firstAddressIn(post.text)
        const destination = named ?? first.url
        const label = linksPagePostLabel(post.title, post.text, lead ? 180 : 110)
        const source = view.pictureUrl(post)
        const alternative = post.picture?.alternativeText ?? ''
        const unnamed = label === '' && (source === null || alternative === '')
        // Wide or square on top, never taller than wide: the text below stays in sight.
        const { width, height } = post.picture ?? { width: null, height: null }
        const shape =
            lead && width && height
                ? ` style="aspect-ratio:${Math.min(1.91, Math.max(1, width / height)).toFixed(3)}"`
                : ''
        const tile =
            source === null
                ? label === ''
                    ? ''
                    : `<span class="tile words${[...label].length <= 40 ? ' brief' : ''}"><span>${written(label)}</span></span>`
                : `<img class="tile" src="${escapeHtml(source)}" alt="${label === '' ? escapeHtml(alternative) : ''}"${at(width, height)}${shape} loading="lazy" decoding="async">`
        const name =
            source === null || label === '' ? '' : `<span class="name">${written(label)}</span>`
        // The mark leads to the post itself; where the card already does, it only says so.
        const places = post.places
            .filter(place => providerMark(place.network) !== null || place.url !== destination)
            .map(place => {
                const mark = marks.draw(place.network) || arrow
                const says = escapeHtml(
                    place.url === destination && place.network !== null
                        ? (platformLabel(place.network) ?? place.network)
                        : openOn(place.network)
                )
                return place.url === destination
                    ? `<span class="mark">${mark}<span class="unseen">${says}</span></span>`
                    : `<a class="mark" href="${escapeHtml(place.url)}" rel="noopener" aria-label="${says}">${mark}</a>`
            })
            .join('')
        const when = linksPageWhen(post.publishedAt, view.now, locale, view.timeZone)
        return `<li${lead ? ' class="lead"' : ''}><a class="post" href="${escapeHtml(destination)}" rel="noopener"${unnamed ? ` aria-label="${escapeHtml(openOn(first.network))}"` : ''}>${tile}${name}</a><div class="meta"><time datetime="${new Date(post.publishedAt).toISOString()}">${escapeHtml(when)}</time>${places === '' ? '' : `<span class="places">${places}</span>`}</div></li>`
    }

    const credit = content.showCredit
        ? `<footer class="credit"><a href="https://postdot.app" rel="noopener">${escapeHtml(text.credit)}</a></footer>`
        : ''
    const about = content.description.replace(/\s+/g, ' ')
    const property = (name: string, value: string) =>
        `<meta property="og:${name}" content="${escapeHtml(value)}">`
    const head = [
        about === '' ? '' : `<meta name="description" content="${escapeHtml(about)}">`,
        content.allowIndexing ? '' : '<meta name="robots" content="noindex,nofollow">',
        property('type', 'website'),
        property('title', title),
        about === '' ? '' : property('description', about),
        view.address === null ? '' : property('url', view.address),
        view.address === null || view.image === null
            ? ''
            : property('image', `${view.address}/image`),
        view.address === null || !content.allowIndexing
            ? ''
            : `<link rel="canonical" href="${escapeHtml(view.address)}">`,
        view.image === null ? '' : `<link rel="icon" href="${escapeHtml(view.image)}">`,
    ].join('')
    return frame({
        locale,
        direction: directionOf(view),
        title,
        look: linksPageLook(content.appearance, content.accent),
        head,
        body: `${marks.sheet}<main>${header}${linkList}${posts}${credit}</main>`,
    })
}

const at = (width: number | null, height: number | null) =>
    width === null || height === null ? '' : ` width="${width}" height="${height}"`

/** What a closed or unknown address answers: the same words, so it tells nothing more. */
export function renderLinksPageNotice(
    problem: 'closed' | 'tooMany',
    locale: ReviewPageLocale
): string {
    const words = linksPageText[locale][problem]
    return frame({
        locale,
        direction: isRightToLeftLocale(locale) ? 'rtl' : 'ltr',
        title: words,
        look: linksPageLook('auto', 'ink'),
        body: `<main><h1 class="gone">${escapeHtml(words)}</h1></main>`,
    })
}
