import { describe, expect, test } from 'bun:test'

import { renderToStaticMarkup } from 'react-dom/server'

import { SettingsLinkRow } from './settings-layout'

describe('SettingsLinkRow RTL icon direction', () => {
    test('mirrors the internal navigation chevron in RTL', () => {
        const html = renderToStaticMarkup(
            <SettingsLinkRow href="/dashboard/settings" title="Settings" />
        )

        expect(html).toContain('rtl:-scale-x-100')
    })

    test('mirrors the external link arrow in RTL', () => {
        const html = renderToStaticMarkup(
            <SettingsLinkRow external href="https://postdot.app/docs" title="Documentation" />
        )

        expect(html).toContain('rtl:-scale-x-100')
    })
})
