import { describe, expect, it } from 'bun:test'

import { metricLabel, parseAssistantBlocks, publicationBlockSort } from './assistant-blocks'

const choices = {
    kind: 'choices' as const,
    question: 'Publish now or schedule?',
    options: ['Publish now', 'Schedule it'],
}

const preview = {
    kind: 'post-preview' as const,
    projectId: 'project-a',
    publicationId: 'pub-1',
    postId: 'post-1',
}

describe('parseAssistantBlocks', () => {
    it('keeps validated blocks of the known kinds', () => {
        expect(parseAssistantBlocks([choices, preview])).toEqual([choices, preview])
    })

    it('drops unknown kinds and malformed entries, keeping the rest', () => {
        expect(
            parseAssistantBlocks([{ kind: 'channel-list', projectId: 'project-a' }, null, choices])
        ).toEqual([choices])
        expect(parseAssistantBlocks([{ kind: 'choices', question: 'Q?' }])).toEqual([])
    })

    it('non-array payloads have no blocks', () => {
        expect(parseAssistantBlocks(undefined)).toEqual([])
        expect(parseAssistantBlocks({ kind: 'choices' })).toEqual([])
        expect(parseAssistantBlocks('choices')).toEqual([])
    })
})

describe('publicationBlockSort', () => {
    it('mirrors the Studio fetch order per state', () => {
        expect(publicationBlockSort('draft')).toBe('updated_desc')
        expect(publicationBlockSort('published')).toBe('scheduled_desc')
        expect(publicationBlockSort('scheduled')).toBe('queue')
        expect(publicationBlockSort(undefined)).toBe('queue')
    })
})

describe('metricLabel', () => {
    it('spaces camelCase metric keys into words', () => {
        expect(metricLabel('likeCount')).toBe('Like count')
        expect(metricLabel('replies')).toBe('Replies')
        expect(metricLabel('impressionCount')).toBe('Impression count')
    })
})
