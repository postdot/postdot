import { describe, expect, test } from 'bun:test'

import { createGifSettingsService, GifSettingsError } from './settings'

const attributionUrl = 'https://klipy.com'

/** The encrypted store's one method each way, so the service is proven without a database. */
function fakeStore(initial: string | null = null) {
    let stored = initial
    return {
        read: async () => stored,
        write: async (payload: string) => {
            stored = payload
        },
        remove: async () => {
            stored = null
        },
    }
}

async function service(stored: string | null = null) {
    return createGifSettingsService({ store: fakeStore(stored), attributionUrl })
}

describe('GIF picker settings', () => {
    test('ships off, with no key and nothing to search with', async () => {
        const settings = await service()
        expect(settings.view()).toEqual({
            enabled: false,
            hasApiKey: false,
            ready: false,
            attributionUrl,
        })
        expect(settings.apiKey()).toBeUndefined()
    })

    test('refuses to turn on without a key, so no surface offers a search that cannot run', async () => {
        const settings = await service()
        await expect(settings.save({ enabled: true })).rejects.toBeInstanceOf(GifSettingsError)
        expect(settings.view().enabled).toBe(false)
    })

    test('a saved key answers searches only while the picker is on', async () => {
        const settings = await service()
        await settings.save({ enabled: false, apiKey: 'own-key' })
        expect(settings.view()).toMatchObject({ enabled: false, hasApiKey: true, ready: false })
        // The key is stored but withheld from every caller while the picker is off.
        expect(settings.apiKey()).toBeUndefined()

        await settings.save({ enabled: true })
        expect(settings.view()).toMatchObject({ enabled: true, ready: true })
        expect(settings.apiKey()).toBe('own-key')
    })

    test('the view never carries the key itself', async () => {
        const settings = await service()
        await settings.save({ enabled: true, apiKey: 'own-key' })
        expect(JSON.stringify(settings.view())).not.toContain('own-key')
    })

    test('turning the picker off keeps the key, and null removes it', async () => {
        const settings = await service()
        await settings.save({ enabled: true, apiKey: 'own-key' })
        await settings.save({ enabled: false })
        expect(settings.view().hasApiKey).toBe(true)

        await expect(settings.save({ enabled: true, apiKey: null })).rejects.toBeInstanceOf(
            GifSettingsError
        )
        expect(settings.view().hasApiKey).toBe(true)
    })

    test('reads a stored key back after a restart', async () => {
        const stored = JSON.stringify({ enabled: true, apiKey: 'own-key' })
        const settings = await service(stored)
        expect(settings.view()).toMatchObject({ enabled: true, hasApiKey: true, ready: true })
        expect(settings.apiKey()).toBe('own-key')
    })

    test('rejects a stored record that does not match the shape', async () => {
        await expect(service(JSON.stringify({ enabled: 'yes' }))).rejects.toThrow()
    })
})
