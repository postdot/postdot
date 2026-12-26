import { delta } from '@postdot/core'
import { useEffect } from 'react'
import { View } from 'react-native'

import {
    getProjectAnalytics,
    isAuthenticationError,
    isTimeoutError,
    listChannels,
} from '../../lib/api'
import { formatDay, formatLocaleNumber } from '../../lib/dates'
import { readCampaigns } from '../../lib/marketing'
import {
    deliveryCounters,
    deliveryCoverageIncomplete,
    deliveryDays,
    deliveryDestinations,
    deliveryPeriodLabel,
    isEmptyDeliveryReport,
    previousDeliveryRange,
} from '../../lib/performance'
import { queryKeys } from '../../lib/query-cache'
import { useApp } from '../../lib/state'
import { useCachedQuery } from '../../lib/use-query'
import { GroupedSection } from '../primitives/GroupedSection'
import { channelPicture } from '../primitives/menu-types'
import { SettingsRow } from '../primitives/SettingsRow'
import { ErrorBanner, LoadingRow, Segmented } from '../ui'
import { DailyBars } from './DailyBars'
import { FilterButton } from './FilterButton'
import { Figures, Note, Panel, type Figure } from './panels'

export const PERIODS = ['7', '30', '90'] as const

export interface PublishingScope {
    readonly days: (typeof PERIODS)[number]
    readonly channelId: string | null
    readonly campaignId: string | null
}

/** What went out in a period, with every outcome counted, channel by channel. */
export function PublishingReport({
    scope,
    onScope,
}: {
    readonly scope: PublishingScope
    readonly onScope: (scope: PublishingScope) => void
}) {
    const { say, t, client, projectId, locale, expireSession } = useApp()
    const project = projectId ?? ''
    const known = client !== null && projectId !== null
    const channels =
        useCachedQuery(known ? queryKeys.channels(project) : null, signal =>
            listChannels(client!, project, signal)
        ).data ?? []
    /** Null while marketing is off for the project. */
    const campaigns =
        useCachedQuery(known ? queryKeys.campaigns(project) : null, () =>
            readCampaigns(client!, project)
        ).data ?? null
    const { days, channelId } = scope
    const campaignId = campaigns === null ? null : scope.campaignId
    const query = useCachedQuery(
        known
            ? queryKeys.performance(project, `publishing-${campaignId ?? ''}`, days, channelId)
            : null,
        async signal => {
            const narrowed = {
                ...(channelId === null ? {} : { channelId }),
                ...(campaignId === null ? {} : { campaignId }),
                signal,
            }
            const report = await getProjectAnalytics(client!, project, {
                days: Number(days),
                ...narrowed,
            })
            const before = await getProjectAnalytics(client!, project, {
                ...previousDeliveryRange(report.range),
                ...narrowed,
            }).catch(() => null)
            return { report, before }
        }
    )
    const signedOut = isAuthenticationError(query.error)
    useEffect(() => {
        if (signedOut) void expireSession()
    }, [signedOut, expireSession])

    const nameOf = (id: string) =>
        channels.find(channel => channel.id === id)?.name ?? say('delivery_retired_destination')
    return (
        <>
            <View style={{ gap: 8 }}>
                <Segmented
                    label={say('delivery_period')}
                    value={days}
                    onChange={next => onScope({ ...scope, days: next })}
                    options={PERIODS.map(value => ({
                        value,
                        label: deliveryPeriodLabel(
                            locale,
                            Number(value),
                            t('delivery_period_days')
                        ),
                    }))}
                />
                <View style={{ flexDirection: 'row', flexWrap: 'wrap', columnGap: 24 }}>
                    {channels.length < 2 && channelId === null ? null : (
                        <FilterButton
                            label={say('delivery_destination')}
                            value={
                                channelId === null
                                    ? say('delivery_all_destinations')
                                    : nameOf(channelId)
                            }
                            groups={[
                                [
                                    {
                                        id: 'all',
                                        icon: 'layers',
                                        label: say('delivery_all_destinations'),
                                        selected: channelId === null,
                                        onPress: () => onScope({ ...scope, channelId: null }),
                                    },
                                    ...channels.map(channel => ({
                                        id: channel.id,
                                        label: channel.name,
                                        picture: channelPicture(channel),
                                        selected: channel.id === channelId,
                                        onPress: () => onScope({ ...scope, channelId: channel.id }),
                                    })),
                                ],
                            ]}
                        />
                    )}
                    {campaigns === null || campaigns.length === 0 ? null : (
                        <FilterButton
                            label={say('campaign_filter_label')}
                            value={
                                campaigns.find(({ id }) => id === campaignId)?.name ??
                                say('campaign_filter_all')
                            }
                            groups={[
                                [
                                    {
                                        id: 'all',
                                        label: say('campaign_filter_all'),
                                        selected: campaignId === null,
                                        onPress: () => onScope({ ...scope, campaignId: null }),
                                    },
                                    ...campaigns.map(({ id, name }) => ({
                                        id,
                                        label: name,
                                        selected: id === campaignId,
                                        onPress: () => onScope({ ...scope, campaignId: id }),
                                    })),
                                ],
                            ]}
                        />
                    )}
                </View>
            </View>
            {query.data === undefined ? (
                query.error === null ? (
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
            ) : (
                <Report {...query.data} />
            )}
        </>
    )
}

type Analytics = Awaited<ReturnType<typeof getProjectAnalytics>>

function Report({
    report,
    before,
}: {
    readonly report: Analytics
    readonly before: Analytics | null
}) {
    const { say, t, locale } = useApp()
    const counters = deliveryCounters(report)
    const incomplete = deliveryCoverageIncomplete(report.coverage)
    if (isEmptyDeliveryReport(counters))
        return <Note>{incomplete ? t('delivery_incomplete') : t('delivery_empty')}</Note>
    const previous =
        before === null || incomplete || deliveryCoverageIncomplete(before.coverage)
            ? null
            : deliveryCounters(before)
    const words = {
        published: t('delivery_published'),
        failed: say('delivery_failed'),
        ambiguous: say('delivery_ambiguous'),
        retries: say('delivery_retries'),
    }
    const figures = (Object.keys(words) as (keyof typeof words)[])
        .filter(key => key === 'published' || counters[key] > 0)
        .map((key): Figure => ({
            label: words[key],
            value: counters[key],
            change: delta({
                current: counters[key],
                previous: previous?.[key] ?? 0,
                comparable: previous !== null,
            }),
            ...(key === 'failed' || key === 'ambiguous' ? { tone: 'danger' as const } : {}),
        }))
    const day = (at: number) => formatDay(locale, at, report.projectTimeZone)
    return (
        <>
            <View style={{ gap: 8 }}>
                <Figures figures={figures} />
                <Note>
                    {say('delivery_range', {
                        from: day(report.range.from),
                        to: day(report.range.to),
                    })}
                </Note>
                {incomplete ? <Note>{t('delivery_incomplete')}</Note> : null}
            </View>
            <Panel title={t('delivery_daily')}>
                <DailyBars days={deliveryDays(report)} />
            </Panel>
            <GroupedSection title={say('delivery_by_destination')}>
                {deliveryDestinations(report).map((row, index) => (
                    <SettingsRow
                        key={row.channelId ?? `unknown-${index}`}
                        label={row.name ?? say('delivery_retired_destination')}
                        value={(['published', 'failed', 'ambiguous'] as const)
                            .filter(key => row[key] > 0)
                            .map(key => `${words[key]} ${formatLocaleNumber(locale, row[key])}`)
                            .join('  ')}
                    />
                ))}
            </GroupedSection>
        </>
    )
}
