import { isRightToLeftLocale, type ReviewPageLocale } from '../review/copy'
import { escapeHtml } from '../review/page'
import { reviewPageStyles } from '../review/styles'

export interface ConnectPageContent {
    readonly heading: string
    /** What went wrong the last time, above everything else to read. */
    readonly alert?: string
    readonly paragraphs: readonly string[]
    readonly form?: { readonly action: string; readonly button: string }
    /** A quieter sentence under the button. */
    readonly note?: string
    /** Another site the page leads to by itself, with a link for browsers that wait. */
    readonly next?: { readonly address: string; readonly label: string }
    readonly choices?: {
        readonly action: string
        readonly hidden: Readonly<Record<string, string>>
        readonly name: string
        readonly items: readonly { readonly value: string; readonly label: string }[]
        readonly button: string
    }
    readonly more?: { readonly address: string; readonly label: string }
}

const styles = `
main { padding-block: 4rem 2rem; }
h1 { margin-bottom: 1rem; }
.choices { border: 0; margin: 0; padding: 0; }
.choice { display: flex; align-items: center; gap: 0.625rem; min-block-size: 2.75rem; padding-inline: 0.75rem; background: var(--surface-raised); overflow-wrap: anywhere; cursor: pointer; }
.choice + .choice { margin-top: 0.25rem; }
.alert { background: var(--surface-inset); border-radius: var(--radius); padding: 0.75rem 1rem; margin-bottom: 1.25rem; font-weight: 500; }
form, .actions { margin-block: 1.5rem 1rem; }
a.button.primary { background: var(--action); color: var(--action-foreground); }
`

function choicesMarkup(choices: NonNullable<ConnectPageContent['choices']>): string {
    const hidden = Object.entries(choices.hidden)
        .map(
            ([name, value]) =>
                `<input type="hidden" name="${escapeHtml(name)}" value="${escapeHtml(value)}">`
        )
        .join('')
    const items = choices.items
        .map(
            item =>
                `<label class="choice"><input type="radio" required name="${escapeHtml(choices.name)}" value="${escapeHtml(item.value)}"><span dir="auto">${escapeHtml(item.label)}</span></label>`
        )
        .join('')
    return `<form method="post" action="${escapeHtml(choices.action)}">${hidden}
        <fieldset class="choices" aria-labelledby="heading">${items}</fieldset>
        <div class="actions"><button class="primary" type="submit">${escapeHtml(choices.button)}</button></div>
    </form>`
}

export function renderConnectPage(locale: ReviewPageLocale, content: ConnectPageContent): string {
    const direction = isRightToLeftLocale(locale) ? 'rtl' : 'ltr'
    const { alert, choices, form, more, next, note } = content
    return `<!doctype html>
<html lang="${locale}" dir="${direction}">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="robots" content="noindex, nofollow, noarchive">
<meta name="referrer" content="no-referrer">
<meta name="color-scheme" content="light dark">
${next ? `<meta http-equiv="refresh" content="0;url=${escapeHtml(next.address)}">` : ''}
<title>${escapeHtml(content.heading)}</title>
<style>${reviewPageStyles}${styles}</style>
</head>
<body>
<main>
    <h1 id="heading">${escapeHtml(content.heading)}</h1>
    ${alert ? `<p class="alert" role="alert">${escapeHtml(alert)}</p>` : ''}
    ${content.paragraphs.map(text => `<p>${escapeHtml(text)}</p>`).join('\n    ')}
    ${form ? `<form method="post" action="${escapeHtml(form.action)}"><button class="primary" type="submit">${escapeHtml(form.button)}</button></form>` : ''}
    ${choices ? choicesMarkup(choices) : ''}
    ${more ? `<p><a href="${escapeHtml(more.address)}">${escapeHtml(more.label)}</a></p>` : ''}
    ${next ? `<div class="actions"><a class="button primary" href="${escapeHtml(next.address)}">${escapeHtml(next.label)}</a></div>` : ''}
    ${note ? `<p class="muted">${escapeHtml(note)}</p>` : ''}
</main>
</body>
</html>`
}
