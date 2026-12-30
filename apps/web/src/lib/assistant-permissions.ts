import type {
    PermissionChoice,
    PermissionFamily,
    PermissionLevel,
    PermissionNote,
    ProjectPermissions,
} from '@postdot/core/assistant-permissions'
import { queryOptions, useMutation, useQueryClient } from '@tanstack/react-query'

import * as m from '@/paraglide/messages.js'

export const assistantPermissionsPath = '/dashboard/preferences/assistant-permissions'

const address = (projectId: string) => `/api/assistant/permissions/${encodeURIComponent(projectId)}`

async function read(response: Response): Promise<ProjectPermissions> {
    if (!response.ok) throw new Error(`Permissions answered ${response.status}`)
    return (await response.json()) as ProjectPermissions
}

export const assistantPermissions = (projectId: string) =>
    queryOptions({
        queryKey: ['assistant-permissions', projectId] as const,
        queryFn: async ({ signal }) => read(await fetch(address(projectId), { signal })),
        // Another client, or a card, may have changed them.
        refetchOnMount: 'always',
        refetchOnWindowFocus: 'always',
    })

export type PermissionChange =
    | { readonly level: PermissionLevel }
    | { readonly family: PermissionFamily; readonly choice: PermissionChoice | null }

export function useChangePermissions(projectId: string) {
    const client = useQueryClient()
    return useMutation({
        mutationFn: async (change: PermissionChange) =>
            read(
                await fetch(address(projectId), {
                    method: 'PUT',
                    headers: { 'content-type': 'application/json' },
                    body: JSON.stringify(change),
                })
            ),
        onSuccess: saved => client.setQueryData(assistantPermissions(projectId).queryKey, saved),
    })
}

export const levelWords: Readonly<
    Record<PermissionLevel, { readonly label: () => string; readonly hint: () => string }>
> = {
    each: { label: m.permission_level_each_label, hint: m.permission_level_each_hint },
    essential: {
        label: m.permission_level_essential_label,
        hint: m.permission_level_essential_hint,
    },
    alone: { label: m.permission_level_alone_label, hint: m.permission_level_alone_hint },
}

export const familyLabels: Readonly<Record<PermissionFamily, () => string>> = {
    write: m.permission_write_label,
    plan: m.permission_plan_label,
    publish: m.permission_publish_label,
    reply: m.permission_reply_label,
    delete: m.permission_delete_label,
    spend: m.permission_spend_label,
}

type Named = (values: { project: string }) => string

/** What the third choice of a card allows, in the project it is about. */
const scopes: Partial<Readonly<Record<PermissionFamily, Named>>> = {
    write: m.permission_write_scope,
    plan: m.permission_plan_scope,
    publish: m.permission_publish_scope,
    reply: m.permission_reply_scope,
}
export const permissionScope = (family: PermissionFamily, project: string) =>
    scopes[family]?.({ project })

const allowed: Partial<Readonly<Record<PermissionFamily, Named>>> = {
    write: m.permission_write_allowed,
    plan: m.permission_plan_allowed,
    publish: m.permission_publish_allowed,
    reply: m.permission_reply_allowed,
}
const used: Partial<Readonly<Record<PermissionFamily, () => string>>> = {
    plan: m.permission_plan_used,
    publish: m.permission_publish_used,
    reply: m.permission_reply_used,
}

export const permissionNoteText = ({ kind, family, project }: PermissionNote) =>
    (kind === 'allowed' ? allowed[family]?.({ project: project.name }) : used[family]?.()) ??
    m.permission_other_used()
