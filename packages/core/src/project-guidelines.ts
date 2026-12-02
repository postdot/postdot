import { assistantMemoryTopics, type AssistantMemorySource } from './assistant-memory'

export const projectGuidelineTopics = [...assistantMemoryTopics, 'emoji', 'vocabulary'] as const
export type ProjectGuidelineTopic = (typeof projectGuidelineTopics)[number]

export const projectGuidelineMaxLength = 300
export const defaultProjectGuidelineLimits = { maxEntries: 30, maxCharacters: 2400 }
export const projectGuidelineLimitRanges = {
    maxEntries: { minimum: 5, maximum: 50 },
    maxCharacters: { minimum: 400, maximum: 4000 },
}

export interface ProjectGuideline {
    readonly id: string
    readonly projectId: string
    readonly topic: ProjectGuidelineTopic
    readonly statement: string
    readonly channelIds: string[] | null
    readonly source: AssistantMemorySource
    readonly sourceRef: string | null
    readonly basisMessageId: string | null
    readonly basis: string | null
    readonly createdBy: string | null
    readonly updatedBy: string | null
    readonly updatedByName: string | null
    readonly revision: number
    readonly createdAt: number
    readonly updatedAt: number
}
