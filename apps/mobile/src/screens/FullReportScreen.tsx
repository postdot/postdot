import { exportProjectPerformanceCsv } from '@postdot/client'
import { useEffect, useRef, useState } from 'react'
import { RefreshControl, ScrollView } from 'react-native'
import { SafeAreaView } from 'react-native-safe-area-context'

import { EngagementReport } from '../components/performance/EngagementReport'
import {
    PERIODS,
    PublishingReport,
    type PublishingScope,
} from '../components/performance/PublishingReport'
import { ScreenHeader } from '../components/ScreenHeader'
import { showToast } from '../components/Toast'
import { Segmented } from '../components/ui'
import { isAuthenticationError, unwrap } from '../lib/api'
import { invalidateProjectQueries } from '../lib/query-cache'
import { saveCsv } from '../lib/share'
import { useApp } from '../lib/state'

/**
 * The rows the Performance page is made of, as Studio's full report: what came back, post by post
 * with the choice of tags, and every outcome of what was published.
 */
export function FullReportScreen({
    days,
    channelId,
    onClose,
}: {
    readonly days: string | undefined
    readonly channelId: string | undefined
    readonly onClose: () => void
}) {
    const { say, theme, client, projectId, expireSession } = useApp()
    const [view, setView] = useState<'engagement' | 'publishing'>('engagement')
    const [tagIds, setTagIds] = useState<readonly string[]>([])
    const [scope, setScope] = useState<PublishingScope>({
        days: PERIODS.find(value => value === days) ?? '30',
        channelId: channelId ?? null,
        campaignId: null,
    })
    const [exporting, setExporting] = useState(false)

    const download = useRef<AbortController | null>(null)
    useEffect(() => () => download.current?.abort(), [projectId])

    async function exportCsv() {
        if (client === null || projectId === null || exporting) return
        const controller = new AbortController()
        download.current = controller
        setExporting(true)
        try {
            const result = await exportProjectPerformanceCsv(
                client,
                projectId,
                { tagIds: [...tagIds] },
                controller.signal
            )
            if (controller.signal.aborted) return
            const { csv, filename } = unwrap(result)
            download.current = null
            setExporting(false)
            if (await saveCsv(filename, csv)) showToast(say('performance_export_done'))
        } catch (caught) {
            if (controller.signal.aborted) return
            if (isAuthenticationError(caught)) void expireSession()
            else showToast(say('performance_export_failed'))
        } finally {
            if (download.current === controller) {
                download.current = null
                setExporting(false)
            }
        }
    }

    return (
        <SafeAreaView style={{ flex: 1, backgroundColor: theme.background }}>
            <ScreenHeader
                title={say('performance_full_report')}
                onBack={onClose}
                action={{
                    icon: 'dots',
                    label: say('performance_more_actions'),
                    groups: [
                        [
                            {
                                id: 'export',
                                icon: 'download',
                                label: exporting
                                    ? say('performance_export_pending')
                                    : say('performance_export_csv'),
                                disabled: exporting,
                                onPress: () => void exportCsv(),
                            },
                            ...(exporting
                                ? [
                                      {
                                          id: 'cancel-export',
                                          icon: 'close' as const,
                                          label: say('performance_export_cancel'),
                                          onPress: () => download.current?.abort(),
                                      },
                                  ]
                                : []),
                        ],
                    ],
                }}
            />
            <ScrollView
                contentContainerStyle={{ padding: 16, paddingBottom: 48, gap: 24 }}
                refreshControl={
                    <RefreshControl
                        refreshing={false}
                        onRefresh={() => {
                            if (projectId !== null) invalidateProjectQueries(projectId)
                        }}
                        tintColor={theme.action}
                    />
                }>
                <Segmented
                    label={say('performance_full_report')}
                    value={view}
                    onChange={setView}
                    options={[
                        { value: 'engagement', label: say('delivery_engagement_title') },
                        { value: 'publishing', label: say('delivery_title') },
                    ]}
                />
                {view === 'engagement' ? (
                    <EngagementReport tagIds={tagIds} onTags={setTagIds} />
                ) : (
                    <PublishingReport scope={scope} onScope={setScope} />
                )}
            </ScrollView>
        </SafeAreaView>
    )
}
