import { describe, expect, test } from 'bun:test'

import { renderToStaticMarkup } from 'react-dom/server'

import { Button } from './button'
import { IconButton } from './icon-button'

// Batch B (QA1B-9): desktop density stays compact with a fine pointer, while
// every button size reaches a 44 px touch target under a coarse pointer.
describe('Button coarse-pointer targets', () => {
    test.each([
        ['default', 'h-8'],
        ['xs', 'h-6'],
        ['sm', 'h-7'],
        ['lg', 'h-10'],
    ] as const)(
        'text size %s keeps %s and grows height under a coarse pointer',
        (size, desktop) => {
            const html = renderToStaticMarkup(<Button size={size}>Save</Button>)

            expect(html).toContain(desktop)
            expect(html).toContain('pointer-coarse:h-11')
            expect(html).toContain('pointer-coarse:min-w-11')
        }
    )

    test.each([
        ['icon', 'size-8'],
        ['icon-xs', 'size-6'],
        ['icon-sm', 'size-7'],
        ['icon-lg', 'size-9'],
    ] as const)(
        'icon size %s keeps %s and grows to 44 px under a coarse pointer',
        (size, desktop) => {
            const html = renderToStaticMarkup(<Button size={size} aria-label="Edit" />)

            expect(html).toContain(desktop)
            expect(html).toContain('pointer-coarse:size-11')
        }
    )

    test('IconButton inherits the coarse size through Button', () => {
        const html = renderToStaticMarkup(<IconButton label="Open menu" size="icon-sm" />)

        expect(html).toContain('size-7')
        expect(html).toContain('pointer-coarse:size-11')
    })
})
