export const assistantSettingsAnchor = 'assistant-settings-title'
export const assistantSettingsQueryKey = ['installation-assistant'] as const
export const assistantUsageQueryKey = ['installation-assistant-usage'] as const

export function assistantSettingsHref(
    projectId: string | null,
    workspaceId: string | null,
    page: 'assistant' | 'diagnostics' = 'assistant'
) {
    const search = new URLSearchParams({ projectId: projectId ?? 'none' })
    if (workspaceId !== null) search.set('workspaceId', workspaceId)
    return `/dashboard/settings/${page}?${search}`
}
