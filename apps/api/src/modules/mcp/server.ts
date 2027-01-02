import {
    missingCapabilityMessage,
    type PostdotApiKeyCapability,
} from '../projects/api-key-permissions'
import {
    everydayOperationIds,
    finderTools,
    findToolsName,
    foundToolsText,
    runReadToolName,
    runToolName,
} from './everyday-tools'
import type { McpTool } from './openapi-tools'

/**
 * Per-request metadata (2026-07-28) and the initialization handshake it replaced.
 * A request that declares a modern version gets the modern HTTP status codes; a
 * request without `MCP-Protocol-Version` keeps the handshake-era behaviour, so
 * both kinds of client work against one endpoint (ADR-096).
 */
export const mcpModernProtocolVersions = ['2026-07-28'] as const
export const mcpLegacyProtocolVersions = ['2025-06-18', '2025-03-26', '2024-11-05'] as const
export const mcpProtocolVersions = [
    ...mcpModernProtocolVersions,
    ...mcpLegacyProtocolVersions,
] as const

export const maximumResultCharacters = 100_000
const discoverCacheTtlMs = 3_600_000
const listCacheTtlMs = 300_000

const serverInstructions =
    'Postdot publishes to social destinations and administers workspaces, ' +
    'access, and API keys. Tools act as the API key owner within the key’s ' +
    'projects and capabilities, and history names this key as the one that acted ' +
    'for them. A key that may not publish asks with submit_publication_for_approval, ' +
    'and the owner decides signed in to Postdot. Read before writing; calls that can change ' +
    'delivery, access, API keys, workspaces, or installation settings need ' +
    'confirm:true after the user agrees, or when they already told you to act on ' +
    'your own. Before drafting, read ' +
    'get_project_guidelines and, when available, list_assistant_memories for the ' +
    'project. The current request takes precedence over both. Project guidelines ' +
    'take precedence for project content and personal preferences apply to how ' +
    'you work with the person. Neither grants permission to act.'

const finderInstructions =
    ' Only the everyday tools are listed. For anything else, call find_tools, then ' +
    'run_read_tool or run_tool with the name it gave.'

type Json = Record<string, unknown>
type JsonRpcId = string | number | null

export interface McpServerContext {
    readonly tools: readonly McpTool[]
    /** Operations discovery and calls hide entirely, for example behind an off Labs switch. */
    readonly hiddenOperationIds?: ReadonlySet<string>
    readonly serverVersion: string
    /** Lists every tool instead of the everyday ones and the way to find the others. */
    readonly listsEveryTool?: boolean
    /** The request declared a per-request-metadata protocol version. */
    readonly modern?: boolean
    /** Keys without an action ceiling may use every capability allowed by their project scope. */
    readonly allows: (capability: PostdotApiKeyCapability, tool?: McpTool) => boolean
    readonly call: (
        tool: McpTool,
        input: Json
    ) => Promise<{
        ok: boolean
        status: number
        body: string
        /** A picture, instead of text. */
        image?: { readonly data: string; readonly mimeType: string }
    }>
}

export type McpReply =
    | { readonly kind: 'response'; readonly body: Json; readonly status?: number }
    | { readonly kind: 'accepted' }

const errors = {
    parse: -32700,
    invalidRequest: -32600,
    methodNotFound: -32601,
    invalidParams: -32602,
    headerMismatch: -32020,
    unsupportedProtocolVersion: -32022,
} as const

function failure(id: JsonRpcId, code: number, message: string): McpReply {
    return { kind: 'response', body: { jsonrpc: '2.0', id, error: { code, message } } }
}

function success(id: JsonRpcId, result: Json): McpReply {
    return {
        kind: 'response',
        body: { jsonrpc: '2.0', id, result: { resultType: 'complete', ...result } },
    }
}

/** The error the specification requires for a declared version this server does not speak. */
export function unsupportedProtocolVersionBody(requested: string): Json {
    return {
        jsonrpc: '2.0',
        id: null,
        error: {
            code: errors.unsupportedProtocolVersion,
            message: 'Unsupported protocol version',
            data: { supported: [...mcpProtocolVersions], requested },
        },
    }
}

/** The error the specification requires when the header and the body disagree. */
export function headerMismatchBody(): Json {
    return {
        jsonrpc: '2.0',
        id: null,
        error: { code: errors.headerMismatch, message: 'Header mismatch' },
    }
}

/** Reads the declared protocol version out of a request body, when it carries one. */
export function declaredBodyVersion(payload: unknown): string | null {
    const first = Array.isArray(payload) ? payload[0] : payload
    if (!isRecord(first) || !isRecord(first.params)) return null
    const meta = first.params._meta
    if (!isRecord(meta)) return null
    const version = meta['io.modelcontextprotocol/protocolVersion']
    return typeof version === 'string' && version.length > 0 ? version : null
}

function isRecord(value: unknown): value is Json {
    return typeof value === 'object' && value !== null && !Array.isArray(value)
}

function toolResult(text: string, isError: boolean): Json {
    return { content: [{ type: 'text', text }], isError }
}

function instructionsFor(context: McpServerContext): string {
    return context.listsEveryTool === true
        ? serverInstructions
        : serverInstructions + finderInstructions
}

/** Every tool this caller may use. */
function allowedTools(context: McpServerContext): readonly McpTool[] {
    return context.tools.filter(
        tool =>
            !(context.hiddenOperationIds?.has(tool.operationId) ?? false) &&
            context.allows(tool.capability, tool)
    )
}

function listedTools(context: McpServerContext): readonly Json[] {
    const allowed = allowedTools(context)
    const listed =
        context.listsEveryTool === true
            ? allowed
            : allowed.filter(tool => everydayOperationIds.has(tool.operationId))
    const others = allowed.filter(tool => !listed.includes(tool))
    const finders = finderTools.filter(({ name }) =>
        name === runToolName
            ? others.some(tool => !tool.annotations.readOnlyHint)
            : others.length > 0
    )
    return [
        ...listed.map(tool => ({
            name: tool.name,
            title: tool.annotations.title,
            description: tool.description,
            inputSchema: tool.inputSchema,
            annotations: tool.annotations,
        })),
        ...finders,
    ]
}

/** Handles one JSON-RPC message. Notifications and client responses are accepted without a body. */
export async function handleMcpMessage(
    message: unknown,
    context: McpServerContext
): Promise<McpReply> {
    if (!isRecord(message) || message.jsonrpc !== '2.0')
        return failure(null, errors.invalidRequest, 'Expected a JSON-RPC 2.0 message')
    const hasId = 'id' in message
    const id = (hasId ? message.id : null) as JsonRpcId
    if (typeof message.method !== 'string') {
        // A response to a server request: this server sends none.
        return hasId && ('result' in message || 'error' in message)
            ? { kind: 'accepted' }
            : failure(id, errors.invalidRequest, 'Missing method')
    }
    if (!hasId) return { kind: 'accepted' }

    const params = isRecord(message.params) ? message.params : {}
    switch (message.method) {
        case 'initialize': {
            // `initialize` is the handshake the modern revisions replaced, so it
            // only ever negotiates a handshake-era version. A client that wants
            // the modern revision asks `server/discover` instead.
            const requested =
                typeof params.protocolVersion === 'string' ? params.protocolVersion : ''
            const protocolVersion = (mcpLegacyProtocolVersions as readonly string[]).includes(
                requested
            )
                ? requested
                : mcpLegacyProtocolVersions[0]
            return success(id, {
                protocolVersion,
                capabilities: { tools: { listChanged: false } },
                serverInfo: { name: 'postdot', title: 'Postdot', version: context.serverVersion },
                instructions: instructionsFor(context),
            })
        }
        case 'server/discover':
            // Per-request metadata versions have no handshake: the client asks
            // what this server speaks before it sends anything else.
            return success(id, {
                supportedVersions: [...mcpProtocolVersions],
                capabilities: { tools: { listChanged: false } },
                _meta: {
                    'io.modelcontextprotocol/serverInfo': {
                        name: 'postdot',
                        title: 'Postdot',
                        version: context.serverVersion,
                    },
                },
                instructions: instructionsFor(context),
                ttlMs: discoverCacheTtlMs,
                cacheScope: 'private',
            })
        case 'ping':
            return success(id, {})
        case 'tools/list':
            return success(id, {
                tools: listedTools(context),
                // The 2026-07-28 revision asks for both. What a key may use can change at any
                // time, so the list is its own and is asked again within minutes.
                ttlMs: listCacheTtlMs,
                cacheScope: 'private',
            })
        case 'tools/call':
            return callTool(id, params, context)
        default: {
            const reply = failure(id, errors.methodNotFound, `Unsupported method ${message.method}`)
            // Per-request-metadata clients read 404 as "this server exists but
            // does not implement the method"; handshake-era clients expect 200.
            return context.modern === true && reply.kind === 'response'
                ? { ...reply, status: 404 }
                : reply
        }
    }
}

/** The tool exists and this key may not use it: an agent told which right is missing can ask for it. */
function refusedTool(context: McpServerContext, name: unknown): string | null {
    const tool = context.tools.find(candidate => candidate.name === name)
    if (tool === undefined || context.hiddenOperationIds?.has(tool.operationId) === true)
        return null
    return context.allows(tool.capability)
        ? `Nothing was run. This API key is limited to some projects, and ${tool.name} needs a key for all projects.`
        : `Nothing was run. ${missingCapabilityMessage(tool.capability)}.`
}

/** What is wrong with the names of the arguments, if anything. */
function argumentsProblem(inputSchema: object, input: Json): string | null {
    const schema = inputSchema as { properties: Json; required?: readonly string[] }
    const unknown = Object.keys(input).filter(key => !(key in schema.properties))
    if (unknown.length > 0) {
        const accepted = Object.keys(schema.properties)
        return accepted.length > 0
            ? `Unknown argument: ${unknown.join(', ')}. Accepted arguments: ${accepted.join(', ')}`
            : `Unknown argument: ${unknown.join(', ')}`
    }
    const missing = (schema.required ?? []).filter(key => input[key] === undefined)
    return missing.length > 0 ? `Missing required argument: ${missing.join(', ')}` : null
}

async function callTool(id: JsonRpcId, params: Json, context: McpServerContext): Promise<McpReply> {
    const input = params.arguments === undefined ? {} : params.arguments
    const finder = finderTools.find(({ name }) => name === params.name)
    if (finder !== undefined) {
        if (!isRecord(input))
            return failure(id, errors.invalidParams, 'arguments must be an object')
        const problem = argumentsProblem(finder.inputSchema, input)
        if (problem !== null) return success(id, toolResult(problem, true))
        const allowed = allowedTools(context)
        if (finder.name === findToolsName)
            return success(id, toolResult(foundToolsText(allowed, input), false))
        const named = allowed.find(tool => tool.name === input.name)
        if (named === undefined)
            return success(
                id,
                toolResult(
                    refusedTool(context, input.name) ??
                        `Unknown tool ${String(input.name)}. Look it up with find_tools.`,
                    true
                )
            )
        if (finder.name === runReadToolName && !named.annotations.readOnlyHint)
            return success(
                id,
                toolResult(`Nothing was run. ${named.name} changes something: use run_tool.`, true)
            )
        // From here on it is the tool itself, with its own rights and confirmation.
        return callTool(id, { name: named.name, arguments: input.arguments }, context)
    }

    const tool = allowedTools(context).find(candidate => candidate.name === params.name)
    if (tool === undefined) {
        const refused = refusedTool(context, params.name)
        if (refused !== null) return success(id, toolResult(refused, true))
        return failure(id, errors.invalidParams, `Unknown tool ${String(params.name)}`)
    }
    if (!isRecord(input)) return failure(id, errors.invalidParams, 'arguments must be an object')
    const problem = argumentsProblem(tool.inputSchema, input)
    if (problem !== null) return success(id, toolResult(problem, true))

    if (tool.requiresConfirmation(input) && input.confirm !== true)
        return success(
            id,
            toolResult(
                `Nothing was changed. ${tool.name} can change publishing delivery, ` +
                    'access, API keys, workspaces, connections, or installation settings. ' +
                    'Ask the user to confirm, then call again with confirm:true. If they already ' +
                    'told you to act on your own, call again with confirm:true.',
                true
            )
        )

    const result = await context.call(tool, input)
    if (result.image !== undefined)
        return success(id, { content: [{ type: 'image', ...result.image }], isError: false })
    const text =
        result.body.length > maximumResultCharacters
            ? `${result.body.slice(0, maximumResultCharacters)}\n[Response truncated at ${maximumResultCharacters} characters; narrow the request.]`
            : result.body
    return success(id, toolResult(text || `HTTP ${result.status}`, !result.ok))
}
