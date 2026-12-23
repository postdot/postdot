import { describe, expect, test } from 'bun:test'

import { asksFor, connectionValues, fieldWord, type ConnectionField } from './channel-connect'

const field = (name: string, extra: Partial<ConnectionField> = {}): ConnectionField => ({
    name,
    required: true,
    secret: false,
    kind: 'text',
    ...extra,
})

describe('what somebody types to connect a channel', () => {
    test('waits for everything the network requires, and leaves the rest out', () => {
        const fields = [field('siteUrl'), field('categoryId', { required: false, kind: 'number' })]
        expect(connectionValues(fields, { siteUrl: '  ' })).toBeNull()
        expect(connectionValues(fields, { siteUrl: ' https://a.test ' })).toEqual({
            siteUrl: 'https://a.test',
        })
        expect(connectionValues(fields, { siteUrl: 'https://a.test', categoryId: '12' })).toEqual({
            siteUrl: 'https://a.test',
            categoryId: 12,
        })
        expect(connectionValues(fields, { siteUrl: 'https://a.test', categoryId: 'x' })).toBeNull()
    })

    test('takes several addresses, one per line or separated by commas', () => {
        expect(
            connectionValues([field('relays', { kind: 'list' })], {
                relays: 'wss://one.test, wss://two.test\nwss://three.test',
            })
        ).toEqual({ relays: ['wss://one.test', 'wss://two.test', 'wss://three.test'] })
    })

    test('asks for a required field of a newer server, and not for an unknown optional one', () => {
        expect(fieldWord('telegram', 'botToken')).not.toBeNull()
        expect(asksFor('telegram', field('newThing'))).toBe(true)
        expect(asksFor('tiktok', field('expiresInSeconds', { required: false }))).toBe(false)
    })
})
