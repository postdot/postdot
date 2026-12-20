import { createFileRoute } from '@tanstack/react-router'

import { ErrorReportingSettings } from '@/components/error-reporting-settings'
import { FeedSettings } from '@/components/feed-settings'
import { GifSettings } from '@/components/gif-settings'
import { InstallationSettingsPage } from '@/components/installation-settings-page'
import { LabsSettings } from '@/components/labs-settings'
import { MediaSettings } from '@/components/media-settings'
import { RecoverySettings } from '@/components/recovery-settings'
import { ReleaseSettings } from '@/components/release-settings'
import { TrashSettings } from '@/components/trash-settings'
import { UpdateSettings } from '@/components/update-settings'
import { UsageTelemetrySettings } from '@/components/usage-telemetry-settings'
import { validateConfigurationSettingsSearch } from '@/lib/configuration-settings-search'
import { useLanguage } from '@/lib/i18n'
import * as m from '@/paraglide/messages.js'

export const Route = createFileRoute('/dashboard/settings/general')({
    validateSearch: validateConfigurationSettingsSearch,
    component: GeneralSettingsRoute,
})

function GeneralSettingsRoute() {
    useLanguage()

    return (
        <InstallationSettingsPage
            title={m.installation_general_title()}
            description={m.installation_general_description()}>
            <UpdateSettings />
            <UsageTelemetrySettings />
            <TrashSettings />
            <FeedSettings />
            <MediaSettings />
            <GifSettings />
            <LabsSettings />
            <ErrorReportingSettings />
            <RecoverySettings />
            <ReleaseSettings />
        </InstallationSettingsPage>
    )
}
