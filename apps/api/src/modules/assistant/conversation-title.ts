import { displayAssistantReferences } from '@postdot/core'

export function conversationTitle(message: string): string {
    const title = displayAssistantReferences(message).replace(/\s+/g, ' ').trim()
    return title.length <= 80 ? title : `${title.slice(0, 79).trimEnd()}…`
}
