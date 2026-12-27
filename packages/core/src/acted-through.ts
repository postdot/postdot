/**
 * The agent, API key or connected client that acted for a person. History keeps the person as the
 * actor and names this beside them: "Claude, for Hakim".
 *
 * The name comes from the key or from the client itself, so it is a label to show and never a
 * reason to grant or refuse anything. It stays in Postdot: no signature is added to what is
 * published. What the agent itself writes is its own and its person's business, and is left alone.
 */
export interface ActedThrough {
    readonly kind: 'agent' | 'api_token'
    readonly name: string
}

const longestName = 100

/** A label safe to print in a list or a table: one line, no invisible characters, bounded. */
export function actedThroughName(name: string | null | undefined): string | null {
    const label = [
        ...(name ?? '')
            .normalize('NFC')
            // Line breaks, controls, and marks that hide text or reverse its direction.
            .replace(/[\p{Cc}\p{Cs}\u200b\u200e\u200f\u2028-\u202e\u2060-\u206f\ufeff]+/gu, ' ')
            .replace(/\s+/gu, ' ')
            .trim(),
    ]
        .slice(0, longestName)
        .join('')
        .trim()
    return label.length === 0 ? null : label
}

/** The key the Assistant of Postdot acts with, as people see it in their list of keys. */
export const studioAssistantKeyName = 'Studio assistant'

/** Whether the Assistant of Postdot acted: history then uses its short name. */
export const isStudioAssistant = (via: ActedThrough): boolean =>
    via.kind === 'agent' && via.name === studioAssistantKeyName

/** Reads the two stored columns; anything incomplete means that nothing was recorded. */
export function readActedThrough(
    kind: string | null | undefined,
    name: string | null | undefined
): ActedThrough | null {
    if (kind !== 'agent' && kind !== 'api_token') return null
    return name === null || name === undefined || name.length === 0 ? null : { kind, name }
}
