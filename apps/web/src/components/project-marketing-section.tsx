import { Button } from '@postdot/ui/components/button'
import {
    Dialog,
    DialogContent,
    DialogDescription,
    DialogFooter,
    DialogHeader,
    DialogTitle,
} from '@postdot/ui/components/dialog'
import { Input } from '@postdot/ui/components/input'
import { Switch } from '@postdot/ui/components/switch'
import { TrashBinMinimalisticIcon } from '@solar-icons/react/linear/trash-bin-minimalistic'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import { useRouter } from '@tanstack/react-router'
import { useState, type FormEvent } from 'react'

import { ListErrorNote } from '@/components/query-error-state'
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

/** The swatches a campaign color offers, each under its own name; the API validates #rrggbb either way. */
const campaignColorChoices = [
    { value: '#3b82f6', label: m.campaign_color_blue_label },
    { value: '#8b5cf6', label: m.campaign_color_violet_label },
    { value: '#ec4899', label: m.campaign_color_pink_label },
    { value: '#f59e0b', label: m.campaign_color_amber_label },
    { value: '#10b981', label: m.campaign_color_green_label },
    { value: '#64748b', label: m.campaign_color_slate_label },
] as const

const swatchClassName =
    'size-6 shrink-0 rounded-full outline-none transition-shadow focus-visible:ring-2 focus-visible:ring-ring aria-pressed:ring-2 aria-pressed:ring-ring aria-pressed:ring-offset-2 aria-pressed:ring-offset-surface-raised'

interface CampaignRow {
    readonly id: string
    readonly name: string
    readonly color: string | null
    readonly startsAt: number | null
    readonly endsAt: number | null
}

function dateValueFromTimestamp(timestamp: number | null): string {
    return timestamp === null ? '' : new Date(timestamp).toISOString().slice(0, 10)
}

function timestampFromDateValue(value: string): number | null {
    if (value === '') return null
    const timestamp = Date.parse(value)
    return Number.isNaN(timestamp) ? null : timestamp
}

/** One choice per color, named in words, with an explicit no-color choice. */
function CampaignColorPicker({
    disabled,
    label,
    onChange,
    value,
}: {
    readonly disabled: boolean
    readonly label: string
    readonly onChange: (color: string | null) => void
    readonly value: string | null
}) {
    return (
        <div className="flex items-center gap-1" role="group" aria-label={label}>
            <button
                type="button"
                className={`${swatchClassName} border border-border bg-background`}
                style={{
                    backgroundImage:
                        'linear-gradient(to top right, transparent calc(50% - 1px), currentColor 50%, transparent calc(50% + 1px))',
                }}
                aria-label={m.campaign_color_none()}
                aria-pressed={value === null}
                disabled={disabled}
                onClick={() => onChange(null)}
            />
            {campaignColorChoices.map(choice => (
                <button
                    key={choice.value}
                    type="button"
                    className={swatchClassName}
                    style={{ backgroundColor: choice.value }}
                    aria-label={choice.label()}
                    aria-pressed={value === choice.value}
                    disabled={disabled}
                    onClick={() => onChange(choice.value)}
                />
            ))}
            {value !== null && !campaignColorChoices.some(choice => choice.value === value) ? (
                // A color set through the API keeps its swatch instead of
                // reading as no color and being dropped on save.
                <button
                    type="button"
                    className={swatchClassName}
                    style={{ backgroundColor: value }}
                    aria-label={value}
                    aria-pressed
                    disabled={disabled}
                    onClick={() => onChange(value)}
                />
            ) : null}
        </div>
    )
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
    const [campaignToDelete, setCampaignToDelete] = useState<CampaignRow | null>(null)
    const [editingId, setEditingId] = useState<string | null>(null)
    const [editName, setEditName] = useState('')
    const [editColor, setEditColor] = useState<string | null>(null)
    const [editStartsAt, setEditStartsAt] = useState('')
    const [editEndsAt, setEditEndsAt] = useState('')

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
            if (!next) {
                // Turning the mode off hides the campaign list: an edit form
                // or delete dialog left open would strand its error.
                setEditingId(null)
                setCampaignToDelete(null)
                setError(null)
            }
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

    function startEdit(campaign: CampaignRow) {
        setEditingId(campaign.id)
        setEditName(campaign.name)
        setEditColor(campaign.color)
        setEditStartsAt(dateValueFromTimestamp(campaign.startsAt))
        setEditEndsAt(dateValueFromTimestamp(campaign.endsAt))
        setError(null)
    }

    async function saveEdit(event: FormEvent<HTMLFormElement>) {
        event.preventDefault()
        const trimmed = editName.trim()
        if (pending || editingId === null || trimmed === '') return
        const startsAt = timestampFromDateValue(editStartsAt)
        const endsAt = timestampFromDateValue(editEndsAt)
        if (startsAt !== null && endsAt !== null && endsAt <= startsAt) {
            setError(m.campaign_dates_invalid())
            return
        }
        setPending(true)
        setError(null)
        try {
            await api.updateCampaign(project.id, editingId, {
                name: trimmed,
                color: editColor,
                startsAt,
                endsAt,
            })
            setEditingId(null)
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
            setCampaignToDelete(null)
            if (editingId === campaignId) setEditingId(null)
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

    const sectionError =
        error !== null && campaignToDelete === null && editingId === null ? error : null

    return (
        <>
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
                            {campaignsQuery.isPending ? (
                                <p className="mt-1 text-sm text-muted-foreground">
                                    {m.common_loading()}
                                </p>
                            ) : campaignsQuery.data === undefined ? (
                                <ListErrorNote onRetry={() => void campaignsQuery.refetch()} />
                            ) : campaigns.length === 0 ? (
                                <p className="mt-1 text-sm text-muted-foreground">
                                    {m.campaigns_empty()}
                                </p>
                            ) : (
                                <ul className="mt-2 flex flex-col gap-1">
                                    {campaigns.map(campaign => (
                                        <li key={campaign.id}>
                                            <div className="flex items-center justify-between gap-3 text-sm">
                                                <span className="flex min-w-0 items-center gap-2">
                                                    {campaign.color === null ? null : (
                                                        <span
                                                            aria-hidden
                                                            className="inline-block h-3 w-3 shrink-0 rounded-full"
                                                            style={{
                                                                backgroundColor: campaign.color,
                                                            }}
                                                        />
                                                    )}
                                                    <span className="truncate">
                                                        {campaign.name}
                                                    </span>
                                                </span>
                                                <span className="flex shrink-0 items-center gap-1">
                                                    <Button
                                                        variant="ghost"
                                                        size="sm"
                                                        disabled={pending}
                                                        onClick={() => startEdit(campaign)}
                                                        title={`${m.common_edit()}: ${campaign.name}`}>
                                                        {m.common_edit()}
                                                    </Button>
                                                    <Button
                                                        variant="ghost"
                                                        size="sm"
                                                        disabled={pending}
                                                        onClick={() =>
                                                            setCampaignToDelete(campaign)
                                                        }
                                                        title={`${m.campaign_delete_button()}: ${campaign.name}`}>
                                                        {m.campaign_delete_button()}
                                                    </Button>
                                                </span>
                                            </div>
                                            {editingId === campaign.id ? (
                                                <form
                                                    className="mt-2 flex flex-wrap items-end gap-3 rounded-md border border-border px-3 py-3"
                                                    onSubmit={event => void saveEdit(event)}>
                                                    <label className="flex flex-col gap-1 text-xs font-medium">
                                                        <span>{m.campaign_name_label()}</span>
                                                        <Input
                                                            value={editName}
                                                            disabled={pending}
                                                            aria-label={m.campaign_name_label()}
                                                            onChange={event =>
                                                                setEditName(event.target.value)
                                                            }
                                                            className="h-8 w-44 text-sm"
                                                        />
                                                    </label>
                                                    <div className="flex flex-col gap-1">
                                                        <span className="text-xs font-medium">
                                                            {m.campaign_color_label()}
                                                        </span>
                                                        <CampaignColorPicker
                                                            disabled={pending}
                                                            label={m.campaign_color_label()}
                                                            onChange={setEditColor}
                                                            value={editColor}
                                                        />
                                                    </div>
                                                    <label className="flex flex-col gap-1 text-xs font-medium">
                                                        <span>{m.campaign_start_label()}</span>
                                                        <Input
                                                            type="date"
                                                            value={editStartsAt}
                                                            disabled={pending}
                                                            aria-label={m.campaign_start_label()}
                                                            onChange={event =>
                                                                setEditStartsAt(event.target.value)
                                                            }
                                                            className="h-8 w-auto text-sm"
                                                        />
                                                    </label>
                                                    <label className="flex flex-col gap-1 text-xs font-medium">
                                                        <span>{m.campaign_end_label()}</span>
                                                        <Input
                                                            type="date"
                                                            value={editEndsAt}
                                                            disabled={pending}
                                                            aria-label={m.campaign_end_label()}
                                                            onChange={event =>
                                                                setEditEndsAt(event.target.value)
                                                            }
                                                            className="h-8 w-auto text-sm"
                                                        />
                                                    </label>
                                                    <Button
                                                        type="submit"
                                                        size="sm"
                                                        disabled={
                                                            pending || editName.trim() === ''
                                                        }>
                                                        {m.common_save()}
                                                    </Button>
                                                    <Button
                                                        type="button"
                                                        variant="ghost"
                                                        size="sm"
                                                        disabled={pending}
                                                        onClick={() => {
                                                            setEditingId(null)
                                                            setError(null)
                                                        }}>
                                                        {m.common_cancel()}
                                                    </Button>
                                                    {error !== null ? (
                                                        <p
                                                            role="alert"
                                                            className="w-full text-sm text-state-failed">
                                                            {error}
                                                        </p>
                                                    ) : null}
                                                </form>
                                            ) : null}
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
                                <CampaignColorPicker
                                    disabled={pending}
                                    label={m.campaign_color_label()}
                                    onChange={setColor}
                                    value={color}
                                />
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
                {sectionError ? <SettingsErrorState message={sectionError} /> : null}
            </SettingsSection>
            <Dialog
                open={campaignToDelete !== null}
                onOpenChange={open => {
                    if (!open) setCampaignToDelete(null)
                }}>
                <DialogContent>
                    <DialogHeader>
                        <DialogTitle>{m.campaign_delete_title()}</DialogTitle>
                        <DialogDescription className="break-words">
                            {campaignToDelete?.name}
                        </DialogDescription>
                    </DialogHeader>
                    <p className="text-sm text-muted-foreground">{m.campaign_delete_note()}</p>
                    {error !== null && campaignToDelete !== null ? (
                        <p role="alert" className="text-sm text-state-failed">
                            {error}
                        </p>
                    ) : null}
                    <DialogFooter>
                        <Button
                            type="button"
                            variant="ghost"
                            disabled={pending}
                            onClick={() => setCampaignToDelete(null)}>
                            {m.common_cancel()}
                        </Button>
                        <Button
                            type="button"
                            variant="destructive"
                            disabled={pending}
                            aria-busy={pending}
                            onClick={() =>
                                campaignToDelete !== null &&
                                void removeCampaign(campaignToDelete.id)
                            }>
                            <TrashBinMinimalisticIcon aria-hidden="true" />
                            {m.campaign_delete_button()}
                        </Button>
                    </DialogFooter>
                </DialogContent>
            </Dialog>
        </>
    )
}
