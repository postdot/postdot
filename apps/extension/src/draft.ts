import { captureText, type Capture } from './capture'

export interface DraftPicture {
    readonly id: string
    readonly description: string
    /** Its address, when the page would not give its bytes: the server fetches it on saving. */
    readonly remote?: string
    /** The copy already on the server, by project, so a second try sends nothing twice. */
    readonly assets?: Readonly<Record<string, string>>
}

/** The post being written in one window. */
export interface Draft {
    readonly text: string
    /** The text the last page filled in: while it is untouched, another page may replace it. */
    readonly filled: string
    readonly pictures: readonly DraftPicture[]
    /** The picture the page offers, until it is added or another page comes. */
    readonly offered: { readonly tabId: number; readonly source: string } | null
    /** Names this creation for the server, so repeating it after a lost answer creates nothing. */
    readonly submissionId: string
    readonly lastCaptureId: string | null
}

export function emptyDraft(submissionId: string, lastCaptureId: string | null = null): Draft {
    return {
        text: '',
        filled: '',
        pictures: [],
        offered: null,
        submissionId,
        lastCaptureId,
    }
}

export const isEmptyDraft = (draft: Draft) =>
    draft.text.trim() === '' && draft.pictures.length === 0

/** Brings a page into the post. What the person wrote stays: the page goes below it. */
export function withCapture(draft: Draft, capture: Capture): Draft {
    const seen = { ...draft, lastCaptureId: capture.id }
    if (capture.kind !== 'page') return seen
    const incoming = captureText(capture)
    const offered =
        capture.picture === '' ? null : { tabId: capture.tabId, source: capture.picture }
    if (incoming === '' || draft.text.includes(incoming)) return { ...seen, offered }
    const untouched = draft.text.trim() === '' || draft.text === draft.filled
    return untouched
        ? { ...seen, text: incoming, filled: incoming, offered }
        : { ...seen, text: `${draft.text.trimEnd()}\n\n${incoming}`, offered }
}
