import { describe, expect, it } from 'bun:test'

import { NOSTR_MAX_NOTE_LENGTH } from './contract'
import {
    nostrChannelProfile,
    nostrChannelProfileValidationAdapter,
    readNostrTextContent,
} from './profile'

describe('Nostr channel profile', () => {
    it('describes a plain text note with no media', () => {
        expect(nostrChannelProfile.id).toBe('nostr')
        expect(nostrChannelProfile.execution).toEqual({
            kind: 'built_in',
            contractId: 'nostr',
            revision: 'note-v1',
        })
        expect(nostrChannelProfile.capabilities.textFields[0]).toEqual({
            bindingId: 'text',
            acceptedSourceFormats: ['plain_text'],
            maxLength: NOSTR_MAX_NOTE_LENGTH,
        })
        expect(nostrChannelProfile.capabilities.mediaFields).toEqual([])
        const contentSchema = nostrChannelProfile.contentSchema as {
            readonly properties: Record<string, { readonly maxItems?: number }>
        }
        expect(contentSchema.properties.media?.maxItems).toBe(0)
    })

    it('reports blank text and any attached media against the execution revision', () => {
        const issues = nostrChannelProfileValidationAdapter.validate(nostrChannelProfile, {
            text: '   ',
            media: [{ assetId: 'asset-1' }],
        })

        expect(issues.map(issue => issue.code)).toEqual([
            'nostr.text_blank',
            'nostr.media_unsupported',
        ])
        expect(issues.every(issue => issue.severity === 'error')).toBe(true)
    })

    it('ignores content for another revision or contract', () => {
        const other = {
            ...nostrChannelProfile,
            execution: { kind: 'built_in' as const, contractId: 'nostr', revision: 'note-v0' },
        }
        expect(
            nostrChannelProfileValidationAdapter.validate(other, { text: ' ', media: [] })
        ).toEqual([])
        expect(
            nostrChannelProfileValidationAdapter.validate(
                {
                    ...nostrChannelProfile,
                    execution: { kind: 'built_in', contractId: 'other', revision: 'note-v1' },
                },
                { text: ' ', media: [] }
            )
        ).toEqual([])
    })

    it('accepts a note with text and no media', () => {
        expect(
            nostrChannelProfileValidationAdapter.validate(nostrChannelProfile, {
                text: 'A calm note',
                media: [],
            })
        ).toEqual([])
    })

    it('reads note text and ignores a blank or missing value', () => {
        expect(readNostrTextContent({ text: 'hello' })).toBe('hello')
        expect(readNostrTextContent({ text: '   ' })).toBeNull()
        expect(readNostrTextContent({})).toBeNull()
        expect(readNostrTextContent({ text: 42 })).toBeNull()
    })
})
