import type { QueuePublication } from './queue'

/**
 * The post a list opened, so its page starts with what the list already showed. Links and
 * notifications name a post the app may not have read: the page then asks the server.
 */
const opened = new Map<string, QueuePublication>()

export function holdPublication(item: QueuePublication): void {
    opened.clear()
    opened.set(item.id, item)
}

export const heldPublication = (publicationId: string): QueuePublication | null =>
    opened.get(publicationId) ?? null
