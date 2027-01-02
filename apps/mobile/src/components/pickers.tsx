import type { Project } from '@postdot/client'
import type { ComponentProps } from 'react'
import { Text } from 'react-native'

import { appearanceLabelKey, appearanceValues, languageOptions } from '../lib/pickers'
import { useApp } from '../lib/state'
import { ProjectMark } from './brand/ProjectMark'
import { GroupedSection } from './primitives/GroupedSection'
import { SettingsRow } from './primitives/SettingsRow'

/**
 * The country mark of a language row. Decoration only: the row's accessible
 * name is the language's own name, so the flag is hidden from a screen
 * reader rather than read before the language.
 */
function LanguageFlag({ flag }: { readonly flag: string }) {
    return (
        <Text
            accessibilityElementsHidden
            importantForAccessibility="no-hide-descendants"
            style={{ fontSize: 16 }}>
            {flag}
        </Text>
    )
}

export function LanguageOptions() {
    const { t, locale, setLocale } = useApp()
    return (
        <GroupedSection title={t('language_label')}>
            {languageOptions.map(option => (
                <SettingsRow
                    key={option.value}
                    label={option.label}
                    icon={<LanguageFlag flag={option.flag} />}
                    selected={option.value === locale}
                    selectionStyle="fill"
                    showChevron={false}
                    onPress={() => setLocale(option.value)}
                />
            ))}
        </GroupedSection>
    )
}

export function AppearanceOptions() {
    const { t, themePreference, setThemePreference } = useApp()
    return (
        <GroupedSection title={t('theme_label')}>
            {appearanceValues.map(value => (
                <SettingsRow
                    key={value}
                    label={t(appearanceLabelKey(value))}
                    selected={value === themePreference}
                    showChevron={false}
                    onPress={() => setThemePreference(value)}
                />
            ))}
        </GroupedSection>
    )
}

export function ProjectOptions({
    projects,
    projectId,
    server,
    onSelect,
}: {
    readonly projects: readonly Project[]
    readonly projectId: string | null
    /** The session its pictures are read with. */
    readonly server: ComponentProps<typeof ProjectMark>['server']
    readonly onSelect: (projectId: string) => void
}) {
    return (
        <GroupedSection>
            {projects.map(project => (
                <SettingsRow
                    key={project.id}
                    label={project.name}
                    icon={<ProjectMark project={project} server={server} />}
                    selected={project.id === projectId}
                    showChevron={false}
                    onPress={() => onSelect(project.id)}
                />
            ))}
        </GroupedSection>
    )
}
