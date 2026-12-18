import type { ReviewPageText } from './copy'
import { isRightToLeftLocale, type ReviewPageLocale } from './copy'

/**
 * The public review page, rendered on the server.
 *
 * A reviewer has no account and often opens this on a phone from a message, so the
 * page ships no JavaScript at all: the Studio bundle is a few hundred kilobytes,
 * and a link that anyone can open must not ask a stranger to download it. The two
 * decisions are ordinary form posts.
 *
 * Everything the page shows comes from the approved view model: the project, the
 * one publication the request is about, its scheduled time and the reviewer's own
 * name. Nothing else is reachable from this URL.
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
    readonly projectImageUrl: string | null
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

const styles = `
:root {
    color-scheme: light dark;
    --background: #f4f4f4;
    --surface: #ffffff;
    --inset: #ededed;
    --foreground: #1c1c1c;
    --muted: #666666;
    --border: #e2e2e2;
    --action: #1c1c1c;
    --action-foreground: #ffffff;
    --focus: #2457d6;
}
@media (prefers-color-scheme: dark) {
    :root {
        --background: #171717;
        --surface: #202020;
        --inset: #252525;
        --foreground: #f4f4f4;
        --muted: #aaaaaa;
        --border: #2e2e2e;
        --action: #f4f4f4;
        --action-foreground: #1c1c1c;
        --focus: #94b5ff;
    }
}
* { box-sizing: border-box; }
body {
    margin: 0;
    padding: 2rem 1rem 4rem;
    background: var(--background);
    color: var(--foreground);
    font-family: system-ui, -apple-system, 'Segoe UI', sans-serif;
    font-size: 1rem;
    line-height: 1.55;
}
main, header { max-width: 34rem; margin: 0 auto; }
header { display: flex; align-items: center; gap: 0.625rem; margin-bottom: 1.75rem; }
.avatar {
    display: grid;
    place-items: center;
    width: 2rem;
    height: 2rem;
    border-radius: 999px;
    background: var(--inset);
    color: var(--muted);
    font-size: 0.8125rem;
    font-weight: 600;
    overflow: hidden;
    flex: none;
}
.avatar img { width: 100%; height: 100%; object-fit: cover; }
.project { font-size: 0.9375rem; font-weight: 600; min-width: 0; overflow-wrap: anywhere; }
h1 { font-size: 1.375rem; line-height: 1.25; margin: 0 0 0.5rem; font-weight: 600; letter-spacing: -0.01em; }
h2 { font-size: 1rem; font-weight: 600; margin: 0 0 0.25rem; }
p { margin: 0 0 0.75rem; }
.muted { color: var(--muted); font-size: 0.875rem; }
.card {
    background: var(--surface);
    border: 1px solid var(--border);
    border-radius: 0.625rem;
    padding: 1rem;
    margin: 1.25rem 0;
}
.destination { display: flex; align-items: baseline; gap: 0.5rem; margin-bottom: 0.75rem; }
.destination-name { font-weight: 600; font-size: 0.9375rem; overflow-wrap: anywhere; }
.platform { color: var(--muted); font-size: 0.8125rem; }
.body { white-space: pre-wrap; overflow-wrap: anywhere; }
.headline { font-size: 1.125rem; font-weight: 600; margin: 0 0 0.375rem; overflow-wrap: anywhere; }
.media { display: grid; gap: 0.5rem; grid-template-columns: repeat(auto-fit, minmax(9rem, 1fr)); margin-top: 0.875rem; }
.media img { width: 100%; height: auto; border-radius: 0.375rem; display: block; background: var(--inset); }
.actions { display: flex; flex-wrap: wrap; gap: 0.5rem; margin-top: 0.25rem; }
button {
    font: inherit;
    border-radius: 0.375rem;
    border: 1px solid transparent;
    padding: 0.5rem 0.875rem;
    cursor: pointer;
    background: var(--action);
    color: var(--action-foreground);
    font-weight: 500;
}
button.secondary { background: transparent; color: var(--foreground); border-color: var(--border); }
button:focus-visible, textarea:focus-visible { outline: 2px solid var(--focus); outline-offset: 2px; }
label { display: block; font-size: 0.875rem; font-weight: 500; margin: 1rem 0 0.375rem; }
textarea {
    font: inherit;
    width: 100%;
    min-height: 5.5rem;
    resize: vertical;
    padding: 0.5rem 0.625rem;
    border-radius: 0.375rem;
    border: 1px solid var(--border);
    background: var(--inset);
    color: var(--foreground);
}
.notice { border-radius: 0.625rem; background: var(--surface); border: 1px solid var(--border); padding: 1rem; margin: 1.25rem 0; }
.error { color: #b3261e; font-size: 0.875rem; margin-top: 0.5rem; }
@media (prefers-color-scheme: dark) { .error { color: #f2b8b5; } }
.decision { font-weight: 600; }
.comment { white-space: pre-wrap; margin-top: 0.5rem; }
`.trim()

function avatarMarkup(model: ReviewPageModel): string {
    const name = model.projectName ?? ''
    if (model.projectImageUrl !== null) {
        return `<span class="avatar"><img src="${escapeHtml(model.projectImageUrl)}" alt=""></span>`
    }
    const initial = name.trim().slice(0, 1).toUpperCase()
    return `<span class="avatar" aria-hidden="true">${escapeHtml(initial)}</span>`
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
    const text = model.text
    const title = model.postTitle === null || model.postTitle.trim() === '' ? '' : model.postTitle
    const headline = destination.headline ?? title
    return `<div class="card">
        <div class="destination">
            <span class="destination-name" dir="auto">${escapeHtml(destination.channelName)}</span>
            ${
                destination.platformName === null
                    ? ''
                    : `<span class="platform">${escapeHtml(destination.platformName)}</span>`
            }
        </div>
        ${headline === '' ? '' : `<p class="headline" dir="auto">${escapeHtml(headline)}</p>`}
        <div class="body" dir="auto">${escapeHtml(destination.body)}</div>
        ${mediaMarkup(destination.media, text)}
    </div>`
}

function actionsMarkup(model: ReviewPageModel): string {
    const text = model.text
    return `<form method="post" action="${escapeHtml(model.actionPath)}" class="actions">
        <input type="hidden" name="decision" value="approved">
        <button type="submit">${escapeHtml(text.approve)}</button>
    </form>
    <form method="post" action="${escapeHtml(model.actionPath)}">
        <input type="hidden" name="decision" value="changes_requested">
        <label for="review-comment">${escapeHtml(text.commentLabel)}</label>
        <textarea id="review-comment" name="comment" maxlength="500" required aria-describedby="review-comment-help"></textarea>
        <p class="muted" id="review-comment-help">${escapeHtml(text.commentRequired)}</p>
        <div class="actions">
            <button class="secondary" type="submit">${escapeHtml(text.requestChanges)}</button>
        </div>
    </form>`
}

function hintMarkup(hint: string): string {
    return `<div class="notice"><p class="muted">${escapeHtml(hint)}</p></div>`
}

function mainMarkup(model: ReviewPageModel): string {
    const text = model.text
    switch (model.state) {
        case 'ready': {
            const greeting =
                model.reviewerName === null
                    ? ''
                    : `<p>${escapeHtml(fill(text.greeting, { reviewer: model.reviewerName }))}</p>`
            const schedule =
                model.scheduledLabel === null
                    ? ''
                    : `<p class="muted">${escapeHtml(model.scheduledLabel)}</p>`
            const expires =
                model.expiresLabel === null
                    ? ''
                    : `<p class="muted">${escapeHtml(model.expiresLabel)}</p>`
            const error =
                model.commentMissing || model.decisionFailed
                    ? `<p class="error" role="alert">${escapeHtml(
                          model.commentMissing ? text.commentRequired : text.formError
                      )}</p>`
                    : ''
            return `<h1>${escapeHtml(text.heading)}</h1>
                ${greeting}
                ${schedule}
                ${destinationMarkup(model)}
                ${error}
                ${actionsMarkup(model)}
                ${expires}`
        }
        case 'decided': {
            const approved = model.decision === 'approved'
            const title = approved ? text.approvedTitle : text.changesTitle
            const body = approved ? text.approvedBody : text.changesBody
            return `<h1>${escapeHtml(title)}</h1>
                <p>${escapeHtml(body)}</p>
                ${
                    model.comment === null
                        ? ''
                        : `<div class="card"><p class="muted">${escapeHtml(text.commentLabel)}</p><p class="comment" dir="auto">${escapeHtml(model.comment)}</p></div>`
                }`
        }
        case 'changed':
            return `<h1>${escapeHtml(text.changed)}</h1>${hintMarkup(text.changedHint)}`
        case 'expired':
            return `<h1>${escapeHtml(text.expired)}</h1>${hintMarkup(text.changedHint)}`
        case 'revoked':
            return `<h1>${escapeHtml(text.revoked)}</h1>${hintMarkup(text.changedHint)}`
        case 'closed':
            return `<h1>${escapeHtml(text.closed)}</h1>${hintMarkup(text.changedHint)}`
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
    return `<!doctype html>
<html lang="${lang}" dir="${dir}">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="robots" content="noindex, nofollow, noarchive">
<meta name="referrer" content="no-referrer">
<meta name="color-scheme" content="light dark">
<title>${escapeHtml(title)}</title>
<style>${styles}</style>
</head>
<body>
<header>
    ${avatarMarkup(model)}
    <span class="project" dir="auto">${escapeHtml(model.projectName ?? '')}</span>
</header>
<main>
    ${mainMarkup(model)}
</main>
</body>
</html>`
}
