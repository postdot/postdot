import { parseSync, Visitor } from 'oxc-parser'

const allowlist = [
    {
        file: 'apps/web/src/components/post-composer/existing-post-channels.tsx',
        signature: 'm.publication_new_schedule_settings()',
        reason: 'UX-712 owns the post page concurrently and will migrate the schedule trigger.',
    },
    {
        file: 'apps/web/src/components/post-composer/manual-publication-kit.tsx',
        signature: 'aria-label={label}',
        reason: 'UX-712 owns the post page concurrently. The copy button already has a tooltip.',
    },
    {
        file: 'apps/web/src/components/post-composer/post-composer.tsx',
        signature: 'm.publication_new_reset_channel_content(',
        reason: 'UX-712 owns the post page concurrently. The reset button already has a tooltip.',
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
