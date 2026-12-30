import { afterAll, beforeAll, expect, test } from 'bun:test'

import { renderToStaticMarkup } from 'react-dom/server'

import { ConnectView } from './connect-view'

const originalChrome = globalThis.chrome

beforeAll(() => {
    ;(globalThis as unknown as { chrome: unknown }).chrome = {
        i18n: {
            getMessage: (key: string, sub?: string) => (sub ? `${key}:${sub}` : key),
        },
        storage: {
            local: {
                get: async () => ({}),
            },
        },
    }
})

afterAll(() => {
    ;(globalThis as unknown as { chrome: unknown }).chrome = originalChrome
})

test('connect view keeps persistent status and alert live regions mounted so role never mutates', () => {
    const html = renderToStaticMarkup(<ConnectView ended={false} onConnected={() => {}} />)

    expect(html).toContain('role="status"')
    expect(html).toContain('role="alert"')
    expect(html).not.toContain('aria-invalid="true"')
})

test('connect view shows session-ended notice without marking the empty address input invalid', () => {
    const html = renderToStaticMarkup(<ConnectView ended={true} onConnected={() => {}} />)

    expect(html).toContain('session_ended')
    expect(html).not.toContain('aria-invalid="true"')
})
