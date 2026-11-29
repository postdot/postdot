import { LetterIcon } from '@solar-icons/react/linear/letter'
import { MagicWandIcon } from '@solar-icons/react/linear/magic-wand'
import { ServerIcon } from '@solar-icons/react/linear/server'
import { ShieldKeyholeIcon } from '@solar-icons/react/linear/shield-keyhole'

import * as m from '@/paraglide/messages.js'

export const installationSettings = [
    {
        section: 'settings-general',
        path: '/dashboard/settings/general',
        title: m.installation_general_title,
        keywords: m.search_aliases_installation_general,
        icon: ServerIcon,
    },
    {
        section: 'settings-security',
        path: '/dashboard/settings/security',
        title: m.installation_security_title,
        keywords: m.search_aliases_installation_security,
        icon: ShieldKeyholeIcon,
    },
    {
        section: 'settings-email',
        path: '/dashboard/settings/email',
        title: m.installation_email_title,
        keywords: m.search_aliases_installation_email,
        icon: LetterIcon,
    },
    {
        section: 'settings-assistant',
        path: '/dashboard/settings/assistant',
        title: m.installation_assistant_title,
        keywords: m.search_aliases_installation_assistant,
        icon: MagicWandIcon,
    },
] as const

export type InstallationSettingsSection = (typeof installationSettings)[number]['section']

export function isInstallationSettingsSection(
    section: string
): section is InstallationSettingsSection {
    return installationSettings.some(page => page.section === section)
}
