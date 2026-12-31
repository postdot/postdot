import {
    assistantMemoryTopics,
    checkAssistantMemoryStatement,
    type AssistantMemorySource,
} from './assistant-memory'

export const projectGuidelineTopics = [...assistantMemoryTopics, 'emoji', 'vocabulary'] as const
export type ProjectGuidelineTopic = (typeof projectGuidelineTopics)[number]

export const projectGuidelineMaxLength = 300

/**
 * The ADR-106 §11a statement rules of a project guideline: 1 to 300 characters, no credential.
 * A guideline is longer than a personal memory, so it carries its own limit rather than reusing
 * the personal one.
 */
export function checkProjectGuidelineStatement(value: string) {
    return checkAssistantMemoryStatement(value, projectGuidelineMaxLength)
}

export const defaultProjectGuidelineLimits = { maxEntries: 30, maxCharacters: 2400 }
export const projectGuidelineLimitRanges = {
    maxEntries: { minimum: 5, maximum: 50 },
    maxCharacters: { minimum: 400, maximum: 4000 },
}

/** A post a guideline comes from: the version they took says how the project speaks. */
export interface ProjectGuidelineOrigin {
    readonly postId: string | null
    readonly publicationId: string | null
    readonly title: string
    /** How the version they took was called. */
    readonly way: string
    readonly at: number
}

export interface ProjectGuideline {
    readonly id: string
    readonly projectId: string
    readonly topic: ProjectGuidelineTopic
    readonly statement: string
    readonly channelIds: string[] | null
    readonly source: AssistantMemorySource
    readonly sourceRef: string | null
    /** The shared conversation the rule came from, while that conversation exists. */
    readonly sourceConversationId: string | null
    readonly basisMessageId: string | null
    readonly basis: string | null
    /** The posts it comes from; empty when it comes from words. */
    readonly origins: ProjectGuidelineOrigin[]
    readonly createdBy: string | null
    readonly createdByName: string | null
    readonly updatedBy: string | null
    readonly updatedByName: string | null
    readonly revision: number
    readonly createdAt: number
    readonly updatedAt: number
}

export interface ProjectGuidelineSnapshot {
    readonly kind: 'guideline'
    readonly project: { readonly id: string; readonly name: string }
    readonly topic: ProjectGuidelineTopic
    readonly statement: string
    readonly channels?: readonly { readonly id: string; readonly name: string }[]
    readonly replaces: readonly Pick<ProjectGuideline, 'id' | 'statement' | 'revision'>[]
    readonly basisMessageId: string
    readonly basis: string
}

export function isProjectGuidelineSnapshot(value: unknown): value is ProjectGuidelineSnapshot {
    return (
        typeof value === 'object' &&
        value !== null &&
        (value as ProjectGuidelineSnapshot).kind === 'guideline' &&
        Array.isArray((value as ProjectGuidelineSnapshot).replaces)
    )
}

export function projectGuidelineReference(id: string) {
    return `g${id.slice(0, 8)}`
}

/** Two excerpts may include different amounts of the same instruction. */
export function sameGuidelineEvidence(basis: string, quote: string) {
    const words = (value: string) =>
        value
            .toLowerCase()
            .replace(/[^\p{L}\p{N}]+/gu, ' ')
            .trim()
    const a = words(basis),
        b = words(quote)
    return (
        a !== '' &&
        b !== '' &&
        (a === b || (Math.min(a.length, b.length) >= 8 && (a.includes(b) || b.includes(a))))
    )
}
