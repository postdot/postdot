import { describe, expect, test } from 'bun:test'

import { renderToStaticMarkup } from 'react-dom/server'

import { Button } from './button'
import { IconButton } from './icon-button'

// Batch B (QA1B-9), revised after review: compact sizes keep their visual
// size at every pointer and gain a 44 px hit area only, through an invisible
// ::after that expands the target under a coarse pointer. Only the default
// and lg text sizes grow visually, where the larger box already fits.
const HIT_AREA = 'pointer-coarse:after:-inset-[max(0px,calc((44px_-_100%)/2))]'

describe('Button coarse-pointer targets', () => {
    test.each([
        ['default', 'h-8'],
        ['lg', 'h-10'],
    ] as const)(
        'text size %s keeps %s and grows visually under a coarse pointer',
        (size, desktop) => {
            const html = renderToStaticMarkup(<Button size={size}>Save</Button>)

            expect(html).toContain(desktop)
            expect(html).toContain('pointer-coarse:h-11')
            expect(html).toContain('pointer-coarse:min-w-11')
            expect(html).not.toContain(HIT_AREA)
        }
    )

    test.each([
        ['xs', 'h-6'],
        ['sm', 'h-7'],
    ] as const)('text size %s keeps %s and expands only the hit area', (size, desktop) => {
        const html = renderToStaticMarkup(<Button size={size}>Save</Button>)

        expect(html).toContain(desktop)
        expect(html).not.toContain('pointer-coarse:h-11')
        expect(html).toContain('relative')
        expect(html).toContain('pointer-coarse:after:absolute')
        expect(html).toContain('pointer-coarse:after:content-[')
        expect(html).toContain(HIT_AREA)
    })

    test.each([
        ['icon', 'size-8'],
        ['icon-xs', 'size-6'],
        ['icon-sm', 'size-7'],
        ['icon-lg', 'size-9'],
    ] as const)('icon size %s keeps %s and expands only the hit area', (size, desktop) => {
        const html = renderToStaticMarkup(<Button size={size} aria-label="Edit" />)

        expect(html).toContain(desktop)
        expect(html).not.toContain('pointer-coarse:size-11')
        expect(html).toContain('relative')
        expect(html).toContain('pointer-coarse:after:absolute')
        expect(html).toContain('pointer-coarse:after:content-[')
        expect(html).toContain(HIT_AREA)
    })

    test('IconButton inherits the hit-area expansion through Button', () => {
        const html = renderToStaticMarkup(<IconButton label="Open menu" size="icon-sm" />)

        expect(html).toContain('size-7')
        expect(html).not.toContain('pointer-coarse:size-11')
        expect(html).toContain(HIT_AREA)
    })
})
