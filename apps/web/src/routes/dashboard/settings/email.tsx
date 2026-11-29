import { createFileRoute } from '@tanstack/react-router'

import { EmailSettingsForm } from '@/components/email-settings-form'
import { InstallationSettingsPage } from '@/components/installation-settings-page'
import { validateConfigurationSettingsSearch } from '@/lib/configuration-settings-search'
import { useLanguage } from '@/lib/i18n'
import * as m from '@/paraglide/messages.js'

export const Route = createFileRoute('/dashboard/settings/email')({
    validateSearch: validateConfigurationSettingsSearch,
    component: EmailSettingsRoute,
})

function EmailSettingsRoute() {
    useLanguage()

    return (
        <InstallationSettingsPage
            title={m.installation_email_title()}
            description={m.installation_email_description()}>
            <EmailSettingsForm />
        </InstallationSettingsPage>
    )
}
