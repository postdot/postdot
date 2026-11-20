import type { McpTool } from '../mcp/openapi-tools'

/**
 * The tools the assistant is offered in this spike (AI-708): reading what exists, drafting,
 * and two actions that change delivery and therefore wait for the person's approval.
 */
export const assistantToolNames = [
    'list_projects',
    'search_postdot',
    'list_project_channels',
    'list_publication_summaries',
    'get_publication_editor',
    'list_due_manual_publications',
    'create_post',
    'reschedule_publications',
    'cancel_publications',
] as const

export interface AssistantToolCall {
    readonly ok: boolean
    readonly status: number
    readonly body: string
}

const maximumResultCharacters = 20_000

/** The schema the model sees: the MCP schema without `confirm`, which the person gives instead. */
export function modelSchema(tool: McpTool): Record<string, unknown> {
    const schema = tool.inputSchema as {
        properties: Record<string, unknown>
        required?: string[]
    }
    const { confirm: _confirm, ...properties } = schema.properties
    return {
        ...schema,
        properties,
        ...(schema.required === undefined
            ? {}
            : { required: schema.required.filter(name => name !== 'confirm') }),
    }
}

/** A call needs the person's approval when MCP would ask for `confirm`, or when it deletes. */
export function needsApproval(tool: McpTool, input: Readonly<Record<string, unknown>>): boolean {
    return tool.requiresConfirmation(input) || tool.annotations.destructiveHint
}

/** Builds the in-process API request for a tool call, as the MCP endpoint does. */
export function toolRequest(
    tool: McpTool,
    input: Readonly<Record<string, unknown>>,
    origin: string,
    headers: Readonly<Record<string, string>>
): Request {
    let path = tool.path
    for (const name of tool.pathParameters)
        path = path.replace(`{${name}}`, encodeURIComponent(String(input[name])))
    const query = new URLSearchParams()
    for (const name of tool.queryParameters) {
        const value = input[name]
        if (value === undefined) continue
        for (const item of Array.isArray(value) ? value : [value]) query.append(name, String(item))
    }
    const body =
        tool.bodyProperties === null
            ? undefined
            : Object.fromEntries(
                  tool.bodyProperties
                      .filter(({ input: name }) => input[name] !== undefined)
                      .map(({ input: name, field }) => [field, input[name]])
              )
    return new Request(`${origin}${path}${query.size > 0 ? `?${query}` : ''}`, {
        method: tool.method,
        headers: {
            ...headers,
            accept: 'application/json',
            ...(body === undefined ? {} : { 'content-type': 'application/json' }),
        },
        body: body === undefined ? undefined : JSON.stringify(body),
    })
}

export function toolResultText(result: AssistantToolCall): string {
    const text = result.body || `HTTP ${result.status}`
    return text.length > maximumResultCharacters
        ? `${text.slice(0, maximumResultCharacters)}\n[Truncated; narrow the request.]`
        : text
}
