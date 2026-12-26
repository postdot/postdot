/** A, B … Z, AA: what tells two channels of the same platform apart. */
export function alphabeticVariant(index: number): string {
    let value = index + 1
    let label = ''
    while (value > 0) {
        value -= 1
        label = String.fromCharCode(65 + (value % 26)) + label
        value = Math.floor(value / 26)
    }
    return label
}

/** The name of a new channel, never one that is taken. */
export function suggestChannelName(
    base: string,
    names: readonly string[],
    startingVariant = 0
): string {
    const used = new Set(names.map(name => name.trim().toLocaleLowerCase()))
    if (startingVariant === 0 && !used.has(base.toLocaleLowerCase())) return base
    let index = Math.max(1, startingVariant)
    while (used.has(`${base} ${alphabeticVariant(index)}`.toLocaleLowerCase())) index += 1
    return `${base} ${alphabeticVariant(index)}`
}

export function channelNameExists(name: string, names: readonly string[]): boolean {
    const normalized = name.trim().toLocaleLowerCase()
    return normalized !== '' && names.some(value => value.trim().toLocaleLowerCase() === normalized)
}
