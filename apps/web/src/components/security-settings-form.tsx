import { Button } from '@postdot/ui/components/button'
import { Switch } from '@postdot/ui/components/switch'
import { ShieldKeyholeIcon } from '@solar-icons/react/linear/shield-keyhole'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import { useState } from 'react'

import { SettingsCard, SettingsRow, SettingsSection } from '@/components/settings-layout'
import { api, type SecuritySettings } from '@/lib/api'
import * as m from '@/paraglide/messages.js'

export function SecuritySettingsForm() {
    const client = useQueryClient()
    const query = useQuery({
        queryKey: ['installation-security-settings'],
        queryFn: api.getSecuritySettings,
    })

    if (query.isPending) {
        return <p className="mt-8 text-sm text-muted-foreground">{m.common_loading()}</p>
    }
    if (query.isError) {
        return (
            <div className="mt-8">
                <p role="alert">{m.security_policy_save_failed()}</p>
                <Button onClick={() => void query.refetch()} variant="outline">
                    {m.common_retry()}
                </Button>
            </div>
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
                {error ? (
                    <p className="mt-3 text-sm text-state-failed" role="alert">
                        {error}
                    </p>
                ) : null}
                {notice ? (
                    <p className="mt-3 text-sm text-state-success" role="status">
                        {notice}
                    </p>
                ) : null}
            </SettingsCard>
        </SettingsSection>
    )
}
