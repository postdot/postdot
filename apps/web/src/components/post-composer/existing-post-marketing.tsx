import { Button } from '@postdot/ui/components/button'
import { Checkbox } from '@postdot/ui/components/checkbox'
import { useQuery } from '@tanstack/react-query'
import { useState } from 'react'

import { api, formatApiError } from '@/lib/api'
import { useProjectDashboard } from '@/lib/dashboard-context'
import { useLanguage } from '@/lib/i18n'
import { projectQueryKeys } from '@/lib/project-query-keys'
import * as m from '@/paraglide/messages.js'

import type { useExistingPostComposition } from './use-existing-post-composition'

const firstUrlPattern = /https?:\/\/[^\s<>"'`]+/i

/**
 * The marketing row of the post editor: the post's campaign, its opt-out from
 * link tracking, and the tracked-link note with an on-demand preview. Rendered
 * only while the project's marketing tools are on; the stored text never
 * carries the tracked URLs, they are composed at publish time.
 */
export function ExistingPostMarketing({
    session,
    blocked,
    projectId,
    postId,
    getAccessEpoch,
}: {
    readonly session: ReturnType<typeof useExistingPostComposition>
    readonly blocked: boolean
    readonly projectId: string
    readonly postId: string
    readonly getAccessEpoch: () => number
}) {
    useLanguage()
    const { project } = useProjectDashboard()
    const [pending, setPending] = useState(false)
    const [error, setError] = useState<string | null>(null)
    const [previewState, setPreviewState] = useState<{
        readonly context: string
        readonly url: string
    } | null>(null)
    const { data, composition } = session

    const marketingQuery = useQuery({
        queryKey: [...projectQueryKeys.campaigns(projectId), 'post', postId],
        queryFn: () => api.getPostMarketing(projectId, postId),
        enabled: project.marketingEnabled,
        staleTime: Number.POSITIVE_INFINITY,
        retry: 1,
    })
    const campaignsQuery = useQuery({
        queryKey: projectQueryKeys.campaigns(projectId),
        queryFn: () => api.listCampaigns(projectId),
        enabled: project.marketingEnabled,
        staleTime: Number.POSITIVE_INFINITY,
        retry: 1,
    })

    if (!project.marketingEnabled) return null

    const marketing = marketingQuery.data?.marketing
    const campaigns = campaignsQuery.data?.campaigns ?? []
    const active = data.publications.find(
        publication => publication.id === composition.activeContentScopeId
    )
    const channelId = active?.channelId
    const firstUrl = firstUrlPattern.exec(data.post.sourceContent.body?.text ?? '')?.[0] ?? null
    // A preview is only true for the content, channel, campaign and opt-out
    // state it was composed from; changing any of them retires it.
    const previewContext = [
        channelId ?? '',
        active?.deliveryMode ?? '',
        firstUrl ?? '',
        marketing?.campaignId ?? '',
        marketing?.utmOptOut === true ? 'opt-out' : 'tracked',
    ].join('\u0000')
    const preview = previewState?.context === previewContext ? previewState.url : null
    const currentCampaignId = marketing?.campaignId ?? null

    async function save(next: { campaignId: string | null; utmOptOut: boolean }) {
        if (blocked || pending || marketing === undefined) return
        const epoch = getAccessEpoch()
        setPending(true)
        setError(null)
        try {
            await api.setPostMarketing(projectId, postId, next)
            if (epoch !== getAccessEpoch()) return
            await marketingQuery.refetch()
        } catch (caught) {
            if (epoch !== getAccessEpoch()) return
            setError(formatApiError(caught))
        } finally {
            setPending(false)
        }
    }

    async function previewTrackedLink() {
        if (blocked || pending || channelId === undefined || firstUrl === null) return
        setPending(true)
        setError(null)
        try {
            const result = await api.previewTrackedUrl(projectId, {
                channelId,
                url: firstUrl,
                postId,
            })
            setPreviewState({ context: previewContext, url: result.url })
        } catch (caught) {
            setError(formatApiError(caught))
        } finally {
            setPending(false)
        }
    }

    return (
        <div className="mt-3 flex flex-col gap-2" data-post-marketing>
            <div className="flex flex-wrap items-center gap-3">
                <label className="flex items-center gap-2 text-sm">
                    <span>{m.post_campaign_label()}</span>
                    <select
                        className="h-8 rounded-md border border-border bg-background px-2 text-sm"
                        disabled={blocked || pending || marketing === undefined}
                        value={marketing?.campaignId ?? ''}
                        onChange={event =>
                            void save({
                                campaignId: event.target.value === '' ? null : event.target.value,
                                utmOptOut: marketing?.utmOptOut ?? false,
                            })
                        }>
                        <option value="">{m.post_campaign_none()}</option>
                        {campaigns.map(campaign => (
                            <option key={campaign.id} value={campaign.id}>
                                {campaign.name}
                            </option>
                        ))}
                        {currentCampaignId !== null &&
                        !campaigns.some(campaign => campaign.id === currentCampaignId) ? (
                            <option value={currentCampaignId}>
                                {marketing?.campaignName ?? m.post_campaign_label()}
                            </option>
                        ) : null}
                    </select>
                </label>
                <label className="flex items-center gap-2 text-sm">
                    <Checkbox
                        disabled={blocked || pending || marketing === undefined}
                        checked={marketing?.utmOptOut ?? false}
                        onCheckedChange={value =>
                            void save({
                                campaignId: marketing?.campaignId ?? null,
                                utmOptOut: value === true,
                            })
                        }
                    />
                    <span>{m.post_utm_opt_out_label()}</span>
                </label>
            </div>
            {marketing?.utmOptOut !== true && active?.deliveryMode !== 'manual' ? (
                <div className="flex flex-wrap items-center gap-2 text-sm text-muted-foreground">
                    <span>{m.links_tracked_note()}</span>
                    {channelId !== undefined && firstUrl !== null ? (
                        <Button
                            variant="ghost"
                            size="sm"
                            disabled={blocked || pending}
                            onClick={() => void previewTrackedLink()}>
                            {m.links_tracked_preview_button()}
                        </Button>
                    ) : null}
                </div>
            ) : null}
            {preview !== null ? (
                <p className="break-all rounded-md border border-border px-3 py-2 text-sm">
                    <span className="font-medium">{m.links_tracked_preview_title()}</span>
                    <br />
                    {preview}
                </p>
            ) : null}
            {error !== null ? <p className="text-sm text-state-failed">{error}</p> : null}
        </div>
    )
}
