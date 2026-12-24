import { describe, expect, it } from 'bun:test'

import { everydayOperationIds } from './everyday-tools'
import { mcpToolCatalog } from './tool-catalog'

describe('everyday MCP tools', () => {
    it('names only operations of the catalog', () => {
        const known = new Set(mcpToolCatalog.map(entry => entry.operationId))
        expect([...everydayOperationIds].filter(id => !known.has(id))).toEqual([])
    })
})
