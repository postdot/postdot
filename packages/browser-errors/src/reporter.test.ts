import { expect, test } from 'bun:test'

import { scrubBrowserError } from './reporter'

const origin = new URL('https://studio.example.invalid').origin
const assets = new Set([
    `${origin}/assets/editor-Ab12345z.js`,
    `${origin}/assets/index-Qr56789z.js`,
])
const isLoadedAsset = (url: string) => assets.has(url)

test('keeps only generated asset identifiers and positions in an exception', () => {
    const error = Object.assign(new TypeError('Send the private draft to author@example.invalid'), {
        stack: [
            'TypeError: Send the private draft to author@example.invalid',
            `    at PrivateName (${origin}/assets/editor-Ab12345z.js?token=private#draft:12:34)`,
            '    at external (https://outside.example.invalid/assets/editor-Ab12345z.js:1:2)',
            `    at PrivateName (${origin}/projects/author@example.invalid/posts/draft:5:6)`,
            `    at fabricated (${origin}/assets/editor-private1.js:1:2)`,
            `onClick@${origin}/assets/index-Qr56789z.js:7:8`,
        ].join('\n'),
        request: { body: 'Private draft' },
        breadcrumbs: [{ value: 'Private input' }],
        user: { name: 'Private Name', email: 'author@example.invalid' },
    })
    expect(scrubBrowserError(error, 'runtime', origin, isLoadedAsset)).toEqual({
        type: 'BrowserError',
        stacktrace: {
            frames: [
                { filename: 'app:///assets/Qr56789z.js', lineno: 7, colno: 8, in_app: true },
                { filename: 'app:///assets/Ab12345z.js', lineno: 12, colno: 34, in_app: true },
            ],
        },
    })
})

test('drops unverified errors and reports a stale chunk without its request URL', () => {
    expect(
        scrubBrowserError({ message: 'A private draft' }, 'rejection', origin, isLoadedAsset)
    ).toBeNull()
    expect(
        scrubBrowserError(new Error('A private draft'), 'route', origin, isLoadedAsset)
    ).toBeNull()
    expect(scrubBrowserError(new Error('A private URL'), 'chunk', origin, isLoadedAsset)).toEqual({
        type: 'ChunkLoadError',
    })
})
