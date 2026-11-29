export const assistantSettingsAnchor = 'assistant-settings-title'

export function assistantSettingsHref(projectId: string | null, workspaceId: string | null) {
    const search = new URLSearchParams({ projectId: projectId ?? 'none' })
    if (workspaceId !== null) search.set('workspaceId', workspaceId)
    return `/dashboard/settings?${search}#${assistantSettingsAnchor}`
}
