import { Button } from '@postdot/ui/components/button'
import { Input } from '@postdot/ui/components/input'
import { Switch } from '@postdot/ui/components/switch'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import { useRouter } from '@tanstack/react-router'
import { useState, type FormEvent } from 'react'

import {
    SettingsCard,
    SettingsErrorState,
    SettingsRow,
    SettingsSection,
} from '@/components/settings-layout'
import { api, formatApiError } from '@/lib/api'
import { useProjectDashboard } from '@/lib/dashboard-context'
import { useLanguage } from '@/lib/i18n'
import { projectQueryKeys } from '@/lib/project-query-keys'
import * as m from '@/paraglide/messages.js'

/** The swatches a campaign color offers; the API validates #rrggbb either way. */
const campaignColors = ['#3b82f6', '#8b5cf6', '#ec4899', '#f59e0b', '#10b981', '#64748b']

interface CampaignRow {
    readonly id: string
    readonly name: string
    readonly color: string | null
}

/**
 * Marketing tools: link tracking and campaigns, an opt-in mode per project.
 * The section stays hidden from roles the API would refuse anyway; while the
 * mode is off, only the switch shows, so nothing about campaigns is visible
 * until a project editor turns them on.
 */
export function ProjectMarketingSection() {
    useLanguage()
    const router = useRouter()
    const queryClient = useQueryClient()
    const { access, project, projectRole } = useProjectDashboard()
    const canManage = ['owner', 'editor'].includes(projectRole) && access.canWrite()
    const [pending, setPending] = useState(false)
    const [error, setError] = useState<string | null>(null)
    const [name, setName] = useState('')
    const [color, setColor] = useState<string | null>(null)

    const campaignsQuery = useQuery({
        queryKey: projectQueryKeys.campaigns(project.id),
        queryFn: () => api.listCampaigns(project.id),
        enabled: canManage && project.marketingEnabled,
        staleTime: Number.POSITIVE_INFINITY,
        retry: 1,
    })

    if (!canManage) return null

    const enabled = project.marketingEnabled
    const campaigns = (campaignsQuery.data?.campaigns ?? []) as CampaignRow[]

    async function toggle(next: boolean) {
        if (pending) return
        setPending(true)
        setError(null)
        try {
            await api.setProjectMarketing(project.id, next)
            await queryClient.invalidateQueries({
                queryKey: projectQueryKeys.data(project.id),
            })
            await router.invalidate()
        } catch (caught) {
            access.reportRefusal(caught)
            setError(formatApiError(caught))
        } finally {
            setPending(false)
        }
    }

    async function addCampaign(event: FormEvent<HTMLFormElement>) {
        event.preventDefault()
        const trimmed = name.trim()
        if (pending || trimmed === '') return
        setPending(true)
        setError(null)
        try {
            await api.createCampaign(project.id, {
                name: trimmed,
                ...(color === null ? {} : { color }),
            })
            setName('')
            setColor(null)
            await queryClient.invalidateQueries({
                queryKey: projectQueryKeys.campaigns(project.id),
            })
        } catch (caught) {
            access.reportRefusal(caught)
            setError(formatApiError(caught))
        } finally {
            setPending(false)
        }
    }

    async function removeCampaign(campaignId: string) {
        if (pending) return
        setPending(true)
        setError(null)
        try {
            await api.deleteCampaign(project.id, campaignId)
            await queryClient.invalidateQueries({
                queryKey: projectQueryKeys.campaigns(project.id),
            })
        } catch (caught) {
            access.reportRefusal(caught)
            setError(formatApiError(caught))
        } finally {
            setPending(false)
        }
    }

    return (
        <SettingsSection
            id="project-marketing-title"
            info={m.marketing_tools_description()}
            title={m.marketing_tools_title()}>
            <SettingsCard>
                <SettingsRow
                    description={enabled ? m.marketing_tools_on_note() : undefined}
                    htmlFor="project-marketing-switch"
                    title={m.marketing_tools_enable_label()}
                    control={
                        <Switch
                            id="project-marketing-switch"
                            disabled={pending}
                            checked={enabled}
                            onCheckedChange={value => void toggle(value)}
                        />
                    }
                />
                {enabled ? (
                    <div className="border-t border-border px-4 py-3">
                        <p className="text-sm font-medium">{m.campaigns_title()}</p>
                        {campaigns.length === 0 ? (
                            <p className="mt-1 text-sm text-muted-foreground">
                                {m.campaigns_empty()}
                            </p>
                        ) : (
                            <ul className="mt-2 flex flex-col gap-1">
                                {campaigns.map(campaign => (
                                    <li
                                        key={campaign.id}
                                        className="flex items-center justify-between gap-3 text-sm">
                                        <span className="flex min-w-0 items-center gap-2">
                                            {campaign.color === null ? null : (
                                                <span
                                                    aria-hidden
                                                    className="inline-block h-3 w-3 shrink-0 rounded-full"
                                                    style={{ backgroundColor: campaign.color }}
                                                />
                                            )}
                                            <span className="truncate">{campaign.name}</span>
                                        </span>
                                        <Button
                                            variant="ghost"
                                            size="sm"
                                            disabled={pending}
                                            onClick={() => void removeCampaign(campaign.id)}
                                            title={`${m.campaign_delete_button()}: ${campaign.name}`}>
                                            {m.campaign_delete_button()}
                                        </Button>
                                    </li>
                                ))}
                            </ul>
                        )}
                        <form
                            className="mt-3 flex flex-wrap items-center gap-2"
                            onSubmit={event => void addCampaign(event)}>
                            <Input
                                value={name}
                                disabled={pending}
                                placeholder={m.campaign_name_placeholder()}
                                aria-label={m.campaign_name_label()}
                                onChange={event => setName(event.target.value)}
                                className="h-8 w-48 text-sm"
                            />
                            <div className="flex items-center gap-1" role="group">
                                {campaignColors.map(swatch => (
                                    <button
                                        key={swatch}
                                        type="button"
                                        aria-label={swatch}
                                        aria-pressed={color === swatch}
                                        disabled={pending}
                                        onClick={() =>
                                            setColor(current =>
                                                current === swatch ? null : swatch
                                            )
                                        }
                                        className="h-5 w-5 rounded-full border border-border"
                                        style={{
                                            backgroundColor: swatch,
                                            outline:
                                                color === swatch
                                                    ? '2px solid currentColor'
                                                    : undefined,
                                            outlineOffset: 2,
                                        }}
                                    />
                                ))}
                            </div>
                            <Button
                                type="submit"
                                variant="outline"
                                size="sm"
                                disabled={pending || name.trim() === ''}>
                                {m.campaign_add_button()}
                            </Button>
                        </form>
                    </div>
                ) : null}
            </SettingsCard>
            {error ? <SettingsErrorState message={error} /> : null}
        </SettingsSection>
    )
}
