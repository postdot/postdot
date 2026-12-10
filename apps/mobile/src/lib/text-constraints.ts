// Per-channel text limits for Compose, following the web composer constraint
// model (apps/web/src/lib/composer-text-constraints.ts): the primary text
// binding of a channel profile carries an optional grapheme maximum in its
// text field capability. Profiles arrive as unknown API payloads and are read
// defensively; a missing constraint means no known limit, never an invented one.

export interface BodyTextConstraint {
    readonly maxGraphemes: number | null
}

function isRecord(value: unknown): value is Record<string, unknown> {
    return typeof value === 'object' && value !== null && !Array.isArray(value)
}

export function getBodyTextConstraint(profile: unknown): BodyTextConstraint | null {
    if (!isRecord(profile)) return null
    const bindings = Array.isArray(profile.fieldBindings) ? profile.fieldBindings : []
    const binding = bindings.find(
        entry =>
            isRecord(entry) && entry.semantic === 'primary_text' && typeof entry.id === 'string'
    )
    if (binding === undefined || !isRecord(binding)) return null

    const capabilities = isRecord(profile.capabilities) ? profile.capabilities : null
    const textFields = Array.isArray(capabilities?.textFields) ? capabilities.textFields : []
    const capability = textFields.find(entry => isRecord(entry) && entry.bindingId === binding.id)
    const candidate = isRecord(capability) ? capability.maxGraphemes : null
    return {
        maxGraphemes:
            typeof candidate === 'number' && Number.isSafeInteger(candidate) && candidate >= 0
                ? candidate
                : null,
    }
}

export function countGraphemes(text: string): number {
    if (text.length === 0) return 0
    const Segmenter = (Intl as { Segmenter?: typeof Intl.Segmenter }).Segmenter
    if (typeof Segmenter === 'function') {
        return Array.from(new Segmenter(undefined, { granularity: 'grapheme' }).segment(text))
            .length
    }
    return Array.from(text).length
}

export interface GraphemeViolation {
    readonly channelName: string
    readonly limit: number
    readonly count: number
}

export function findGraphemeViolation(
    text: string,
    channels: readonly {
        readonly channelName: string
        readonly constraint: BodyTextConstraint | null
    }[]
): GraphemeViolation | null {
    const count = countGraphemes(text)
    for (const channel of channels) {
        const limit = channel.constraint?.maxGraphemes ?? null
        if (limit !== null && count > limit) {
            return { channelName: channel.channelName, limit, count }
        }
    }
    return null
}
