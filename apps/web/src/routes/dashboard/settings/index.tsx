import { createFileRoute, redirect } from '@tanstack/react-router'

import { validateConfigurationSettingsSearch } from '@/lib/configuration-settings-search'

export const Route = createFileRoute('/dashboard/settings/')({
    validateSearch: validateConfigurationSettingsSearch,
    beforeLoad: ({ location, search }) => {
        const hash = location.hash
        let to:
            | '/dashboard/settings/general'
            | '/dashboard/settings/security'
            | '/dashboard/settings/email'
            | '/dashboard/settings/assistant' = '/dashboard/settings/general'
        if (/^(assistant|transcription)(-|$)/.test(hash)) to = '/dashboard/settings/assistant'
        if (/^(smtp|email)(-|$)/.test(hash)) to = '/dashboard/settings/email'
        if (/^(instance-security|security|sso|single-sign-on)(-|$)/.test(hash)) {
            to = '/dashboard/settings/security'
        }
        throw redirect({ to, search, hash, replace: true })
    },
})
