import type { ShareLinkPageIdentity } from '@postdot/db'

import type { ReviewPageLocale } from '../review/copy'
import { isRightToLeftLocale } from '../review/copy'
import type { SharePageText } from './copy'
import { sharePageStyles } from './styles'

/**
 * The public share pages, rendered on the server.
 *
 * A recipient has no account and often opens the link on a phone from a
 * message, so the pages ship no JavaScript at all: navigation is ordinary
 * links, and every number and date arrives already formatted in the reader's
 * own locale. The faces are the Studio's own, served beside the review page,
 * so an Arabic capture reads in the same face the Studio uses.
 *
 * Everything the page shows comes from the approved view model: the link's
 * identity, the calendar window or the report period, and the publications
 * inside the link's scope. Nothing else is reachable from these URLs, and no
 * link leaves the page except back to the same link.
 */

export interface RenderedEntry {
    readonly href: string
    /** The formatted local time, or null for an undated draft. */
    readonly time: string | null
    readonly title: string
    readonly channel: string
    readonly stateLabel: string
}

export interface RenderedDay {
    readonly label: string
    readonly entries: readonly RenderedEntry[]
}

export interface RenderedCalendarSection {
    /** The project name when the link spans several projects; null for one. */
    readonly projectName: string | null
    readonly days: readonly RenderedDay[]
}

export interface RenderedCalendar {
    readonly heading: string
    readonly rangeLabel: string
    readonly earlierHref: string
    readonly laterHref: string
    readonly earlierLabel: string
    readonly laterLabel: string
    readonly sections: readonly RenderedCalendarSection[]
    readonly drafts: { readonly heading: string; readonly entries: readonly RenderedEntry[] } | null
    readonly empty: boolean
    readonly emptyLabel: string
    readonly expiresLabel: string | null
}

export interface RenderedReportSection {
    readonly heading: string
    /** Pre-formatted lines in the digest's own vocabulary. */
    readonly lines: readonly string[]
}

export interface RenderedTopPost {
    readonly title: string
    readonly href: string
    readonly channel: string
    readonly metric: string
}

export interface RenderedReport {
    readonly periodLabel: string
    readonly sections: readonly RenderedReportSection[]
    readonly topPostsHeading: string
    readonly topPosts: readonly RenderedTopPost[]
    readonly topPostsNoneLabel: string
    readonly empty: boolean
    readonly emptyLabel: string
    readonly expiresLabel: string | null
}

export interface RenderedPreviewMedia {
    readonly url: string
    readonly alt: string
    readonly width: number | null
    readonly height: number | null
}

export interface RenderedPreview {
    readonly backHref: string
    readonly backLabel: string
    readonly channelName: string
    readonly platformName: string | null
    readonly headline: string | null
    readonly postTitle: string | null
    readonly body: string
    readonly media: readonly RenderedPreviewMedia[]
    readonly whenLabel: string | null
    readonly projectName: string | null
}

export type SharePageModel =
    | {
          readonly state: 'calendar'
          readonly locale: ReviewPageLocale
          readonly text: SharePageText
          readonly identity: ShareLinkPageIdentity
          readonly documentTitle: string
          readonly calendar: RenderedCalendar
      }
    | {
          readonly state: 'report'
          readonly locale: ReviewPageLocale
          readonly text: SharePageText
          readonly identity: ShareLinkPageIdentity
          readonly documentTitle: string
          readonly report: RenderedReport
      }
    | {
          readonly state: 'preview'
          readonly locale: ReviewPageLocale
          readonly text: SharePageText
          readonly identity: ShareLinkPageIdentity
          readonly documentTitle: string
          readonly preview: RenderedPreview
      }
    | {
          readonly state: 'revoked' | 'expired' | 'notFound' | 'rateLimited'
          readonly locale: ReviewPageLocale
          readonly text: SharePageText
          readonly identity: ShareLinkPageIdentity | null
          readonly documentTitle: string
      }

export function escapeHtml(value: string): string {
    return value
        .replaceAll('&', '&amp;')
        .replaceAll('<', '&lt;')
        .replaceAll('>', '&gt;')
        .replaceAll('"', '&quot;')
        .replaceAll("'", '&#39;')
}

/** The letter a monogram shows: the first character of a name, upper-cased. */
function monogram(name: string): string {
    return name.trim().slice(0, 1).toLocaleUpperCase()
}

function avatarMarkup(identity: ShareLinkPageIdentity): string {
    const hue = identity.color
    const style = hue === null ? '' : ` style="background: hsl(${hue} 45% 40%); color: #ffffff;"`
    return `<span class="avatar" aria-hidden="true"${style}>${escapeHtml(monogram(identity.title))}</span>`
}

function headerMarkup(identity: ShareLinkPageIdentity | null): string {
    if (identity === null) return ''
    const subtitle =
        identity.subtitle === null
            ? ''
            : `<span class="subtitle" dir="auto">${escapeHtml(identity.subtitle)}</span>`
    return `<header>${avatarMarkup(identity)}<span class="project" dir="auto">${escapeHtml(identity.title)}</span>${subtitle}</header>`
}

function entryMarkup(entry: RenderedEntry): string {
    const time = entry.time === null ? '' : `<time>${escapeHtml(entry.time)}</time>`
    return `<a class="entry" href="${escapeHtml(entry.href)}">${time}<span class="entry-title" dir="auto">${escapeHtml(entry.title)}</span><span class="entry-channel" dir="auto">${escapeHtml(entry.channel)}</span><span class="entry-state">${escapeHtml(entry.stateLabel)}</span></a>`
}

function calendarMarkup(calendar: RenderedCalendar): string {
    const nav = `<nav class="nav"><a href="${escapeHtml(calendar.earlierHref)}">${escapeHtml(calendar.earlierLabel)}</a><a href="${escapeHtml(calendar.laterHref)}">${escapeHtml(calendar.laterLabel)}</a></nav>`
    const range = `<p class="muted">${escapeHtml(calendar.rangeLabel)}</p>`
    const sections = calendar.sections
        .map(section => {
            const heading =
                section.projectName === null
                    ? ''
                    : `<h2 dir="auto">${escapeHtml(section.projectName)}</h2>`
            const days = section.days
                .map(
                    day =>
                        `<div class="day"><h2>${escapeHtml(day.label)}</h2>${day.entries.map(entryMarkup).join('')}</div>`
                )
                .join('')
            return `<section class="project-group">${heading}${days}</section>`
        })
        .join('')
    const body =
        calendar.sections.length === 0
            ? `<p class="muted">${escapeHtml(calendar.emptyLabel)}</p>`
            : sections
    const drafts =
        calendar.drafts === null
            ? ''
            : `<section class="report"><h2>${escapeHtml(calendar.drafts.heading)}</h2>${calendar.drafts.entries.map(entryMarkup).join('')}</section>`
    const expires =
        calendar.expiresLabel === null
            ? ''
            : `<p class="muted">${escapeHtml(calendar.expiresLabel)}</p>`
    return `<h1>${escapeHtml(calendar.heading)}</h1>${range}${nav}${body}${drafts}${expires}`
}

function reportMarkup(report: RenderedReport): string {
    const sections = report.sections
        .map(
            section =>
                `<section class="report"><h2>${escapeHtml(section.heading)}</h2>${section.lines
                    .map(line => `<p dir="auto">${escapeHtml(line)}</p>`)
                    .join('')}</section>`
        )
        .join('')
    const topPosts =
        report.topPosts.length === 0
            ? `<p class="muted">${escapeHtml(report.topPostsNoneLabel)}</p>`
            : report.topPosts
                  .map(
                      post =>
                          `<div class="top-post"><a href="${escapeHtml(post.href)}" dir="auto">${escapeHtml(post.title)}</a><div class="metric"><span dir="auto">${escapeHtml(post.channel)}</span>: ${escapeHtml(post.metric)}</div></div>`
                  )
                  .join('')
    const topSection = `<section class="report"><h2>${escapeHtml(report.topPostsHeading)}</h2>${topPosts}</section>`
    const empty = report.empty ? `<p class="muted">${escapeHtml(report.emptyLabel)}</p>` : ''
    const expires =
        report.expiresLabel === null
            ? ''
            : `<p class="muted">${escapeHtml(report.expiresLabel)}</p>`
    return `<p class="muted">${escapeHtml(report.periodLabel)}</p>${empty}${sections}${topSection}${expires}`
}

function previewMarkup(preview: RenderedPreview): string {
    const back = `<a class="back" href="${escapeHtml(preview.backHref)}">${escapeHtml(preview.backLabel)}</a>`
    const platform =
        preview.platformName === null
            ? ''
            : `<span class="author-platform">${escapeHtml(preview.platformName)}</span>`
    const title =
        preview.headline ??
        (preview.postTitle !== null && preview.postTitle.trim() !== '' ? preview.postTitle : '')
    const headline =
        title === '' ? '' : `<h2 class="post-title" dir="auto">${escapeHtml(title)}</h2>`
    const media =
        preview.media.length === 0
            ? ''
            : `<div class="media">${preview.media
                  .map(
                      item =>
                          `<img src="${escapeHtml(item.url)}" loading="lazy" decoding="async"` +
                          `${
                              item.width !== null && item.height !== null
                                  ? ` width="${item.width}" height="${item.height}"`
                                  : ''
                          } alt="${escapeHtml(item.alt)}">`
                  )
                  .join('')}</div>`
    const when =
        preview.whenLabel === null ? '' : `<p class="muted">${escapeHtml(preview.whenLabel)}</p>`
    const project =
        preview.projectName === null
            ? ''
            : `<p class="muted" dir="auto">${escapeHtml(preview.projectName)}</p>`
    return `${back}<article class="post">
        <div class="author">
            <span class="avatar round" aria-hidden="true">${escapeHtml(monogram(preview.channelName))}</span>
            <span class="author-name" dir="auto">${escapeHtml(preview.channelName)}</span>
            ${platform}
        </div>
        ${headline}
        <p class="post-body" dir="auto">${escapeHtml(preview.body)}</p>
        ${media}
    </article>
    ${when}${project}`
}

function noticeMarkup(model: SharePageModel): string {
    const text = model.text
    switch (model.state) {
        case 'revoked':
            return `<h1>${escapeHtml(text.revoked)}</h1>`
        case 'expired':
            return `<h1>${escapeHtml(text.expired)}</h1>`
        case 'notFound':
            return `<h1>${escapeHtml(text.notFound)}</h1>`
        case 'rateLimited':
            return `<h1>${escapeHtml(text.rateLimited)}</h1>`
        default:
            return ''
    }
}

export function renderSharePage(model: SharePageModel): string {
    const dir = isRightToLeftLocale(model.locale) ? 'rtl' : 'ltr'
    const main =
        model.state === 'calendar'
            ? calendarMarkup(model.calendar)
            : model.state === 'report'
              ? reportMarkup(model.report)
              : model.state === 'preview'
                ? previewMarkup(model.preview)
                : noticeMarkup(model)
    return `<!doctype html>
<html lang="${model.locale}" dir="${dir}">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="robots" content="noindex, nofollow, noarchive">
<meta name="referrer" content="no-referrer">
<meta name="color-scheme" content="light dark">
<title>${escapeHtml(model.documentTitle)}</title>
<style>${sharePageStyles}</style>
</head>
<body>
${headerMarkup(model.identity)}
<main>
    ${main}
</main>
</body>
</html>`
}
