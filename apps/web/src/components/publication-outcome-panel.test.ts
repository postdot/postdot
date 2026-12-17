import { expect, test } from 'bun:test'

import * as m from '@/paraglide/messages.js'

import { publicationOutcomeSubmission } from './publication-outcome-panel'

// GH #471: the ambiguous-outcome panel recorded any string as the published link, so
// "not-a-url" was stored and later drawn as a link that opens nothing. These are the
// answers the panel's two buttons take from what a person typed.

const answer = {
    externalCid: '',
    externalId: 'platform-42',
    externalUrl: 'https://example.test/published',
    resolution: 'published',
} as const

test('a link that is not a web address is refused beside its own field', () => {
    expect(publicationOutcomeSubmission({ ...answer, externalUrl: 'not-a-url' })).toEqual({
        field: 'externalUrl',
        kind: 'refuse',
        sentence: m.publication_outcome_external_url_invalid(),
    })
})

test('a missing identifier is refused beside its own field', () => {
    expect(publicationOutcomeSubmission({ ...answer, externalId: '   ' })).toEqual({
        field: 'externalId',
        kind: 'refuse',
        sentence: m.publication_outcome_external_id_required(),
    })
})

test('a published answer records the identifier and the link normalised', () => {
    expect(
        publicationOutcomeSubmission({ ...answer, externalUrl: ' https://example.test/p ' })
    ).toEqual({
        input: {
            externalId: 'platform-42',
            externalUrl: 'https://example.test/p',
            resolution: 'published',
        },
    })
})

test('an empty link records the publication without one', () => {
    expect(publicationOutcomeSubmission({ ...answer, externalUrl: '   ' })).toEqual({
        input: { externalId: 'platform-42', resolution: 'published' },
    })
})

test('recording a failure keeps the checked sentence and ignores the link', () => {
    expect(
        publicationOutcomeSubmission({
            ...answer,
            externalUrl: 'not-a-url',
            resolution: 'failed',
        })
    ).toEqual({
        input: {
            errorMessage: m.publication_outcome_marked_failed(),
            resolution: 'failed',
        },
    })
})

test('a thread message sends its position and the identifier of the message replied to', () => {
    expect(
        publicationOutcomeSubmission({
            ...answer,
            externalCid: ' cid-7 ',
            threadMessage: { position: 3 },
        })
    ).toEqual({
        input: {
            externalCid: 'cid-7',
            externalId: 'platform-42',
            externalUrl: 'https://example.test/published',
            resolution: 'published',
            threadMessagePosition: 3,
        },
    })
})
