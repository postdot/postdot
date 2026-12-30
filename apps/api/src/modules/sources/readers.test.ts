import { describe, expect, test } from 'bun:test'
import { gzipSync } from 'node:zlib'

import { projectSourceLimits } from '@postdot/core'
import type { CustomHttpRequest, CustomHttpResponse } from '@postdot/custom-http'

import { FileSourceError, readFileSource } from './file-reader'
import { parseRepositoryUrl, readRepositorySource } from './repo-reader'
import { isAllowedByRobots, parseRobotsTxt, readPageSource, readSiteSource } from './site-reader'
import { createSourceHttpClient, SourceHttpError } from './source-http'
import { ArchiveSecurityError, readTarGzArchive } from './tar-stream'

/** Builds a minimal USTAR `.tar.gz` archive in memory for testing. */
function makeTarGz(
    entries: readonly {
        readonly name: string
        readonly content?: string | Uint8Array
        readonly typeFlag?: string
    }[]
): Uint8Array {
    const encoder = new TextEncoder()
    const blocks: Uint8Array[] = []
    for (const entry of entries) {
        const data =
            entry.content === undefined
                ? new Uint8Array(0)
                : typeof entry.content === 'string'
                  ? encoder.encode(entry.content)
                  : entry.content
        const header = new Uint8Array(512)
        header.set(encoder.encode(entry.name).subarray(0, 100), 0)
        header.set(encoder.encode('0000644\0'), 100)
        header.set(encoder.encode('0000000\0'), 108)
        header.set(encoder.encode('0000000\0'), 116)
        header.set(encoder.encode(`${data.byteLength.toString(8).padStart(11, '0')}\0`), 124)
        header.set(encoder.encode('00000000000\0'), 136)
        header.set(encoder.encode('        '), 148)
        header[156] = (entry.typeFlag ?? '0').charCodeAt(0)
        header.set(encoder.encode('ustar\0'), 257)
        header.set(encoder.encode('00'), 263)
        let checksum = 0
        for (let i = 0; i < 512; i += 1) checksum += header[i]!
        header.set(encoder.encode(`${checksum.toString(8).padStart(6, '0')}\0 `), 148)
        blocks.push(header)
        if (data.byteLength > 0) {
            const padded = new Uint8Array(Math.ceil(data.byteLength / 512) * 512)
            padded.set(data, 0)
            blocks.push(padded)
        }
    }
    blocks.push(new Uint8Array(1024))
    const total = blocks.reduce((sum, b) => sum + b.byteLength, 0)
    const tar = new Uint8Array(total)
    let offset = 0
    for (const block of blocks) {
        tar.set(block, offset)
        offset += block.byteLength
    }
    return new Uint8Array(gzipSync(tar))
}

function fakeNetwork(
    handler: (
        url: URL,
        headers: Readonly<Record<string, string>>
    ) =>
        | Promise<{
              status: number
              headers?: Record<string, string | undefined>
              body?: string | Uint8Array
              bodyTruncated?: boolean
          }>
        | {
              status: number
              headers?: Record<string, string | undefined>
              body?: string | Uint8Array
              bodyTruncated?: boolean
          },
    resolveHostname?: (
        hostname: string
    ) => Promise<readonly { readonly address: string; readonly family: 4 | 6 }[]>
) {
    const encoder = new TextEncoder()
    const decoder = new TextDecoder()
    const requester = {
        async request(input: CustomHttpRequest): Promise<CustomHttpResponse> {
            const res = await handler(input.url, input.headers)
            const bytes =
                res.body === undefined
                    ? new Uint8Array(0)
                    : typeof res.body === 'string'
                      ? encoder.encode(res.body)
                      : res.body
            const kept = bytes.subarray(0, input.maxResponseBytes)
            const responseHeaders: Record<string, string> = {}
            for (const [k, v] of Object.entries(res.headers ?? {})) {
                if (v !== undefined) responseHeaders[k] = v
            }
            return {
                status: res.status,
                headers: responseHeaders,
                body: decoder.decode(kept),
                bodyBytes: kept,
                bodyTruncated: res.bodyTruncated ?? bytes.byteLength > input.maxResponseBytes,
            }
        },
    }
    return {
        resolveHostname:
            resolveHostname ??
            (async (host: string) => {
                if (host === 'internal.example')
                    return [{ address: '10.0.0.5', family: 4 as const }]
                if (host === 'loopback.example')
                    return [{ address: '127.0.0.1', family: 4 as const }]
                return [{ address: '93.184.216.34', family: 4 as const }]
            }),
        requester,
    }
}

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
        // Minimal valid 1-page PDF containing "Hello Postdot PDF"
        const pdfParts = [
            '%PDF-1.4\n',
            '1 0 obj << /Type /Catalog /Pages 2 0 R >> endobj\n',
            '2 0 obj << /Type /Pages /Kids [3 0 R] /Count 1 >> endobj\n',
            '3 0 obj << /Type /Page /Parent 2 0 R /MediaBox [0 0 200 200] /Resources << /Font << /F1 4 0 R >> >> /Contents 5 0 R >> endobj\n',
            '4 0 obj << /Type /Font /Subtype /Type1 /BaseFont /Helvetica >> endobj\n',
            '5 0 obj << /Length 49 >> stream\nBT /F1 12 Tf 20 100 Td (Hello Postdot PDF) Tj ET\nendstream endobj\n',
        ]
        const pdfOffsets: number[] = []
        let pdfPos = pdfParts[0]!.length
        for (let i = 1; i < pdfParts.length; i += 1) {
            pdfOffsets.push(pdfPos)
            pdfPos += pdfParts[i]!.length
        }
        const minimalPdf = new TextEncoder().encode(
            pdfParts.join('') +
                'xref\n0 6\n0000000000 65535 f \n' +
                pdfOffsets.map(o => `${String(o).padStart(10, '0')} 00000 n \n`).join('') +
                `trailer << /Size 6 /Root 1 0 R >>` +
                `\n` +
                `startxref\n${pdfPos}\n%%EOF\n`
        )
        const objects = new Map<string, Uint8Array>([
            ['obj-csv', new TextEncoder().encode('item,price\nTicket,12\n')],
            ['obj-pdf', minimalPdf],
            ['obj-big', new TextEncoder().encode('x'.repeat(5_000))],
            ['obj-png', new Uint8Array([0x89, 0x50, 0x4e, 0x47])],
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
