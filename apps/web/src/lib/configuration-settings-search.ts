interface ConfigurationSettingsSearch {
    projectId?: string
    workspaceId?: string
}

export function validateConfigurationSettingsSearch(
    search: Record<string, unknown>
): ConfigurationSettingsSearch {
    const validated: ConfigurationSettingsSearch = {}
    if (typeof search.projectId === 'string' && search.projectId.length > 0) {
        validated.projectId = search.projectId
    }
    if (typeof search.workspaceId === 'string' && search.workspaceId.length > 0) {
        validated.workspaceId = search.workspaceId
    }
    return validated
}
