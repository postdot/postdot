import { publishedAddress, type NetworkId } from './networks'

/** The post being published by hand in one window. */
export interface Handoff {
    readonly projectId: string
    readonly publicationId: string
    readonly network: NetworkId | null
    /** Whether the composer was opened, or the text copied. */
    readonly started: boolean
    /** Where the person published it, as far as they said. */
    readonly address: string
    /** The last press on the icon was on a page that is not a post of the network. */
    readonly elsewhere: boolean
}

export const handoffPrefix = 'handoff:'
export const handoffKey = (windowId: number) => `${handoffPrefix}${windowId}`

export async function forgetHandoffs(): Promise<void> {
    const entries = await chrome.storage.session.get(null)
    const keys = Object.keys(entries).filter(key => key.startsWith(handoffPrefix))
    if (keys.length > 0) await chrome.storage.session.remove(keys)
}

export async function savedHandoff(windowId: number): Promise<Handoff | null> {
    const key = handoffKey(windowId)
    return (await chrome.storage.session.get<Record<string, Handoff>>(key))[key] ?? null
}

export async function keepHandoff(windowId: number, handoff: Handoff | null): Promise<void> {
    const key = handoffKey(windowId)
    await (handoff === null
        ? chrome.storage.session.remove(key)
        : chrome.storage.session.set({ [key]: handoff }))
}

/** What a press on the icon means while a post is being published by hand: here it is. */
export function withPublishedPage(handoff: Handoff, address: string | undefined): Handoff {
    const found = publishedAddress(handoff.network, address)
    return found === ''
        ? { ...handoff, elsewhere: true }
        : { ...handoff, address: found, elsewhere: false }
}

/** The project a window opens on: an active handoff keeps its own project even if another window switched. */
export function projectForWindow(
    projects: readonly { readonly id: string }[],
    lastProjectId: string | undefined,
    handoff: Pick<Handoff, 'projectId'> | null
): string {
    if (handoff !== null && projects.some(({ id }) => id === handoff.projectId))
        return handoff.projectId
    if (lastProjectId !== undefined && projects.some(({ id }) => id === lastProjectId))
        return lastProjectId
    return projects[0]?.id ?? ''
}
