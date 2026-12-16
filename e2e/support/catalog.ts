/**
 * Renders a raw catalog entry (plain string or structured plural) the way the
 * compiled Studio messages do, so specs never substitute placeholder names
 * by hand: a catalog rework that renames or reformats placeholders must not
 * break expectations built from catalog text.
 *
 * Plain strings interpolate values directly, formatting numbers for the
 * locale. Plural entries select their branch with `Intl.PluralRules` from
 * the numeric value and format displayed digits through their `:number`
 * locals, pinned to the locale numbering system the app uses (mirroring
 * `numberingSystemForLocale` in the web format module: Arabic `arab`,
 * Persian `arabext`, everything else `latn`).
 */

const pinnedNumberingSystems: Record<string, string> = {
    ar: 'arab',
    fa: 'arabext',
    ur: 'latn',
}

function formatLocaleNumber(locale: string, value: number, numberingSystem?: string): string {
    return new Intl.NumberFormat(locale, {
        numberingSystem:
            numberingSystem ?? pinnedNumberingSystems[locale.split('-')[0] ?? locale] ?? 'latn',
    }).format(value)
}

type CatalogValues = Readonly<Record<string, string | number>>

function interpolate(template: string, locale: string, values: CatalogValues): string {
    return template.replace(/\{(\w+)\}/g, (placeholder, name: string) => {
        const value = values[name]
        if (value === undefined) {
            throw new Error(`No value supplied for catalog placeholder ${placeholder}`)
        }
        return typeof value === 'number' ? formatLocaleNumber(locale, value) : value
    })
}

export function renderCatalogMessage(
    entry: unknown,
    locale: string,
    values: CatalogValues
): string {
    if (typeof entry === 'string') {
        return interpolate(entry, locale, values)
    }
    if (!Array.isArray(entry) || entry.length !== 1 || typeof entry[0] !== 'object') {
        throw new Error('Expected a catalog string or a structured plural entry')
    }
    const { declarations, match } = entry[0] as {
        declarations: string[]
        match: Record<string, string>
    }
    const selector = declarations
        .map(declaration => declaration.match(/^local (\w+) = (\w+): plural/))
        .find(Boolean)
    if (!selector) throw new Error('Plural catalog entry has no selector declaration')
    const [, selectorName, selectorInput] = selector
    const selectorValue = values[selectorInput!]
    if (typeof selectorValue !== 'number') {
        throw new Error(`Plural catalog entry needs a numeric ${selectorInput} value`)
    }
    const category = new Intl.PluralRules(locale).select(selectorValue)
    const template = match[`${selectorName}=${category}`] ?? match[`${selectorName}=other`]
    if (template === undefined) throw new Error(`No ${category} branch for ${selectorName}`)
    const displayLocals = new Map<string, string>()
    for (const declaration of declarations) {
        const local = declaration.match(/^local (\w+) = (\w+): number(?: numberingSystem=(\w+))?/)
        if (!local) continue
        const [, localName, inputName, numberingSystem] = local
        const numeric = values[inputName!]
        if (typeof numeric !== 'number') {
            throw new Error(`Plural catalog entry needs a numeric ${inputName} value`)
        }
        displayLocals.set(localName!, formatLocaleNumber(locale, numeric, numberingSystem))
    }
    return template.replace(/\{(\w+)\}/g, (placeholder, name: string) => {
        const display = displayLocals.get(name)
        if (display !== undefined) return display
        const value = values[name]
        if (value === undefined) {
            throw new Error(`No value supplied for catalog placeholder ${placeholder}`)
        }
        return typeof value === 'number' ? formatLocaleNumber(locale, value) : value
    })
}
