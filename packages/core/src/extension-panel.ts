/**
 * What Studio and the panel of the browser extension that holds it say to each other (SPEC-031,
 * "Studio in the panel"). A closed list: neither can ask the other for anything else, and nothing
 * here makes the extension act in a page. Each side checks who speaks before it reads a message,
 * then reads it here, so a malformed one is nothing.
 */

/** The page beside the panel, as far as the extension lets the Assistant work there. */
export interface PanelTab {
    readonly host: string
    /** While working, the tab follows the Assistant instead of the person. */
    readonly working?: boolean
}

/** What the person hands over from the menu of a page. All of it was written by that page. */
export interface PanelHandover {
    /** Names this handover, so a repeated message changes nothing. */
    readonly id: string
    readonly to: 'assistant' | 'post'
    readonly text: string
    readonly picture: Blob | null
    readonly pictureProblem?: 'size' | 'type'
}

export type PanelMessage =
    | { readonly type: 'postdot:tab'; readonly tab: PanelTab | null }
    | { readonly type: 'postdot:handover'; readonly handover: PanelHandover }
    /** The person pressed Stop: the answer under way ends too. */
    | { readonly type: 'postdot:stop' }

export type StudioMessage =
    /** Studio listens. Said again by each new page of it. */
    | { readonly type: 'postdot:ready' }
    /** It holds this handover: the extension may forget it. */
    | { readonly type: 'postdot:taken'; readonly id: string }

const longestText = 25_000

const record = (value: unknown): Record<string, unknown> =>
    typeof value === 'object' && value !== null ? (value as Record<string, unknown>) : {}

const isId = (value: unknown): value is string =>
    typeof value === 'string' && /^[\w-]{1,64}$/.test(value)

export function readPanelMessage(data: unknown): PanelMessage | null {
    const message = record(data)
    if (message.type === 'postdot:tab') {
        if (message.tab === null) return { type: 'postdot:tab', tab: null }
        const { host, working } = record(message.tab)
        if (typeof host !== 'string' || !/^[\w.:[\]-]{1,260}$/.test(host)) return null
        if (working !== undefined && typeof working !== 'boolean') return null
        return { type: 'postdot:tab', tab: working === undefined ? { host } : { host, working } }
    }
    if (message.type === 'postdot:stop') return { type: 'postdot:stop' }
    if (message.type !== 'postdot:handover') return null
    const { id, to, text, picture, pictureProblem } = record(message.handover)
    if (!isId(id) || (to !== 'assistant' && to !== 'post')) return null
    if (typeof text !== 'string' || text.length > longestText) return null
    const isPicture = picture instanceof Blob && picture.type.startsWith('image/')
    if (picture !== null && !isPicture) return null
    if (
        pictureProblem !== undefined &&
        (picture !== null || (pictureProblem !== 'size' && pictureProblem !== 'type'))
    )
        return null
    return { type: 'postdot:handover', handover: { id, to, text, picture, pictureProblem } }
}

export function readStudioMessage(data: unknown): StudioMessage | null {
    const { type, id } = record(data)
    if (type === 'postdot:ready') return { type }
    return type === 'postdot:taken' && isId(id) ? { type, id } : null
}
