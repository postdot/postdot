/** What the server derives or keeps: never sent back with an edited profile. */
export const profileMetadataKeys = ['id', 'origin', 'version', 'schemaHash', 'profileHash'] as const

/** The part of a profile a person edits. */
export function editableProfile(profile: object): Record<string, unknown> {
    return Object.fromEntries(
        Object.entries(profile).filter(([key]) => !profileMetadataKeys.some(field => field === key))
    )
}

/** The same rules, whatever the order their keys were written in. */
export function sameProfile(one: unknown, other: unknown): boolean {
    return canonical(one) === canonical(other)
}

function canonical(value: unknown): string {
    if (Array.isArray(value)) return `[${value.map(canonical).join(',')}]`
    if (value !== null && typeof value === 'object')
        return `{${Object.entries(value)
            .filter(([, entry]) => entry !== undefined)
            .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))
            .map(([key, entry]) => `${JSON.stringify(key)}:${canonical(entry)}`)
            .join(',')}}`
    return JSON.stringify(value)
}
