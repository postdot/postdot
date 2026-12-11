import { Switch } from '@postdot/ui/components/switch'
import { RefreshIcon } from '@solar-icons/react/linear/refresh'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import { useRouter } from '@tanstack/react-router'
import { useState } from 'react'

import {
    SettingsCard,
    SettingsErrorState,
    SettingsLoadingState,
    SettingsRow,
    useTransientStatus,
    SettingsSection,
} from '@/components/settings-layout'
import { api, formatApiError } from '@/lib/api'
import { useLanguage } from '@/lib/i18n'
import * as m from '@/paraglide/messages.js'

/** One runtime setting: the notice is on by default and this is how an administrator stops it. */
export function UpdateSettings() {
    useLanguage()
    const router = useRouter()
    const queryClient = useQueryClient()
    const [pending, setPending] = useState(false)
    const [error, setError] = useState<string | null>(null)
    const [notice, setNotice] = useTransientStatus()
    const settings = useQuery({
        queryKey: ['installation-update-settings'],
        queryFn: api.getUpdateSettings,
    })

    async function persist(checkForUpdates: boolean) {
        setPending(true)
        setError(null)
        setNotice(null)
        try {
            queryClient.setQueryData(
                ['installation-update-settings'],
                await api.saveUpdateSettings({ checkForUpdates })
            )
            await router.invalidate()
            setNotice(m.installation_updates_saved())
        } catch (failure) {
            setError(formatApiError(failure))
        } finally {
            setPending(false)
        }
    }

    return (
        <SettingsSection
            id="installation-updates"
            title={m.installation_updates_title()}
            info={m.installation_updates_description()}>
            {settings.isPending ? (
                <SettingsLoadingState label={m.common_loading()} />
            ) : settings.isError ? (
                <SettingsErrorState
                    message={m.installation_updates_load_failed()}
                    onRetry={() => void settings.refetch()}
                    retryLabel={m.common_try_again()}
                />
            ) : (
                <SettingsCard>
                    <SettingsRow
                        control={
                            <Switch
                                checked={settings.data.checkForUpdates}
                                disabled={pending}
                                id="installation-updates-enabled"
                                onCheckedChange={checked => void persist(checked)}
                            />
                        }
                        description={m.installation_updates_check_for_updates_description()}
                        htmlFor="installation-updates-enabled"
                        icon={<RefreshIcon />}
                        title={m.installation_updates_check_for_updates()}
                    />
                </SettingsCard>
            )}
            {notice === null ? null : (
                <p className="mt-2 text-xs text-muted-foreground" role="status">
                    {notice}
                </p>
            )}
            {error === null ? null : (
                <p className="mt-2 text-sm text-destructive" role="alert">
                    {error}
                </p>
            )}
        </SettingsSection>
    )
}
