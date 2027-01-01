import type { PostVersions, VoiceNote } from '@postdot/core'

import { sharedJson, type SharedConnection } from './api'

/** Versions of a post to choose from, and what a project keeps of how it speaks (ADR-121). */

const setPath = (projectId: string, id: string) =>
    `/api/projects/${encodeURIComponent(projectId)}/post-versions/${encodeURIComponent(id)}`
const notePath = (projectId: string, id: string) =>
    `/api/projects/${encodeURIComponent(projectId)}/voice/${encodeURIComponent(id)}`

export const readPostVersions = (connection: SharedConnection, projectId: string, id: string) =>
    sharedJson(connection, setPath(projectId, id), { method: 'GET' }) as Promise<PostVersions>

export const changePostVersions = (
    connection: SharedConnection,
    set: Pick<PostVersions, 'id' | 'projectId' | 'revision'>,
    change: 'take' | 'leave' | 'plan',
    body: object = {}
) =>
    sharedJson(connection, `${setPath(set.projectId, set.id)}/${change}`, {
        method: 'POST',
        withOrigin: true,
        body: { revision: set.revision, ...body },
    }) as Promise<PostVersions>

/** Moves a channel-less set onto channels that exist now. */
export const placePostVersions = (
    connection: SharedConnection,
    set: Pick<PostVersions, 'id' | 'projectId' | 'revision'>,
    channelIds: readonly string[]
) =>
    sharedJson(connection, `${setPath(set.projectId, set.id)}/channels`, {
        method: 'POST',
        withOrigin: true,
        body: { revision: set.revision, channels: [...channelIds] },
    }) as Promise<PostVersions>

export const readVoiceNote = (connection: SharedConnection, projectId: string, id: string) =>
    sharedJson(connection, notePath(projectId, id), { method: 'GET' }) as Promise<VoiceNote>

export const answerVoiceNote = (
    connection: SharedConnection,
    note: Pick<VoiceNote, 'id' | 'projectId'>,
    answer: { readonly keep: boolean; readonly statement?: string }
) =>
    sharedJson(connection, `${notePath(note.projectId, note.id)}/answer`, {
        method: 'POST',
        withOrigin: true,
        body: answer,
    }) as Promise<VoiceNote>
