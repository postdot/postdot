import { describe, expect, test } from 'bun:test'

import { prepareSourceDocument, stripSourcePageMarkers } from './source-document'

describe('source-document', () => {
    test('strips PDF page comment markers from rendered text', () => {
        const raw = '<!-- page 1 -->\nWorkshop opens at 10.\n<!-- page 2 -->\nBrake cable: 4 EUR.'
        expect(stripSourcePageMarkers(raw)).toBe('Workshop opens at 10.\nBrake cable: 4 EUR.')
    })

    test('preserves raw passage offsets when page markers precede the cited passage', () => {
        const raw = '<!-- page 1 -->\nIntro line.\n<!-- page 2 -->\nBrake cable costs 4 EUR.\nEnd.'
        const target = 'Brake cable costs 4 EUR.'
        const offset = raw.indexOf(target)
        const prepared = prepareSourceDocument(raw, offset, target.length)
        expect(prepared.slice).toEqual({
            before: 'Intro line.\n',
            passage: target,
            after: '\nEnd.',
        })
    })
})
