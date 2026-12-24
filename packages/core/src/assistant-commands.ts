/* cspell:ignore schd */
/**
 * Assistant slash commands: the catalog behind the composer's `/` palette and the pure matching
 * that decides which commands a draft offers, in Studio and in the phone app.
 *
 * Prompts are written in English on purpose, as in `agent-connect-prompts`: they are the text the
 * assistant acts on, and every supported model follows English instructions reliably. The palette
 * around them is localized: `descriptionKey` is a message key of Studio, so the command list reads
 * in the interface language while the prompt it inserts stays one auditable shape in every locale.
 */

export type AssistantSlashCommandId =
    | 'image'
    | 'idea'
    | 'draft'
    | 'adapt'
    | 'queue'
    | 'schedule'
    | 'stats'

export interface AssistantSlashCommand {
    readonly id: AssistantSlashCommandId
    /** The token a person types, without the leading slash. */
    readonly name: string
    /** What the composer holds after choosing: a prefix to finish, or a ready prompt. */
    readonly prompt: string
    /** Message key of the command's description line in the palette. */
    readonly descriptionKey: string
    /** English match words that never appear in the palette. */
    readonly keywords: readonly string[]
    /** Offered only while the Assistant image generation Labs feature is on. */
    readonly requiresImageGeneration: boolean
}

/**
 * Catalog order is the order an empty query shows, so it leads with the everyday actions.
 *
 * A prefixed prompt keeps the caret where the person still has to write. A ready prompt is a whole
 * request, offered for the reviews where the assistant looks things up rather than writes.
 */
export const assistantSlashCommands: readonly AssistantSlashCommand[] = [
    {
        id: 'draft',
        name: 'draft',
        prompt: 'Draft a post about: ',
        descriptionKey: 'assistant_slash_command_draft_description',
        keywords: ['draft a new post', 'draft', 'write', 'compose', 'new post'],
        requiresImageGeneration: false,
    },
    {
        id: 'idea',
        name: 'idea',
        prompt: 'Capture this idea: ',
        descriptionKey: 'assistant_slash_command_idea_description',
        keywords: ['capture an idea', 'idea', 'note', 'save thought', 'brainstorm'],
        requiresImageGeneration: false,
    },
    {
        id: 'adapt',
        name: 'adapt',
        prompt: 'Adapt this post for my project channels: ',
        descriptionKey: 'assistant_slash_command_adapt_description',
        keywords: ['adapt a post for channels', 'adapt', 'repurpose', 'variants', 'channels'],
        requiresImageGeneration: false,
    },
    {
        id: 'image',
        name: 'image',
        prompt: 'Generate an image: ',
        descriptionKey: 'assistant_slash_command_image_description',
        keywords: ['generate an image', 'image', 'picture', 'illustration', 'photo'],
        requiresImageGeneration: true,
    },
    {
        id: 'queue',
        name: 'queue',
        prompt: 'Show my upcoming scheduled posts in the queue.',
        descriptionKey: 'assistant_slash_command_queue_description',
        keywords: ['review upcoming scheduled posts', 'queue', 'upcoming', 'scheduled', 'calendar'],
        requiresImageGeneration: false,
    },
    {
        id: 'schedule',
        name: 'schedule',
        prompt: 'Schedule a post: ',
        descriptionKey: 'assistant_slash_command_schedule_description',
        keywords: ['schedule a post', 'schedule', 'plan', 'timing', 'publish later'],
        requiresImageGeneration: false,
    },
    {
        id: 'stats',
        name: 'stats',
        prompt: 'Summarize recent performance across my project channels.',
        descriptionKey: 'assistant_slash_command_stats_description',
        keywords: ['summarize recent performance', 'stats', 'analytics', 'performance', 'results'],
        requiresImageGeneration: false,
    },
]

export interface AssistantSlashCommandOptions {
    /** The Assistant image generation Labs feature gates `/image`; it is off by default. */
    readonly imageGenerationEnabled?: boolean
}

/**
 * The query a draft offers, or null when the draft is not a slash token.
 *
 * The palette belongs to a draft that is nothing but a slash token: `/`, `/im`, `/id`. The first
 * space or line break ends it, so ordinary prose that happens to start with a slash reaches the
 * assistant untouched.
 */
export function detectAssistantSlashQuery(draft: string): string | null {
    if (!draft.startsWith('/')) return null
    if (/\s/.test(draft)) return null
    return draft.slice(1)
}

/** Whether a Labs switch and a catalog entry let a command appear at all. */
export function isAssistantSlashCommandAvailable(
    command: AssistantSlashCommand,
    options: AssistantSlashCommandOptions = {}
): boolean {
    return !command.requiresImageGeneration || options.imageGenerationEnabled === true
}

/**
 * Commands a query offers, best first.
 *
 * Ranking keeps typing predictable: a name that starts with the query wins, then a name that
 * contains it, then the letters in order inside the name (`schd` finds `schedule`), and only after
 * those the match words behind each command, so `performance` still finds `/stats`.
 */
export function filterSlashCommands(
    query: string,
    options: AssistantSlashCommandOptions = {}
): readonly AssistantSlashCommand[] {
    const normalized = query.trim().toLowerCase()
    const ranked: { readonly command: AssistantSlashCommand; readonly score: number }[] = []
    assistantSlashCommands.forEach((command, index) => {
        if (!isAssistantSlashCommandAvailable(command, options)) return
        const score = normalized === '' ? 0 : assistantSlashCommandScore(normalized, command)
        if (score === null) return
        ranked.push({ command, score: score * 1000 + index })
    })
    return ranked.sort((a, b) => a.score - b.score).map(entry => entry.command)
}

/**
 * Lower is better: 0-2 match the command name (prefix, substring, letters in order), 3-5 match one
 * of its English match words the same way. Null means the query does not match the command.
 */
function assistantSlashCommandScore(query: string, command: AssistantSlashCommand): number | null {
    const nameScore = textMatchScore(query, command.name)
    let best = nameScore
    for (const keyword of command.keywords) {
        const keywordScore = textMatchScore(query, keyword)
        if (keywordScore === null) continue
        const score = keywordScore + 3
        if (best === null || score < best) best = score
    }
    return best
}

function textMatchScore(query: string, text: string): number | null {
    const lowered = text.toLowerCase()
    if (lowered.startsWith(query)) return 0
    if (lowered.includes(query)) return 1
    if (isSubsequence(query, lowered)) return 2
    return null
}

/** Every character of the query appears in the text, in order: `schd` finds `schedule`. */
function isSubsequence(query: string, text: string): boolean {
    let position = 0
    for (const character of text) {
        if (character === query[position]) position += 1
        if (position === query.length) return true
    }
    return false
}
