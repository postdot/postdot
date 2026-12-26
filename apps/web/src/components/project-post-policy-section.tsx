import { latePostLimitOptions, latePostLimitText } from '@postdot/core'
import {
    Select,
    SelectContent,
    SelectItem,
    SelectTrigger,
    SelectValue,
} from '@postdot/ui/components/select'
import { Switch } from '@postdot/ui/components/switch'
import { ClockCircleIcon } from '@solar-icons/react/linear/clock-circle'
import { TrashBinMinimalisticIcon } from '@solar-icons/react/linear/trash-bin-minimalistic'
import { useQueryClient } from '@tanstack/react-query'
import { useState } from 'react'

import {
    SettingsCard,
    SettingsLoadingState,
    SettingsRow,
    SettingsSection,
} from '@/components/settings-layout'
import { api, formatApiError } from '@/lib/api'
import { useLanguage } from '@/lib/i18n'
import { useProjectPostPolicy } from '@/lib/project-publication-actions'
import { projectQueryKeys } from '@/lib/project-query-keys'
import * as m from '@/paraglide/messages.js'

/**
 * The project policy: how late a planned post may still leave (SPEC-033), and (ADR-107) whether editors may remove posts with a published
 * channel from Postdot. Off by default; only project owners and workspace managers change it.
 * A policy acts on the project, so it belongs to Project settings, not to People (ADR-103 §4).
 */
export function ProjectPostPolicySection({ projectId }: { readonly projectId: string }) {
    const { locale } = useLanguage()
    const client = useQueryClient()
    const query = useProjectPostPolicy(projectId)
    const [pending, setPending] = useState(false)
    const [error, setError] = useState<string | null>(null)
    // The section keeps its place while the policy loads: a settings page that
    // grows after a section jump pushes the reached heading out of view.
    if (query.isPending) {
        return (
            <SettingsSection
                id="project-policy-title"
                info={m.project_policy_description()}
                title={m.project_policy_title()}>
                <SettingsCard>
                    <SettingsLoadingState inCard label={m.common_loading()} />
                </SettingsCard>
            </SettingsSection>
        )
    }
    if (!query.data) return null
    const { permissions, policy } = query.data
    const limitText = (minutes: number | null) =>
        minutes === null ? m.project_policy_late_always_label() : latePostLimitText(minutes, locale)

    async function change(next: Parameters<typeof api.updateProjectPolicy>[1]) {
        setPending(true)
        setError(null)
        try {
            await api.updateProjectPolicy(projectId, next)
            await client.invalidateQueries({ queryKey: projectQueryKeys.postPolicy(projectId) })
        } catch (cause) {
            setError(formatApiError(cause))
        } finally {
            setPending(false)
        }
    }

    return (
        <SettingsSection
            id="project-policy-title"
            info={m.project_policy_description()}
            title={m.project_policy_title()}>
            <SettingsCard>
                <SettingsRow
                    control={
                        <Select
                            disabled={pending || !permissions.canChangePolicy}
                            value={String(policy.latePostLimitMinutes)}
                            onValueChange={value => {
                                if (value !== null)
                                    void change({
                                        latePostLimitMinutes:
                                            value === 'null' ? null : Number(value),
                                    })
                            }}>
                            <SelectTrigger id="project-policy-late" className="w-44">
                                <SelectValue>{limitText(policy.latePostLimitMinutes)}</SelectValue>
                            </SelectTrigger>
                            <SelectContent align="end">
                                {latePostLimitOptions(policy.latePostLimitMinutes).map(minutes => (
                                    <SelectItem key={String(minutes)} value={String(minutes)}>
                                        {limitText(minutes)}
                                    </SelectItem>
                                ))}
                            </SelectContent>
                        </Select>
                    }
                    description={m.project_policy_late_description()}
                    htmlFor="project-policy-late"
                    icon={<ClockCircleIcon />}
                    title={m.project_policy_late_label()}
                />
                <SettingsRow
                    control={
                        <Switch
                            checked={policy.editorsCanRemovePublishedPosts}
                            data-project-policy-editors-remove-published="true"
                            disabled={pending || !permissions.canChangePolicy}
                            id="project-policy-editors-remove-published"
                            onCheckedChange={checked =>
                                void change({ editorsCanRemovePublishedPosts: checked })
                            }
                        />
                    }
                    description={m.project_policy_editors_remove_published_description()}
                    htmlFor="project-policy-editors-remove-published"
                    icon={<TrashBinMinimalisticIcon />}
                    title={m.project_policy_editors_remove_published()}
                />
            </SettingsCard>
            {!permissions.canChangePolicy ? (
                <p className="mt-2 text-xs text-muted-foreground">
                    {m.project_policy_owner_only()}
                </p>
            ) : null}
            {error ? (
                <p className="mt-2 text-sm text-state-failed" role="alert">
                    {error}
                </p>
            ) : null}
        </SettingsSection>
    )
}
