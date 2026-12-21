import { describe, expect, test } from 'bun:test'

import { createGifSettingsService, GifSettingsError } from './settings'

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
    return createGifSettingsService({ store: fakeStore(stored) })
}

describe('GIF picker settings', () => {
    test('ships off, on Klipy, with no key and nothing to search with', async () => {
        const settings = await service()
        expect(settings.view()).toEqual({
            enabled: false,
            provider: 'klipy',
            hasApiKey: false,
            ready: false,
            attributionUrl: 'https://klipy.com',
        })
        expect(settings.provider()).toBe('klipy')
        expect(settings.apiKey()).toBeUndefined()
    })

    test('refuses to turn on without a key, so no surface offers a search that cannot run', async () => {
        const settings = await service()
        await expect(settings.save({ enabled: true })).rejects.toBeInstanceOf(GifSettingsError)
        expect(settings.view().enabled).toBe(false)
    })

    test('names the provider the missing key belongs to', async () => {
        const settings = await service()
        const error = await settings
            .save({ enabled: true, provider: 'giphy' })
            .catch(cause => cause)
        expect(error).toBeInstanceOf(GifSettingsError)
        expect(String(error.message)).toContain('GIPHY')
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

    test('choosing GIPHY moves the key link with the provider', async () => {
        const settings = await service()
        await settings.save({ enabled: true, provider: 'giphy', apiKey: 'giphy-key' })
        expect(settings.view()).toMatchObject({
            enabled: true,
            provider: 'giphy',
            hasApiKey: true,
            ready: true,
            attributionUrl: 'https://giphy.com',
        })
        expect(settings.provider()).toBe('giphy')
        expect(settings.apiKey()).toBe('giphy-key')
    })

    test('a save that names no provider keeps the stored one', async () => {
        const settings = await service()
        await settings.save({ enabled: true, provider: 'giphy', apiKey: 'giphy-key' })
        // A surface that only rewrites the key, or only flips the switch, cannot reset the
        // provider the key belongs to.
        await settings.save({ enabled: false })
        await settings.save({ enabled: true, apiKey: 'giphy-key-2' })
        expect(settings.view().provider).toBe('giphy')
        expect(settings.apiKey()).toBe('giphy-key-2')
    })

    test('the view never carries the key itself', async () => {
        const settings = await service()
        await settings.save({ enabled: true, provider: 'giphy', apiKey: 'own-key' })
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
        const stored = JSON.stringify({ enabled: true, provider: 'giphy', apiKey: 'own-key' })
        const settings = await service(stored)
        expect(settings.view()).toMatchObject({
            enabled: true,
            provider: 'giphy',
            hasApiKey: true,
            ready: true,
        })
        expect(settings.apiKey()).toBe('own-key')
    })

    test('a record stored before GIPHY existed reads as Klipy', async () => {
        const stored = JSON.stringify({ enabled: true, apiKey: 'own-key' })
        const settings = await service(stored)
        expect(settings.view()).toMatchObject({
            enabled: true,
            provider: 'klipy',
            ready: true,
            attributionUrl: 'https://klipy.com',
        })
    })

    test('rejects a stored record that does not match the shape', async () => {
        await expect(service(JSON.stringify({ enabled: 'yes' }))).rejects.toThrow()
        await expect(
            service(JSON.stringify({ enabled: true, provider: 'tenor' }))
        ).rejects.toThrow()
    })
})
