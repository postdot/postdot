import { createFileRoute } from '@tanstack/react-router'

import { InstallationSettingsPage } from '@/components/installation-settings-page'
import { SecuritySettingsForm } from '@/components/security-settings-form'
import { SingleSignOnSettingsForm } from '@/components/single-sign-on-settings-form'
import { validateConfigurationSettingsSearch } from '@/lib/configuration-settings-search'
import { useLanguage } from '@/lib/i18n'
import * as m from '@/paraglide/messages.js'

export const Route = createFileRoute('/dashboard/settings/security')({
    validateSearch: validateConfigurationSettingsSearch,
    component: SecuritySettingsRoute,
})

function SecuritySettingsRoute() {
    useLanguage()

    return (
        <InstallationSettingsPage
            title={m.installation_security_title()}
            description={m.installation_security_description()}>
            <SecuritySettingsForm />
            <SingleSignOnSettingsForm />
        </InstallationSettingsPage>
    )
}
