import { Input } from '@postdot/ui/components/input'
import { Switch } from '@postdot/ui/components/switch'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import { useState } from 'react'

import {
    SettingsCard,
    SettingsErrorState,
    SettingsLoadingState,
    SettingsRow,
    SettingsSection,
} from '@/components/settings-layout'
import { api, formatApiError } from '@/lib/api'
import { useLanguage } from '@/lib/i18n'
import * as m from '@/paraglide/messages.js'

const minimumDays = 1
const maximumDays = 3650

interface ProjectVideoRetentionValue {
    readonly videoRetentionDays: number | null
    readonly defaultRetentionDays: number
}

/** Per-project video retention (ADR-108): off by default, moves published videos to media trash. */
export function ProjectVideoRetentionSection({
    projectId,
    canManage,
}: {
    readonly projectId: string
    readonly canManage: boolean
}) {
    useLanguage()
    const queryKey = ['project-video-retention', projectId] as const
    const query = useQuery({
        queryKey,
        queryFn: () => api.getProjectMediaRetention(projectId),
    })

    return (
        <SettingsSection
            id="project-video-retention"
            title={m.project_video_retention_title()}
            info={m.project_video_retention_description()}>
            {query.isPending ? (
                <SettingsLoadingState label={m.common_loading()} />
            ) : query.isError ? (
                <SettingsErrorState
                    message={m.project_video_retention_load_failed()}
                    onRetry={() => void query.refetch()}
                    retryLabel={m.common_retry()}
                />
            ) : (
                <ProjectVideoRetentionForm
                    projectId={projectId}
                    canManage={canManage}
                    initial={query.data}
                />
            )}
        </SettingsSection>
    )
}

function ProjectVideoRetentionForm({
    projectId,
    canManage,
    initial,
}: {
    readonly projectId: string
    readonly canManage: boolean
    readonly initial: ProjectVideoRetentionValue
}) {
    const client = useQueryClient()
    const queryKey = ['project-video-retention', projectId] as const
    const [synced, setSynced] = useState(initial)
    const [days, setDays] = useState(
        String(initial.videoRetentionDays ?? initial.defaultRetentionDays)
    )
    const [pending, setPending] = useState(false)
    const [error, setError] = useState<string | null>(null)
    const [notice, setNotice] = useState<string | null>(null)

    if (synced !== initial) {
        setSynced(initial)
        setDays(String(initial.videoRetentionDays ?? initial.defaultRetentionDays))
    }

    // The switch state comes from the server value, so a failed save snaps it
    // back without extra state. The retention endpoint takes the whole value
    // (days or null) in one call, so the switch and the days field apply at
    // once like the other settings switches instead of waiting for a Save.
    const enabled = initial.videoRetentionDays !== null
    const parsedDays = Number(days)
    const daysValid =
        Number.isSafeInteger(parsedDays) && parsedDays >= minimumDays && parsedDays <= maximumDays

    async function persist(nextValue: number | null) {
        if (!canManage || pending) return
        setPending(true)
        setError(null)
        setNotice(null)
        try {
            const saved = await api.setProjectMediaRetention(projectId, nextValue)
            client.setQueryData(queryKey, saved)
            await client.invalidateQueries({ queryKey: ['video-retention', projectId] })
            setNotice(m.project_video_retention_saved())
        } catch (cause) {
            setError(formatApiError(cause))
        } finally {
            setPending(false)
        }
    }

    function commitDays() {
        if (!daysValid || parsedDays === initial.videoRetentionDays) return
        void persist(parsedDays)
    }

    return (
        <div data-project-video-retention="true">
            <SettingsCard>
                <SettingsRow
                    control={
                        <Switch
                            id="project-video-retention-enabled"
                            checked={enabled}
                            disabled={!canManage || pending}
                            onCheckedChange={value => {
                                void persist(
                                    value
                                        ? daysValid
                                            ? parsedDays
                                            : initial.defaultRetentionDays
                                        : null
                                )
                            }}
                        />
                    }
                    htmlFor="project-video-retention-enabled"
                    title={m.project_video_retention_toggle()}
                />
                {enabled ? (
                    <SettingsRow
                        control={
                            <div className="flex items-center gap-2">
                                <Input
                                    className="w-24 tabular-nums"
                                    id="project-video-retention-days"
                                    inputMode="numeric"
                                    max={maximumDays}
                                    min={minimumDays}
                                    disabled={!canManage || pending}
                                    onBlur={commitDays}
                                    onChange={event => {
                                        setDays(event.target.value)
                                        setNotice(null)
                                    }}
                                    onKeyDown={event => {
                                        if (event.key === 'Enter') event.currentTarget.blur()
                                    }}
                                    type="number"
                                    value={days}
                                    aria-invalid={!daysValid}
                                />
                                <span className="text-sm text-muted-foreground">
                                    {m.trash_settings_days_unit()}
                                </span>
                            </div>
                        }
                        htmlFor="project-video-retention-days"
                        title={m.project_video_retention_days()}
                    />
                ) : null}
            </SettingsCard>
            {enabled && !daysValid ? (
                <p className="mt-2 text-sm text-state-failed" role="alert">
                    {m.trash_settings_invalid({ min: minimumDays, max: maximumDays })}
                </p>
            ) : null}
            {error ? (
                <p className="mt-2 text-sm text-state-failed" role="alert">
                    {error}
                </p>
            ) : null}
            {notice ? (
                <p className="mt-2 text-sm text-state-success" role="status">
                    {notice}
                </p>
            ) : null}
        </div>
    )
}
