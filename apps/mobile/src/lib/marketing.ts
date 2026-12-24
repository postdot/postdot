import type { PostdotClient } from '@postdot/client'

import { parseApiError } from './api'

/**
 * Marketing tools: link tracking and campaigns, off until a project turns them on. The shared
 * client type leaves these routes out, so they are typed here as the server declares them.
 */

interface Answer<T> {
    readonly data: T | null
    readonly error: unknown
    readonly status: number
}

export interface CampaignInput {
    readonly name: string
    readonly color: string | null
    /** The first instant of the day, as Studio writes it; null when the campaign has no bound. */
    readonly startsAt: number | null
    readonly endsAt: number | null
}

export interface Campaign extends CampaignInput {
    readonly id: string
}

export interface PostMarketing {
    readonly campaignId: string | null
    readonly campaignName: string | null
    readonly utmOptOut: boolean
}

interface MarketingRoutes {
    readonly marketing: {
        get(): Promise<Answer<{ readonly marketing: { readonly enabled: boolean } }>>
        patch(body: { readonly enabled: boolean }): Promise<Answer<unknown>>
    }
    readonly campaigns: {
        (args: { readonly campaignId: string }): {
            patch(body: CampaignInput): Promise<Answer<unknown>>
            delete(): Promise<Answer<unknown>>
        }
        get(): Promise<Answer<{ readonly campaigns: readonly Campaign[] }>>
        post(body: CampaignInput): Promise<Answer<unknown>>
    }
    posts(args: { readonly postId: string }): {
        readonly marketing: {
            get(): Promise<Answer<{ readonly marketing: PostMarketing }>>
            patch(
                body: Omit<PostMarketing, 'campaignName'>
            ): Promise<Answer<{ readonly marketing: PostMarketing }>>
        }
    }
}

const routes = (client: PostdotClient, projectId: string) =>
    client.api.projects({ projectId }) as unknown as MarketingRoutes

function read<T>({ data, error, status }: Answer<T>): T {
    if (error !== null || data === null) throw parseApiError(status, error)
    return data
}

/** The campaigns of the project, or null while its marketing tools are off. */
export async function readCampaigns(
    client: PostdotClient,
    projectId: string
): Promise<readonly Campaign[] | null> {
    const { marketing, campaigns } = routes(client, projectId)
    if (!read(await marketing.get()).marketing.enabled) return null
    return read(await campaigns.get()).campaigns
}

export async function setMarketing(client: PostdotClient, projectId: string, enabled: boolean) {
    read(await routes(client, projectId).marketing.patch({ enabled }))
}

export async function saveCampaign(
    client: PostdotClient,
    projectId: string,
    input: CampaignInput,
    campaignId: string | null
) {
    const { campaigns } = routes(client, projectId)
    read(
        await (campaignId === null ? campaigns.post(input) : campaigns({ campaignId }).patch(input))
    )
}

export async function deleteCampaign(client: PostdotClient, projectId: string, campaignId: string) {
    read(await routes(client, projectId).campaigns({ campaignId }).delete())
}

export async function readPostMarketing(client: PostdotClient, projectId: string, postId: string) {
    return read(await routes(client, projectId).posts({ postId }).marketing.get()).marketing
}

export async function setPostMarketing(
    client: PostdotClient,
    projectId: string,
    postId: string,
    { campaignId, utmOptOut }: Omit<PostMarketing, 'campaignName'>
) {
    return read(
        await routes(client, projectId).posts({ postId }).marketing.patch({ campaignId, utmOptOut })
    ).marketing
}

/** The colors Studio offers, each under its own name. */
export const CAMPAIGN_COLORS = [
    ['#3b82f6', 'campaign_color_blue_label'],
    ['#8b5cf6', 'campaign_color_violet_label'],
    ['#ec4899', 'campaign_color_pink_label'],
    ['#f59e0b', 'campaign_color_amber_label'],
    ['#10b981', 'campaign_color_green_label'],
    ['#64748b', 'campaign_color_slate_label'],
] as const

export const datesInOrder = ({ startsAt, endsAt }: Pick<CampaignInput, 'startsAt' | 'endsAt'>) =>
    startsAt === null || endsAt === null || endsAt > startsAt
