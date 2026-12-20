import { createFileRoute } from '@tanstack/react-router'

import { AssistantMemorySettingsForm } from '@/components/assistant-memory-settings-form'
import { AssistantSettingsForm } from '@/components/assistant-settings-form'
import { AssistantUsageBudgetsSection } from '@/components/assistant-usage-budgets-section'
import { ComposerAssistSettingsForm } from '@/components/composer-assist-settings-form'
import { InstallationSettingsPage } from '@/components/installation-settings-page'
import { ProjectGuidelineLimitsForm } from '@/components/project-guideline-limits-form'
import { TranscriptionSettingsForm } from '@/components/transcription-settings-form'
import { WebSearchSettingsForm } from '@/components/web-search-settings-form'
import { validateConfigurationSettingsSearch } from '@/lib/configuration-settings-search'
import { useLanguage } from '@/lib/i18n'
import * as m from '@/paraglide/messages.js'

export const Route = createFileRoute('/dashboard/settings/assistant')({
    validateSearch: validateConfigurationSettingsSearch,
    component: AssistantSettingsRoute,
})

function AssistantSettingsRoute() {
    useLanguage()

    return (
        <InstallationSettingsPage
            title={m.installation_assistant_title()}
            description={m.installation_assistant_description()}>
            <AssistantSettingsForm />
            <AssistantUsageBudgetsSection />
            <ComposerAssistSettingsForm />
            <TranscriptionSettingsForm />
            <WebSearchSettingsForm />
            <AssistantMemorySettingsForm />
            <ProjectGuidelineLimitsForm />
        </InstallationSettingsPage>
    )
}
