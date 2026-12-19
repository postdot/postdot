import type { ReviewPageText } from './copy'
import { isRightToLeftLocale, type ReviewPageLocale } from './copy'
import { reviewPageStyles } from './styles'

/**
 * The public review page, rendered on the server.
 *
 * A reviewer has no account and often opens this on a phone from a message, so the
 * page ships no JavaScript at all: the Studio bundle is a few hundred kilobytes,
 * and a link that anyone can open must not ask a stranger to download it. The two
 * decisions are ordinary form posts, and the comment box opens through `:target`,
 * which needs no script either.
 *
 * The faces are the Studio's own, served beside this page, so an Arabic or
 * Persian capture reads in the same face the Studio uses instead of whatever
 * calligraphic fallback the machine picked. Everything the page shows comes from
 * the approved view model: the project, the one publication the request is about,
 * its scheduled time and the reviewer's own name. Nothing else is reachable from
 * this URL, and no link leaves the page.
 */

export interface ReviewPageMedia {
    readonly url: string
    readonly accessibilityText: string | null
    readonly contentType: string | null
    readonly height: number | null
    readonly width: number | null
}

export interface ReviewPageDestination {
    readonly channelName: string
    readonly platformName: string | null
    readonly headline: string | null
    readonly body: string
    readonly media: readonly ReviewPageMedia[]
}

export interface ReviewPageComment {
    readonly id: string
    readonly authorName: string
    readonly body: string
    readonly resolved: boolean
    /** Written through this very link, so the reviewer may edit it here. */
    readonly own: boolean
}

export interface ReviewPageModel {
    readonly locale: ReviewPageLocale
    readonly text: ReviewPageText
    readonly state:
        | 'ready'
        | 'decided'
        | 'expired'
        | 'revoked'
        | 'closed'
        | 'changed'
        | 'notFound'
        | 'rateLimited'
        | 'failed'
    readonly projectName: string | null
    readonly reviewerName: string | null
    readonly postTitle: string | null
    readonly destination: ReviewPageDestination | null
    readonly scheduledLabel: string | null
    readonly expiresLabel: string | null
    readonly decision: 'approved' | 'changes_requested' | null
    readonly comment: string | null
    /** The reviewer pressed Request changes without a comment. */
    readonly commentMissing: boolean
    /** The decision was not saved; the reviewer keeps the page and tries again. */
    readonly decisionFailed: boolean
    /** Where the decision form posts to. */
    readonly actionPath: string
    /** The visible thread: whole-post comments plus this version's. */
    readonly comments: readonly ReviewPageComment[]
    /** False once the link closed: the thread reads but does not write. */
    readonly commentsWritable: boolean
    /** A comment write was refused; the reviewer keeps the page. */
    readonly commentFailed: boolean
}

export function escapeHtml(value: string): string {
    return value
        .replaceAll('&', '&amp;')
        .replaceAll('<', '&lt;')
        .replaceAll('>', '&gt;')
        .replaceAll('"', '&quot;')
        .replaceAll("'", '&#39;')
}

function fill(template: string, values: Readonly<Record<string, string>>): string {
    let result = template
    for (const [key, value] of Object.entries(values)) result = result.replaceAll(`{${key}}`, value)
    return result
}

/** The letter a monogram shows: the first character of a name, upper-cased. */
function monogram(name: string): string {
    return name.trim().slice(0, 1).toLocaleUpperCase()
}

function avatarMarkup(name: string, round: boolean): string {
    const classes = round ? 'avatar round' : 'avatar'
    return `<span class="${classes}" aria-hidden="true">${escapeHtml(monogram(name))}</span>`
}

function mediaMarkup(media: readonly ReviewPageMedia[], text: ReviewPageText): string {
    if (media.length === 0) return ''
    const items = media
        .filter(item => item.contentType?.startsWith('image/') === true)
        .slice(0, 4)
        .map(
            item =>
                `<img src="${escapeHtml(item.url)}" loading="lazy" decoding="async"` +
                `${
                    item.width !== null && item.height !== null
                        ? ` width="${item.width}" height="${item.height}"`
                        : ''
                } alt="${escapeHtml(item.accessibilityText ?? text.attachment)}">`
        )
        .join('')
    return items === '' ? '' : `<div class="media">${items}</div>`
}

function destinationMarkup(model: ReviewPageModel): string {
    const destination = model.destination
    if (destination === null) return ''
    const title = model.postTitle === null || model.postTitle.trim() === '' ? '' : model.postTitle
    const headline = destination.headline ?? title
    const platform =
        destination.platformName === null
            ? ''
            : `<span class="author-platform">${escapeHtml(destination.platformName)}</span>`
    return `<article class="post">
        <div class="author">
            ${avatarMarkup(destination.channelName, true)}
            <span class="author-name" dir="auto">${escapeHtml(destination.channelName)}</span>
            ${platform}
        </div>
        ${headline === '' ? '' : `<h2 class="post-title" dir="auto">${escapeHtml(headline)}</h2>`}
        <p class="post-body" dir="auto">${escapeHtml(destination.body)}</p>
        ${mediaMarkup(destination.media, model.text)}
    </article>`
}

/**
 * Approve and Request changes side by side, and the comment box behind the
 * second one. `:target` opens it and a form post that fails re-renders with the
 * panel already open, so the reviewer never loses what they typed.
 */
function actionsMarkup(model: ReviewPageModel): string {
    const text = model.text
    const action = escapeHtml(model.actionPath)
    const panelOpen = model.commentMissing || model.decisionFailed
    const error =
        model.decisionFailed && !model.commentMissing
            ? `<p class="error" role="alert">${escapeHtml(text.formError)}</p>`
            : ''
    return `<div class="actions">
        <form method="post" action="${action}">
            <input type="hidden" name="decision" value="approved">
            <button class="primary" type="submit">${escapeHtml(text.approve)}</button>
        </form>
        <a class="button secondary" href="#request-changes">${escapeHtml(text.requestChanges)}</a>
    </div>
    ${error}
    <section class="panel${panelOpen ? ' open' : ''}" id="request-changes">
        <form method="post" action="${action}">
            <input type="hidden" name="decision" value="changes_requested">
            <label for="review-comment">${escapeHtml(text.commentLabel)}</label>
            <textarea id="review-comment" name="comment" maxlength="500" required aria-describedby="review-comment-help"></textarea>
            <p class="muted" id="review-comment-help">${escapeHtml(text.commentRequired)}</p>
            <div class="submit"><button class="secondary" type="submit">${escapeHtml(text.requestChanges)}</button></div>
        </form>
    </section>`
}

/** A localized sentence with a person's name isolated inside it. */
function greetingMarkup(template: string, reviewer: string): string {
    const [before = '', after = ''] = template.split('{reviewer}')
    return `${escapeHtml(before)}<bdi>${escapeHtml(reviewer)}</bdi>${escapeHtml(after)}`
}

function noticeMarkup(body: string): string {
    return `<div class="notice"><p class="muted">${escapeHtml(body)}</p></div>`
}

/**
 * The comment thread beside the decision. The reviewer reads the whole-post
 * conversation and their own channel version's; writing stays open only
 * while the link is (the ready state). Their own comments carry edit,
 * delete and resolve forms; everything posts back to this page.
 */
function commentsMarkup(model: ReviewPageModel): string {
    if (model.comments.length === 0 && !model.commentsWritable) return ''
    const text = model.text
    const action = escapeHtml(model.actionPath)
    const error = model.commentFailed
        ? `<p class="error" role="alert">${escapeHtml(text.formError)}</p>`
        : ''
    const items = model.comments
        .map(comment => {
            const id = escapeHtml(comment.id)
            const controls =
                model.commentsWritable && comment.own
                    ? `<div class="comment-controls">
                    <a href="#edit-${id}">${escapeHtml(text.editComment)}</a>
                    <form method="post" action="${action}/comments/${id}/resolution">
                        <input type="hidden" name="resolved" value="${comment.resolved ? 'false' : 'true'}">
                        <button type="submit">${escapeHtml(comment.resolved ? text.reopenComment : text.resolveComment)}</button>
                    </form>
                    <form method="post" action="${action}/comments/${id}/delete">
                        <button type="submit">${escapeHtml(text.deleteComment)}</button>
                    </form>
                </div>
                <section class="panel" id="edit-${id}">
                    <form method="post" action="${action}/comments/${id}/edit" class="comment-form">
                        <label for="edit-body-${id}">${escapeHtml(text.yourComment)}</label>
                        <textarea id="edit-body-${id}" name="body" maxlength="2000" required>${escapeHtml(comment.body)}</textarea>
                        <div class="submit"><button class="secondary" type="submit">${escapeHtml(text.saveComment)}</button></div>
                    </form>
                </section>`
                    : ''
            return `<div class="comment-item${comment.resolved ? ' resolved' : ''}">
                <p class="comment-meta"><span class="comment-author" dir="auto">${escapeHtml(comment.authorName)}</span>${
                    comment.resolved
                        ? `<span class="comment-resolved">${escapeHtml(text.commentResolved)}</span>`
                        : ''
                }</p>
                <p class="comment-body" dir="auto">${escapeHtml(comment.body)}</p>
                ${controls}
            </div>`
        })
        .join('')
    const form = model.commentsWritable
        ? `<form method="post" action="${action}/comments" class="comment-form">
            <label for="new-comment">${escapeHtml(text.yourComment)}</label>
            <textarea id="new-comment" name="body" maxlength="2000" required></textarea>
            <div class="submit"><button class="secondary" type="submit">${escapeHtml(text.addComment)}</button></div>
        </form>`
        : ''
    return `<section class="comments" id="comments">
        <h2>${escapeHtml(text.commentsHeading)}</h2>
        ${error}
        ${items}
        ${form}
    </section>`
}

function mainMarkup(model: ReviewPageModel): string {
    const text = model.text
    switch (model.state) {
        case 'ready': {
            // The name keeps its own direction inside a sentence that belongs to
            // the page: a Latin name must not turn an Arabic sentence around.
            const greeting =
                model.reviewerName === null
                    ? ''
                    : `<p class="lede">${greetingMarkup(text.greeting, model.reviewerName)}</p>`
            const schedule =
                model.scheduledLabel === null
                    ? ''
                    : `<p class="muted">${escapeHtml(model.scheduledLabel)}</p>`
            const expires =
                model.expiresLabel === null
                    ? ''
                    : `<p class="muted">${escapeHtml(model.expiresLabel)}</p>`
            return `<h1>${escapeHtml(text.heading)}</h1>
                ${greeting}
                ${destinationMarkup(model)}
                ${schedule}
                ${actionsMarkup(model)}
                ${commentsMarkup(model)}
                ${expires}`
        }
        case 'decided': {
            const approved = model.decision === 'approved'
            const title = approved ? text.approvedTitle : text.changesTitle
            const body = approved ? text.approvedBody : text.changesBody
            return `<h1>${escapeHtml(title)}</h1>
                <p class="lede">${escapeHtml(body)}</p>
                ${
                    model.comment === null
                        ? ''
                        : `<div class="notice"><p class="decision">${escapeHtml(text.commentLabel)}</p><p class="comment" dir="auto">${escapeHtml(model.comment)}</p></div>`
                }
                ${commentsMarkup(model)}`
        }
        case 'changed':
            return `<h1>${escapeHtml(text.changed)}</h1>${noticeMarkup(text.changedHint)}`
        case 'expired':
            return `<h1>${escapeHtml(text.expired)}</h1>${noticeMarkup(text.changedHint)}`
        case 'revoked':
            return `<h1>${escapeHtml(text.revoked)}</h1>${noticeMarkup(text.changedHint)}`
        case 'closed':
            return `<h1>${escapeHtml(text.closed)}</h1>${noticeMarkup(text.changedHint)}`
        case 'rateLimited':
            return `<h1>${escapeHtml(text.rateLimited)}</h1>`
        case 'failed':
            return `<h1>${escapeHtml(text.formError)}</h1>`
        case 'notFound':
            return `<h1>${escapeHtml(text.notFound)}</h1>`
    }
}

export function renderReviewPage(model: ReviewPageModel): string {
    const text = model.text
    const lang = model.locale
    const dir = isRightToLeftLocale(model.locale) ? 'rtl' : 'ltr'
    const title =
        model.projectName === null
            ? text.heading
            : fill(text.documentTitle, { project: model.projectName })
    const header =
        model.projectName === null
            ? ''
            : `<header>${avatarMarkup(model.projectName, false)}<span class="project" dir="auto">${escapeHtml(model.projectName)}</span></header>`
    return `<!doctype html>
<html lang="${lang}" dir="${dir}">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="robots" content="noindex, nofollow, noarchive">
<meta name="referrer" content="no-referrer">
<meta name="color-scheme" content="light dark">
<title>${escapeHtml(title)}</title>
<style>${reviewPageStyles}</style>
</head>
<body>
${header}
<main>
    ${mainMarkup(model)}
</main>
</body>
</html>`
}
