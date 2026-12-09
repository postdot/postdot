import {
    assistantMemoryBasis,
    assistantMemoryDuplicateThreshold,
    assistantMemorySimilarity,
    isProjectGuidelineSnapshot,
    looksLikeAssistantMemoryCredential,
    normalizeAssistantMemoryText,
    projectGuidelineMaxLength,
    projectGuidelineReference,
    projectGuidelineTopics,
    sameAssistantMemoryChannels,
    type AssistantMemoryDecision,
    type ProjectGuideline,
    type ProjectGuidelineSnapshot,
} from '@postdot/core'

import {
    checkedGuidelineStatement,
    GuidelineError,
    type ProjectGuidelineService,
} from '../projects/guidelines'
import { trustedWriteProjects } from './approval-scope'
import {
    AssistantToolError,
    resolveAssistantToolProject,
    type AssistantApi,
} from './assistant-tools'
import { groundingMessage } from './memory-tools'

export const guidelineToolName = 'propose_guideline'

export const guidelineToolDeclaration = {
    name: guidelineToolName,
    description:
        'Propose one durable shared rule for writing project content. Studio asks a project manager to confirm before saving.',
    parameters: {
        type: 'object',
        properties: {
            project: {
                type: 'string',
                description: 'Project name or id. Defaults to the open project.',
            },
            topic: { type: 'string', enum: [...projectGuidelineTopics] },
            statement: { type: 'string', maxLength: projectGuidelineMaxLength },
            channels: { type: 'array', items: { type: 'string' }, maxItems: 10 },
            replaces: {
                type: 'string',
                description: 'Reference of one guideline this replaces, for example g3f9a2c1d.',
            },
            basisMessageId: { type: 'string', maxLength: 32 },
        },
        required: ['topic', 'statement', 'basisMessageId'],
        additionalProperties: false,
    },
    approval: true,
} as const

export async function captureGuidelineSnapshot(
    input: Readonly<Record<string, unknown>>,
    userTexts: readonly string[],
    activeProject: string | null,
    userId: string,
    api: AssistantApi,
    guidelines: ProjectGuidelineService
): Promise<ProjectGuidelineSnapshot> {
    const basisMessageId = typeof input.basisMessageId === 'string' ? input.basisMessageId : ''
    const message = groundingMessage(userTexts, basisMessageId)
    if (looksLikeAssistantMemoryCredential(normalizeAssistantMemoryText(message)))
        throw new AssistantToolError('Use a message without passwords, keys or tokens.')
    const wanted = input.project ?? activeProject
    if (wanted === null) throw new AssistantToolError('Open or @-reference the project first.')
    const { id, name } = await resolveAssistantToolProject(api, wanted)
    if (!trustedWriteProjects(userTexts).has(id))
        throw new AssistantToolError('Open or @-reference the project first.')
    if (!(await guidelines.canManage(userId, id)))
        throw new AssistantToolError(
            'Ask a project editor to update the guidelines. You can offer to save this as a personal project preference.'
        )

    const topic = projectGuidelineTopics.find(topic => topic === input.topic)
    if (topic === undefined || typeof input.statement !== 'string')
        throw new AssistantToolError('Provide a topic and a guideline statement.')
    const statement = checkedGuidelineStatement(input.statement)
    const channels: { id: string; name: string }[] = []
    if (Array.isArray(input.channels) && input.channels.length > 0) {
        const available = await guidelines.channels(id)
        const seen = new Set<string>()
        for (const value of input.channels as unknown[]) {
            const channel = available.find(
                channel =>
                    typeof value === 'string' &&
                    (channel.id === value || channel.name.toLowerCase() === value.toLowerCase())
            )
            if (!channel) throw new AssistantToolError('Choose an active project channel.')
            if (seen.has(channel.id)) continue
            seen.add(channel.id)
            channels.push(channel)
        }
        if (channels.length > 10)
            throw new AssistantToolError('Choose up to 10 active project channels.')
    }
    const existing = await guidelines.list(userId, id)
    const reference =
        typeof input.replaces === 'string' ? input.replaces.replace(/^\[|\]$/g, '') : undefined
    const replaced =
        reference === undefined
            ? existing.find(
                  entry =>
                      entry.topic === topic &&
                      sameAssistantMemoryChannels(
                          entry.channelIds,
                          channels.map(channel => channel.id)
                      ) &&
                      assistantMemorySimilarity(entry.statement, statement) >=
                          assistantMemoryDuplicateThreshold
              )
            : existing.find(
                  entry =>
                      entry.id === reference || projectGuidelineReference(entry.id) === reference
              )
    if (reference !== undefined && replaced === undefined)
        throw new AssistantToolError('That guideline changed or is no longer available.')
    return {
        kind: 'guideline',
        project: { id, name },
        topic,
        statement,
        channels,
        replaces:
            replaced === undefined
                ? []
                : [{ id: replaced.id, statement: replaced.statement, revision: replaced.revision }],
        basisMessageId,
        basis: assistantMemoryBasis(message),
    }
}

export interface GuidelineUndo {
    projectId: string
    entry: Pick<ProjectGuideline, 'id' | 'revision'>
    previous: ProjectGuideline | null
}

export async function runGuidelineTool(
    pinned: unknown,
    edits: AssistantMemoryDecision,
    userId: string,
    conversationId: string,
    guidelines: ProjectGuidelineService
) {
    if (!isProjectGuidelineSnapshot(pinned))
        throw new AssistantToolError('Approval details are missing. Ask again.')
    try {
        const { entry, previous } = await guidelines.save(
            userId,
            pinned.project.id,
            {
                topic: pinned.topic,
                statement: edits.statement ?? pinned.statement,
                channelIds: pinned.channels?.map(channel => channel.id) ?? null,
                source: 'assistant',
                sourceRef: conversationId,
                basisMessageId: pinned.basisMessageId,
                basis: pinned.basis,
            },
            pinned.replaces[0]
        )
        const undo: GuidelineUndo = {
            projectId: pinned.project.id,
            entry: { id: entry.id, revision: entry.revision },
            previous,
        }
        return {
            text: `Updated the project guidelines as [${projectGuidelineReference(entry.id)}].`,
            block: {
                kind: 'guideline-saved',
                entryId: entry.id,
                statement: entry.statement,
                projectName: pinned.project.name.slice(0, 200),
            },
            undo,
        }
    } catch (error) {
        if (error instanceof GuidelineError) throw new AssistantToolError(error.message)
        throw error
    }
}
