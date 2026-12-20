import { describe, expect, test } from 'bun:test'

import { renderToStaticMarkup } from 'react-dom/server'

import { FeedSettingsSwitch } from './feed-settings'

describe('FeedSettingsSwitch', () => {
    test('shows the checked state the administrator saved', () => {
        const html = renderToStaticMarkup(
            <FeedSettingsSwitch enabled={true} onToggleEnabled={() => {}} />
        )

        expect(html).toContain('Check feeds in every project')
        expect(html).toContain('role="switch"')
        expect(html).toContain('aria-checked="true"')
        expect(html).not.toContain('aria-busy="true"')
    })

    test('keeps its label and reports busy while the save is in flight', () => {
        const html = renderToStaticMarkup(
            <FeedSettingsSwitch enabled={false} pending={true} onToggleEnabled={() => {}} />
        )

        expect(html).toContain('Check feeds in every project')
        expect(html).toContain('aria-busy="true"')
        expect(html).toContain('aria-checked="false"')
    })
})
