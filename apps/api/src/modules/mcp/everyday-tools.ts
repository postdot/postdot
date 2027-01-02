import type { McpTool } from './openapi-tools'

type Json = Record<string, unknown>

/**
 * What an agent does every day: find its way, prepare a post, follow it, answer.
 * An assistant reads the whole list before its first word, so the hundreds of
 * other operations wait behind {@link finderTools}.
 */
export const everydayOperationIds: ReadonlySet<string> = new Set([
    // Where am I, and how do people here write
    'listProjects',
    'searchPostdot',
    'listProjectChannels',
    'getProjectGuidelines',
    'listAssistantMemories',
    'listSignatures',
    'listProjectTags',
    // Write
    'createPost',
    'getSourcePost',
    'savePostSource',
    'savePostComposition',
    'addPostDestinationDrafts',
    'getPublicationEditor',
    'savePublicationDraft',
    'savePublicationFirstComment',
    'deleteDraftPublication',
    'listIdeas',
    'createIdea',
    'listProjectMedia',
    'importMediaFromUrl',
    'startGoogleDriveMediaImport',
    'getGoogleDriveMediaImport',
    'listImageDesigns',
    'composeImageDesign',
    'changeImageDesign',
    'seeImageDesign',
    'exportImageDesign',
    // Schedule and publish
    'findFreeChannelSlots',
    'promotePublicationDraft',
    'movePublication',
    'reschedulePublications',
    'cancelPublications',
    'submitPublicationForApproval',
    'listPublicationApprovalRequests',
    'approvePublicationRequest',
    'rejectPublicationRequest',
    // Follow
    'listPublicationSummaries',
    'getPublicationDestination',
    'retryFailedPublication',
    'listDueManualPublications',
    'publishManualPublication',
    'listProjectInboxComments',
    'sendPublicationReply',
    'getProjectAnalytics',
    'listProjectTopPublications',
    // Begin
    'createProject',
    'createProjectChannel',
    'createChannelConnectionLink',
    'getChannelConnectionLink',
])

export const findToolsName = 'find_tools'
export const runReadToolName = 'run_read_tool'
export const runToolName = 'run_tool'

const foundByDefault = 8
const foundAtMost = 20

const runInput = {
    type: 'object',
    properties: {
        name: { type: 'string', description: 'The tool name, as find_tools gave it.' },
        arguments: {
            type: 'object',
            description: 'The arguments, following the inputSchema find_tools gave.',
            additionalProperties: true,
        },
    },
    required: ['name'],
    additionalProperties: false,
} as const

/**
 * The way to everything else. Reading has its own runner, so a person can let
 * an assistant read freely and still be asked before anything changes.
 */
export const finderTools = [
    {
        name: findToolsName,
        title: 'Find a tool',
        description:
            'Finds the Postdot tools that are not listed here: workspaces, members, access, API ' +
            'keys, bots, webhooks, automations, campaigns, share links, feeds, exports, deletion, ' +
            'provider connections, notifications and installation settings. Returns their names, ' +
            'descriptions and input schemas.',
        inputSchema: {
            type: 'object',
            properties: {
                query: {
                    type: 'string',
                    description: 'What to do, in a few English words, such as "pause a webhook".',
                },
                limit: { type: 'integer', minimum: 1, maximum: foundAtMost },
            },
            required: ['query'],
            additionalProperties: false,
        },
        annotations: {
            title: 'Find a tool',
            readOnlyHint: true,
            destructiveHint: false,
            idempotentHint: true,
            openWorldHint: false,
        },
    },
    {
        name: runReadToolName,
        title: 'Run a tool that only reads',
        description: 'Runs a tool find_tools marked readOnly. Refuses every other tool.',
        inputSchema: runInput,
        annotations: {
            title: 'Run a tool that only reads',
            readOnlyHint: true,
            destructiveHint: false,
            idempotentHint: true,
            openWorldHint: true,
        },
    },
    {
        name: runToolName,
        title: 'Run a tool',
        description:
            'Runs a tool find_tools gave, with the same rights and confirmations as a listed tool. ' +
            'When the tool requires confirmation, ask the user first and put confirm:true in arguments.',
        inputSchema: runInput,
        annotations: {
            title: 'Run a tool',
            readOnlyHint: false,
            destructiveHint: true,
            idempotentHint: false,
            openWorldHint: true,
        },
    },
] as const

const fillers = new Set(
    'a all an and any at by for from has how i in is it me my of on or postdot that the this to what who with'.split(
        ' '
    )
)

function wordsOf(text: string): string[] {
    return (text.toLowerCase().match(/[a-z0-9]+/g) ?? []).filter(word => !fillers.has(word))
}

/** "webhooks" finds webhook, "invite" invitation, and "recurring" recurrence. */
function sameWord(asked: string, word: string): boolean {
    if (asked === word) return true
    let shared = 0
    while (shared < asked.length && asked[shared] === word[shared]) shared += 1
    return shared >= 6 || (shared >= 4 && shared >= Math.min(asked.length, word.length) - 1)
}

/** The tools closest to a few words. A word most tools share counts for little. */
export function findTools(
    tools: readonly McpTool[],
    query: string,
    limit = foundByDefault
): readonly McpTool[] {
    const asked = [...new Set(wordsOf(query))]
    const pages = tools.map(tool => ({
        tool,
        name: wordsOf(tool.name.replaceAll('_', ' ')),
        rest: wordsOf(tool.description),
    }))
    const scores = new Map<McpTool, number>()
    for (const word of asked) {
        const hits = pages.flatMap(({ tool, name, rest }) => {
            if (name.some(item => sameWord(word, item))) return [{ tool, weight: 3 }]
            return rest.some(item => sameWord(word, item)) ? [{ tool, weight: 1 }] : []
        })
        const rarity = Math.log(1 + tools.length / Math.max(1, hits.length))
        for (const { tool, weight } of hits)
            scores.set(tool, (scores.get(tool) ?? 0) + weight * rarity)
    }
    // Between equals, the shorter name is the plainer action.
    return [...scores]
        .sort(([a, one], [b, two]) => two - one || a.name.length - b.name.length)
        .slice(0, Math.min(Math.max(1, limit), foundAtMost))
        .map(([tool]) => tool)
}

export function foundToolsText(tools: readonly McpTool[], input: Json): string {
    const limit = typeof input.limit === 'number' ? Math.trunc(input.limit) : undefined
    const found = findTools(tools, String(input.query), limit)
    if (found.length === 0)
        return JSON.stringify({
            tools: [],
            hint: 'Nothing matched. These are all the names this connection may use.',
            names: tools.map(tool => tool.name),
        })
    return JSON.stringify({
        tools: found.map(tool => ({
            name: tool.name,
            description: tool.description,
            readOnly: tool.annotations.readOnlyHint,
            destructive: tool.annotations.destructiveHint,
            inputSchema: tool.inputSchema,
        })),
    })
}
