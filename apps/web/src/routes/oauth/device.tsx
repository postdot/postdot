import { Button } from '@postdot/ui/components/button'
import { Field, FieldLabel } from '@postdot/ui/components/field'
import { Input } from '@postdot/ui/components/input'
import { createFileRoute } from '@tanstack/react-router'
import { useState, type FormEvent } from 'react'

import {
    OAuthConsentPanel,
    OAuthPageShell,
    useOAuthSession,
} from '@/components/oauth-consent-panel'
import { api } from '@/lib/api'
import { useLanguage } from '@/lib/i18n'
import * as m from '@/paraglide/messages.js'

export const Route = createFileRoute('/oauth/device')({
    validateSearch: (search: Record<string, unknown>): { readonly user_code?: string } => ({
        user_code:
            typeof search.user_code === 'string' && search.user_code.length > 0
                ? search.user_code
                : undefined,
    }),
    component: OAuthDevicePage,
})

function OAuthDevicePage() {
    useLanguage()
    const { user_code: initialCode } = Route.useSearch()
    const { ready, toLogin } = useOAuthSession()
    const [code, setCode] = useState(initialCode ?? '')
    const [submittedCode, setSubmittedCode] = useState<string | undefined>(initialCode)

    if (!ready) {
        return (
            <OAuthPageShell>
                <p className="text-sm text-muted-foreground" role="status">
                    {m.oauth_consent_loading()}
                </p>
            </OAuthPageShell>
        )
    }

    if (submittedCode === undefined) {
        return (
            <OAuthPageShell>
                <section className="rounded-md border bg-surface-raised p-6">
                    <h1 className="text-lg font-semibold">{m.oauth_device_title()}</h1>
                    <p className="mt-2 text-sm text-muted-foreground">
                        {m.oauth_device_description()}
                    </p>
                    <form
                        className="mt-5 grid gap-3"
                        onSubmit={(event: FormEvent<HTMLFormElement>) => {
                            event.preventDefault()
                            const value = code.trim()
                            if (value.length > 0) setSubmittedCode(value)
                        }}>
                        <Field>
                            <FieldLabel htmlFor="oauth-device-code">
                                {m.oauth_device_code_label()}
                            </FieldLabel>
                            <Input
                                id="oauth-device-code"
                                value={code}
                                onChange={event => setCode(event.target.value)}
                                autoComplete="off"
                                autoFocus
                            />
                        </Field>
                        <Button type="submit" disabled={code.trim().length === 0}>
                            {m.oauth_device_use_code()}
                        </Button>
                    </form>
                </section>
            </OAuthPageShell>
        )
    }

    return (
        <OAuthPageShell>
            <OAuthConsentPanel
                kind="device"
                loadDetail={() => api.getOAuthDeviceRequest(submittedCode)}
                onApprove={async decision => {
                    await api.approveOAuthDevice(submittedCode, decision)
                    return {}
                }}
                onDeny={async () => {
                    await api.denyOAuthDevice(submittedCode)
                    return {}
                }}
                onUnauthorized={toLogin}
            />
        </OAuthPageShell>
    )
}
