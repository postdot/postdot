import { describe, expect, test } from 'bun:test'

import type { ChannelProfileDefinition } from './channel-profile'
import {
    composerAssistActionSchema,
    composerAssistActions,
    composerAssistAltText,
    composerAssistAltTextMaxLength,
    composerAssistAltTextProposalSchema,
    composerAssistAltTextRequestSchema,
    composerAssistApplyProposal,
    composerAssistChannelLimit,
    composerAssistCustomInstructionMaxLength,
    composerAssistProposalSchema,
    composerAssistRequestSchema,
    composerAssistTargetText,
    composerAssistWarnings,
} from './composer-assist'

function profileWithLimits(options: {
    readonly schemaBodyLimit?: number
    readonly capabilityBodyLimit?: number | null
    readonly weighted?: boolean
}): ChannelProfileDefinition {
    return {
        id: 'profile-1',
        version: 1,
        profileHash: 'hash',
        schemaHash: 'hash',
        origin: 'custom',
        contentSchema: {
            type: 'object',
            properties: {
                body: {
                    type: 'string',
                    ...(options.schemaBodyLimit === undefined
                        ? {}
                        : { maxLength: options.schemaBodyLimit }),
                },
                title: { type: 'string', maxLength: 100 },
            },
        },
        fieldBindings: [
            { id: 'title', semantic: 'headline', path: '/title' },
            { id: 'body', semantic: 'primary_text', path: '/body' },
        ],
        capabilities: {
            revision: 'r1',
            textFields: [
                {
                    bindingId: 'body',
                    acceptedSourceFormats: ['plain_text'],
                    maxLength: options.capabilityBodyLimit ?? null,
                    ...(options.weighted === true ? { maxWeightedLength: 280 } : {}),
                },
                { bindingId: 'title', acceptedSourceFormats: ['plain_text'], maxLength: null },
            ],
            mediaFields: [],
            relations: [],
        },
        execution: { kind: 'manual' },
    }
}

describe('composer assist warnings', () => {
    test('a proposal within every channel limit and with the same links and mentions carries no warning', () => {
        const original = 'Release today https://example.com/a ping @ada'
        const proposed = 'Release today https://example.com/a ping @ada now'
        expect(
            composerAssistWarnings(original, proposed, [
                { channelName: 'Newsletter', maxLength: 500 },
            ])
        ).toEqual([])
    })

    test('a proposal over a channel limit warns with the channel name', () => {
        const warnings = composerAssistWarnings('short', 'a much longer proposed text', [
            { channelName: 'X', maxLength: 10 },
            { channelName: 'Blog', maxLength: 1000 },
        ])
        expect(warnings).toEqual([{ code: 'over-limit', channelName: 'X' }])
    })

    test('a proposal that drops a link warns', () => {
        const warnings = composerAssistWarnings(
            'see https://example.com/a for details',
            'see the page for details'
        )
        expect(warnings.map(warning => warning.code)).toContain('links-changed')
    })

    test('a replaced link warns with the old and the new link', () => {
        const warnings = composerAssistWarnings(
            'see https://example.com/a for details',
            'see https://example.org/b for details'
        )
        expect(warnings).toEqual([
            { code: 'links-changed', from: 'https://example.com/a', to: 'https://example.org/b' },
        ])
    })

    test('a dropped link warns with the removed link only', () => {
        const warnings = composerAssistWarnings(
            'see https://example.com/a for details',
            'see the page for details'
        )
        expect(warnings).toEqual([{ code: 'links-changed', from: 'https://example.com/a' }])
    })

    test('a proposal that adds a mention warns', () => {
        const warnings = composerAssistWarnings('hello team', 'hello @ada team')
        expect(warnings.map(warning => warning.code)).toContain('mentions-changed')
    })

    test('the same links in a different order do not warn', () => {
        const warnings = composerAssistWarnings(
            'https://a.example https://b.example',
            'https://b.example then https://a.example'
        )
        expect(warnings.map(warning => warning.code)).not.toContain('links-changed')
    })
})

describe('composer assist target text', () => {
    test('a valid selection targets the selected range', () => {
        expect(composerAssistTargetText('hello world', { start: 6, end: 11 })).toEqual({
            originalText: 'world',
            start: 6,
            end: 11,
        })
    })

    test('an absent or invalid selection targets the whole text', () => {
        expect(composerAssistTargetText('hello', undefined)).toEqual({
            originalText: 'hello',
            start: 0,
            end: 5,
        })
        expect(composerAssistTargetText('hello', { start: 2, end: 99 })).toEqual({
            originalText: 'hello',
            start: 0,
            end: 5,
        })
        expect(composerAssistTargetText('hello', { start: 3, end: 3 })).toEqual({
            originalText: 'hello',
            start: 0,
            end: 5,
        })
    })
})

describe('composer assist channel limit', () => {
    test('the least of the schema and capability limits for the body wins', () => {
        expect(
            composerAssistChannelLimit(
                profileWithLimits({ schemaBodyLimit: 500, capabilityBodyLimit: 280 }),
                'body'
            )
        ).toBe(280)
        expect(
            composerAssistChannelLimit(
                profileWithLimits({ schemaBodyLimit: 280, capabilityBodyLimit: 500 }),
                'body'
            )
        ).toBe(280)
    })

    test('a missing side falls back to the declared one, and neither means no limit', () => {
        expect(
            composerAssistChannelLimit(profileWithLimits({ schemaBodyLimit: 500 }), 'body')
        ).toBe(500)
        expect(
            composerAssistChannelLimit(profileWithLimits({ capabilityBodyLimit: 300 }), 'body')
        ).toBe(300)
        expect(composerAssistChannelLimit(profileWithLimits({}), 'body')).toBeUndefined()
    })

    test('a weighted-length field carries no plain limit', () => {
        expect(
            composerAssistChannelLimit(
                profileWithLimits({
                    schemaBodyLimit: 500,
                    capabilityBodyLimit: 500,
                    weighted: true,
                }),
                'body'
            )
        ).toBeUndefined()
    })

    test('the title field reads the headline binding', () => {
        expect(composerAssistChannelLimit(profileWithLimits({}), 'title')).toBe(100)
    })
})

describe('composer assist custom and alt-text schemas', () => {
    test('custom is an action and its instruction is bounded in the request schema', () => {
        const actions = composerAssistActionSchema as unknown as {
            anyOf?: readonly { const?: unknown }[]
        }
        expect(actions.anyOf?.map(variant => variant.const)).toContain('custom')
        expect(composerAssistActions).toContain('custom')
        const properties = composerAssistRequestSchema.properties as Record<
            string,
            { minLength?: number; maxLength?: number }
        >
        expect(properties.instruction?.minLength).toBe(1)
        expect(properties.instruction?.maxLength).toBe(composerAssistCustomInstructionMaxLength)
    })

    test('a single proposal may echo the custom instruction within its bound', () => {
        const variants = composerAssistProposalSchema.anyOf as readonly {
            properties?: Record<string, { minLength?: number; maxLength?: number }>
        }[]
        const single = variants.find(variant => 'instruction' in (variant.properties ?? {}))
        expect(single?.properties?.instruction?.minLength).toBe(1)
        expect(single?.properties?.instruction?.maxLength).toBe(
            composerAssistCustomInstructionMaxLength
        )
    })

    test('the alt-text schemas bound every field', () => {
        const request = composerAssistAltTextRequestSchema.properties as Record<
            string,
            { minLength?: number; maxLength?: number }
        >
        expect(request.assetId?.minLength).toBe(1)
        expect(request.assetId?.maxLength).toBe(100)
        expect(request.filename?.maxLength).toBe(500)
        expect(request.mimeType?.maxLength).toBe(100)
        expect(request.accessibilityText?.maxLength).toBe(composerAssistAltTextMaxLength)
        expect(request.postText?.maxLength).toBe(20000)
        const proposal = composerAssistAltTextProposalSchema.properties as Record<
            string,
            { minLength?: number; maxLength?: number }
        >
        expect(proposal.assetId?.minLength).toBe(1)
        expect(proposal.proposedText?.minLength).toBe(1)
        expect(proposal.proposedText?.maxLength).toBe(composerAssistAltTextMaxLength)
    })

    test('alt text is trimmed, unquoted, flattened and cut at the limit', () => {
        expect(composerAssistAltText('  "A  red\nkite" ')).toBe('A red kite')
        expect(composerAssistAltText("  'A blue boat'  ")).toBe('A blue boat')
        expect(composerAssistAltText('   ')).toBe('')
        const long = `${'word '.repeat(300)}tail`
        const bounded = composerAssistAltText(long)
        expect(bounded.length).toBeLessThanOrEqual(composerAssistAltTextMaxLength)
        expect(bounded.endsWith('word')).toBe(true)
        const singleLongWord = composerAssistAltText('x'.repeat(1500))
        expect(singleLongWord).toBe('x'.repeat(composerAssistAltTextMaxLength))
    })
})

describe('composer assist apply', () => {
    test('splices the proposal into the targeted range and leaves the rest untouched', () => {
        expect(
            composerAssistApplyProposal('hello world again', { start: 6, end: 11 }, 'there')
        ).toBe('hello there again')
    })

    test('replacing the whole text returns the proposal', () => {
        expect(composerAssistApplyProposal('old', { start: 0, end: 3 }, 'new')).toBe('new')
    })
})
