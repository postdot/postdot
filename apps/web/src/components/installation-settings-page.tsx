import type { ReactNode } from 'react'

import { SettingsPage } from '@/components/settings-layout'
import { UnsavedChangesGroup } from '@/components/unsaved-changes-bar'
import { useLanguage } from '@/lib/i18n'
import * as m from '@/paraglide/messages.js'

export function InstallationSettingsPage({
    children,
    description,
    title,
}: {
    readonly children: ReactNode
    readonly description: () => string
    readonly title: () => string
}) {
    useLanguage()

    return (
        <SettingsPage title={title()} description={description()}>
            <UnsavedChangesGroup message={m.common_unsaved_changes()}>
                {children}
            </UnsavedChangesGroup>
        </SettingsPage>
    )
}
