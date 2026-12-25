import type { ProjectGuidelineTopic } from '@postdot/core'
import {
    assistantMemoryTopics,
    type AssistantMemoryScope,
    type AssistantMemoryTopic,
} from '@postdot/core'
import {
    formatAssistantMemoryExport,
    memoryInstallationGuidance,
    type ExportableAssistantMemory,
    type MemoryInstallationGuidance,
} from '@postdot/core/assistant-settings-forms'

import * as m from '@/paraglide/messages.js'

/** Studio's words for memory topics (ADR-106 §3); never the stored enum. */
const topicLabels: Record<AssistantMemoryTopic, () => string> = {
    language: m.memory_topic_language,
    tone: m.memory_topic_tone,
    length: m.memory_topic_length,
    format: m.memory_topic_format,
    audience: m.memory_topic_audience,
    channels: m.memory_topic_channels,
    scheduling: m.memory_topic_scheduling,
    workflow: m.memory_topic_workflow,
    other: m.memory_topic_other,
}

export const memoryTopics: readonly AssistantMemoryTopic[] = assistantMemoryTopics

export function memoryTopicLabel(topic: AssistantMemoryTopic): string {
    return topicLabels[topic]()
}

export function memoryScopeLabel(
    scope: AssistantMemoryScope,
    projectName: string | null | undefined
): string {
    return scope === 'project' && projectName
        ? m.memory_scope_project({ project: projectName })
        : m.memory_scope_all()
}

export const assistantMemoryPreferencesPath = '/dashboard/preferences/assistant-memory'

/** The "Download" file: plain text grouped by scope, in the person's language. */
export function assistantMemoryText(
    entries: readonly ExportableAssistantMemory[],
    formatDate: (value: number) => string,
    now: number
): string {
    return formatAssistantMemoryExport(entries, {
        title: m.memory_file_title(),
        downloaded: date => m.memory_file_downloaded({ date }),
        scopeAll: m.memory_scope_all(),
        scopeProject: project => m.memory_scope_project({ project }),
        topicLabel: memoryTopicLabel,
        until: date => m.memory_until({ date }),
        formatDate,
        now,
    })
}

export function guidelineTopicLabel(topic: ProjectGuidelineTopic) {
    if (topic === 'emoji') return m.guideline_topic_emoji()
    if (topic === 'vocabulary') return m.guideline_topic_vocabulary()
    return memoryTopicLabel(topic)
}

export { memoryInstallationGuidance, type MemoryInstallationGuidance }
