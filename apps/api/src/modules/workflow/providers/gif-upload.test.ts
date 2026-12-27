import { describe, expect, test } from 'bun:test'

import type { GifReference } from '@postdot/core'
import type { MastodonPublisher } from '@postdot/mastodon'
import type { XPublisher } from '@postdot/x'

import { uploadMastodonGif } from '../../../providers/mastodon/worker'
import { uploadXGif } from '../../../providers/x/worker'

const gif: GifReference = {
    provider: 'klipy',
    id: 'gif-1',
    url: 'https://klipy.example/media/abc.gif',
    title: 'A dancing cat',
    previewUrl: 'https://klipy.example/media/abc-preview.gif',
}

const providerGif = {
    reference: gif,
    bytes: new Uint8Array([0x47, 0x49, 0x46]),
    contentType: 'image/gif',
    filename: 'abc.gif',
    accessibilityText: 'A dancing cat',
}

function recordingStore() {
    const calls: string[] = []
    return {
        calls,
        report: async (reason: 'reupload_failed' | 'attachment_conflict') => {
            calls.push(reason)
        },
    }
}

describe('X takes the GIF through its own media pipeline', () => {
    test('uploads with the animated category and keeps the media id for the tweet', async () => {
        const inputs: unknown[] = []
        const publisher = {
            uploadMedia: async (_token: string, input: unknown) => {
                inputs.push(input)
                return { type: 'uploaded', remoteMediaId: 'media-9', expiresAfterSecs: null }
            },
        } as unknown as XPublisher
        const store = recordingStore()

        const ids = await uploadXGif({
            gif: providerGif,
            reportGifOmission: store.report,
            accessToken: 'token',
            publisher,
        })

        expect(ids).toEqual(['media-9'])
        expect(store.calls).toEqual([])
        expect(inputs).toHaveLength(1)
        expect(inputs[0]).toMatchObject({
            contentType: 'image/gif',
            mediaCategory: 'tweet_gif',
            filename: 'abc.gif',
            size: 3,
            accessibilityText: 'A dancing cat',
        })
    })

    test('a refused upload publishes without the GIF and records why', async () => {
        const publisher = {
            uploadMedia: async () => ({ type: 'permanent_failure', code: 'invalid_request' }),
        } as unknown as XPublisher
        const store = recordingStore()

        const ids = await uploadXGif({
            gif: providerGif,
            reportGifOmission: store.report,
            accessToken: 'token',
            publisher,
        })

        expect(ids).toEqual([])
        expect(store.calls).toEqual(['reupload_failed'])
    })

    test('a thrown upload is not a reason to lose the post', async () => {
        const publisher = {
            uploadMedia: async () => {
                throw new Error('socket closed')
            },
        } as unknown as XPublisher
        const store = recordingStore()

        const ids = await uploadXGif({
            gif: providerGif,
            reportGifOmission: store.report,
            accessToken: 'token',
            publisher,
        })

        expect(ids).toEqual([])
        expect(store.calls).toEqual(['reupload_failed'])
    })

    test('a file past the X limit is reported instead of uploaded', async () => {
        let uploads = 0
        const publisher = {
            uploadMedia: async () => {
                uploads += 1
                return { type: 'uploaded', remoteMediaId: 'media-9', expiresAfterSecs: null }
            },
        } as unknown as XPublisher
        const store = recordingStore()

        const ids = await uploadXGif({
            gif: { ...providerGif, bytes: new Uint8Array(5 * 1024 * 1024 + 1) },
            reportGifOmission: store.report,
            accessToken: 'token',
            publisher,
        })

        expect(ids).toEqual([])
        expect(uploads).toBe(0)
        expect(store.calls).toEqual(['reupload_failed'])
    })

    test('a post with photos goes out without the GIF, which X takes only alone', async () => {
        let uploads = 0
        const publisher = {
            uploadMedia: async () => {
                uploads += 1
                return { type: 'uploaded', remoteMediaId: 'media-9', expiresAfterSecs: null }
            },
        } as unknown as XPublisher
        const store = recordingStore()

        const ids = await uploadXGif({
            gif: providerGif,
            reportGifOmission: store.report,
            accessToken: 'token',
            publisher,
            hasImages: true,
        })

        expect(ids).toEqual([])
        expect(uploads).toBe(0)
        expect(store.calls).toEqual(['attachment_conflict'])
    })

    test('a channel without the opt-in never reaches the uploader', async () => {
        let uploads = 0
        const publisher = {
            uploadMedia: async () => {
                uploads += 1
                return { type: 'uploaded', remoteMediaId: 'media-9', expiresAfterSecs: null }
            },
        } as unknown as XPublisher

        const ids = await uploadXGif({ accessToken: 'token', publisher })

        expect(ids).toEqual([])
        expect(uploads).toBe(0)
    })
})

describe('Mastodon takes the GIF through the instance media pipeline', () => {
    test('uploads the file and keeps the media id for the status', async () => {
        const publisher = {
            uploadMedia: async () => ({ type: 'uploaded', remoteMediaId: 'media-3' }),
        } as unknown as MastodonPublisher
        const store = recordingStore()

        const ids = await uploadMastodonGif({
            gif: providerGif,
            reportGifOmission: store.report,
            accessToken: 'token',
            publisher,
        })

        expect(ids).toEqual(['media-3'])
        expect(store.calls).toEqual([])
    })

    test('an instance that refuses the file still gets the status', async () => {
        const publisher = {
            uploadMedia: async () => ({ type: 'permanent_failure', code: 'invalid_request' }),
        } as unknown as MastodonPublisher
        const store = recordingStore()

        const ids = await uploadMastodonGif({
            gif: providerGif,
            reportGifOmission: store.report,
            accessToken: 'token',
            publisher,
        })

        expect(ids).toEqual([])
        expect(store.calls).toEqual(['reupload_failed'])
    })
})
