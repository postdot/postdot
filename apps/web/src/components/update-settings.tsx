import { Switch } from '@postdot/ui/components/switch'
import { toast } from '@postdot/ui/components/toast'
import { RefreshIcon } from '@solar-icons/react/linear/refresh'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import { useRouter } from '@tanstack/react-router'
import { useState, type FormEvent } from 'react'

import {
    SettingsCard,
    SettingsErrorState,
    SettingsLoadingState,
    SettingsRow,
    SettingsSection,
} from '@/components/settings-layout'
import { submitForm, UnsavedChangesBar } from '@/components/unsaved-changes-bar'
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
    const dirty = checked !== initial

    async function submit(event: FormEvent) {
        event.preventDefault()
        if (!dirty || pending) return
        setPending(true)
        setError(null)
        try {
            queryClient.setQueryData(
                queryKey,
                await api.saveUpdateSettings({ checkForUpdates: checked })
            )
            await router.invalidate()
            toast.add({ title: m.installation_updates_saved(), type: 'success' })
        } catch (failure) {
            setError(formatApiError(failure))
        } finally {
            setPending(false)
        }
    }

    return (
        <form
            id="installation-update-settings-form"
            noValidate
            onSubmit={event => void submit(event)}>
            <SettingsCard>
                <SettingsRow
                    control={
                        <Switch
                            checked={checked}
                            disabled={pending}
                            id="installation-updates-enabled"
                            onCheckedChange={setChecked}
                        />
                    }
                    description={m.installation_updates_check_for_updates_description()}
                    htmlFor="installation-updates-enabled"
                    icon={<RefreshIcon />}
                    title={m.installation_updates_check_for_updates()}
                />
            </SettingsCard>
            {dirty ? (
                <UnsavedChangesBar
                    error={error}
                    message={m.common_unsaved_changes()}
                    pending={pending}
                    onSave={() => submitForm('installation-update-settings-form')}
                    onDiscard={() => {
                        setChecked(initial)
                        setError(null)
                    }}
                />
            ) : null}
        </form>
    )
}
