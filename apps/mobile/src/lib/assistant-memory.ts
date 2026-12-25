import type { AssistantMemoryTopic, ProjectGuidelineTopic } from '@postdot/core'
import { formatAssistantMemoryExport } from '@postdot/core/assistant-settings-forms'

import { MobileApiError, sharedJson, type SharedConnection } from './api'
import type { StudioMessageKey, StudioMessageParams } from './studio-messages'
import { studioKey } from './studio-messages'

type Say = (key: StudioMessageKey, params?: StudioMessageParams) => string

/** What a remembered preference is about, in the words of Studio. */
export const memoryTopics: Record<ProjectGuidelineTopic, StudioMessageKey> = {
    language: studioKey('memory_topic_language'),
    tone: studioKey('memory_topic_tone'),
    length: studioKey('memory_topic_length'),
    format: studioKey('memory_topic_format'),
    audience: studioKey('memory_topic_audience'),
    channels: studioKey('memory_topic_channels'),
    scheduling: studioKey('memory_topic_scheduling'),
    workflow: studioKey('memory_topic_workflow'),
    other: studioKey('memory_topic_other'),
    emoji: studioKey('guideline_topic_emoji'),
    vocabulary: studioKey('guideline_topic_vocabulary'),
}

export const memoryScope = (say: Say, projectName: string | null | undefined) =>
    projectName ? say('memory_scope_project', { project: projectName }) : say('memory_scope_all')

export interface AssistantMemoryChannel {
    readonly id: string
    readonly name: string
}

export interface AssistantMemory {
    readonly id: string
    readonly projectId: string | null
    readonly projectName: string | null
    readonly topic: AssistantMemoryTopic
    readonly statement: string
    readonly channelIds: readonly string[] | null
    readonly channels: readonly AssistantMemoryChannel[] | null
    readonly expiresAt: number | null
    readonly basisMessageId: string | null
    readonly basis: string | null
    readonly source: 'assistant' | 'studio' | 'api'
    readonly sourceRef: string | null
    readonly revision: number
    readonly createdAt: number
    readonly updatedAt: number
}

export interface AssistantMemoryList {
    readonly memories: readonly AssistantMemory[]
    readonly active: boolean
}

export interface AssistantMemoryStatus {
    readonly enabled: boolean
    readonly active: boolean
    readonly installation: {
        readonly enabled: boolean
        readonly maxEntriesAllProjects: number
        readonly maxEntriesPerProject: number
        readonly maxCharactersAllProjects: number
        readonly maxCharactersPerProject: number
    }
}

export interface SaveAssistantMemoryInput {
    readonly projectId: string | null
    readonly topic: AssistantMemoryTopic
    readonly statement: string
    readonly channelIds: readonly string[] | null
}

export interface UpdateAssistantMemoryInput extends SaveAssistantMemoryInput {
    readonly revision?: number
}

const MEMORIES = '/api/assistant/memories'
const SETTINGS = '/api/assistant/memory-settings'

export const readAssistantMemorySettings = (server: SharedConnection) =>
    sharedJson(server, SETTINGS, { method: 'GET' }) as Promise<AssistantMemoryStatus>

export const saveAssistantMemorySettings = (server: SharedConnection, enabled: boolean) =>
    sharedJson(server, SETTINGS, {
        method: 'PUT',
        body: { enabled },
    }) as Promise<AssistantMemoryStatus>

export const listAssistantMemories = (server: SharedConnection) =>
    sharedJson(server, MEMORIES, { method: 'GET' }) as Promise<AssistantMemoryList>

export const saveAssistantMemory = (server: SharedConnection, body: SaveAssistantMemoryInput) =>
    sharedJson(server, MEMORIES, { method: 'POST', body }) as Promise<{
        readonly memory: AssistantMemory
        readonly replaced: readonly AssistantMemory[]
    }>

export const updateAssistantMemory = (
    server: SharedConnection,
    memoryId: string,
    body: UpdateAssistantMemoryInput
) =>
    sharedJson(server, `${MEMORIES}/${encodeURIComponent(memoryId)}`, {
        method: 'PATCH',
        body,
    }) as Promise<{ readonly memory: AssistantMemory }>

export const deleteAssistantMemory = (server: SharedConnection, memoryId: string) =>
    sharedJson(server, `${MEMORIES}/${encodeURIComponent(memoryId)}`, {
        method: 'DELETE',
    }) as Promise<{ readonly deleted: true }>

export const clearAssistantMemories = (server: SharedConnection) =>
    sharedJson(server, `${MEMORIES}?confirm=true`, {
        method: 'DELETE',
    }) as Promise<{ readonly deleted: number }>

/** Why a memory write was refused, in the words of Studio. */
export function memoryProblem(caught: unknown): StudioMessageKey {
    switch (caught instanceof MobileApiError ? caught.code : '') {
        case 'memory_full':
            return studioKey('memory_error_full')
        case 'memory_credential':
            return studioKey('memory_error_credential')
        case 'memory_off':
            return studioKey('memory_error_off')
        default:
            return studioKey('memory_error_generic')
    }
}

/** Plain text copy of saved preferences, formatted for the phone's share sheet. */
export function assistantMemoryShareText(
    entries: readonly AssistantMemory[],
    say: Say,
    formatDate: (value: number) => string,
    now: number
): string {
    return formatAssistantMemoryExport(entries, {
        title: say('memory_file_title'),
        downloaded: date => say('memory_file_downloaded', { date }),
        scopeAll: say('memory_scope_all'),
        scopeProject: project => say('memory_scope_project', { project }),
        topicLabel: topic => say(memoryTopics[topic]),
        until: date => say('memory_until', { date }),
        formatDate,
        now,
    })
}
