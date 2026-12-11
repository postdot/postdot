import { describe, expect, it } from 'bun:test'

import {
    agentIds,
    agentSupportsOAuthSignIn,
    buildAgentPrompt,
    maskApiKey,
    maskedAgentPrompt,
    oauthPasteText,
    quickStartKeyName,
} from './agent-connect-prompts'

const token = 'postdot_pat_1234567890abcd'
const baseUrl = 'https://postdot.example.com'

describe('agent setup prompts', () => {
    it('masks the key to its prefix and last four characters', () => {
        expect(maskApiKey(token)).toBe('postdot_pat_…abcd')
        for (const agent of agentIds) {
            const masked = maskedAgentPrompt({ agent, baseUrl, token, allowPublishing: false })
            expect(masked).not.toContain(token)
            expect(masked).not.toContain('1234567890')
            // ChatGPT signs in with OAuth and its prompt carries no key.
            if (agent !== 'chatgpt') expect(masked).toContain('postdot_pat_…abcd')
        }
    })

    it('embeds the real connection values and the proof call for every agent', () => {
        for (const agent of agentIds) {
            const prompt = buildAgentPrompt({ agent, baseUrl, token, allowPublishing: false })
            expect(prompt).toContain('list my Postdot projects')
            expect(prompt).toContain('cannot publish, schedule, move scheduled work, or delete')
            if (agent === 'chatgpt') {
                expect(prompt).not.toContain(token)
                expect(prompt).toContain('Add custom MCP server')
                expect(prompt).toContain('OAuth')
                expect(prompt).not.toContain('Store the key')
                continue
            }
            expect(prompt).toContain(token)
            expect(prompt).toContain('shared file.\n\nThen make one harmless proof call')
            expect(prompt).toContain('Never repeat it back')
            expect(prompt).toContain('secure configuration or environment')
        }
        expect(
            buildAgentPrompt({ agent: 'claude-code', baseUrl, token, allowPublishing: false })
        ).toContain(`claude mcp add --transport http postdot ${baseUrl}/mcp`)
        expect(
            buildAgentPrompt({ agent: 'n8n', baseUrl, token, allowPublishing: false })
        ).toContain(`Postdot URL: ${baseUrl}`)
        expect(
            buildAgentPrompt({ agent: 'grok', baseUrl, token, allowPublishing: false })
        ).toContain(`"url": "${baseUrl}/mcp"`)
        expect(
            buildAgentPrompt({ agent: 'other', baseUrl, token, allowPublishing: false })
        ).toContain(`"url": "${baseUrl}/mcp"`)
    })

    it('changes the limits wording when publishing is allowed', () => {
        const prompt = buildAgentPrompt({
            agent: 'codex',
            baseUrl,
            token,
            allowPublishing: true,
        })
        expect(prompt).toContain('can also publish and schedule when I ask')
        expect(prompt).not.toContain('cannot publish, schedule, move scheduled work, or delete')
    })

    it('names quick-start keys after their agent', () => {
        expect(quickStartKeyName('claude-code')).toBe('Claude Code (quick start)')
        expect(quickStartKeyName('n8n')).toBe('n8n (quick start)')
    })
})

describe('sign-in path classification', () => {
    it('leads with OAuth for hosted and CLI agents, not Grok or n8n', () => {
        expect(agentSupportsOAuthSignIn('claude')).toBe(true)
        expect(agentSupportsOAuthSignIn('chatgpt')).toBe(true)
        expect(agentSupportsOAuthSignIn('claude-code')).toBe(true)
        expect(agentSupportsOAuthSignIn('codex')).toBe(true)
        expect(agentSupportsOAuthSignIn('other')).toBe(true)
        expect(agentSupportsOAuthSignIn('grok')).toBe(false)
        expect(agentSupportsOAuthSignIn('n8n')).toBe(false)
        expect(oauthPasteText('claude', baseUrl)).toEqual({
            address: `${baseUrl}/mcp`,
            instruction: `${baseUrl}/mcp`,
        })
        expect(oauthPasteText('chatgpt', baseUrl).instruction).toBe(`${baseUrl}/mcp`)
        expect(oauthPasteText('claude-code', baseUrl)).toEqual({
            address: `${baseUrl}/mcp`,
            instruction: `claude mcp add --transport http postdot ${baseUrl}/mcp`,
        })
        expect(oauthPasteText('codex', baseUrl)).toEqual({
            address: `${baseUrl}/mcp`,
            instruction: `codex mcp add postdot --url ${baseUrl}/mcp`,
        })
    })
})
