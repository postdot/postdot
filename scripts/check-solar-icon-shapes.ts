import { parseSync, Visitor } from 'oxc-parser'

/**
 * Solar glyphs stay bare: a variant wrapped in a circle, square or round
 * badge reads as a second badge around the meaning. Exceptions are glyphs
 * whose round shape is the meaning itself and for which Solar ships no bare
 * variant. The check follows every route a glyph can enter a file by: named
 * imports (including from the package root), re-exports, namespace, default
 * and side-effect imports, dynamic imports, and path string literals. Solar
 * `-rounded` variants pass: they redraw the same bare glyph with rounded
 * joins, so no badge wraps the meaning (verified against the shipped paths).
 * Hand-copied glyph data (the mobile icon set) is checked too: a `circles`
 * entry at badge scale (r >= 9 in a 24 viewBox) or a literal badge-sized
 * `<Circle>` element wraps the glyph and is reported by glyph name.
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
    {
        name: 'ChatRoundIcon',
        reason: 'a round speech bubble is the chat glyph; Solar ships no bare chat icon',
    },
    {
        name: 'UndoLeftRoundIcon',
        reason: 'the same bare undo arrow with a rounded corner; no circle wraps it',
    },
]

const allowedNames = new Set(allowlist.map(entry => entry.name))

export interface WrappedSolarIcon {
    readonly line: number
    readonly name: string
}

const wrappedPathPattern = /-(circle|square|round)(?!ed)(-|$)/

function isSolarPath(value: string): boolean {
    return value === '@solar-icons/react' || value.startsWith('@solar-icons/react/')
}

function isWrappedPath(value: string): boolean {
    return isSolarPath(value) && wrappedPathPattern.test(value)
}

function isWrappedName(name: string): boolean {
    return name.includes('Circle') || name.includes('Square') || /Round(?!ed)/.test(name)
}

function derivedIconName(path: string): string {
    const segments = path.split('/').filter(segment => segment !== '')
    const last = segments.at(-1) ?? path
    const pascal = last
        .split('-')
        .filter(part => part !== '')
        .map(part => `${part.charAt(0).toUpperCase()}${part.slice(1)}`)
        .join('')
    return pascal === '' ? path : `${pascal}Icon`
}

function nameForStringNamedImport(value: string): string {
    return value.includes('-') ? derivedIconName(value) : value
}

/** Imports and paths of Solar glyphs whose shape wraps the bare meaning. */
export function findWrappedSolarIcons(file: string, source: string): WrappedSolarIcon[] {
    const { program, errors } = parseSync(file, source)
    if (errors.length > 0) throw new Error(`${file}: ${errors[0]?.message}`)

    const violations: WrappedSolarIcon[] = []
    const reported = new Set<string>()
    // Source literals handled by their declaration or import expression, so
    // the generic literal scan below does not report them a second time.
    const handledStarts = new Set<number>()

    function lineAt(start: number): number {
        return source.slice(0, start).split('\n').length
    }

    function report(name: string, start: number) {
        if (allowedNames.has(name)) return
        const line = lineAt(start)
        const key = `${line}:${name}`
        if (reported.has(key)) return
        reported.add(key)
        violations.push({ line, name })
    }

    function reportWrappedPath(path: string, start: number) {
        if (isWrappedPath(path)) report(derivedIconName(path), start)
    }

    function reportImportName(name: string, start: number) {
        if (isWrappedName(name)) report(name, start)
    }

    function staticTemplateText(
        quasis: ReadonlyArray<{
            readonly value: { readonly cooked: string | null; readonly raw: string }
        }>
    ): string {
        return quasis.map(quasi => quasi.value.cooked ?? quasi.value.raw).join('')
    }

    function reportTemplate(text: string, expressions: number, start: number) {
        if (!isSolarPath(text)) return
        if (isWrappedPath(text)) {
            report(derivedIconName(text), start)
        } else if (expressions > 0) {
            // A dynamic segment can name a wrapped glyph; only a fully
            // static path can be proven to stay bare.
            report(text, start)
        }
    }

    new Visitor({
        ImportDeclaration(node) {
            const path = node.source.value
            if (!isSolarPath(path)) return
            handledStarts.add(node.source.start)
            for (const specifier of node.specifiers) {
                if (specifier.type === 'ImportSpecifier') {
                    if (specifier.imported.type === 'Identifier') {
                        reportImportName(specifier.imported.name, specifier.start)
                    } else if (typeof specifier.imported.value === 'string') {
                        reportImportName(
                            nameForStringNamedImport(specifier.imported.value),
                            specifier.start
                        )
                    }
                } else if (specifier.type === 'ImportNamespaceSpecifier') {
                    // A namespace import hides which glyphs are used, wrapped
                    // ones included; import the bare glyph by name instead.
                    report(specifier.local.name, specifier.start)
                } else if (specifier.type === 'ImportDefaultSpecifier') {
                    reportWrappedPath(path, node.source.start)
                }
            }
            if (node.specifiers.length === 0) reportWrappedPath(path, node.source.start)
        },
        ExportNamedDeclaration(node) {
            if (node.source === null || !isSolarPath(node.source.value)) return
            handledStarts.add(node.source.start)
            for (const specifier of node.specifiers) {
                if (specifier.local.type === 'Identifier') {
                    reportImportName(specifier.local.name, specifier.start)
                } else if (typeof specifier.local.value === 'string') {
                    reportImportName(
                        nameForStringNamedImport(specifier.local.value),
                        specifier.start
                    )
                }
            }
        },
        ExportAllDeclaration(node) {
            if (!isSolarPath(node.source.value)) return
            handledStarts.add(node.source.start)
            reportWrappedPath(node.source.value, node.source.start)
        },
        ImportExpression(node) {
            if (node.source.type === 'Literal' && typeof node.source.value === 'string') {
                if (!isSolarPath(node.source.value)) return
                handledStarts.add(node.source.start)
                reportWrappedPath(node.source.value, node.source.start)
            } else if (node.source.type === 'TemplateLiteral') {
                handledStarts.add(node.source.start)
                reportTemplate(
                    staticTemplateText(node.source.quasis),
                    node.source.expressions.length,
                    node.source.start
                )
            }
        },
        Literal(node) {
            if (handledStarts.has(node.start) || typeof node.value !== 'string') return
            reportWrappedPath(node.value, node.start)
        },
        TemplateLiteral(node) {
            if (handledStarts.has(node.start)) return
            reportTemplate(staticTemplateText(node.quasis), node.expressions.length, node.start)
        },
    }).visit(program)

    // Hand-copied glyph data never passes through an import, so scan the
    // badge shapes directly. Small circles are glyph parts (a sun dot, a
    // gear hub); badge scale means the circle wraps the whole glyph.
    function reportHandCopied(name: string, start: number) {
        const line = lineAt(start)
        const key = `${line}:${name}`
        if (reported.has(key)) return
        reported.add(key)
        violations.push({ line, name })
    }

    const glyphBlockPattern = /([A-Za-z_$][\w$]*)\s*:\s*\{[^}]*?circles\s*:\s*\[([^\]]*)\]/gs
    for (const match of source.matchAll(glyphBlockPattern)) {
        const glyphName = match[1]
        const circles = match[2]
        if (glyphName === undefined || circles === undefined) continue
        // A clock face is round; Solar ships no bare clock glyph.
        if (glyphName === 'clock') continue
        // A smiley face is round; Studio uses the same glyph.
        if (glyphName === 'smile') continue
        // A magnifier lens is round; Solar ships no bare magnifier glyph.
        if (glyphName === 'magnifier') continue
        for (const radius of circles.matchAll(/r\s*:\s*(\d+(?:\.\d+)?)/g)) {
            if (Number(radius[1]) >= 9) {
                reportHandCopied(glyphName, match.index)
                break
            }
        }
    }

    const circleTagPattern = /<Circle\b[^>]*>/g
    for (const match of source.matchAll(circleTagPattern)) {
        const radius =
            /\br\s*=\s*(?:\{\s*(\d+(?:\.\d+)?)\s*\}|"(\d+(?:\.\d+)?)"|(\d+(?:\.\d+)?))/.exec(
                match[0]
            )
        const value = radius?.[1] ?? radius?.[2] ?? radius?.[3]
        if (value !== undefined && Number(value) >= 9) {
            reportHandCopied('Circle', match.index)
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
                `${file}:${violation.line}: ${violation.name} is a wrapped Solar glyph or hides glyphs behind a namespace import; use the bare glyph by name`
            )
        }
    }
    if (violations.length > 0) {
        console.error(violations.sort().join('\n'))
        process.exitCode = 1
    }
}
