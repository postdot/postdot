import { describe, expect, test } from 'bun:test'

import {
    collectAvailableDocsPaths,
    collectReferencedProviderDocsPaths,
    findMissingDocsPaths,
} from './check-studio-docs-links'

describe('check-studio-docs-links', () => {
    test('flags only registered paths the docs site does not serve', () => {
        const available = new Set(['/docs/mcp', '/docs/providers/example'])
        expect(findMissingDocsPaths(available, ['/docs/mcp', '/docs/providers/missing'])).toEqual([
            '/docs/providers/missing',
        ])
        expect(findMissingDocsPaths(available, ['/docs/mcp'])).toEqual([])
    })

    test('every Studio docs link resolves under apps/docs/content/docs', () => {
        expect(collectReferencedProviderDocsPaths().length).toBeGreaterThanOrEqual(7)
        expect(findMissingDocsPaths(collectAvailableDocsPaths())).toEqual([])
    })
})
