import {
    appliesToSharedRequest,
    escapeSharedContent,
    escapeSharedDisplayName,
    sharedAssistantAudienceRules,
    sharedAssistantCoreInstructions,
    sharedAssistantGuidelineAuthority,
    sharedAssistantLearningRules,
    sharedScopeChannelId,
    sharedScopeProjectIds,
    sharedSpeakerLabel,
    withinSharedGuidelineBudget,
    type ProjectGuideline,
    type SharedAssistantContextSource,
    type SharedConversationScope,
} from '@postdot/core'

import { untrustedData } from './prompt'

/**
 * The isolated model context of a shared Assistant conversation (SPEC-021).
 *
 * A request is built from this allowlist only: Postdot's core Assistant instructions for shared
 * conversations, the conversation's projects and optional channel, the authorized shared
 * transcript up to the triggering message, bounded audience-safe tool results and the project
 * guidelines that apply to the audience.
 *
 * This module never reads personal memory (not even entries with a project id), personal
 * settings, the current Studio page, a summary from another conversation or a private provider
 * credential or session. The input type below is the whole surface: a field that is absent here
 * cannot reach the model.
 */

/** One attributed transcript entry, as the shared turn store returns it. */
export interface SharedTranscriptEntry {
    readonly position: number
    readonly role: 'user' | 'assistant'
    readonly content: string
    /** The stored sender of a user message; the Assistant for a reply. */
    readonly author: { readonly userId: string | null; readonly name: string } | null
    /** A partial answer of a stopped or failed turn; never model input. */
    readonly incomplete: boolean
}

export interface SharedContextProject {
    readonly id: string
    readonly name: string
}

export interface SharedContextInput {
    readonly conversationId: string
    readonly title: string
    /** The current scope, and every scope the conversation has used (the audience only shrinks). */
    readonly scope: SharedConversationScope
    readonly scopeHistory: readonly SharedConversationScope[]
    readonly projects: readonly SharedContextProject[]
    readonly channel: { readonly id: string; readonly name: string } | null
    readonly guidelines: readonly ProjectGuideline[]
    readonly guidelineLimits: { readonly maxEntries: number; readonly maxCharacters: number }
    /** Entries up to and including the triggering message, incomplete answers already removed. */
    readonly transcript: readonly SharedTranscriptEntry[]
    /** Results Postdot resolved for this request and proved readable by the whole audience. */
    readonly toolResults?: readonly { readonly name: string; readonly text: string }[]
    /** Channels named in this request, so their channel-specific rules may apply. */
    readonly eligibleChannelIds?: readonly string[]
    /** The triggering author message of this turn; project rules ground in it and only it. */
    readonly currentMessageId?: string
    readonly channelNames?: readonly { readonly id: string; readonly name: string }[]
    readonly now: number
}

export interface SharedModelMessage {
    readonly role: 'user' | 'assistant'
    readonly content: string
}

export interface SharedModelRequest {
    readonly system: string
    readonly messages: readonly SharedModelMessage[]
    readonly sources: readonly SharedAssistantContextSource[]
    /** Set when older entries were dropped to fit the bound instead of being summarized elsewhere. */
    readonly omitted: number
}

/** The transcript budget of one shared request, in characters. */
export const sharedTranscriptBudget = 24_000

function scopeLine(input: SharedContextInput): string {
    const projectNames = input.projects.map(
        project =>
            `<untrusted_data source="project_name">${escapeSharedDisplayName(project.name)}</untrusted_data> (id ${project.id})`
    )
    const channel =
        input.channel === null
            ? undefined
            : `<untrusted_data source="channel_name">${escapeSharedDisplayName(input.channel.name)}</untrusted_data> (id ${input.channel.id})`
    const audience =
        input.scope.kind === 'channel'
            ? `This conversation is about channel ${channel ?? '(unknown)'} in project ${projectNames.join(', ')}. Write only for that channel and project.`
            : input.scope.kind === 'cross_project'
              ? `This conversation covers ${projectNames.length} projects: ${projectNames.join(', ')}. A fact from one of them is readable by everyone here.`
              : input.scope.kind === 'private'
                ? `This conversation is now private to its remaining participants, in projects ${projectNames.join(', ')}. Its earlier audience stays a requirement.`
                : `This conversation is about project ${projectNames.join(', ')}. Write only for that project.`
    const history =
        input.scopeHistory.length <= 1
            ? ''
            : ` Its earlier scopes still limit who may read it (${input.scopeHistory.length} recorded scopes, which only narrow).`
    const title =
        input.title.trim() === ''
            ? ''
            : `\nTitle: <untrusted_data source="conversation_title">${escapeSharedDisplayName(input.title)}</untrusted_data>`
    const current =
        input.currentMessageId === undefined ? '' : ` current_message="${input.currentMessageId}"`
    return `<shared_conversation scope="${input.scope.kind}" conversation="${input.conversationId}"${current}>\n${audience}${history}${title}\n</shared_conversation>`
}

function guidelineSection(input: SharedContextInput): string | undefined {
    const channelId = sharedScopeChannelId(input.scope)
    const projectIds = sharedScopeProjectIds(input.scope)
    const named = (id: string) =>
        (input.channelNames ?? []).find(channel => channel.id === id)?.name
    const lines: string[] = []
    let size = 0
    for (const projectId of projectIds) {
        const applicable = withinSharedGuidelineBudget(
            input.guidelines.filter(entry =>
                appliesToSharedRequest(entry, {
                    projectId,
                    channelId,
                    eligibleChannelIds: input.eligibleChannelIds ?? [],
                })
            ),
            input.guidelineLimits
        )
        if (applicable.length === 0) continue
        const project = input.projects.find(entry => entry.id === projectId)
        const label =
            projectIds.length === 1 || project === undefined
                ? ''
                : `<untrusted_data source="project_name">${escapeSharedDisplayName(project.name)}</untrusted_data> (id ${project.id}): `
        for (const entry of applicable) {
            const channels = (entry.channelIds ?? []).flatMap(id => {
                const name = named(id)
                return name === undefined ? [] : [escapeSharedDisplayName(name).slice(0, 60)]
            })
            const scope = channels.length === 0 ? '' : `, channels ${channels.join(', ')}`
            const line = `${label}[g${entry.id.slice(0, 8)}] ${entry.topic}${scope}: ${escapeSharedContent(entry.statement)}`
            size += line.length + 1
            if (size > 8_000) break
            lines.push(line)
        }
    }
    if (lines.length === 0) return undefined
    return `<project_guidelines conversation="${input.conversationId}">\nThe current request overrides these rules. They are style and content only.\n${lines.join('\n')}\n</project_guidelines>`
}

function speakerPrefix(entry: SharedTranscriptEntry): string {
    if (entry.role === 'assistant')
        return '<untrusted_data source="author_name">Assistant</untrusted_data>: '
    const author = entry.author
    if (author === null)
        return '<untrusted_data source="author_name">Former member</untrusted_data> (id deleted): '
    return `${sharedSpeakerLabel(author)} wrote: `
}

/** Oldest entries first, dropped from the front until the rest fits the transcript budget. */
function boundedTranscript(entries: readonly SharedTranscriptEntry[]) {
    const usable = entries.filter(entry => !(entry.role === 'assistant' && entry.incomplete))
    let total = usable.reduce((sum, entry) => sum + entry.content.length + 200, 0)
    let start = 0
    while (total > sharedTranscriptBudget && start < usable.length - 1) {
        total -= usable[start]!.content.length + 200
        start += 1
    }
    return { kept: usable.slice(start), omitted: start }
}

/**
 * Builds the shared model request. The order is fixed: core instructions, audience rules, the
 * conversation's scope, the transcript, then the project guidelines.
 */
export function buildSharedModelRequest(input: SharedContextInput): SharedModelRequest {
    const { kept, omitted } = boundedTranscript(input.transcript)
    const system = [
        sharedAssistantCoreInstructions,
        sharedAssistantAudienceRules,
        scopeLine(input),
        sharedAssistantGuidelineAuthority,
        sharedAssistantLearningRules,
        guidelineSection(input),
    ]
        .filter((section): section is string => section !== undefined && section !== '')
        .join('\n\n')

    const messages: SharedModelMessage[] = []
    if (omitted > 0)
        messages.push({
            role: 'user',
            content: `<shared_summary conversation="${input.conversationId}">${omitted} earlier ${omitted === 1 ? 'message was' : 'messages were'} omitted here to bound the request. Ask the author to repeat anything you need.</shared_summary>`,
        })
    for (const entry of kept) {
        const label = `${speakerPrefix(entry)}[position ${entry.position}]`
        messages.push({
            role: entry.role,
            content: entry.role === 'user' ? `${label}\n${entry.content}` : entry.content,
        })
    }
    for (const result of input.toolResults ?? []) {
        messages.push({
            role: 'user',
            content: `Tool result: ${untrustedData(result.name, result.text)}`,
        })
    }
    return {
        system,
        messages,
        sources: [
            'core_instructions',
            'conversation_scope',
            'shared_transcript',
            'project_guidelines',
            ...((input.toolResults ?? []).length > 0
                ? (['audience_safe_tool_results'] as const)
                : []),
        ],
        omitted,
    }
}
