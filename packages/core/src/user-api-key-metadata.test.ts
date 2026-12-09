import { describe, expect, it } from 'bun:test'

import {
    apiKeyClientName,
    metadataForProjectAccess,
    readUserApiKeyMetadata,
} from './user-api-key-metadata'

describe('user API key metadata', () => {
    it('reads origin and agent without rejecting older keys', () => {
        expect(
            readUserApiKeyMetadata({
                postdotApiKeyVersion: 2,
                postdotProjectAccess: 'all',
                postdotKeyOrigin: 'quick-start',
                postdotAgent: 'claude-code',
            })
        ).toEqual({
            postdotApiKeyVersion: 2,
            postdotProjectAccess: 'all',
            postdotKeyOrigin: 'quick-start',
            postdotAgent: 'claude-code',
        })
        expect(
            readUserApiKeyMetadata({ postdotApiKeyVersion: 2, postdotProjectAccess: 'all' })
        ).toEqual({ postdotApiKeyVersion: 2, postdotProjectAccess: 'all' })
        // An unknown origin or an overlong agent drops the field, not the key.
        expect(
            readUserApiKeyMetadata({
                postdotApiKeyVersion: 2,
                postdotProjectAccess: 'selected',
                postdotProjectIds: ['p1'],
                postdotKeyOrigin: 'elsewhere',
                postdotAgent: 'x'.repeat(41),
            })
        ).toEqual({
            postdotApiKeyVersion: 2,
            postdotProjectAccess: 'selected',
            postdotProjectIds: ['p1'],
        })
    })

    it('writes origin fields through metadataForProjectAccess', () => {
        expect(metadataForProjectAccess(null, { origin: 'quick-start', agent: 'codex' })).toEqual({
            postdotApiKeyVersion: 2,
            postdotProjectAccess: 'all',
            postdotKeyOrigin: 'quick-start',
            postdotAgent: 'codex',
        })
        expect(metadataForProjectAccess(['p1'])).toEqual({
            postdotApiKeyVersion: 2,
            postdotProjectAccess: 'selected',
            postdotProjectIds: ['p1'],
        })
    })
})

describe('apiKeyClientName', () => {
    it('names known clients and falls back honestly', () => {
        expect(apiKeyClientName('claude-code/2.0 (linux)')).toBe('Claude Code')
        expect(apiKeyClientName('Codex CLI/0.20')).toBe('Codex')
        expect(apiKeyClientName('@postdot/cli/0.3.0')).toBe('Postdot CLI')
        expect(apiKeyClientName('n8n/1.0 webhook')).toBe('n8n')
        expect(apiKeyClientName('')).toBe('API client')
        expect(apiKeyClientName(undefined)).toBe('API client')
        expect(apiKeyClientName('  ')).toBe('API client')
        expect(apiKeyClientName('custom-agent/1.2')).toBe('custom-agent/1.2')
        // Tabs and newlines collapse, so a crafted agent string stays one line.
        expect(apiKeyClientName('evil\tagent\n1.0  x')).toBe('evil agent 1.0 x')
        expect(apiKeyClientName('claude-code\t/2.0')).toBe('Claude Code')
    })
})
