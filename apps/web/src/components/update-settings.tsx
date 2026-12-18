import { Switch } from '@postdot/ui/components/switch'
import { toast } from '@postdot/ui/components/toast'
import { RefreshIcon } from '@solar-icons/react/linear/refresh'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import { useRouter } from '@tanstack/react-router'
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

const queryKey = ['installation-update-settings'] as const

/** One runtime setting: the notice is on by default and this is how an administrator stops it. */
export function UpdateSettings() {
    useLanguage()
    const query = useQuery({
        queryKey,
        queryFn: api.getUpdateSettings,
    })

    return (
        <SettingsSection
            id="installation-updates"
            title={m.installation_updates_title()}
            info={m.installation_updates_description()}>
            {query.isPending ? (
                <SettingsLoadingState label={m.common_loading()} />
            ) : query.isError ? (
                <SettingsErrorState
                    message={m.installation_updates_load_failed()}
                    onRetry={() => void query.refetch()}
                    retryLabel={m.common_try_again()}
                />
            ) : (
                <UpdateSettingsForm initial={query.data.checkForUpdates} />
            )}
        </SettingsSection>
    )
}

function UpdateSettingsForm({ initial }: { readonly initial: boolean }) {
    const router = useRouter()
    const queryClient = useQueryClient()
    const [syncedInitial, setSyncedInitial] = useState(initial)
    const [checked, setChecked] = useState(initial)
    const [pending, setPending] = useState(false)
    const [error, setError] = useState<string | null>(null)
    if (syncedInitial !== initial) {
        setSyncedInitial(initial)
        setChecked(initial)
    }

    async function toggle(next: boolean) {
        if (pending) return
        const previous = checked
        setChecked(next)
        setError(null)
        setPending(true)
        try {
            queryClient.setQueryData(
                queryKey,
                await api.saveUpdateSettings({ checkForUpdates: next })
            )
            // The write already landed; a failed refresh must not roll it
            // back or read as a save error.
            await router.invalidate().catch(() => undefined)
            toast.add({
                id: 'installation-settings-saved',
                title: m.installation_updates_saved(),
                type: 'success',
            })
        } catch (failure) {
            setChecked(previous)
            setError(formatApiError(failure))
        } finally {
            setPending(false)
        }
    }

    return (
        <div>
            <SettingsCard>
                <SettingsRow
                    control={
                        <Switch
                            checked={checked}
                            disabled={pending}
                            id="installation-updates-enabled"
                            onCheckedChange={next => void toggle(next)}
                        />
                    }
                    description={m.installation_updates_check_for_updates_description()}
                    htmlFor="installation-updates-enabled"
                    icon={<RefreshIcon />}
                    title={m.installation_updates_check_for_updates()}
                />
            </SettingsCard>
            {error ? (
                <p className="mt-2 text-sm text-state-failed" role="alert">
                    {error}
                </p>
            ) : null}
        </div>
    )
}
