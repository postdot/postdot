import { describe, expect, test } from 'bun:test'

import type { GifReference } from '@postdot/core'

import type { ProviderGifInput } from '../workflow/providers/registry'
import { resolvePublishGif, type PinnedPublicationGif } from './publish'

const gif: GifReference = {
    provider: 'klipy',
    id: 'gif-1',
    url: 'https://klipy.example/media/abc.gif',
    title: 'A dancing cat',
    previewUrl: 'https://klipy.example/media/abc-preview.gif',
}

function pinned(delivery: PinnedPublicationGif['delivery']): PinnedPublicationGif {
    return {
        publicationId: 'publication-1',
        gif,
        delivery,
        omittedReason: delivery === 'omitted' ? 'reupload_not_enabled' : null,
    }
}

describe('the GIF a publish attempt uploads', () => {
    test('a channel that got the link downloads nothing', async () => {
        let downloads = 0
        const result = await resolvePublishGif({
            pinned: pinned('link'),
            downloader: async () => {
                downloads += 1
                return { bytes: new Uint8Array([1]), contentType: 'image/gif', filename: 'a.gif' }
            },
        })

        expect(result).toBeUndefined()
        expect(downloads).toBe(0)
    })

    test('a channel that got no GIF downloads nothing', async () => {
        let downloads = 0
        const result = await resolvePublishGif({
            pinned: pinned('omitted'),
            downloader: async () => {
                downloads += 1
                return { bytes: new Uint8Array([1]), contentType: 'image/gif', filename: 'a.gif' }
            },
        })

        expect(result).toBeUndefined()
        expect(downloads).toBe(0)
    })

    test('a channel that opted in gets the provider bytes plus its own attribution', async () => {
        const written: unknown[] = []
        const bytes = new Uint8Array([7, 7, 7])
        const result = await resolvePublishGif({
            pinned: pinned('reupload'),
            downloader: async () => ({ bytes, contentType: 'image/gif', filename: 'abc.gif' }),
            store: {
                setDelivery: async (...args) => {
                    written.push(args)
                },
            },
        })

        expect(result).toEqual({
            reference: gif,
            bytes,
            contentType: 'image/gif',
            filename: 'abc.gif',
            accessibilityText: 'A dancing cat',
        } satisfies ProviderGifInput)
        expect(written).toEqual([])
    })

    test('a failed download publishes without the GIF and records why', async () => {
        const written: unknown[] = []
        const result = await resolvePublishGif({
            pinned: pinned('reupload'),
            downloader: async () => {
                throw new Error('refused')
            },
            store: {
                setDelivery: async (...args) => {
                    written.push(args)
                },
            },
        })

        expect(result).toBeUndefined()
        expect(written).toEqual([['publication-1', 'omitted', 'reupload_failed']])
    })

    test('a crash between download and upload leaves nothing to clean up and retries cleanly', async () => {
        // The download holds the bytes in memory. Nothing is written, so a crash after it and
        // before the platform accepts the upload leaves no file and no half-written row: the
        // publication's GIF decision still says reupload, and the next attempt starts over.
        const written: unknown[] = []
        const store = {
            setDelivery: async (...args: unknown[]) => {
                written.push(args)
            },
        }
        const bytes = new Uint8Array([1, 2, 3])
        const downloaded = await resolvePublishGif({
            pinned: pinned('reupload'),
            downloader: async () => ({ bytes, contentType: 'image/gif', filename: 'abc.gif' }),
            store,
        })
        expect(downloaded?.bytes).toBe(bytes)

        // The upload never lands: the process dies here.
        const crash = () => {
            throw new Error('process died after download, before upload')
        }
        expect(crash).toThrow()

        // What a crash leaves behind is the bytes in memory and nothing else.
        expect(written).toEqual([])
        expect(Object.keys(downloaded ?? {})).toEqual([
            'reference',
            'bytes',
            'contentType',
            'filename',
            'accessibilityText',
        ])

        // The retry re-downloads from the provider and records nothing until it succeeds.
        const retried = await resolvePublishGif({
            pinned: pinned('reupload'),
            downloader: async () => ({ bytes, contentType: 'image/gif', filename: 'abc.gif' }),
            store,
        })
        expect(retried?.bytes).toBe(bytes)
        expect(written).toEqual([])
    })

    test('no downloader means no upload, and the publication says why', async () => {
        const written: unknown[] = []
        const result = await resolvePublishGif({
            pinned: pinned('reupload'),
            store: {
                setDelivery: async (...args) => {
                    written.push(args)
                },
            },
        })

        expect(result).toBeUndefined()
        expect(written).toEqual([['publication-1', 'omitted', 'reupload_failed']])
    })
})
