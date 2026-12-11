import { expect, test } from 'bun:test'

import { renderToStaticMarkup } from 'react-dom/server'

import { LanguageProvider } from '@/lib/i18n'

import { NotFoundState } from './app-error-state'

test('unknown URLs offer a styled page with a way back home', () => {
    const html = renderToStaticMarkup(
        <LanguageProvider>
            <NotFoundState />
        </LanguageProvider>
    )
    expect(html).toContain('Page not found')
    expect(html).toContain('This page does not exist.')
    expect(html).toContain('href="/"')
    expect(html).toContain('Go to your Postdot')
})
