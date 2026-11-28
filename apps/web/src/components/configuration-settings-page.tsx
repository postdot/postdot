import { AssistantSettingsForm } from '@/components/assistant-settings-form'
import { EmailSettingsForm } from '@/components/email-settings-form'
import { RecoverySettings } from '@/components/recovery-settings'
import { ReleaseSettings } from '@/components/release-settings'
import { SecuritySettingsForm } from '@/components/security-settings-form'
import { SettingsPage } from '@/components/settings-layout'
import { SingleSignOnSettingsForm } from '@/components/single-sign-on-settings-form'
import { TranscriptionSettingsForm } from '@/components/transcription-settings-form'
import { UnsavedChangesGroup } from '@/components/unsaved-changes-bar'
import { useDashboardGlobal } from '@/lib/dashboard-context'
import { useLanguage } from '@/lib/i18n'
import * as m from '@/paraglide/messages.js'

export function ConfigurationSettingsPage() {
    useLanguage()
    const { isInstanceAdmin } = useDashboardGlobal()

    return (
        <SettingsPage title={m.nav_instance()}>
            <UnsavedChangesGroup message={m.common_unsaved_changes()}>
                {isInstanceAdmin && (
                    <>
                        <RecoverySettings />
                        <SecuritySettingsForm />
                        <SingleSignOnSettingsForm />
                        <EmailSettingsForm />
                        <AssistantSettingsForm />
                        <TranscriptionSettingsForm />
                    </>
                )}
                {/* T2: build identity is reference information, so it closes the page. */}
                <ReleaseSettings />
            </UnsavedChangesGroup>
        </SettingsPage>
    )
}
