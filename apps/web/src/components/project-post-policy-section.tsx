import { Switch } from '@postdot/ui/components/switch'
import { TrashBinMinimalisticIcon } from '@solar-icons/react/linear/trash-bin-minimalistic'
import { useQueryClient } from '@tanstack/react-query'
import { useState } from 'react'

import { SettingsCard, SettingsRow } from '@/components/settings-layout'
import { api, formatApiError } from '@/lib/api'
import { useLanguage } from '@/lib/i18n'
import { useProjectPostPolicy } from '@/lib/project-publication-actions'
import { projectQueryKeys } from '@/lib/project-query-keys'
import * as m from '@/paraglide/messages.js'

/**
 * The first project policy setting (ADR-107): whether editors may remove posts with a published
 * channel from Postdot. Off by default; only project owners and workspace managers change it.
 */
export function ProjectPostPolicySection({ projectId }: { readonly projectId: string }) {
    useLanguage()
    const client = useQueryClient()
    const query = useProjectPostPolicy(projectId)
    const [pending, setPending] = useState(false)
    const [error, setError] = useState<string | null>(null)
    if (!query.data) return null
    const { permissions, policy } = query.data

    async function change(checked: boolean) {
        setPending(true)
        setError(null)
        try {
            await api.updateProjectPolicy(projectId, checked)
            await client.invalidateQueries({ queryKey: projectQueryKeys.postPolicy(projectId) })
        } catch (cause) {
            setError(formatApiError(cause))
        } finally {
            setPending(false)
        }
    }

    return (
        <section className="mt-8" aria-labelledby="project-post-policy-title">
            <h2 id="project-post-policy-title" className="font-heading text-base font-medium">
                {m.project_policy_title()}
            </h2>
            <SettingsCard className="mt-2">
                <SettingsRow
                    control={
                        <Switch
                            checked={policy.editorsCanRemovePublishedPosts}
                            data-project-policy-editors-remove-published="true"
                            disabled={pending || !permissions.canChangePolicy}
                            id="project-policy-editors-remove-published"
                            onCheckedChange={checked => void change(checked)}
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
        </section>
    )
}
