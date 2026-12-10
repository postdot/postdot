import { createFileRoute } from '@tanstack/react-router'

import {
    OAuthConsentPanel,
    OAuthPageShell,
    useOAuthSession,
} from '@/components/oauth-consent-panel'
import { api } from '@/lib/api'
import { useLanguage } from '@/lib/i18n'
import * as m from '@/paraglide/messages.js'

export const Route = createFileRoute('/oauth/consent')({
    validateSearch: (search: Record<string, unknown>): { readonly request_id?: string } => ({
        request_id:
            typeof search.request_id === 'string' && search.request_id.length > 0
                ? search.request_id
                : undefined,
    }),
    component: OAuthConsentPage,
})

function OAuthConsentPage() {
    useLanguage()
    const { request_id: requestId } = Route.useSearch()
    const { ready, toLogin } = useOAuthSession()

    if (!ready) {
        return (
            <OAuthPageShell>
                <p className="text-sm text-muted-foreground" role="status">
                    {m.oauth_consent_loading()}
                </p>
            </OAuthPageShell>
        )
    }

    return (
        <OAuthPageShell>
            <OAuthConsentPanel
                kind="authorize"
                loadDetail={async () => {
                    if (requestId === undefined) throw new Error('Missing request_id')
                    return api.getOAuthConsentRequest(requestId)
                }}
                onApprove={async decision => {
                    if (requestId === undefined) throw new Error('Missing request_id')
                    return api.approveOAuthConsent(requestId, decision)
                }}
                onDeny={async () => {
                    if (requestId === undefined) throw new Error('Missing request_id')
                    return api.denyOAuthConsent(requestId)
                }}
                onUnauthorized={toLogin}
            />
        </OAuthPageShell>
    )
}
