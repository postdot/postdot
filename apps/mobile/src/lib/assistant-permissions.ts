import type {
    PermissionChoice,
    PermissionFamily,
    PermissionLevel,
    PermissionNote,
    ProjectPermissions,
} from '@postdot/core/assistant-permissions'

import { sharedJson, type SharedConnection } from './api'
import { studioKey, type Say, type StudioMessageKey } from './studio-messages'

const address = (projectId: string) => `/api/assistant/permissions/${encodeURIComponent(projectId)}`

export const readPermissions = (server: SharedConnection, projectId: string) =>
    sharedJson(server, address(projectId), { method: 'GET' }) as Promise<ProjectPermissions>

export type PermissionChange =
    | { readonly level: PermissionLevel }
    | { readonly family: PermissionFamily; readonly choice: PermissionChoice | null }

export const changePermissions = (
    server: SharedConnection,
    projectId: string,
    change: PermissionChange
) =>
    sharedJson(server, address(projectId), {
        method: 'PUT',
        body: change,
    }) as Promise<ProjectPermissions>

export const levelWords: Readonly<
    Record<PermissionLevel, { readonly label: StudioMessageKey; readonly hint: StudioMessageKey }>
> = {
    each: {
        label: studioKey('permission_level_each_label'),
        hint: studioKey('permission_level_each_hint'),
    },
    essential: {
        label: studioKey('permission_level_essential_label'),
        hint: studioKey('permission_level_essential_hint'),
    },
    alone: {
        label: studioKey('permission_level_alone_label'),
        hint: studioKey('permission_level_alone_hint'),
    },
}

export const choiceLabels: Readonly<Record<PermissionChoice, StudioMessageKey>> = {
    ask: studioKey('permission_asks_label'),
    alone: studioKey('permission_alone_label'),
}

export const familyLabels: Readonly<Record<PermissionFamily, StudioMessageKey>> = {
    write: studioKey('permission_write_label'),
    plan: studioKey('permission_plan_label'),
    publish: studioKey('permission_publish_label'),
    reply: studioKey('permission_reply_label'),
    delete: studioKey('permission_delete_label'),
    spend: studioKey('permission_spend_label'),
}

type Words = Partial<Readonly<Record<PermissionFamily, StudioMessageKey>>>

/** What the third choice of a card allows, in the project it is about. */
const scopes: Words = {
    write: studioKey('permission_write_scope'),
    plan: studioKey('permission_plan_scope'),
    publish: studioKey('permission_publish_scope'),
    reply: studioKey('permission_reply_scope'),
}
const allowed: Words = {
    write: studioKey('permission_write_allowed'),
    plan: studioKey('permission_plan_allowed'),
    publish: studioKey('permission_publish_allowed'),
    reply: studioKey('permission_reply_allowed'),
}
const used: Words = {
    plan: studioKey('permission_plan_used'),
    publish: studioKey('permission_publish_used'),
    reply: studioKey('permission_reply_used'),
}

export function permissionScope(family: PermissionFamily, project: string, say: Say) {
    const key = scopes[family]
    return key === undefined ? null : say(key, { project })
}

export function permissionNoteText({ kind, family, project }: PermissionNote, say: Say): string {
    const key = (kind === 'allowed' ? allowed : used)[family]
    return key === undefined ? say('permission_other_used') : say(key, { project: project.name })
}
