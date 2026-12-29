import { expect, test } from 'bun:test'

import { remindsOfAiLabel } from './ai-label'

test('reminds of the label while generated media wait for an answer, and never answers itself', () => {
    const generated = [{ generationKind: null }, { generationKind: 'ai' }]
    expect(remindsOfAiLabel('/madeWithAi', undefined, generated)).toBe(true)
    for (const [path, value, media] of [
        ['/madeWithAi', false, generated],
        ['/madeWithAi', true, generated],
        ['/madeWithAi', undefined, [{ generationKind: null }]],
        ['/sensitive', undefined, generated],
    ] as const)
        expect(remindsOfAiLabel(path, value, media)).toBe(false)
})
