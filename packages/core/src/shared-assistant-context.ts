/**
 * Shared Assistant conversations (SPEC-021): the vocabulary of the isolated model context and
 * the audience-bound guideline filter. Project rules are recorded by the model through the
 * `remember_project_rule` tool (see ADR-106 §11a), never by keyword matching in code.
 *
 * Everything here is pure so the API runtime and its tests share one definition of the boundary.
 * The model request for a shared conversation is built from an allowlist; nothing in this module
 * can reach personal memory, personal settings, a Studio page, another conversation's summary or
 * a private provider credential.
 */

import {
    assistantMemoryDuplicateThreshold,
    assistantMemorySingleValueTopics,
    assistantMemorySimilarity,
    sameAssistantMemoryChannels,
    type AssistantMemorySource,
} from './assistant-memory'
import { type ProjectGuideline } from './project-guidelines'

/** The audience a shared conversation was created for, as its scope history records it. */
export type SharedConversationScope =
    | { readonly kind: 'project'; readonly projectId: string }
    | { readonly kind: 'channel'; readonly projectId: string; readonly channelId: string }
    | { readonly kind: 'cross_project'; readonly projectIds: readonly string[] }
    | { readonly kind: 'private'; readonly userId: string | null }

/** The sources a shared model request may read. Nothing else may reach the request. */
export const sharedAssistantContextSources = [
    'core_instructions',
    'conversation_scope',
    'shared_transcript',
    'project_guidelines',
    'audience_safe_tool_results',
] as const
export type SharedAssistantContextSource = (typeof sharedAssistantContextSources)[number]

/** Sources that must never reach a shared request, named so tests and reviews can assert them. */
export const sharedAssistantForbiddenSources = [
    'personal_memory',
    'personal_project_memory',
    'personal_settings',
    'studio_page',
    'foreign_conversation_summary',
    'provider_credentials',
    'provider_session',
] as const
export type SharedAssistantForbiddenSource = (typeof sharedAssistantForbiddenSources)[number]

/** The most projects one shared conversation may span. The API, Studio and SPEC-021 share it. */
export const sharedAssistantMaxProjects = 50

/**
 * Tool groups the first Labs scope excludes from shared conversations. Personal memory tools
 * are excluded by name in the API layer; the shared project-rule tool is not personal memory
 * and stays available.
 */
export const sharedAssistantExcludedToolGroups = ['browser', 'web'] as const
export type SharedAssistantExcludedToolGroup = (typeof sharedAssistantExcludedToolGroups)[number]

export function sharedScopeProjectIds(scope: SharedConversationScope): readonly string[] {
    switch (scope.kind) {
        case 'project':
        case 'channel':
            return [scope.projectId]
        case 'cross_project':
            return scope.projectIds
        case 'private':
            return []
    }
}

/** The channel a conversation is confined to, or null when it is not a channel conversation. */
export function sharedScopeChannelId(scope: SharedConversationScope): string | null {
    return scope.kind === 'channel' ? scope.channelId : null
}

// eslint-disable-next-line no-control-regex
const invisibleOrControl = /[\p{Cf}\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F-\u009F]/gu
const envelopeTag = /<(?=\s*\/?\s*(?:untrusted|saved_preferences|project_guidelines|shared))/gi
const nameSyntax = /[[\](){}<>\r\n\u2028\u2029]/gu

/**
 * Untrusted content that must reach the model intact, such as a project guideline's statement.
 *
 * It applies the same normalization and envelope defense as `escapeSharedDisplayName` without its
 * display-name length cap, and it keeps the text readable instead of removing syntax: every `<`
 * and `>` is escaped, so no field can open or close the envelope around it, and a long statement
 * arrives whole instead of cut mid-sentence.
 */
export function escapeSharedContent(content: string): string {
    return content
        .normalize('NFKC')
        .replace(invisibleOrControl, '')
        .replace(/</gu, '&lt;')
        .replace(/>/gu, '&gt;')
        .replace(/\r\n|[\r\n\u2028\u2029]/gu, ' ')
        .replace(/\s{2,}/gu, ' ')
        .trim()
}

/**
 * A display name from a stored participant row is untrusted display data. It never grants identity
 * or authority: only the stored user id does, and the model is told so.
 */
export function escapeSharedDisplayName(name: string): string {
    return name
        .normalize('NFKC')
        .replace(invisibleOrControl, '')
        .replace(envelopeTag, '&lt;')
        .replace(nameSyntax, ' ')
        .replace(/\s{2,}/gu, ' ')
        .trim()
        .slice(0, 100)
}

/** One attributed speaker line: a stored id plus the escaped display name. */
export function sharedSpeakerLabel(speaker: {
    readonly userId: string | null
    readonly name: string
}): string {
    const id = speaker.userId === null ? 'deleted' : escapeSharedDisplayName(speaker.userId)
    return `<untrusted_data source="author_name">${escapeSharedDisplayName(speaker.name)}</untrusted_data> (id ${id})`
}

/**
 * Whether a guideline entry applies to the request. A channel conversation gets the project's
 * general rules plus its own channel's rules, and never another channel's metadata. A project or
 * cross-project conversation gets the general rules, plus channel rules only for the channels the
 * caller passes as eligible for this request.
 */
export function appliesToSharedRequest(
    entry: Pick<ProjectGuideline, 'channelIds' | 'projectId'>,
    filter: {
        readonly projectId?: string
        readonly channelId?: string | null
        readonly eligibleChannelIds?: readonly string[]
    }
): boolean {
    if (filter.projectId !== undefined && entry.projectId !== filter.projectId) return false
    const scopedTo = entry.channelIds ?? []
    if (scopedTo.length === 0) return true
    if (filter.channelId !== undefined && filter.channelId !== null)
        return scopedTo.includes(filter.channelId)
    const eligible = filter.eligibleChannelIds ?? []
    return scopedTo.some(channelId => eligible.includes(channelId))
}

/** Keeps entries in order while they fit the project's entry and character budget. */
export function withinSharedGuidelineBudget(
    entries: readonly ProjectGuideline[],
    limits: { readonly maxEntries: number; readonly maxCharacters: number }
): ProjectGuideline[] {
    const kept: ProjectGuideline[] = []
    let characters = 0
    for (const entry of entries) {
        const size = [...entry.statement].length
        if (kept.length >= limits.maxEntries || characters + size > limits.maxCharacters) break
        kept.push(entry)
        characters += size
    }
    return kept
}

/**
 * A rule for the project's content, as the model records it from the author's own committed
 * message through the `remember_project_rule` tool. The model understands the instruction in
 * any language; code only checks the statement (ADR-106 §4 length and credentials) and grounds
 * it in that message. No keyword heuristic decides what counts as a rule.
 */
export interface SharedProjectRule {
    readonly topic: ProjectGuideline['topic']
    readonly statement: string
}

/** Entries of one project a new rule supersedes, so a repeat replaces instead of duplicating. */
export function supersededSharedRules(
    existing: readonly ProjectGuideline[],
    rule: Pick<SharedProjectRule, 'topic' | 'statement'>,
    channelIds: readonly string[] | null
): ProjectGuideline[] {
    const sameScope = existing.filter(entry =>
        sameAssistantMemoryChannels(entry.channelIds, channelIds)
    )
    const singleValue = assistantMemorySingleValueTopics.has(rule.topic as never)
    return sameScope.filter(
        entry =>
            entry.topic === rule.topic &&
            (singleValue ||
                assistantMemorySimilarity(entry.statement, rule.statement) >=
                    assistantMemoryDuplicateThreshold)
    )
}

/** The project's shared rule provenance, as the API and Studio show it. */
export interface SharedProjectRuleProvenance {
    readonly authorId: string | null
    readonly authorName: string | null
    readonly conversationId: string | null
    readonly sourceMessageId: string | null
    readonly at: number
    readonly source: AssistantMemorySource
}
