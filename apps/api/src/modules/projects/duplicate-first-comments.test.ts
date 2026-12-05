import { expect, test } from 'bun:test'

import { copyFirstComments } from './duplicate-first-comments'

function comment(state: string, text = 'Thread below') {
    return {
        firstComment: { id: 'c', text, delaySeconds: 60, state },
    }
}

test('copies prepared first comments onto the duplicates and skips cancelled ones', async () => {
    const saved: unknown[] = []
    const sources: Record<string, unknown> = {
        a: comment('waiting'),
        b: comment('cancelled'),
        c: { firstComment: null },
        d: comment('sent', 'Already out'),
    }
    const firstComments = {
        get: async (_project: string, publicationId: string) => sources[publicationId] as never,
        save: async (input: unknown) => {
            saved.push(input)
            return { kind: 'saved' } as never
        },
    }
    const copied = await copyFirstComments(firstComments, {
        projectId: 'p',
        subjectId: 'u',
        pairs: ['a', 'b', 'c', 'd'].map(id => ({
            sourcePublicationId: id,
            publicationId: `${id}2`,
        })),
    })
    expect(copied).toBe(2)
    expect(saved).toEqual([
        {
            projectId: 'p',
            publicationId: 'a2',
            subjectId: 'u',
            text: 'Thread below',
            delaySeconds: 60,
            expectedRevision: 0,
        },
        {
            projectId: 'p',
            publicationId: 'd2',
            subjectId: 'u',
            text: 'Already out',
            delaySeconds: 60,
            expectedRevision: 0,
        },
    ])
})

test('does nothing without a first comment service', async () => {
    expect(
        await copyFirstComments(undefined, {
            projectId: 'p',
            subjectId: 'u',
            pairs: [{ sourcePublicationId: 'a', publicationId: 'b' }],
        })
    ).toBe(0)
})
