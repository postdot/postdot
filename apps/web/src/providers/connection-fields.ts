/** How a network calls a field that it asks for to connect an account. */
export interface ConnectionFieldWords {
    readonly label: () => string
    readonly help?: () => string
}

export interface ConnectionField {
    readonly name: string
    readonly required: boolean
    readonly secret: boolean
    readonly kind: 'text' | 'number' | 'list'
}

/** A field without words is asked for only when the connection needs it. */
export const connectionFields = (
    fields: Readonly<Record<string, ConnectionFieldWords>> | undefined,
    asked: readonly ConnectionField[]
) =>
    asked.flatMap(field => {
        const words = fields?.[field.name]
        return words === undefined && !field.required
            ? []
            : [{ ...field, label: words?.label() ?? field.name, help: words?.help?.() }]
    })

/** What was typed, as the server takes it; null while something required is missing. */
export function connectionValues(
    asked: readonly ConnectionField[],
    typed: Readonly<Record<string, string>>
): Record<string, string | number | readonly string[]> | null {
    const values: Record<string, string | number | readonly string[]> = {}
    for (const { name, kind, required } of asked) {
        const text = (typed[name] ?? '').trim()
        if (text === '') {
            if (required) return null
        } else if (kind === 'list') values[name] = text.split(/[\s,]+/u).filter(Boolean)
        else if (kind === 'text') values[name] = text
        else if (Number.isInteger(Number(text))) values[name] = Number(text)
        else return null
    }
    return values
}
