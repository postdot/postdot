import type { ProjectGuidelineTopic } from '@postdot/core'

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
