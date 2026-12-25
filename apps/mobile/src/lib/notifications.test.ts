import { describe, expect, it } from 'bun:test'

import {
    channelInput,
    channelKinds,
    channelPlace,
    isEnabled,
    missingFields,
    readyChannels,
    withPreference,
    type PersonalChannel,
} from './notifications'

const channel = (name: string, configured: boolean): PersonalChannel => ({
    channel: name,
    configured,
    configuration: {},
    secretSet: false,
    lastDeliveryState: null,
})

describe('the channels an event can reach', () => {
    it('leaves out what is not set up, and email while the server cannot send any', () => {
        const channels = [channel('email', true), channel('ntfy', false), channel('mobile', true)]
        const email = { address: 'a@b.c', verified: true }
        const ready = (available: boolean) =>
            readyChannels({ channels, email: { ...email, available } }).map(one => one.channel)
        expect(ready(true)).toEqual(['email', 'mobile'])
        expect(ready(false)).toEqual(['mobile'])
    })

    it('turns one event on for one channel and leaves the others', () => {
        const before = [{ eventKind: 'manual_due', channel: 'email', enabled: true }] as const
        const after = withPreference(before, 'manual_due', 'mobile', true)
        expect(isEnabled(after, 'manual_due', 'mobile')).toBe(true)
        expect(isEnabled(after, 'manual_due', 'email')).toBe(true)
        expect(isEnabled(after, 'weekly_digest', 'mobile')).toBe(false)
    })
})

describe('setting up a channel', () => {
    const telegram = channelKinds.telegram!

    it('asks for what is missing, but not for a token already kept', () => {
        expect(Object.keys(missingFields(telegram, { chatId: ' ' }, false))).toEqual([
            'secret',
            'chatId',
        ])
        expect(missingFields(telegram, { chatId: '42' }, true)).toEqual({})
    })

    it('never puts the token among the values that can be read back', () => {
        expect(channelInput(telegram, { secret: 'token', chatId: '42' })).toEqual({
            configuration: { chatId: '42' },
            secret: 'token',
        })
        expect(channelInput(telegram, { secret: '', chatId: '42' })).toEqual({
            configuration: { chatId: '42' },
        })
    })

    it('names the topic with the server it is on', () => {
        expect(channelPlace('ntfy', { serverUrl: 'https://ntfy.sh/', topic: 'posts' })).toBe(
            'ntfy.sh / posts'
        )
    })
})
