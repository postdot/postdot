import { describe, expect, test } from 'bun:test'

import {
    isSlackApiBaseUrl,
    isSlackBotToken,
    isSlackChannelId,
    isSlackTeamUrl,
    normalizeSlackApiBaseUrl,
    normalizeSlackBotToken,
    normalizeSlackChannelId,
    normalizeSlackTeamUrl,
} from './index'

describe('Slack bot token', () => {
    test('trims outer whitespace and accepts xoxb tokens', () => {
        expect(normalizeSlackBotToken('  xoxb-123-abc  ')).toBe('xoxb-123-abc')
        expect(isSlackBotToken('xoxb-123-abc')).toBe(true)
    })

    test('rejects missing prefix, empty, whitespace and control characters', () => {
        for (const value of [
            '',
            '   ',
            'xoxp-123-abc',
            '123-abc',
            'xoxb-',
            'xoxb-has space',
            'xoxb-has\ttab',
            'xoxb-has\nnewline',
            'xoxb-a\u0001b',
        ]) {
            expect(isSlackBotToken(value)).toBe(false)
            expect(() => normalizeSlackBotToken(value)).toThrow(TypeError)
        }
    })
})

describe('Slack channel ID', () => {
    test('accepts C, G and D channel IDs and trims outer whitespace', () => {
        expect(normalizeSlackChannelId('  C0123456789  ')).toBe('C0123456789')
        expect(isSlackChannelId('G0123456789')).toBe(true)
        expect(isSlackChannelId('D0123456789')).toBe(true)
    })

    test('rejects malformed channel IDs', () => {
        for (const value of [
            '',
            '   ',
            'C123',
            'c0123456789',
            'X0123456789',
            'C0123 456789',
            '#general',
        ]) {
            expect(isSlackChannelId(value)).toBe(false)
            expect(() => normalizeSlackChannelId(value)).toThrow(TypeError)
        }
    })
})

describe('Slack API base URL', () => {
    test('accepts HTTPS and loopback HTTP and strips trailing slashes', () => {
        expect(normalizeSlackApiBaseUrl('https://slack.com/api')).toBe('https://slack.com/api')
        expect(normalizeSlackApiBaseUrl('https://slack.com/api/')).toBe('https://slack.com/api')
        expect(normalizeSlackApiBaseUrl('http://localhost:3000')).toBe('http://localhost:3000')
        expect(normalizeSlackApiBaseUrl('http://127.0.0.1:8080/api/')).toBe(
            'http://127.0.0.1:8080/api'
        )
        expect(normalizeSlackApiBaseUrl('http://[::1]:8080/')).toBe('http://[::1]:8080')
        expect(isSlackApiBaseUrl('https://slack.com/api')).toBe(true)
    })

    test('rejects insecure, credentialed, query and fragment addresses', () => {
        for (const value of [
            'http://slack.com/api',
            'https://user:secret@slack.com/api',
            'https://slack.com/api?x=1',
            'https://slack.com/api#top',
            'ftp://slack.com/api',
            ' https://slack.com/api',
            'slack.com/api',
            '',
        ]) {
            expect(isSlackApiBaseUrl(value)).toBe(false)
            expect(() => normalizeSlackApiBaseUrl(value)).toThrow(TypeError)
        }
    })
})

describe('Slack team URL', () => {
    test('normalizes HTTPS origins', () => {
        expect(normalizeSlackTeamUrl('https://MyTeam.slack.com/')).toBe('https://myteam.slack.com')
        expect(isSlackTeamUrl('https://myteam.slack.com')).toBe(true)
    })

    test('rejects insecure, credentialed and non-root addresses', () => {
        for (const value of [
            'http://myteam.slack.com',
            'https://user:secret@myteam.slack.com',
            'https://myteam.slack.com/archives',
            'https://myteam.slack.com/?draft=1',
            '',
        ]) {
            expect(isSlackTeamUrl(value)).toBe(false)
            expect(() => normalizeSlackTeamUrl(value)).toThrow(TypeError)
        }
    })
})
