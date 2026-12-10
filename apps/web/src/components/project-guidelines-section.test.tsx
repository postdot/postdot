import { expect, test } from 'bun:test'

import { renderToStaticMarkup } from 'react-dom/server'

import { GuidelineForm } from './project-guidelines-section'

const channels = [
    { id: 'channel-1', name: 'Field Notes on Mastodon', profileId: 'mastodon', imageUrl: null },
]

test('guideline form uses shared controls instead of native select and checkbox', () => {
    const html = renderToStaticMarkup(
        <GuidelineForm channels={channels} pending={false} onSave={() => {}} onCancel={() => {}} />
    )

    expect(html).not.toContain('<select')
    expect(html).toContain('role="checkbox"')
    expect(html).toContain('Tone')
    expect(html).toContain('Field Notes on Mastodon')
    expect(html).toContain('data-slot="select-trigger"')
    expect(html).toContain('data-slot="checkbox"')
})
