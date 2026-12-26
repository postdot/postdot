import { useEffect } from 'react'
import { View } from 'react-native'

import { getWorkspaceAnalytics, isAuthenticationError, isTimeoutError } from '../../lib/api'
import { projectResults } from '../../lib/performance'
import { queryKeys } from '../../lib/query-cache'
import { useApp } from '../../lib/state'
import { useCachedQuery } from '../../lib/use-query'
import { ErrorBanner, LoadingRow } from '../ui'
import { ChannelResults, Figures, Note, type Figure } from './panels'

/**
 * The projects of the workspace side by side. Counts add up; interactions do too, but each
 * project was refreshed at its own time, so nothing here is compared with an earlier period.
 */
export function WorkspaceResults({
    workspaceId,
    days,
    onOpen,
}: {
    readonly workspaceId: string
    readonly days: string
    readonly onOpen: (projectId: string) => void
}) {
    const { t, say, client, expireSession } = useApp()
    const query = useCachedQuery(queryKeys.workspaceResults(workspaceId, days), async signal =>
        client === null
            ? null
            : getWorkspaceAnalytics(client, workspaceId, { days: Number(days), signal })
    )
    const signedOut = isAuthenticationError(query.error)
    useEffect(() => {
        if (signedOut) void expireSession()
    }, [signedOut, expireSession])

    if (query.data === undefined || query.data === null)
        return query.error === null ? (
            <LoadingRow label={t('common_loading')} />
        ) : (
            <ErrorBanner
                message={
                    isTimeoutError(query.error)
                        ? t('request_timeout')
                        : t('performance_load_failed')
                }
                onRetry={() => void query.refresh()}
            />
        )

    const { totals } = query.data
    const results = projectResults(query.data.projects)
    if (results.length === 0) return <Note>{say('performance_workspace_empty')}</Note>
    const troubled = totals.failed + totals.ambiguous
    const figures: Figure[] = [
        { label: t('delivery_published'), value: totals.published },
        ...(totals.measuredPublications === 0
            ? []
            : [{ label: t('performance_interactions'), value: totals.interactions }]),
        {
            label: say('performance_workspace_projects'),
            value: results.filter(({ published }) => published > 0).length,
        },
        ...(troubled === 0
            ? []
            : [
                  {
                      label: say('nav_needs_attention'),
                      value: troubled,
                      tone: 'danger' as const,
                  },
              ]),
    ]
    return (
        <View style={{ gap: 28 }}>
            <Figures figures={figures} />
            <ChannelResults title={say('nav_all_projects')} channels={results} onOpen={onOpen} />
        </View>
    )
}
