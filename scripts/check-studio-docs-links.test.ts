import { describe, expect, test } from 'bun:test'

import { collectAvailableDocsPaths, findMissingDocsPaths } from './check-studio-docs-links'

describe('check-studio-docs-links', () => {
    test('flags only registered paths the docs site does not serve', () => {
        const available = new Set(['/docs/mcp', '/docs/providers/bluesky'])
        expect(findMissingDocsPaths(available, ['/docs/mcp', '/docs/providers/micropub'])).toEqual([
            '/docs/providers/micropub',
        ])
        expect(findMissingDocsPaths(available, ['/docs/mcp'])).toEqual([])
    })

    test('every path registered in Studio resolves under apps/docs/content/docs', () => {
        expect(findMissingDocsPaths(collectAvailableDocsPaths())).toEqual([])
    })
})
