import { describe, expect, test } from 'bun:test'
import { existsSync, mkdtempSync, readdirSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import type { GifReference } from '@postdot/core'
import type { NetworkControlledBinaryFetcher } from '@postdot/custom-http'

import { createGifDownloader, gifDownloadLimits, GifDownloadError } from './download'

const gif: GifReference = {
    provider: 'klipy',
    id: 'gif-1',
    url: 'https://klipy.example/media/abc.gif',
    title: 'A dancing cat',
    previewUrl: 'https://klipy.example/media/abc-preview.gif',
}

function fetcherReturning(
    response: Awaited<ReturnType<NetworkControlledBinaryFetcher>>
): NetworkControlledBinaryFetcher {
    return async () => response
}

describe('downloading a provider GIF at publish time', () => {
    test('returns the bytes in memory and writes nothing to disk', async () => {
        const directory = mkdtempSync(join(tmpdir(), 'postdot-gif-'))
        const previous = process.env.TMPDIR
        process.env.TMPDIR = directory
        try {
            const bytes = new Uint8Array([0x47, 0x49, 0x46])
            const downloader = createGifDownloader({
                fetcher: fetcherReturning({
                    status: 200,
                    headers: { 'content-type': 'image/gif' },
                    body: bytes,
                    bodyTruncated: false,
                }),
            })

            const downloaded = await downloader(gif)

            expect(downloaded).toEqual({
                bytes,
                contentType: 'image/gif',
                filename: 'abc.gif',
            })
            expect(readdirSync(directory)).toEqual([])
            expect(existsSync(join(directory, 'abc.gif'))).toBe(false)
        } finally {
            if (previous === undefined) delete process.env.TMPDIR
            else process.env.TMPDIR = previous
            rmSync(directory, { recursive: true, force: true })
        }
    })

    test('refuses a body the provider did not describe as an image', async () => {
        const downloader = createGifDownloader({
            fetcher: fetcherReturning({
                status: 200,
                headers: { 'content-type': 'text/html' },
                body: new Uint8Array([1]),
                bodyTruncated: false,
            }),
        })

        await expect(downloader(gif)).rejects.toBeInstanceOf(GifDownloadError)
    })

    test('refuses a body past the download limit', async () => {
        const downloader = createGifDownloader({
            fetcher: fetcherReturning({
                status: 200,
                headers: { 'content-type': 'image/gif' },
                body: new Uint8Array(gifDownloadLimits.maxBytes + 1),
                bodyTruncated: true,
            }),
        })

        await expect(downloader(gif)).rejects.toMatchObject({ code: 'too_large' })
    })

    test('a failed request carries no provider address in its message', async () => {
        const downloader = createGifDownloader({
            fetcher: async () => {
                throw new Error('connect ECONNREFUSED https://klipy.example/media/abc.gif?token=s')
            },
        })

        await expect(downloader(gif)).rejects.toMatchObject({
            code: 'unavailable',
            message: 'The GIF could not be downloaded',
        })
    })
})
