import type { ShareLinkPageIdentity } from '@postdot/db'

import type { ReviewPageLocale } from '../review/copy'
import { isRightToLeftLocale } from '../review/copy'
import type { SharePageText } from './copy'
import { markMarkup, markSvgMarkup } from './marks'
import { sharePageStyles } from './styles'

/**
 * The public share pages, rendered on the server.
 *
 * A recipient has no account and often opens the link on a phone from a
 * message, so the pages ship no JavaScript at all: navigation is ordinary
 * links, the calendar grids and the report charts are plain HTML and SVG, and
 * every number and date arrives already formatted in the reader's own locale.
 * The faces are the Studio's own, served beside the review page, so an Arabic
 * capture reads in the same face the Studio uses.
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
    /** The platform contract id, for the provider mark; null for a manual channel. */
    readonly platform: string | null
    readonly stateLabel: string
    /** The project name when the link spans several projects; null for one. */
    readonly projectName: string | null
}

export interface RenderedCell {
    /** The civil day key (YYYY-MM-DD) in the page's zone. */
    readonly key: string
    /** The day label: weekday and day for a week column, the day number in a month cell. */
    readonly label: string
    /** The month name on a month cell that belongs to the neighboring month. */
    readonly outsideLabel: string | null
    readonly inMonth: boolean
    readonly entries: readonly RenderedEntry[]
}

export interface RenderedCalendar {
    /** The overline naming the page, above the range title. */
    readonly heading: string
    /** The date range or month name, as the page title. */
    readonly rangeLabel: string
    readonly view: 'week' | 'month'
    readonly weekHref: string
    readonly monthHref: string
    readonly weekLabel: string
    readonly monthLabel: string
    readonly previousHref: string
    readonly nextHref: string
    readonly previousLabel: string
    readonly nextLabel: string
    readonly cells: readonly RenderedCell[]
    readonly drafts: { readonly heading: string; readonly entries: readonly RenderedEntry[] } | null
    readonly empty: boolean
    readonly emptyLabel: string
    readonly expiresLabel: string | null
}

export interface RenderedKpi {
    readonly value: string
    readonly label: string
    /** Set when the value is a name rather than a number, for direction handling. */
    readonly isName: boolean
}

export interface RenderedBarRow {
    readonly channel: string
    readonly platform: string | null
    readonly count: number
    readonly countLabel: string
}

export interface RenderedSparkDay {
    readonly label: string
    readonly count: number
    readonly countLabel: string
}

export interface RenderedTopPost {
    readonly title: string
    readonly href: string
    readonly platform: string | null
    /** The channel and its metric as one run, separated the locale's way. */
    readonly meta: string
    readonly mediaUrl: string | null
    readonly mediaAlt: string | null
    readonly mediaWidth: number | null
    readonly mediaHeight: number | null
}

export interface RenderedReportSection {
    readonly heading: string
    /** Pre-formatted lines in the digest's own vocabulary. */
    readonly lines: readonly string[]
}

export interface RenderedReport {
    readonly periodLabel: string
    readonly kpis: readonly RenderedKpi[]
    readonly channelsHeading: string
    readonly channelsDesc: string
    readonly channelLabel: string
    readonly bars: readonly RenderedBarRow[]
    readonly daysHeading: string
    readonly daysDesc: string
    readonly dayLabel: string
    readonly publicationsLabel: string
    readonly spark: readonly RenderedSparkDay[]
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

function avatarMarkup(identity: ShareLinkPageIdentity, className = 'avatar'): string {
    const hue = identity.color
    const style = hue === null ? '' : ` style="background: hsl(${hue} 45% 40%); color: #ffffff;"`
    return `<span class="${className}" aria-hidden="true"${style}>${escapeHtml(monogram(identity.title))}</span>`
}

function headerMarkup(identity: ShareLinkPageIdentity | null): string {
    if (identity === null) return ''
    const subtitle =
        identity.subtitle === null
            ? ''
            : `<span class="subtitle" dir="auto">${escapeHtml(identity.subtitle)}</span>`
    return `<header>${avatarMarkup(identity)}<span class="project" dir="auto">${escapeHtml(identity.title)}</span>${subtitle}</header>`
}

/** The report's own header: the client's avatar and name large, the period beneath. */
function reportHeaderMarkup(identity: ShareLinkPageIdentity | null, periodLabel: string): string {
    if (identity === null) return ''
    const subtitle =
        identity.subtitle === null
            ? ''
            : `<span class="subtitle" dir="auto">${escapeHtml(identity.subtitle)}</span>`
    return `<header class="report-header">${avatarMarkup(identity, 'avatar large')}<span class="report-heading"><span class="report-name" dir="auto">${escapeHtml(identity.title)}</span><span class="period">${escapeHtml(periodLabel)}</span>${subtitle}</span></header>`
}

/** One calendar entry: provider mark, time, title, and the state as one muted word. */
function entryMarkup(entry: RenderedEntry, compact: boolean): string {
    const mark = markMarkup(entry.platform, 'mark')
    const time = entry.time === null ? '' : `<time>${escapeHtml(entry.time)}</time>`
    const project =
        entry.projectName === null
            ? ''
            : `<span class="entry-project" dir="auto">${escapeHtml(entry.projectName)}</span>`
    const title = compact
        ? `<span class="entry-title" dir="auto" title="${escapeHtml(entry.title)}">${escapeHtml(entry.title)}</span>`
        : `<span class="entry-title" dir="auto">${escapeHtml(entry.title)}</span>`
    return `<a class="entry${compact ? ' compact' : ''}" href="${escapeHtml(entry.href)}">${mark}${time}${title}<span class="entry-state">${escapeHtml(entry.stateLabel)}</span>${project}</a>`
}

function cellMarkup(cell: RenderedCell, view: 'week' | 'month'): string {
    const outside =
        cell.outsideLabel === null
            ? ''
            : `<span class="cell-outside">${escapeHtml(cell.outsideLabel)}</span>`
    const entries = cell.entries.map(entry => entryMarkup(entry, view === 'month')).join('')
    return `<div class="cell${cell.inMonth ? '' : ' outside'}" data-day="${escapeHtml(cell.key)}" role="listitem"><h2>${escapeHtml(cell.label)}${outside}</h2><div class="cell-entries">${entries}</div></div>`
}

function calendarMarkup(calendar: RenderedCalendar): string {
    const viewToggle = `<nav class="view-toggle" aria-label="${escapeHtml(calendar.heading)}"><a href="${escapeHtml(calendar.weekHref)}"${calendar.view === 'week' ? ' aria-current="page"' : ''}>${escapeHtml(calendar.weekLabel)}</a><a href="${escapeHtml(calendar.monthHref)}"${calendar.view === 'month' ? ' aria-current="page"' : ''}>${escapeHtml(calendar.monthLabel)}</a></nav>`
    const nav = `<nav class="cal-nav"><a class="prev" href="${escapeHtml(calendar.previousHref)}" rel="prev">${escapeHtml(calendar.previousLabel)}</a><h1>${escapeHtml(calendar.rangeLabel)}</h1><a class="next" href="${escapeHtml(calendar.nextHref)}" rel="next">${escapeHtml(calendar.nextLabel)}</a></nav>`
    const grid =
        calendar.cells.length === 0
            ? ''
            : `<div class="grid ${calendar.view}" role="list">${calendar.cells
                  .map(cell => cellMarkup(cell, calendar.view))
                  .join('')}</div>`
    const body =
        calendar.empty && calendar.drafts === null
            ? `<p class="muted">${escapeHtml(calendar.emptyLabel)}</p>`
            : grid
    const drafts =
        calendar.drafts === null
            ? ''
            : `<section class="report"><h2>${escapeHtml(calendar.drafts.heading)}</h2>${calendar.drafts.entries
                  .map(entry => entryMarkup(entry, false))
                  .join('')}</section>`
    const expires =
        calendar.expiresLabel === null
            ? ''
            : `<p class="muted expires">${escapeHtml(calendar.expiresLabel)}</p>`
    return `<p class="overline">${escapeHtml(calendar.heading)}</p>${nav}${viewToggle}${body}${drafts}${expires}`
}

/** The KPI strip: large numerals on hairline dividers, no boxed cards. */
function kpisMarkup(kpis: readonly RenderedKpi[]): string {
    return `<section class="kpis">${kpis
        .map(
            kpi =>
                `<div class="kpi"><span class="kpi-value${kpi.isName ? ' name' : ''}"${kpi.isName ? ' dir="auto"' : ''}>${escapeHtml(kpi.value)}</span><span class="kpi-label">${escapeHtml(kpi.label)}</span></div>`
        )
        .join('')}</section>`
}

/**
 * The per-channel bar chart as plain SVG. Geometry mirrors for right-to-left
 * locales: bars grow from the right edge and labels anchor accordingly. The
 * data table below carries the same numbers for screen readers and print.
 */
function barChartMarkup(report: RenderedReport, rtl: boolean, idPrefix: string): string {
    const rows = report.bars
    if (rows.length === 0) return ''
    const width = 640
    const rowHeight = 48
    const barTop = 28
    const barHeight = 10
    const height = rows.length * rowHeight + 8
    const max = Math.max(...rows.map(row => row.count), 1)
    const trackX = 8
    const trackWidth = width - 16
    const titleId = `${idPrefix}-title`
    const descId = `${idPrefix}-desc`
    const groups = rows
        .map((row, index) => {
            const y = index * rowHeight
            const barWidth = Math.max(2, Math.round((row.count / max) * trackWidth))
            // Mirrored geometry for right-to-left locales: marks and labels hold
            // the outer edges, bars grow from the right edge towards the left.
            // The anchors are logical, not physical: the label always starts at
            // its mark-side edge and the count always ends at the outer edge,
            // so the same anchor names serve both directions.
            const markX = rtl ? width - 8 - 18 : 8
            const labelX = rtl ? width - 34 : 34
            const countX = rtl ? 8 : width - 8
            const barX = rtl ? width - 8 - barWidth : 8
            // The mark's y is relative to the row group, which already carries
            // the row's translate: passing the absolute y here would add the
            // row offset twice and push every mark below its own row.
            const mark = markSvgMarkup(row.platform, markX, 2, 18)
            return `<g transform="translate(0, ${y})">${mark}<text class="chart-label" x="${labelX}" y="15" text-anchor="start">${escapeHtml(row.channel)}</text><text class="chart-count" x="${countX}" y="15" text-anchor="end">${escapeHtml(row.countLabel)}</text><rect class="chart-track" x="${trackX}" y="${barTop}" width="${trackWidth}" height="${barHeight}" rx="2"/><rect class="chart-bar" x="${barX}" y="${barTop}" width="${barWidth}" height="${barHeight}" rx="2"/></g>`
        })
        .join('')
    const table = `<table class="data"><caption>${escapeHtml(report.channelsHeading)}</caption><thead><tr><th scope="col">${escapeHtml(report.channelLabel)}</th><th scope="col">${escapeHtml(report.publicationsLabel)}</th></tr></thead><tbody>${rows
        .map(
            row =>
                `<tr><td dir="auto">${escapeHtml(row.channel)}</td><td>${escapeHtml(row.countLabel)}</td></tr>`
        )
        .join('')}</tbody></table>`
    return `<svg class="chart" viewBox="0 0 ${width} ${height}" role="img" aria-labelledby="${titleId} ${descId}"><title id="${titleId}">${escapeHtml(report.channelsHeading)}</title><desc id="${descId}">${escapeHtml(report.channelsDesc)}</desc>${groups}</svg>${table}`
}

/** The per-day sparkline as plain SVG, with the same numbers in a data table. */
function sparklineMarkup(report: RenderedReport, rtl: boolean, idPrefix: string): string {
    const days = report.spark
    if (days.length === 0) return ''
    const width = 640
    const height = 120
    const padX = 8
    const padY = 12
    const max = Math.max(...days.map(day => day.count), 1)
    const stepX = days.length > 1 ? (width - padX * 2) / (days.length - 1) : 0
    // Time runs right to left in a right-to-left page, like the bars above.
    const xOf = (index: number) => (rtl ? width - padX - index * stepX : padX + index * stepX)
    const points = days
        .map((day, index) => {
            const x = xOf(index)
            const y = height - padY - (day.count / max) * (height - padY * 2)
            return `${round1(x)},${round1(y)}`
        })
        .join(' ')
    const titleId = `${idPrefix}-title`
    const descId = `${idPrefix}-desc`
    const line =
        days.length === 1
            ? `<circle class="spark-dot" cx="${round1(xOf(0))}" cy="${round1(height - padY - (days[0]!.count / max) * (height - padY * 2))}" r="3"/>`
            : `<polyline class="spark-line" points="${points}" fill="none" vector-effect="non-scaling-stroke"/>`
    // The table lists the days that carried a publication; the days between
    // them sit at zero on the line, which the description already states.
    const table = `<table class="data"><caption>${escapeHtml(report.daysHeading)}</caption><thead><tr><th scope="col">${escapeHtml(report.dayLabel)}</th><th scope="col">${escapeHtml(report.publicationsLabel)}</th></tr></thead><tbody>${days
        .filter(day => day.count > 0)
        .map(
            day =>
                `<tr><td>${escapeHtml(day.label)}</td><td>${escapeHtml(day.countLabel)}</td></tr>`
        )
        .join('')}</tbody></table>`
    return `<svg class="chart spark" viewBox="0 0 ${width} ${height}" role="img" aria-labelledby="${titleId} ${descId}"><title id="${titleId}">${escapeHtml(report.daysHeading)}</title><desc id="${descId}">${escapeHtml(report.daysDesc)}</desc>${line}</svg>${table}`
}

function round1(value: number): string {
    return String(Math.round(value * 10) / 10)
}

function reportMarkup(report: RenderedReport, rtl: boolean): string {
    const kpis = kpisMarkup(report.kpis)
    const channels =
        report.bars.length === 0
            ? ''
            : `<section class="report"><h2>${escapeHtml(report.channelsHeading)}</h2>${barChartMarkup(report, rtl, 'channels')}</section>`
    const days =
        report.spark.length === 0
            ? ''
            : `<section class="report"><h2>${escapeHtml(report.daysHeading)}</h2>${sparklineMarkup(report, rtl, 'days')}</section>`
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
                  .map(post => {
                      const thumb =
                          post.mediaUrl === null
                              ? ''
                              : `<img class="thumb" src="${escapeHtml(post.mediaUrl)}" decoding="async"${
                                    post.mediaWidth !== null && post.mediaHeight !== null
                                        ? ` width="${post.mediaWidth}" height="${post.mediaHeight}"`
                                        : ''
                                } alt="${escapeHtml(post.mediaAlt ?? '')}">`
                      const mark = markMarkup(post.platform, 'mark')
                      return `<a class="best-row" href="${escapeHtml(post.href)}">${thumb}<span class="best-title" dir="auto">${escapeHtml(post.title)}</span><span class="best-meta">${mark}<span dir="auto">${escapeHtml(post.meta)}</span></span></a>`
                  })
                  .join('')
    const topSection = `<section class="report"><h2>${escapeHtml(report.topPostsHeading)}</h2><div class="best-rows">${topPosts}</div></section>`
    const empty = report.empty ? `<p class="muted">${escapeHtml(report.emptyLabel)}</p>` : ''
    const expires =
        report.expiresLabel === null
            ? ''
            : `<p class="muted expires">${escapeHtml(report.expiresLabel)}</p>`
    return `${empty}${kpis}${channels}${days}${sections}${topSection}${expires}`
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
    const rtl = isRightToLeftLocale(model.locale)
    const dir = rtl ? 'rtl' : 'ltr'
    const main =
        model.state === 'calendar'
            ? calendarMarkup(model.calendar)
            : model.state === 'report'
              ? reportMarkup(model.report, rtl)
              : model.state === 'preview'
                ? previewMarkup(model.preview)
                : noticeMarkup(model)
    const bodyClass =
        model.state === 'calendar'
            ? ' class="calendar-page"'
            : model.state === 'report'
              ? ' class="report-page"'
              : ''
    const header =
        model.state === 'report'
            ? reportHeaderMarkup(model.identity, model.report.periodLabel)
            : headerMarkup(model.identity)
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
<body${bodyClass}>
${header}
<main>
    ${main}
</main>
</body>
</html>`
}
