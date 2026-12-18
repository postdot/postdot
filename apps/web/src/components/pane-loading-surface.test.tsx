import { expect, test } from 'bun:test'

import { renderToStaticMarkup } from 'react-dom/server'

import * as m from '@/paraglide/messages.js'

import { PaneLoadingSurface } from './pane-loading-surface'

test('a loading pane is named and shows progress instead of a blank surface', () => {
    const html = renderToStaticMarkup(<PaneLoadingSurface label={m.assistant_browser_title()} />)

    expect(html).toContain('role="status"')
    expect(html).toContain(`aria-label="${m.assistant_browser_title()}"`)
    expect(html).toContain(m.common_loading())
})
