import { createFileRoute, redirect, useNavigate } from '@tanstack/react-router'

import { AuthShell } from '@/components/auth-shell'
import { TwoFactorSetupFlow } from '@/components/two-factor-setup'
import { api } from '@/lib/api'
import { authApi } from '@/lib/auth-api'
import { useLanguage } from '@/lib/i18n'
import * as m from '@/paraglide/messages.js'

// The instance requires two-factor and this person has not set it up yet. The API refuses
// every other Studio call until they do, so this page stands outside the dashboard.
export const Route = createFileRoute('/two-factor-setup')({
    loader: async () => {
        const session = await authApi.getSession()
        if (session === null) throw redirect({ to: '/login', search: { continue: undefined } })
        // Loaders run in the application entry, so the authenticated client loads on demand.
        const { api: authenticatedApi } = await import('@/lib/api')
        const access = await authenticatedApi.getInstanceAccess()
        if (!access.twoFactorSetupRequired) throw redirect({ to: '/dashboard' })
        return null
    },
    component: TwoFactorSetupPage,
})

function TwoFactorSetupPage() {
    useLanguage()
    const navigate = useNavigate()

    async function signOut() {
        await api.signOut()
        await navigate({ to: '/login', search: { continue: undefined } })
    }

    return (
        <AuthShell>
            <h1 className="font-heading text-3xl font-semibold tracking-tight">
                {m.two_factor_required_title()}
            </h1>
            <p className="mt-3 mb-8 text-sm leading-6 text-muted-foreground">
                {m.two_factor_required_description()}
            </p>
            <TwoFactorSetupFlow
                cancelLabel={m.two_factor_required_sign_out()}
                doneLabel={m.two_factor_required_continue()}
                onCancel={() => void signOut()}
                onComplete={() => void navigate({ to: '/dashboard' })}
            />
        </AuthShell>
    )
}
