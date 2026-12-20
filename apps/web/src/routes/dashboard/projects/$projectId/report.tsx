import { createFileRoute } from '@tanstack/react-router'

import { PublicationPerformancePage } from '@/components/publication-performance-page'
import {
    parseDeliveryAnalyticsChannel,
    parseDeliveryAnalyticsPeriod,
    parsePerformanceTagSelection,
} from '@/lib/publication-performance-search'

/**
 * The detailed report: every stored reading, the destinations grouped by source, the tag
 * cohorts and the per-account metric settings.
 *
 * The Performance screen answers "how did this period go"; this report answers "show me the
 * rows it was built from", so the summary can stay calm and the long table keeps a home.
 */
export const Route = createFileRoute('/dashboard/projects/$projectId/report')({
    validateSearch: (search: Record<string, unknown>) => ({
        tagIds: parsePerformanceTagSelection(search.tagIds),
        days: parseDeliveryAnalyticsPeriod(search.days),
        deliveryChannel: parseDeliveryAnalyticsChannel(search.deliveryChannel),
        deliveryCampaign: parseDeliveryAnalyticsChannel(search.deliveryCampaign),
    }),
    component: ReportRoute,
})

function ReportRoute() {
    const { tagIds, days, deliveryChannel, deliveryCampaign } = Route.useSearch()
    return (
        <PublicationPerformancePage
            initialTagIds={tagIds ?? []}
            deliveryDays={days}
            deliveryChannel={deliveryChannel}
            deliveryCampaign={deliveryCampaign}
        />
    )
}
