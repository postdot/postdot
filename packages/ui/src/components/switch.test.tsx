import { describe, expect, test } from 'bun:test'

import { renderToStaticMarkup } from 'react-dom/server'

import { Switch } from './switch'

// Batch B (QA1B-19 residual): a switch that is on must read as on even when
// disabled, so the checked track keeps full-strength primary colour instead
// of the muted disabled opacity.
describe('Switch checked-disabled state', () => {
    test('checked and disabled keeps the primary track at full opacity', () => {
        const html = renderToStaticMarkup(<Switch checked disabled />)

        expect(html).toContain('data-checked:bg-primary')
        expect(html).toContain('data-checked:data-disabled:opacity-100')
    })

    test('unchecked disabled still dims', () => {
        const html = renderToStaticMarkup(<Switch disabled />)

        expect(html).toContain('data-disabled:opacity-50')
    })
})
