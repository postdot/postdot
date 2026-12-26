import { createFileRoute } from '@tanstack/react-router'

import { BackupNowButton, BackupSettingsSections } from '@/components/backup-settings'
import { InstallationSettingsPage } from '@/components/installation-settings-page'
import { validateConfigurationSettingsSearch } from '@/lib/configuration-settings-search'
import { useLanguage } from '@/lib/i18n'
import * as m from '@/paraglide/messages.js'

export const Route = createFileRoute('/dashboard/settings/backups')({
    validateSearch: validateConfigurationSettingsSearch,
    component: BackupSettingsRoute,
})

function BackupSettingsRoute() {
    useLanguage()

    return (
        <InstallationSettingsPage
            action={<BackupNowButton />}
            title={m.installation_backups_title()}
            description={m.installation_backups_description()}>
            <BackupSettingsSections />
        </InstallationSettingsPage>
    )
}
