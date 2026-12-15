import { expect, test } from 'bun:test'

import { renderToStaticMarkup } from 'react-dom/server'

import type { ProviderAnalyticsItem } from '@/lib/api'

import { EngagementHistoryChart } from './engagement-history-chart'

const observation: ProviderAnalyticsItem = {
    id: 'older',
    projectId: 'project',
    provider: 'bluesky',
    subjectType: 'content',
    providerSubjectId: 'post',
    providerSubjectLabel: null,
    providerContentRevisionId: 'revision',
    postdotEntityType: 'publication',
    postdotEntityId: 'publication',
    metricName: 'likeCount',
    value: 4,
    unit: 'count',
    aggregation: 'cumulative_snapshot',
    reportingPeriodStart: null,
    reportingPeriodEnd: null,
    observedAt: null,
    fetchedAt: 1700000000000,
    availability: 'measured',
    freshness: 'fresh',
    provenance: 'test',
}

test('includes the saved readings as a text alternative to the chart', () => {
    const html = renderToStaticMarkup(
        <EngagementHistoryChart
            metricLabel="Likes"
            locale="en"
            timeZone="UTC"
            observations={[
                observation,
                { ...observation, id: 'newer', value: 19, fetchedAt: 1700000001000 },
            ]}
        />
    )
    expect(html.match(/data-history-point/g)).toHaveLength(2)
    expect(html).toContain('aria-describedby=')
    expect(html).toMatch(/class="sr-only"[^>]*>[^<]*4; [^<]*19<\/p>/)
})

test('shows one sentence when no saved readings can be charted', () => {
    const html = renderToStaticMarkup(
        <EngagementHistoryChart metricLabel="Likes" locale="en" timeZone="UTC" observations={[]} />
    )
    expect(html).toContain('data-empty-layout="compact"')
    expect(html).not.toContain('<svg')
})
