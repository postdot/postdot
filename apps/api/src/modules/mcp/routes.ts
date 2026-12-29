import type { PostdotAuth } from '@postdot/auth'
import type { LabsFeatureId } from '@postdot/core'
import type { ApiKeyUsageStore } from '@postdot/db'
import { Elysia } from 'elysia'

import {
    createUserApiKeyAuthenticator,
    type ApiKeyFirstUse,
    type AuthenticatedUserApiKey,
} from '../access/user-api-key-authentication'
import { mcpDispatchHeader, mcpDispatchMarker } from '../oauth/crypto'
import { oauthDraftCapabilities } from '../oauth/scopes'
import {
    apiKeyHasCapability,
    canApiKeyAccessRequest,
    type PostdotApiKeyCapability,
} from '../projects/api-key-permissions'
import { buildMcpTools, type McpTool } from './openapi-tools'
import {
    declaredBodyVersion,
    handleMcpMessage,
    headerMismatchBody,
    maximumResultCharacters,
    mcpModernProtocolVersions,
    mcpProtocolVersions,
    type McpServerContext,
    unsupportedProtocolVersionBody,
} from './server'
import { sharedAssistantMcpOperationIds } from './tool-catalog'

const sharedConversationsFeature = 'shared-assistant-conversations'

export interface McpRoutesOptions {
    readonly auth: PostdotAuth
    readonly enabled: boolean
    /** Dispatches a request through the complete API, exactly as an external caller would. */
    readonly dispatch: (request: Request) => Promise<Response>
    /** Reads a Labs switch; shared-conversation tools hide from discovery while it is off. */
    readonly labsEnabled?: (featureId: LabsFeatureId) => Promise<boolean>
    readonly allowedOrigins?: readonly string[]
    readonly serverVersion?: string
    /** Records API key use for last-used reporting, as the REST path does. */
    readonly usage?: ApiKeyUsageStore
    /** Runs at a key's first authenticated call, for live connection confirmation. */
    readonly onFirstUse?: (use: ApiKeyFirstUse) => void
    /** Verifies a Bearer token as an API key or a connected agent (SPEC-023). */
    readonly authenticateToken?: (
        token: string,
        context?: {
            readonly userAgent?: string | null
            readonly recordUsage?: boolean
            readonly viaMcp?: boolean
        }
    ) => Promise<AuthenticatedUserApiKey | null>
    /** Configured issuer origin for discovery headers; never the request Host. */
    readonly issuer?: string
    /** Signs the internal dispatch marker for resource-scoped grants. */
    readonly dispatchSecret?: string
}

/** The protocol endpoint is documented in the MCP guide, not as an API operation. */
const hidden = () => ({ detail: { hide: true } })

function problem(status: number, message: string, headers: Record<string, string> = {}) {
    return Response.json({ error: { code: 'mcp_error', message } }, { status, headers })
}

/** What models accept of one picture, as a file. */
const maximumImageBytes = 5 * 1024 * 1024

/**
 * Byte ceiling for a dispatched response before it is read as MCP text. The
 * text result is truncated at {@link maximumResultCharacters} characters, and
 * one character is at most four UTF-8 bytes, so this ceiling (plus a small
 * envelope allowance) can hold everything the truncation can keep while
 * bounding memory for anything larger.
 */
export const mcpResponseMaxBytes = maximumResultCharacters * 4 + 64 * 1024

/**
 * Reads a response's text with a bounded byte ceiling. Once the ceiling is
 * exceeded the stream is cancelled and only the retained prefix is decoded,
 * so an oversized answer cannot spike memory by being buffered whole.
 */
export async function readBoundedResponseText(
    response: Response,
    maxBytes: number = mcpResponseMaxBytes
): Promise<string> {
    const body = response.body
    if (body === null) return ''
    const reader = body.getReader()
    const chunks: Uint8Array[] = []
    let total = 0
    try {
        for (;;) {
            const next = await reader.read()
            if (next.done) break
            if (total + next.value.byteLength > maxBytes) {
                const room = Math.max(maxBytes - total, 0)
                if (room > 0) chunks.push(next.value.slice(0, room))
                total = maxBytes
                await reader.cancel().catch(() => {})
                break
            }
            chunks.push(next.value)
            total += next.value.byteLength
        }
    } finally {
        reader.releaseLock()
    }
    const bytes = new Uint8Array(total)
    let offset = 0
    for (const chunk of chunks) {
        bytes.set(chunk, offset)
        offset += chunk.byteLength
    }
    return new TextDecoder().decode(bytes)
}

function bearerToken(request: Request): string | null {
    return /^Bearer\s+(\S+)$/i.exec(request.headers.get('authorization') ?? '')?.[1] ?? null
}

/** Stateless Streamable HTTP MCP endpoint (ADR-096). Disabled deployments simply do not mount it. */
export function createMcpRoutes(options: McpRoutesOptions) {
    const authenticate: NonNullable<McpRoutesOptions['authenticateToken']> =
        options.authenticateToken ??
        createUserApiKeyAuthenticator(options.auth, {
            usage: options.usage,
            onFirstUse: options.onFirstUse,
        })
    let tools: Promise<readonly McpTool[]> | undefined
    const loadTools = (origin: string) =>
        (tools ??= (async () => {
            const response = await options.dispatch(new Request(`${origin}/openapi/json`))
            return buildMcpTools((await response.json()) as Record<string, unknown>)
        })().catch(error => {
            tools = undefined
            throw error
        }))

    return new Elysia({ name: 'postdot-mcp' })
        .post('/mcp', { ...hidden(), parse: 'none' }, async ({ request }) => {
            if (!options.enabled) return problem(404, 'MCP is disabled')
            const origin = request.headers.get('origin')
            if (origin !== null && !(options.allowedOrigins ?? []).includes(origin))
                return problem(403, 'Origin not allowed')
            const token = bearerToken(request)
            const key =
                token === null
                    ? null
                    : await authenticate(token, {
                          userAgent: request.headers.get('user-agent'),
                          // The dispatched REST call authenticates again and records
                          // the use there, once, with the forwarded client name.
                          recordUsage: false,
                          viaMcp: true,
                      })
            if (token === null || key === null) {
                const issuer = options.issuer?.replace(/\/+$/u, '')
                // Clients that spot a `scope` request exactly these; without it
                // they ask for every scope in the resource metadata, which the
                // consent ceiling then silently narrows.
                const scope = oauthDraftCapabilities.join(' ')
                return problem(
                    401,
                    'A valid Postdot API key or connected-agent token is required',
                    issuer === undefined
                        ? {}
                        : {
                              'www-authenticate': `Bearer resource_metadata="${issuer}/.well-known/oauth-protected-resource/mcp", scope="${scope}"`,
                          }
                )
            }
            const body = await request.text()
            if (body.length === 0) return problem(400, 'Request body required')
            let payload: unknown
            try {
                payload = JSON.parse(body)
            } catch {
                return Response.json(
                    {
                        jsonrpc: '2.0',
                        id: null,
                        error: { code: -32700, message: 'Parse error' },
                    },
                    { status: 400 }
                )
            }

            const requestOrigin = new URL(request.url).origin
            const declared = request.headers.get('mcp-protocol-version')
            if (
                declared !== null &&
                !(mcpProtocolVersions as readonly string[]).includes(declared)
            ) {
                return Response.json(unsupportedProtocolVersionBody(declared), { status: 400 })
            }
            const bodyVersion = declaredBodyVersion(payload)
            if (declared !== null && bodyVersion !== null && bodyVersion !== declared) {
                return Response.json(headerMismatchBody(), { status: 400 })
            }
            const modern =
                declared !== null &&
                (mcpModernProtocolVersions as readonly string[]).includes(declared)
            const sharedVisible =
                options.labsEnabled === undefined
                    ? true
                    : await options.labsEnabled(sharedConversationsFeature)
            const context: McpServerContext = {
                tools: await loadTools(requestOrigin),
                ...(sharedVisible ? {} : { hiddenOperationIds: sharedAssistantMcpOperationIds }),
                serverVersion: options.serverVersion ?? '0.1.0',
                modern,
                listsEveryTool: new URL(request.url).searchParams.get('tools') === 'all',
                allows: (capability: PostdotApiKeyCapability, tool?: McpTool) =>
                    tool === undefined
                        ? apiKeyHasCapability(key.permissions, capability)
                        : canApiKeyAccessRequest(
                              tool.method,
                              tool.path.replace(/\{[^}]+\}/g, 'x'),
                              key.permissions,
                              key.projectIds
                          ),
                call: async (tool, input) => {
                    let path = tool.path
                    for (const name of tool.pathParameters)
                        path = path.replace(`{${name}}`, encodeURIComponent(String(input[name])))
                    const query = new URLSearchParams()
                    for (const { input: key, name } of tool.queryParameters) {
                        const value = input[key]
                        if (value === undefined) continue
                        for (const item of Array.isArray(value) ? value : [value])
                            query.append(name, String(item))
                    }
                    const body =
                        tool.bodyProperties === null
                            ? undefined
                            : Object.fromEntries(
                                  tool.bodyProperties
                                      .filter(({ input: name }) => input[name] !== undefined)
                                      .map(({ input: name, field }) => [field, input[name]])
                              )
                    const response = await options.dispatch(
                        new Request(`${requestOrigin}${path}${query.size > 0 ? `?${query}` : ''}`, {
                            method: tool.method,
                            headers: {
                                authorization: `Bearer ${token}`,
                                ...(options.dispatchSecret === undefined
                                    ? {}
                                    : {
                                          [mcpDispatchHeader]: mcpDispatchMarker(
                                              token,
                                              options.dispatchSecret
                                          ),
                                      }),
                                // The dispatched call authenticates again; carry the caller's
                                // client so its recorded use names the same client.
                                'user-agent': request.headers.get('user-agent') ?? 'API client',
                                accept: 'application/json',
                                ...(body === undefined
                                    ? {}
                                    : { 'content-type': 'application/json' }),
                            },
                            body: body === undefined ? undefined : JSON.stringify(body),
                        })
                    )
                    const type = response.headers.get('content-type') ?? ''
                    if (response.ok && /^image\/(?:png|jpeg|webp)$/u.test(type)) {
                        const bytes = await response.bytes()
                        if (bytes.byteLength <= maximumImageBytes)
                            return {
                                ok: true,
                                status: response.status,
                                body: '',
                                image: {
                                    data: Buffer.from(bytes).toString('base64'),
                                    mimeType: type,
                                },
                            }
                        return {
                            ok: false,
                            status: 413,
                            body: 'The picture is too large to be shown. Ask for a smaller edge.',
                        }
                    }
                    return {
                        ok: response.ok,
                        status: response.status,
                        body: await readBoundedResponseText(response),
                    }
                },
            }

            const messages = Array.isArray(payload) ? payload : [payload]
            if (messages.length === 0)
                return Response.json(
                    {
                        jsonrpc: '2.0',
                        id: null,
                        error: { code: -32600, message: 'Empty batch' },
                    },
                    { status: 400 }
                )
            const replies = []
            for (const message of messages) replies.push(await handleMcpMessage(message, context))
            const bodies = replies.flatMap(reply => (reply.kind === 'response' ? [reply.body] : []))
            if (bodies.length === 0) return new Response(null, { status: 202 })
            const [firstStatus] = replies.flatMap(reply =>
                reply.kind === 'response' && reply.status !== undefined ? [reply.status] : []
            )
            const status = firstStatus ?? 200
            return Response.json(Array.isArray(payload) ? bodies : bodies[0], { status })
        })
        .get('/mcp', hidden(), () =>
            problem(405, 'This server does not offer a stream', { allow: 'POST' })
        )
        .delete('/mcp', hidden(), () =>
            problem(405, 'This server keeps no session', { allow: 'POST' })
        )
}
