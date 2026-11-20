import { describe, expect, test } from 'bun:test'

import type { McpTool } from '../mcp/openapi-tools'
import { modelSchema, needsApproval, toolRequest } from './tools'

const cancel: McpTool = {
    name: 'cancel_publications',
    description: 'Cancel publications.',
    inputSchema: {
        type: 'object',
        properties: {
            projectId: { type: 'string' },
            publicationIds: { type: 'array', items: { type: 'string' } },
            confirm: { type: 'boolean' },
        },
        required: ['projectId', 'publicationIds', 'confirm'],
        additionalProperties: false,
    },
    annotations: {
        title: 'Cancel publications',
        readOnlyHint: false,
        destructiveHint: true,
        idempotentHint: false,
        openWorldHint: true,
    },
    capability: 'publication:dispatch',
    method: 'POST',
    path: '/api/projects/{projectId}/publications/cancel',
    pathParameters: ['projectId'],
    queryParameters: [],
    bodyProperties: [{ input: 'publicationIds', field: 'publicationIds' }],
    requiresConfirmation: () => true,
}

describe('assistant tools', () => {
    test('the model never sees confirm: the person gives it', () => {
        const schema = modelSchema(cancel) as {
            properties: Record<string, unknown>
            required: string[]
        }
        expect(Object.keys(schema.properties)).toEqual(['projectId', 'publicationIds'])
        expect(schema.required).toEqual(['projectId', 'publicationIds'])
    })

    test('delivery changes and deletions wait for approval', () => {
        expect(needsApproval(cancel, {})).toBe(true)
        const read = {
            ...cancel,
            annotations: { ...cancel.annotations, destructiveHint: false },
            requiresConfirmation: () => false,
        }
        expect(needsApproval(read, {})).toBe(false)
    })

    test('calls the API in process with the person session', async () => {
        const request = toolRequest(
            cancel,
            { projectId: 'p/1', publicationIds: ['a'], confirm: true },
            'http://127.0.0.1:3000',
            { cookie: 'session=1' }
        )
        expect(request.url).toBe('http://127.0.0.1:3000/api/projects/p%2F1/publications/cancel')
        expect(request.headers.get('cookie')).toBe('session=1')
        expect(await request.json()).toEqual({ publicationIds: ['a'] })
    })
})
