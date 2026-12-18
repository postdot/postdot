import type { ProjectGuidelineTopic } from '@postdot/core'
import {
    assistantMemoryTopics,
    type AssistantMemoryScope,
    type AssistantMemoryTopic,
} from '@postdot/core'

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

interface ExportedEntry {
    readonly projectId: string | null
    readonly projectName: string | null
    readonly topic: AssistantMemoryTopic
    readonly statement: string
    readonly channels: readonly { readonly name: string }[] | null
    readonly expiresAt: number | null
}

/** The "Download" file: plain text grouped by scope, in the person's language. */
export function assistantMemoryText(
    entries: readonly ExportedEntry[],
    formatDate: (value: number) => string,
    now: number
): string {
    const groups = new Map<string, ExportedEntry[]>()
    for (const entry of entries) {
        const key = entry.projectId === null ? '' : entry.projectId
        groups.set(key, [...(groups.get(key) ?? []), entry])
    }
    const lines = [m.memory_file_title(), m.memory_file_downloaded({ date: formatDate(now) }), '']
    const ordered = [...groups.entries()].sort(([left], [right]) =>
        left === '' ? -1 : right === '' ? 1 : 0
    )
    for (const [key, group] of ordered) {
        lines.push(
            key === ''
                ? m.memory_scope_all()
                : m.memory_scope_project({ project: group[0]?.projectName ?? key })
        )
        for (const entry of group) {
            const details = [
                memoryTopicLabel(entry.topic),
                ...(entry.channels === null || entry.channels.length === 0
                    ? []
                    : [entry.channels.map(channel => channel.name).join(', ')]),
                ...(entry.expiresAt === null
                    ? []
                    : [m.memory_until({ date: formatDate(entry.expiresAt) })]),
            ].join(', ')
            lines.push(`- ${entry.statement} (${details})`)
        }
        lines.push('')
    }
    return lines.join('\n')
}

export function guidelineTopicLabel(topic: ProjectGuidelineTopic) {
    if (topic === 'emoji') return m.guideline_topic_emoji()
    if (topic === 'vocabulary') return m.guideline_topic_vocabulary()
    return memoryTopicLabel(topic)
}

/**
 * Which guidance the personal memory switch shows (GH #196): the usual description, or the
 * reason the switch is off plus, for an administrator only, the way to the installation switch.
 */
export type MemoryInstallationGuidance =
    | 'description'
    | 'installation-admin-link'
    | 'installation-short'

export function memoryInstallationGuidance(input: {
    readonly installationOff: boolean
    readonly isInstanceAdmin: boolean
}): MemoryInstallationGuidance {
    if (!input.installationOff) return 'description'
    return input.isInstanceAdmin ? 'installation-admin-link' : 'installation-short'
}
