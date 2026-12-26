import { createFileRoute } from '@tanstack/react-router'
import { useState } from 'react'

import { AppHandOffPage, BackToApp, useBrowserSession } from '@/components/app-hand-off'
import { PasskeyForm } from '@/components/passkey-form'
import { ApiError } from '@/lib/api-error'
import { appPasskeyAddedUrl } from '@/lib/app-hand-off'
import { passkeysSupported } from '@/lib/passkeys'
import * as m from '@/paraglide/messages.js'

/** Adds a passkey for the phone app, which cannot do it itself for every address (SPEC-015). */
export const Route = createFileRoute('/app-passkey')({
    validateSearch: (search: Record<string, unknown>): { readonly name?: string } => ({
        name: typeof search.name === 'string' ? search.name.slice(0, 60) : undefined,
    }),
    component: AppPasskeyPage,
})

function AppPasskeyPage() {
    const { name } = Route.useSearch()
    const { session, signIn } = useBrowserSession()
    const [added, setAdded] = useState(false)
    if (session === null) return <AppHandOffPage title={m.passkeys_add_title()} />
    if (added) return <BackToApp title={m.passkeys_added()} url={appPasskeyAddedUrl} />
    if (!passkeysSupported())
        return (
            <AppHandOffPage
                title={m.passkeys_add_title()}
                description={m.passkeys_unsupported_description()}
            />
        )
    return (
        <AppHandOffPage
            title={m.passkeys_add_title()}
            description={m.app_passkey_description({ email: session.user.email })}>
            <PasskeyForm
                initialName={name}
                onAdded={() => setAdded(true)}
                onRefused={error => {
                    // The server takes a new passkey only from somebody who signed in today.
                    const stale =
                        error instanceof ApiError &&
                        (error.status === 401 || error.code === 'SESSION_NOT_FRESH')
                    if (stale) signIn()
                    return stale
                }}
            />
        </AppHandOffPage>
    )
}
