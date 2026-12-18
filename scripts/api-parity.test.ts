import { describe, expect, test } from 'bun:test'

import { mcpExcludedOperationIds } from '../apps/api/src/modules/mcp/operation-exclusions'
import { mcpToolCatalog } from '../apps/api/src/modules/mcp/tool-catalog'
import { exportOpenAPISchema } from '../apps/api/src/openapi-export'
import {
    providerAnalyticsDetailTools,
    providerAnalyticsReadTools,
    providerConnectionTools,
} from '../apps/api/src/providers/operation-registry'
import {
    cliCoveredOperationIds,
    cliExcludedOperationIds,
} from '../packages/cli/src/operation-parity'

/**
 * Every API operation has to be reachable from MCP and from the CLI, or say why not.
 *
 * A failure here names the operations that made no decision yet. To fix it, add the
 * operation to `mcpToolCatalog` or to `mcpExcludedOperationIds` with a reason, and add a
 * CLI command or an entry in `cliExcludedOperationIds`.
 */
const document = await exportOpenAPISchema()
const apiOperationIds = new Set<string>()
for (const item of Object.values(document.paths)) {
    for (const operation of Object.values(item ?? {})) {
        if (
            typeof operation === 'object' &&
            operation !== null &&
            'operationId' in operation &&
            typeof operation.operationId === 'string'
        )
            apiOperationIds.add(operation.operationId)
    }
}

const providerToolOperationIds = [
    ...providerConnectionTools,
    ...providerAnalyticsReadTools,
    ...providerAnalyticsDetailTools,
].map(tool => tool.operationId)

const mcpOperationIds = new Set([
    ...mcpToolCatalog.map(entry => entry.operationId),
    ...providerToolOperationIds,
])
const cliOperationIds = new Set(cliCoveredOperationIds)

function uncovered(covered: ReadonlySet<string>, excluded: Readonly<Record<string, string>>) {
    return [...apiOperationIds].filter(
        operationId => !covered.has(operationId) && !Object.hasOwn(excluded, operationId)
    )
}

describe('API surface parity', () => {
    test('every API operation is in the MCP tool surface or excluded with a reason', () => {
        expect(uncovered(mcpOperationIds, mcpExcludedOperationIds)).toEqual([])
    })

    test('every API operation is served by a CLI command or excluded with a reason', () => {
        expect(uncovered(cliOperationIds, cliExcludedOperationIds)).toEqual([])
    })

    test('no MCP or CLI entry names an operation the API does not have', () => {
        for (const operationId of mcpOperationIds)
            expect({ operationId, known: apiOperationIds.has(operationId) }).toEqual({
                operationId,
                known: true,
            })
        for (const operationId of cliOperationIds)
            expect({ operationId, known: apiOperationIds.has(operationId) }).toEqual({
                operationId,
                known: true,
            })
        expect(Object.keys(mcpExcludedOperationIds).filter(id => !apiOperationIds.has(id))).toEqual(
            []
        )
        expect(Object.keys(cliExcludedOperationIds).filter(id => !apiOperationIds.has(id))).toEqual(
            []
        )
    })

    test('a covered operation is never also excluded, and every exclusion carries its reason', () => {
        expect(Object.keys(mcpExcludedOperationIds).filter(id => mcpOperationIds.has(id))).toEqual(
            []
        )
        expect(Object.keys(cliExcludedOperationIds).filter(id => cliOperationIds.has(id))).toEqual(
            []
        )
        for (const [operationId, reason] of Object.entries(mcpExcludedOperationIds))
            expect({ operationId, hasReason: reason.trim().length > 0 }).toEqual({
                operationId,
                hasReason: true,
            })
        for (const [operationId, reason] of Object.entries(cliExcludedOperationIds))
            expect({ operationId, hasReason: reason.trim().length > 0 }).toEqual({
                operationId,
                hasReason: true,
            })
    })

    test('the CLI declaration lists each operation once', () => {
        expect(cliCoveredOperationIds.length).toBe(cliOperationIds.size)
    })
})
