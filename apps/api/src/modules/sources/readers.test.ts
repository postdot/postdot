import { describe, expect, test } from 'bun:test'

import { projectSourceLimits } from '@postdot/core'

import { FileSourceError, readFileSource } from './file-reader'
import { makePdf } from './reader-fixture'
import { fakeNetwork, makeTarGz } from './reader-fixture'
import { parseRepositoryUrl, readRepositorySource } from './repo-reader'
import { isAllowedByRobots, parseRobotsTxt, readPageSource, readSiteSource } from './site-reader'
import { createSourceHttpClient, SourceHttpError } from './source-http'
import { ArchiveSecurityError, readTarGzArchive } from './tar-stream'
describe('source readers', () => {
    test('reads a site with sitemap.xml and respects robots.txt', async () => {
        const http = createSourceHttpClient({
            ownOrigins: ['https://postdot.local'],
            network: fakeNetwork(url => {
                if (url.pathname === '/robots.txt') {
                    return {
                        status: 200,
                        headers: { 'content-type': 'text/plain' },
                        body: 'User-agent: *\nDisallow: /private\nSitemap: https://park.example/sitemap.xml\n',
                    }
                }
                if (url.pathname === '/sitemap.xml') {
                    return {
                        status: 200,
                        headers: { 'content-type': 'application/xml' },
                        body: `<urlset>
                            <url><loc>https://park.example/faq</loc></url>
                            <url><loc>https://park.example/private/secret</loc></url>
                        </urlset>`,
                    }
                }
                if (url.pathname === '/faq') {
                    return {
                        status: 200,
                        headers: { 'content-type': 'text/html', etag: '"faq-1"' },
                        body: '<html><head><title>FAQ</title></head><body><main><h1>FAQ</h1><p>Child bicycles are welcome.</p></main></body></html>',
                    }
                }
                if (url.pathname === '/') {
                    return {
                        status: 200,
                        headers: { 'content-type': 'text/html' },
                        body: '<html><head><title>Park</title></head><body><main><p>Welcome</p></main></body></html>',
                    }
                }
                return { status: 404 }
            }),
        })

        let seq = 0
        const result = await readSiteSource(http, 'https://park.example', {
            existingByAddress: new Map(),
            limits: projectSourceLimits,
            newId: () => `doc-${++seq}`,
        })

        const paths = result.documents.map(d => d.path)
        expect(paths).toContain('faq.md')
        expect(paths).toContain('index.md')
        expect(paths.some(p => p.includes('private'))).toBe(false)
        expect(result.documents.find(d => d.path === 'faq.md')?.body).toContain(
            'Child bicycles are welcome'
        )
    })

    test('crawls same-origin links when neither llms.txt nor sitemap.xml exists, and handles moved/disappeared pages', async () => {
        let phase: 1 | 2 = 1
        const http = createSourceHttpClient({
            ownOrigins: ['https://postdot.local'],
            network: fakeNetwork((url, headers) => {
                if (url.pathname === '/') {
                    return {
                        status: 200,
                        headers: { 'content-type': 'text/html' },
                        body:
                            phase === 1
                                ? '<main><a href="/about">About</a><a href="/old">Old</a><a href="https://other.example/x">Offsite</a></main>'
                                : '<main><a href="/about">About</a><a href="/old">Old</a></main>',
                    }
                }
                if (url.pathname === '/about') {
                    if (phase === 2 && headers['if-none-match'] === '"about-1"') {
                        return { status: 304, headers: { etag: '"about-1"' } }
                    }
                    return {
                        status: 200,
                        headers: { 'content-type': 'text/html', etag: '"about-1"' },
                        body: '<main><h1>About us</h1><p>Open since 2020.</p></main>',
                    }
                }
                if (url.pathname === '/old') {
                    return phase === 1
                        ? { status: 301, headers: { location: '/moved' } }
                        : { status: 410 }
                }
                if (url.pathname === '/moved') {
                    return {
                        status: 200,
                        headers: { 'content-type': 'text/html' },
                        body: '<main><p>Moved page content.</p></main>',
                    }
                }
                return { status: 404 }
            }),
        })

        let seq = 0
        const first = await readSiteSource(http, 'https://shop.example', {
            existingByAddress: new Map(),
            limits: projectSourceLimits,
            newId: () => `doc-${++seq}`,
        })
        expect(first.documents.map(d => d.address).sort()).toEqual([
            'https://shop.example/',
            'https://shop.example/about',
            'https://shop.example/moved',
        ])

        // Phase 2: /about answers 304 (kept), /old answers 410 (disappeared).
        phase = 2
        const existing = new Map(
            first.documents.map(d => [
                d.address,
                {
                    id: d.id,
                    path: d.path,
                    address: d.address,
                    etag: d.etag ?? null,
                    lastModified: d.lastModified ?? null,
                    title: d.title,
                    body: d.body,
                },
            ])
        )
        const second = await readSiteSource(http, 'https://shop.example', {
            existingByAddress: existing,
            limits: projectSourceLimits,
            newId: () => `doc-${++seq}`,
        })
        expect(second.documents.map(d => d.address).sort()).toEqual([
            'https://shop.example/',
            'https://shop.example/about',
        ])
    })

    test('refuses internal network addresses directly and after a redirect, and refuses own origin', async () => {
        const http = createSourceHttpClient({
            ownOrigins: ['https://postdot.local'],
            network: fakeNetwork(url => {
                if (url.hostname === 'public.example' && url.pathname === '/redir-internal') {
                    return { status: 302, headers: { location: 'https://internal.example/secret' } }
                }
                if (url.hostname === 'public.example' && url.pathname === '/redir-own') {
                    return {
                        status: 302,
                        headers: { location: 'https://postdot.local/api/health' },
                    }
                }
                return { status: 200, headers: { 'content-type': 'text/plain' }, body: 'ok' }
            }),
        })

        // Direct internal IP / hostname
        await expect(
            readPageSource(http, 'https://internal.example/admin', {
                limits: projectSourceLimits,
                newId: () => 'd1',
            })
        ).rejects.toMatchObject({ code: 'blocked' })

        // Redirect from public host to internal host
        await expect(
            readPageSource(http, 'https://public.example/redir-internal', {
                limits: projectSourceLimits,
                newId: () => 'd2',
            })
        ).rejects.toMatchObject({ code: 'blocked' })

        // Redirect from public host to own Postdot origin
        await expect(
            readPageSource(http, 'https://public.example/redir-own', {
                limits: projectSourceLimits,
                newId: () => 'd3',
            })
        ).rejects.toMatchObject({ code: 'blocked' })
    })

    test('handles slow server timeout with a plain error', async () => {
        const http = createSourceHttpClient({
            ownOrigins: [],
            network: fakeNetwork(async () => {
                const err = new Error('Timed out')
                err.name = 'TimeoutError'
                throw err
            }),
        })

        await expect(
            readPageSource(http, 'https://slow.example/page', {
                limits: projectSourceLimits,
                newId: () => 'd1',
            })
        ).rejects.toBeInstanceOf(SourceHttpError)
    })

    test('rejects archive path traversal, skips symlinks and binaries, enforces size cap, and prioritizes docs', async () => {
        const badArchive = makeTarGz([
            { name: 'repo-main/../../etc/passwd', content: 'root:x:0:0' },
        ])
        await expect(readTarGzArchive(badArchive, projectSourceLimits)).rejects.toBeInstanceOf(
            ArchiveSecurityError
        )

        const goodArchive = makeTarGz([
            { name: 'repo-main/src/index.ts', content: 'export const x = 1\n' },
            { name: 'repo-main/README.md', content: '# My Repo\nDocumentation first.' },
            { name: 'repo-main/link.md', content: '', typeFlag: '2' }, // symlink
            { name: 'repo-main/logo.png', content: new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0]) },
        ])
        const result = await readTarGzArchive(goodArchive, projectSourceLimits)
        expect(result.partial).toBe(false)
        expect(result.files.map(f => f.path)).toEqual(['README.md', 'src/index.ts'])

        // Exceeding uncompressed size cap keeps what was already read and marks partial.
        const hugeArchive = makeTarGz([
            { name: 'repo-main/README.md', content: '# Kept docs\nHello.' },
            { name: 'repo-main/big.txt', content: 'a'.repeat(4_000) },
        ])
        const partialSize = await readTarGzArchive(hugeArchive, {
            ...projectSourceLimits,
            maxArchiveExtractedBytes: 1_000,
        })
        expect(partialSize.partial).toBe(true)
        expect(partialSize.partialReason).toContain('Partly read')
        expect(partialSize.files.map(f => f.path)).toEqual(['README.md'])

        // Exceeding entry cap keeps what was already read and marks partial.
        const manyEntries = makeTarGz([
            { name: 'repo-main/README.md', content: '# Top docs' },
            { name: 'repo-main/a.ts', content: 'export const a = 1' },
            { name: 'repo-main/b.ts', content: 'export const b = 2' },
            { name: 'repo-main/c.ts', content: 'export const c = 3' },
        ])
        const partialEntries = await readTarGzArchive(manyEntries, {
            ...projectSourceLimits,
            maxArchiveEntries: 2,
        })
        expect(partialEntries.partial).toBe(true)
        expect(partialEntries.partialReason).toContain('Partly read')
        expect(partialEntries.files.map(f => f.path)).toEqual(['README.md', 'a.ts'])
    })

    test('reads a public repository tarball, releases, and open issues without git', async () => {
        const tarball = makeTarGz([
            { name: 'acme-widget-abc/README.md', content: '# Widget\nInstallation guide.' },
            { name: 'acme-widget-abc/src/app.ts', content: 'console.log("hi")' },
        ])
        const http = createSourceHttpClient({
            ownOrigins: [],
            network: fakeNetwork((url, headers) => {
                if (url.pathname.endsWith('/tarball')) {
                    if (headers['if-none-match'] === '"sha-1"') return { status: 304 }
                    return {
                        status: 200,
                        headers: { 'content-type': 'application/gzip', etag: '"sha-1"' },
                        body: tarball,
                    }
                }
                if (url.pathname.endsWith('/releases')) {
                    return {
                        status: 200,
                        headers: { 'content-type': 'application/json' },
                        body: JSON.stringify([
                            {
                                tag_name: 'v1.0.0',
                                name: 'Release 1.0',
                                published_at: '2026-12-01',
                                body: 'First release',
                            },
                        ]),
                    }
                }
                if (url.pathname.endsWith('/issues')) {
                    return {
                        status: 200,
                        headers: { 'content-type': 'application/json' },
                        body: JSON.stringify([
                            { number: 42, title: 'Support dark mode' },
                            { number: 43, title: 'PR should be skipped', pull_request: {} },
                        ]),
                    }
                }
                return { status: 404 }
            }),
        })

        expect(parseRepositoryUrl('https://github.com/acme/widget').host).toBe('github')
        expect(parseRepositoryUrl('https://gitlab.com/group/sub/widget').host).toBe('gitlab')

        let seq = 0
        const res = await readRepositorySource(http, 'https://github.com/acme/widget', {
            limits: projectSourceLimits,
            newId: () => `doc-${++seq}`,
        })
        expect(res.unchanged).toBe(false)
        expect(res.etag).toBe('"sha-1"')
        expect(res.documents?.map(d => d.path)).toEqual([
            'README.md',
            'src/app.ts',
            '_releases.md',
            '_issues.md',
        ])
        expect(res.documents?.find(d => d.path === '_issues.md')?.body).toContain(
            '#42: Support dark mode'
        )
        expect(res.documents?.find(d => d.path === '_issues.md')?.body).not.toContain(
            'PR should be skipped'
        )

        // Conditional GET returns unchanged
        const second = await readRepositorySource(http, 'https://github.com/acme/widget', {
            etag: '"sha-1"',
            limits: projectSourceLimits,
            newId: () => `doc-${++seq}`,
        })
        expect(second.unchanged).toBe(true)
    })

    test('parses robots.txt with specific Postdot agent override', () => {
        const rules = parseRobotsTxt(
            'User-agent: *\nDisallow: /\n\nUser-agent: Postdot-Sources\nAllow: /docs\nDisallow: /admin\n'
        )
        expect(isAllowedByRobots('/docs/intro', rules)).toBe(true)
        expect(isAllowedByRobots('/admin/panel', rules)).toBe(false)
    })

    test('reads text, CSV, and PDF files from the media library and refuses oversized or binary files', async () => {
        const minimalPdf = makePdf()
        const paragraph =
            'The orchard opens to local families with children on Friday afternoon. '.repeat(12)
        const longText = [
            ...Array.from({ length: 139 }, () => paragraph),
            `${paragraph} zephyrfinch`,
        ].join('\n\n')
        const longCsv =
            'item,price\n' + Array.from({ length: 6_000 }, (_, i) => `Ticket ${i},${i}`).join('\n')
        const manyPages = makePdf(
            Array.from(
                { length: 12 },
                (_, i) => `uniquepage${i + 1} ${'Some words about compost and mulch. '.repeat(220)}`
            )
        )
        const objects = new Map<string, Uint8Array>([
            ['obj-csv', new TextEncoder().encode('item,price\nTicket,12\n')],
            ['obj-pdf', minimalPdf],
            ['obj-big', new TextEncoder().encode('x'.repeat(5_000))],
            ['obj-png', new Uint8Array([0x89, 0x50, 0x4e, 0x47])],
            ['obj-long', new TextEncoder().encode(longText)],
            ['obj-longcsv', new TextEncoder().encode(longCsv)],
            ['obj-manypages', manyPages],
            ['obj-scan', makePdf([''])],
            ['obj-huge', new TextEncoder().encode('x'.repeat(11 * 1024 * 1024))],
        ])
        const fakeMediaStore = {
            async open(key: string) {
                const bytes = objects.get(key)
                if (bytes === undefined) return null
                return {
                    size: bytes.byteLength,
                    stream: new ReadableStream({
                        start(controller) {
                            controller.enqueue(bytes)
                            controller.close()
                        },
                    }),
                }
            },
        } as unknown as Parameters<typeof readFileSource>[0]['mediaStore']

        const makeMediaAssets = (
            filename: string,
            contentType: string,
            objectKey: string,
            byteSize: number
        ) =>
            ({
                async getAsset(_projectId: string, id: string) {
                    return {
                        asset: { id, originalFilename: filename, deletedAt: null },
                        representations: [
                            {
                                kind: 'original',
                                state: 'ready',
                                objectKey,
                                detectedContentType: contentType,
                                declaredContentType: contentType,
                                byteSize,
                            },
                        ],
                    }
                },
            }) as unknown as Parameters<typeof readFileSource>[0]['mediaAssets']

        const csvRes = await readFileSource({
            projectId: 'p1',
            sourceId: 's1',
            mediaAssetId: 'a-csv',
            subjectId: 'u1',
            mediaAssets: makeMediaAssets('prices.csv', 'text/csv', 'obj-csv', 24),
            mediaStore: fakeMediaStore,
            limits: projectSourceLimits,
            newId: () => 'd-csv',
        })
        expect(csvRes.documents[0]?.body).toContain('Ticket,12')

        const pdfRes = await readFileSource({
            projectId: 'p1',
            sourceId: 's2',
            mediaAssetId: 'a-pdf',
            subjectId: 'u1',
            mediaAssets: makeMediaAssets(
                'brochure.pdf',
                'application/pdf',
                'obj-pdf',
                minimalPdf.byteLength
            ),
            mediaStore: fakeMediaStore,
            limits: projectSourceLimits,
            newId: () => 'd-pdf',
        })
        expect(pdfRes.documents[0]?.body).toContain('Hello Postdot PDF')

        await expect(
            readFileSource({
                projectId: 'p1',
                sourceId: 's3',
                mediaAssetId: 'a-big',
                subjectId: 'u1',
                mediaAssets: makeMediaAssets('big.txt', 'text/plain', 'obj-big', 5_000),
                mediaStore: fakeMediaStore,
                limits: { ...projectSourceLimits, maxFileBytes: 1_000 },
                newId: () => 'd-big',
            })
        ).rejects.toMatchObject({ code: 'too_large' })

        const fromLibrary = (
            filename: string,
            contentType: string,
            objectKey: string,
            byteSize: number,
            limits: typeof projectSourceLimits = projectSourceLimits
        ) =>
            readFileSource({
                projectId: 'p1',
                sourceId: 's-long',
                mediaAssetId: 'a-long',
                subjectId: 'u1',
                mediaAssets: makeMediaAssets(filename, contentType, objectKey, byteSize),
                mediaStore: fakeMediaStore,
                limits,
                newId: () => 'd-long',
            })

        // A long text file is read whole, in parts within the per-document limit.
        const longRes = await fromLibrary('guide.txt', 'text/plain', 'obj-long', longText.length)
        expect(longRes.partial).toBe(false)
        expect(longRes.documents.length).toBeGreaterThanOrEqual(3)
        expect(longRes.documents.every(doc => doc.body.length <= 40_000)).toBe(true)
        expect(longRes.documents.map(doc => doc.body).join('\n')).toContain('zephyrfinch')
        expect(longRes.documents[1]?.path).toBe('guide.txt#part-0002')
        expect(longRes.documents[1]?.title).toBe('guide.txt, part 2')

        // Beyond the per-source limit the file is read in part, and says so.
        const cutRes = await fromLibrary('guide.txt', 'text/plain', 'obj-long', longText.length, {
            ...projectSourceLimits,
            maxCharsPerSource: 50_000,
        })
        expect(cutRes.partial).toBe(true)
        expect(cutRes.documents.reduce((sum, doc) => sum + doc.body.length, 0)).toBeLessThanOrEqual(
            50_000
        )
        expect(cutRes.documents.map(doc => doc.body).join('\n')).not.toContain('zephyrfinch')

        // Rows keep their header at the top of every part.
        const csvLong = await fromLibrary('prices.csv', 'text/csv', 'obj-longcsv', longCsv.length)
        expect(csvLong.documents.length).toBeGreaterThanOrEqual(2)
        expect(csvLong.documents.every(doc => doc.body.startsWith('item,price'))).toBe(true)
        expect(csvLong.documents[1]?.title).toMatch(/rows \d+-\d+/u)

        // A many-page PDF is cut by page ranges that name their pages.
        const pdfLong = await fromLibrary(
            'book.pdf',
            'application/pdf',
            'obj-manypages',
            manyPages.byteLength
        )
        expect(pdfLong.partial).toBe(false)
        expect(pdfLong.documents.some(doc => /pages \d+-\d+/u.test(doc.title))).toBe(true)
        expect(pdfLong.documents.map(doc => doc.body).join('\n')).toContain('uniquepage12')

        // A PDF without text says it is a scan, plainly.
        await expect(
            fromLibrary('scan.pdf', 'application/pdf', 'obj-scan', 10)
        ).rejects.toMatchObject({ code: 'no_text' })

        // Over the old 10 MB limit a library file is still read.
        const huge = await fromLibrary('huge.txt', 'text/plain', 'obj-huge', 11 * 1024 * 1024)
        expect(huge.partial).toBe(true)
        expect(huge.documents.reduce((sum, doc) => sum + doc.body.length, 0)).toBeLessThanOrEqual(
            projectSourceLimits.maxCharsPerSource
        )

        await expect(
            readFileSource({
                projectId: 'p1',
                sourceId: 's4',
                mediaAssetId: 'a-png',
                subjectId: 'u1',
                mediaAssets: makeMediaAssets('pic.png', 'image/png', 'obj-png', 4),
                mediaStore: fakeMediaStore,
                limits: projectSourceLimits,
                newId: () => 'd-png',
            })
        ).rejects.toBeInstanceOf(FileSourceError)
    })
})
