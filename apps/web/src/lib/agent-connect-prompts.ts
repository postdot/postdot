/**
 * The setup prompt a person pastes into their agent. The prompt is written in
 * English on purpose: it is text for the agent to act on, and every supported
 * agent follows English instructions reliably. The dialog around it is fully
 * localized; this text stays one auditable shape in every locale.
 *
 * The key is embedded by the owner's decision: zero friction for people who
 * have never handled an API key. The dialog shows the prompt masked and only
 * the clipboard receives the real text.
 */

export const agentIds = [
    'claude-code',
    'codex',
    'chatgpt',
    'claude',
    'grok',
    'n8n',
    'other',
] as const

export type AgentId = (typeof agentIds)[number]

const agentNames: Record<AgentId, string> = {
    'claude-code': 'Claude Code',
    codex: 'Codex',
    chatgpt: 'ChatGPT',
    claude: 'Claude',
    grok: 'Grok',
    n8n: 'n8n',
    other: 'Other',
}

export function agentDisplayName(agent: AgentId): string {
    return agentNames[agent]
}

/**
 * Agents that can sign in with OAuth against the MCP address, so the dialog
 * leads with the address and no key. Grok Bot and the n8n node authenticate
 * with a header or credential, so they keep the key prompt first.
 */
export function agentSupportsOAuthSignIn(agent: AgentId): boolean {
    return agent !== 'grok' && agent !== 'n8n'
}

/** The text the OAuth path asks the person to paste or run. */
export function oauthPasteText(agent: AgentId, baseUrl: string): string {
    const mcpUrl = `${baseUrl.replace(/\/+$/u, '')}/mcp`
    switch (agent) {
        case 'claude-code':
            return `claude mcp add --transport http postdot ${mcpUrl}`
        case 'codex':
            return `codex mcp add postdot --url ${mcpUrl}`
        default:
            return mcpUrl
    }
}

/** The name a quick-start key carries in Settings > API keys. */
export function quickStartKeyName(agent: AgentId): string {
    return `${agentDisplayName(agent)} (quick start)`
}

/** Shows only the prefix and last four characters, for example `postdot_pat_…a1b2`. */
export function maskApiKey(token: string): string {
    const knownPrefix = ['postdot_pat_', 'postbot_pat_'].find(prefix => token.startsWith(prefix))
    const prefix = knownPrefix ?? 'postdot_pat_'
    return `${prefix}…${token.slice(-4)}`
}

export interface AgentPromptInput {
    readonly agent: AgentId
    /** The installation origin, without a trailing slash. */
    readonly baseUrl: string
    readonly token: string
    readonly allowPublishing: boolean
}

function proofAndLimits(allowPublishing: boolean): string {
    const limit = allowPublishing
        ? 'This key can also publish and schedule when I ask you to. Always confirm with me before you publish anything.'
        : 'This key can read your projects and prepare and edit drafts, including their tags, for my review. It cannot publish, schedule, move scheduled work, or delete anything. Do not try to publish, schedule, move, or delete anything.'
    return [
        'Store the key in your secure configuration or environment. Never repeat it back to me, print it in chat, or save it in a shared file.',
        'Then make one harmless proof call: list my Postdot projects and tell me the project names you can see. Stop there and wait for my next instruction.',
        limit,
    ].join('\n\n')
}

function connectionBlock(input: AgentPromptInput): string {
    const { agent, baseUrl, token } = input
    const mcpUrl = `${baseUrl}/mcp`
    switch (agent) {
        case 'claude-code':
            return [
                'Connect Postdot to Claude Code with this command:',
                `claude mcp add --transport http postdot ${mcpUrl} --header "Authorization: Bearer ${token}"`,
            ].join('\n')
        case 'codex':
            return [
                'Add Postdot as a remote MCP server named postdot in your Codex MCP configuration:',
                `[mcp_servers.postdot]\nurl = "${mcpUrl}"\nbearer_token_env_var = "POSTDOT_API_KEY"`,
                `Set the POSTDOT_API_KEY environment variable to ${token} through your secure configuration, where your Codex version supports it. If your version has a \`codex mcp add\` command with a URL and bearer token variable, use that instead.`,
            ].join('\n')
        case 'chatgpt':
            return [
                'Add Postdot as a custom remote MCP connector named Postdot (in Settings, under Connectors, where your plan offers custom connectors):',
                `Remote MCP server URL: ${mcpUrl}`,
                `Header: Authorization: Bearer ${token}`,
                'Keep the key in the connector header only. If you cannot add connectors yourself, give me these exact values as steps to follow and wait for me to confirm before the proof call.',
            ].join('\n')
        case 'claude':
            return [
                'Add Postdot as a custom remote MCP connector named Postdot in Claude (in Settings, under Connectors, where your plan offers custom connectors):',
                `Remote MCP server URL: ${mcpUrl}`,
                `Header: Authorization: Bearer ${token}`,
                'Keep the key in the connector header only. If you cannot add connectors yourself, give me these exact values as steps to follow and wait for me to confirm before the proof call.',
            ].join('\n')
        case 'grok':
            return [
                'Add Postdot as a remote MCP server named postdot in Grok Bot, with this connector configuration:',
                `{\n  "url": "${mcpUrl}",\n  "headers": { "Authorization": "Bearer ${token}" }\n}`,
                'Keep the key inside this connector header only. Do not save it in files or environment variables on the shared cloud computer.',
            ].join('\n')
        case 'n8n':
            return [
                'Connect the Postdot node you installed in n8n (@postdot/n8n-nodes-postdot) with a Postdot API credential:',
                `Postdot URL: ${baseUrl}`,
                `API Key: ${token}`,
                'Store the key in that credential only, outside workflow parameters and shared exports.',
            ].join('\n')
        case 'other':
            return [
                'Add Postdot as a remote MCP server named postdot:',
                `{\n  "mcpServers": {\n    "postdot": {\n      "url": "${mcpUrl}",\n      "headers": { "Authorization": "Bearer ${token}" }\n    }\n  }\n}`,
                'Or use the CLI instead: install @postdot/cli, run `postdot config add work --url ' +
                    baseUrl +
                    '`, then `postdot auth login` and pass the key at its hidden prompt, or set POSTDOT_API_KEY.',
            ].join('\n')
    }
}

export function buildAgentPrompt(input: AgentPromptInput): string {
    const baseUrl = input.baseUrl.replace(/\/+$/u, '')
    const intro =
        input.agent === 'n8n'
            ? 'Set up Postdot in n8n so a workflow can prepare a draft for my review.'
            : `Connect me to my Postdot installation at ${baseUrl} so you can help with my publications.`
    return [
        intro,
        '',
        connectionBlock({ ...input, baseUrl }),
        '',
        proofAndLimits(input.allowPublishing),
    ].join('\n')
}

/** The prompt as shown before the person asks to see it in full. */
export function maskedAgentPrompt(input: AgentPromptInput): string {
    return buildAgentPrompt(input).replaceAll(input.token, maskApiKey(input.token))
}
