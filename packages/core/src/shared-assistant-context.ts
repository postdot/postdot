/**
 * Shared Assistant conversations (SPEC-021): the vocabulary of the isolated model context, the
 * audience-bound guideline filter and the bounded project-rule extraction.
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
    type assistantMemoryTopics,
    looksLikeAssistantMemoryCredential,
    normalizeAssistantMemoryText,
    sameAssistantMemoryChannels,
    type AssistantMemorySource,
} from './assistant-memory'
import { projectGuidelineMaxLength, type ProjectGuideline } from './project-guidelines'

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

/** Tool groups the first Labs scope excludes from shared conversations. */
export const sharedAssistantExcludedToolGroups = ['browser', 'web', 'memory'] as const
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
 * A rule for the project's content, as recognized in the author's own committed message.
 * `statement` still has to pass the ADR-106 §4 checks before any write.
 */
export interface SharedProjectRule {
    readonly topic: (typeof assistantMemoryTopics)[number] | 'emoji' | 'vocabulary'
    readonly statement: string
}

const ruleStarts = new RegExp(
    [
        '^(?:we|our team|the team|everyone on the team)?\\s*(?:should |must )?',
        '(?:always|never|avoid|prefer|use|keep|write|say|call|spell|format|include|omit|',
        'capitalize|translate|draft|post|tag|label|sign|end|start|open|close)',
        '\\b',
    ].join(''),
    'iu'
)

const ruleNever = /\b(?:never|do not|don't|avoid)\b/iu
const ruleQuantity =
    /\b(?:always|must|should always|keep\b[^.]{0,60}\b(?:under|below|at most|fewer than|no more than)\b|\bunder \d+\b)/iu
const ruleLanguage = /\b(?:in|into)\s+(?:french|spanish|german|italian|portuguese|english)\b/iu
const ruleVocabulary = /\b(?:instead of|use the word|use the term|call (?:it|them))\b/iu

/** Whether the sentence states a lasting rule rather than a one-off instruction. */
function statesRule(sentence: string): boolean {
    return (
        ruleNever.test(sentence) ||
        ruleQuantity.test(sentence) ||
        ruleLanguage.test(sentence) ||
        ruleVocabulary.test(sentence)
    )
}

/** Topics a shared rule may carry. Personal workflow and scheduling stay personal. */
const sharedRuleTopics = [
    'language',
    'tone',
    'length',
    'format',
    'audience',
    'channels',
    'emoji',
    'vocabulary',
    'other',
] as const

/** Categories a stored shared rule may never hold (ADR-106 §4). */
const forbiddenCategories =
    /\b(?:health|illness|diagnosis|diagnoses|diagnosed|diagnostic|religion|religious|faith|church|politics|political|election|party vote|sex|sexual|sexuality|orientation|union|strike action|ethnicity|ethnic|race|racial|disability|disabilities|disabled)\b/iu

function sentenceCase(value: string): string {
    const trimmed = value.trim().replace(/^[-*•\d.)\s]+/u, '')
    if (trimmed === '') return trimmed
    return trimmed.charAt(0).toLocaleUpperCase() + trimmed.slice(1)
}

function classifyRuleTopic(statement: string): SharedProjectRule['topic'] {
    const text = statement.toLocaleLowerCase()
    if (/\bemoji\b|\bemojis\b/u.test(text)) return 'emoji'
    if (/\b(french|spanish|german|italian|portuguese|english|language|translate)\b/u.test(text))
        return 'language'
    if (
        /\b(spell|spelling|capitalize|words?|vocabulary|term|wording|say|call it|instead of)\b/u.test(
            text
        )
    )
        return 'vocabulary'
    if (
        /\b(short|shorter|long|longer|characters?|sentences?|paragraphs?|concise|length|at most)\b/u.test(
            text
        )
    )
        return 'length'
    if (/\b(tone|friendly|formal|informal|warm|plain|playful|serious|enthusiastic)\b/u.test(text))
        return 'tone'
    if (/\b(bullet|list|format|formatting|heading|structure|layout)\b/u.test(text)) return 'format'
    if (/\b(audience|developers|customers|readers|beginners)\b/u.test(text)) return 'audience'
    if (/\b(channel|channels|bluesky|x|linkedin|mastodon|threads|instagram|facebook)\b/u.test(text))
        return 'channels'
    return 'other'
}

/**
 * One bounded extraction step over the author's own committed message (SPEC-021, project memory).
 *
 * It reads only that message, returns at most one rule, and every pattern is style or content.
 * It can never return a permission, a project, a link or an approval: tool results, other
 * conversations and provider output never reach it.
 */
export function extractSharedProjectRule(message: string): SharedProjectRule | null {
    const text = normalizeAssistantMemoryText(message)
    if (text.length === 0 || [...text].length > 1_200) return null
    if (forbiddenCategories.test(text)) return null
    if (looksLikeAssistantMemoryCredential(text)) return null
    // A mention or a reference is data, not a rule the author stated.
    if (/@\[|\]\(|^\[Studio |^\[Shared /u.test(text)) return null
    if (!ruleStarts.test(text)) return null
    if (!statesRule(text)) return null

    const sentence = text
        .split(/(?<=[.!?])\s+/u)
        .map(part => part.trim())
        .find(part => ruleStarts.test(part) && statesRule(part))
    if (sentence === undefined) return null
    const statement = [...sentenceCase(sentence)]
        .slice(0, projectGuidelineMaxLength)
        .join('')
        .replace(/[.,;:\s]+$/u, '')
    if (statement === '') return null
    const topic = classifyRuleTopic(statement)
    if (!(sharedRuleTopics as readonly string[]).includes(topic)) return null
    return { topic, statement }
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
