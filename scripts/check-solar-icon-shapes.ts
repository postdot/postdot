import { parseSync } from 'oxc-parser'

/**
 * Solar glyphs stay bare: a variant wrapped in a circle or square reads as a
 * second badge around the meaning. Exceptions are glyphs whose round shape
 * is the meaning itself and for which Solar ships no bare variant.
 */
const allowlist: ReadonlyArray<{ readonly name: string; readonly reason: string }> = [
    {
        name: 'InfoCircleIcon',
        reason: 'a circled i is the info glyph; Solar ships no bare info icon',
    },
    {
        name: 'ClockCircleIcon',
        reason: 'a clock face is round; Solar ships no bare clock icon',
    },
    {
        name: 'SmileCircleIcon',
        reason: 'a smiley face is round; Solar ships no bare smile icon',
    },
    {
        name: 'MentionCircleIcon',
        reason: 'the mention at-sign sits in its badge; Solar ships no bare mention icon',
    },
]

const allowedNames = new Set(allowlist.map(entry => entry.name))

export interface WrappedSolarIcon {
    readonly line: number
    readonly name: string
}

/** Imports of Solar glyphs whose name carries a wrapping Circle or Square. */
export function findWrappedSolarIcons(file: string, source: string): WrappedSolarIcon[] {
    const { program, errors } = parseSync(file, source)
    if (errors.length > 0) throw new Error(`${file}: ${errors[0]?.message}`)

    const violations: WrappedSolarIcon[] = []
    for (const statement of program.body) {
        if (statement.type !== 'ImportDeclaration') continue
        if (!statement.source.value.startsWith('@solar-icons/react/')) continue
        for (const specifier of statement.specifiers) {
            if (specifier.type !== 'ImportSpecifier') continue
            if (specifier.imported.type !== 'Identifier') continue
            const name = specifier.imported.name
            if (!name.includes('Circle') && !name.includes('Square')) continue
            if (allowedNames.has(name)) continue
            violations.push({
                line: source.slice(0, specifier.start).split('\n').length,
                name,
            })
        }
    }
    return violations
}

if (import.meta.main) {
    const root = new URL('..', import.meta.url).pathname
    const files: string[] = []
    for (const directory of [
        'apps/web/src',
        'apps/docs/src',
        'apps/mobile/src',
        'packages/ui/src',
    ]) {
        for (const pattern of [`${directory}/**/*.ts`, `${directory}/**/*.tsx`]) {
            files.push(...new Bun.Glob(pattern).scanSync({ cwd: root }))
        }
    }
    const violations: string[] = []
    for (const file of files) {
        const source = await Bun.file(new URL(`../${file}`, import.meta.url)).text()
        for (const violation of findWrappedSolarIcons(file, source)) {
            violations.push(
                `${file}:${violation.line}: ${violation.name} wraps a Solar glyph in a circle or square; use the bare glyph`
            )
        }
    }
    if (violations.length > 0) {
        console.error(violations.sort().join('\n'))
        process.exitCode = 1
    }
}
