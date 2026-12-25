import { Button } from '@postdot/ui/components/button'
import { MonitorSmartphoneIcon } from '@solar-icons/react/linear/monitor-smartphone'
import { PaletteIcon } from '@solar-icons/react/linear/palette'
import { TranslateIcon } from '@solar-icons/react/linear/translate'
import { useSyncExternalStore } from 'react'

import { ComposerAssistPreferenceForm } from '@/components/composer-assist-preference-form'
import { LanguageSelect } from '@/components/language-switcher'
import {
    SettingsCard,
    SettingsPage,
    SettingsRow,
    SettingsSection,
} from '@/components/settings-layout'
import { ThemeSelect } from '@/components/theme-toggle'
import { useLanguage } from '@/lib/i18n'
import { installApp, installOffered, subscribeInstallOffer } from '@/lib/install-app'
import * as m from '@/paraglide/messages.js'

export function UserPreferencesPage() {
    useLanguage()
    const installable = useSyncExternalStore(subscribeInstallOffer, installOffered)
    return (
        <SettingsPage title={m.nav_preferences_general()}>
            <SettingsSection id="preferences-display" title={m.preferences_display_title()}>
                <SettingsCard>
                    <SettingsRow
                        control={<ThemeSelect id="preference-theme" />}
                        description={m.preferences_appearance_description()}
                        htmlFor="preference-theme"
                        icon={<PaletteIcon />}
                        title={m.preferences_theme()}
                    />
                    <SettingsRow
                        control={<LanguageSelect id="preference-language" />}
                        description={m.preferences_language_description()}
                        htmlFor="preference-language"
                        icon={<TranslateIcon />}
                        title={m.preferences_language()}
                    />
                </SettingsCard>
            </SettingsSection>
            <ComposerAssistPreferenceForm />
            {installable ? (
                <SettingsSection id="preferences-device" title={m.preferences_device_title()}>
                    <SettingsCard>
                        <SettingsRow
                            control={
                                <Button
                                    onClick={() => void installApp()}
                                    size="sm"
                                    variant="secondary">
                                    {m.preferences_install_action()}
                                </Button>
                            }
                            description={m.preferences_install_description()}
                            icon={<MonitorSmartphoneIcon />}
                            title={m.preferences_install_title()}
                        />
                    </SettingsCard>
                </SettingsSection>
            ) : null}
        </SettingsPage>
    )
}
