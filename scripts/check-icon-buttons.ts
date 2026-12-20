import { parseSync, Visitor } from 'oxc-parser'

const allowlist = [
    {
        file: 'apps/web/src/components/auth-form.tsx',
        signature: 'aria-label={',
        reason: 'The sign-in page has a script budget (e2e/scoped-loading.spec.ts); the tooltip machinery alone costs about 20 KB before sign-in.',
    },
    {
        file: 'packages/ui/src/components/dialog.tsx',
        signature: 'aria-label={closeLabel}',
        reason: 'The close button takes focus on open; a tooltip would show on every open and swallow the first Escape.',
    },
    {
        file: 'packages/ui/src/components/sheet.tsx',
        signature: 'aria-label={closeLabel}',
        reason: 'The close button takes focus on open; a tooltip would show on every open and swallow the first Escape.',
    },
    {
        file: 'packages/ui/src/components/calendar.tsx',
        signature: 'data-day={',
        reason: 'Date cells use square sizing for their visible day numbers.',
    },
    {
        file: 'packages/ui/src/stories/components/kbd.stories.tsx',
        signature: 'aria-label="Full screen"',
        reason: 'The story demonstrates a custom keyboard hint inside a raw tooltip.',
    },
    {
        file: 'packages/ui/src/stories/components/tooltip.stories.tsx',
        signature: 'aria-label="Information"',
        reason: 'The story demonstrates the lower-level tooltip trigger API.',
    },
]

export function findRawIconButtons(file: string, source: string): number[] {
    const { program, errors } = parseSync(file, source)
    if (errors.length > 0) throw new Error(`${file}: ${errors[0]?.message}`)

    const names = new Set(['Button'])
    for (const statement of program.body) {
        if (statement.type !== 'ImportDeclaration') continue
        for (const specifier of statement.specifiers) {
            if (
                specifier.type === 'ImportSpecifier' &&
                specifier.imported.type === 'Identifier' &&
                specifier.imported.name === 'Button'
            ) {
                names.add(specifier.local.name)
            }
        }
    }

    const exceptions = new Set(allowlist.filter(entry => entry.file === file))
    const lines: number[] = []
    new Visitor({
        JSXOpeningElement(node) {
            if (
                !(
                    (node.name.type === 'JSXIdentifier' && names.has(node.name.name)) ||
                    (node.name.type === 'JSXMemberExpression' &&
                        node.name.property.name === 'Button')
                )
            ) {
                return
            }

            const hasIconSize = node.attributes.some(attribute => {
                if (
                    attribute.type !== 'JSXAttribute' ||
                    attribute.name.type !== 'JSXIdentifier' ||
                    attribute.name.name !== 'size'
                ) {
                    return false
                }
                const value =
                    attribute.value?.type === 'JSXExpressionContainer'
                        ? attribute.value.expression
                        : attribute.value
                return (
                    value?.type === 'Literal' &&
                    typeof value.value === 'string' &&
                    /^icon(?:-|$)/.test(value.value)
                )
            })
            if (!hasIconSize) return

            const openingTag = source.slice(node.start, node.end)
            const exception = [...exceptions].find(entry => openingTag.includes(entry.signature))
            if (exception) {
                exceptions.delete(exception)
                return
            }
            lines.push(source.slice(0, node.start).split('\n').length)
        },
        JSXElement(node) {
            const opening = node.openingElement
            if (!(opening.name.type === 'JSXIdentifier' && opening.name.name === 'button')) {
                return
            }
            const hasAriaLabel = opening.attributes.some(
                attribute =>
                    attribute.type === 'JSXAttribute' &&
                    attribute.name.type === 'JSXIdentifier' &&
                    attribute.name.name === 'aria-label'
            )
            if (!hasAriaLabel) return
            const iconOnly =
                node.children.length > 0 &&
                node.children.every(
                    child =>
                        (child.type === 'JSXElement' &&
                            ((child.openingElement.name.type === 'JSXIdentifier' &&
                                /^[A-Z]/.test(child.openingElement.name.name)) ||
                                child.openingElement.name.type === 'JSXMemberExpression')) ||
                        (child.type === 'JSXText' && child.value.trim() === '')
                )
            if (!iconOnly) return

            const openingTag = source.slice(opening.start, opening.end)
            const exception = [...exceptions].find(entry => openingTag.includes(entry.signature))
            if (exception) {
                exceptions.delete(exception)
                return
            }
            lines.push(source.slice(0, opening.start).split('\n').length)
        },
    }).visit(program)

    return lines
}

if (import.meta.main) {
    const files = new Bun.Glob('{apps/web,packages/ui}/src/**/*.{jsx,tsx}').scanSync({
        cwd: new URL('..', import.meta.url).pathname,
    })
    const violations = []
    for (const file of files) {
        const source = await Bun.file(new URL(`../${file}`, import.meta.url)).text()
        for (const line of findRawIconButtons(file, source)) {
            violations.push(`${file}:${line}: use IconButton with a label for icon sizes`)
        }
    }
    if (violations.length > 0) {
        console.error(violations.sort().join('\n'))
        process.exitCode = 1
    }
}
