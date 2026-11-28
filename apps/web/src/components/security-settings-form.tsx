import { Switch } from '@postdot/ui/components/switch'
import { ShieldKeyholeIcon } from '@solar-icons/react/linear/shield-keyhole'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import { useState } from 'react'

import {
    SettingsCard,
    SettingsErrorState,
    SettingsLoadingState,
    SettingsRow,
    SettingsSection,
} from '@/components/settings-layout'
import { api, type SecuritySettings } from '@/lib/api'
import * as m from '@/paraglide/messages.js'

export function SecuritySettingsForm() {
    const client = useQueryClient()
    const query = useQuery({
        queryKey: ['installation-security-settings'],
        queryFn: api.getSecuritySettings,
    })

    if (query.isPending) {
        return <SettingsLoadingState label={m.common_loading()} />
    }
    if (query.isError) {
        return (
            <SettingsErrorState
                message={m.security_policy_save_failed()}
                onRetry={() => void query.refetch()}
                retryLabel={m.common_retry()}
            />
        )
    }

    return (
        <SecuritySettingsFields
            initial={query.data}
            onSaved={value => client.setQueryData(['installation-security-settings'], value)}
        />
    )
}

function SecuritySettingsFields({
    initial,
    onSaved,
}: {
    readonly initial: SecuritySettings
    readonly onSaved: (value: SecuritySettings) => void
}) {
    const [requireTwoFactor, setRequireTwoFactor] = useState(initial.requireTwoFactor)
    const [pending, setPending] = useState(false)
    const [notice, setNotice] = useState<string | null>(null)
    const [error, setError] = useState<string | null>(null)

    async function toggle(nextValue: boolean) {
        setRequireTwoFactor(nextValue)
        setPending(true)
        setNotice(null)
        setError(null)
        try {
            const saved = await api.saveSecuritySettings({ requireTwoFactor: nextValue })
            setRequireTwoFactor(saved.requireTwoFactor)
            onSaved(saved)
            setNotice(m.security_policy_saved())
        } catch {
            setRequireTwoFactor(!nextValue)
            setError(m.security_policy_save_failed())
        } finally {
            setPending(false)
        }
    }

    return (
        <SettingsSection id="instance-security" title={m.security_policy_title()}>
            <SettingsCard>
                <SettingsRow
                    control={
                        <Switch
                            checked={requireTwoFactor}
                            disabled={pending}
                            id="security-require-two-factor"
                            onCheckedChange={checked => void toggle(checked)}
                        />
                    }
                    description={m.security_policy_require_two_factor_description()}
                    htmlFor="security-require-two-factor"
                    icon={<ShieldKeyholeIcon />}
                    title={m.security_policy_require_two_factor()}
                />
            </SettingsCard>
            {error ? (
                <p className="text-sm text-state-failed" role="alert">
                    {error}
                </p>
            ) : null}
            {notice ? (
                <p className="text-sm text-state-success" role="status">
                    {notice}
                </p>
            ) : null}
        </SettingsSection>
    )
}
