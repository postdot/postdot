import { linkedInRestHeaders, type LinkedInRestFetcher } from './comments'
import { LINKEDIN_API_BASE_URL } from './contract'

const memberMetrics = {
    impressionCount: 'IMPRESSION',
    uniqueImpressionsCount: 'MEMBERS_REACHED',
    shareCount: 'RESHARE',
    likeCount: 'REACTION',
    commentCount: 'COMMENT',
    clickCount: 'LINK_CLICKS',
} as const
export const linkedInPostMetrics = Object.keys(memberMetrics)
export const linkedInMemberAccountMetrics = Object.keys(memberMetrics)
export const linkedInOrganizationAccountMetrics = [
    'followersCount',
    'organicFollowerGain',
    'paidFollowerGain',
] as const

export function linkedInFollowerReportingPeriod(at: number) {
    const day = 86_400_000
    const end = Math.floor(at / day) * day - day
    return { start: end - day, end }
}

interface Statistics {
    elements?: {
        count?: number
        totalShareStatistics?: Record<string, unknown>
        timeRange?: { start: number; end: number }
        followerGains?: Record<string, unknown>
    }[]
    firstDegreeSize?: number
}

export async function readLinkedInAnalytics(
    input: {
        organizationId?: string
        postId?: string
        token: string
        at?: number
    },
    fetcher: LinkedInRestFetcher = fetch
) {
    const signal = AbortSignal.timeout(12_000)
    async function read(path: string) {
        // Independent metric requests can fail separately. Keep the other readings.
        try {
            const response = await fetcher(`${LINKEDIN_API_BASE_URL}/rest/${path}`, {
                headers: linkedInRestHeaders(input.token),
                redirect: 'error',
                signal,
            })
            if (!response.ok) return { status: response.status }
            const body = (await response.json()) as Statistics | null
            if (!body || (body.elements !== undefined && !Array.isArray(body.elements)))
                return { status: 502 }
            return { body }
        } catch {
            return { status: 502 }
        }
    }

    if (input.organizationId && input.postId) {
        const urn = encodeURIComponent(`urn:li:organization:${input.organizationId}`)
        const field = input.postId.startsWith('urn:li:share:') ? 'shares' : 'ugcPosts'
        const response = await read(
            `organizationalEntityShareStatistics?q=organizationalEntity&organizationalEntity=${urn}&${field}=List(${encodeURIComponent(input.postId)})`
        )
        return {
            status: response.status,
            metrics: response.body?.elements?.[0]?.totalShareStatistics,
        }
    }
    if (input.organizationId) {
        const urn = encodeURIComponent(`urn:li:organization:${input.organizationId}`)
        const { start, end } = linkedInFollowerReportingPeriod(input.at ?? Date.now())
        const [network, statistics] = await Promise.all([
            read(`networkSizes/${urn}?edgeType=COMPANY_FOLLOWED_BY_MEMBER`),
            read(
                `organizationalEntityFollowerStatistics?q=organizationalEntity&organizationalEntity=${urn}&timeIntervals=(timeRange:(start:${start},end:${end}),timeGranularityType:DAY)`
            ),
        ])
        if (!network.body && !statistics.body) return { status: network.status }
        const period = statistics.body?.elements?.find(
            entry => entry?.timeRange?.start === start && entry.timeRange.end === end
        )
        return {
            metrics: { followersCount: network.body?.firstDegreeSize, ...period?.followerGains },
        }
    }
    const finder = input.postId
        ? `q=entity&entity=(${input.postId.startsWith('urn:li:share:') ? 'share' : 'ugc'}:${encodeURIComponent(input.postId)})`
        : 'q=me'
    const result = await Promise.all(
        Object.entries(memberMetrics).map(async ([metricName, queryType]) => {
            const response = await read(
                `memberCreatorPostAnalytics?${finder}&queryType=${queryType}&aggregation=TOTAL`
            )
            return {
                metricName,
                status: response.status,
                value: response.body?.elements?.[0]?.count,
            }
        })
    )
    if (result.every(item => item.status !== undefined)) return { status: result[0]?.status }
    return { metrics: Object.fromEntries(result.map(item => [item.metricName, item.value])) }
}
