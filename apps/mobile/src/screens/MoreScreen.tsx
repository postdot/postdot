import { useRouter, type Href } from 'expo-router'
import { ScrollView, View } from 'react-native'

import { SolarIcon, type IconName } from '../components/Icon'
import { GroupedSection } from '../components/primitives/GroupedSection'
import { SettingsRow } from '../components/primitives/SettingsRow'
import { useApprovalCount } from '../components/tabs/use-approval-count'
import { Screen } from '../components/ui'
import { formatLocaleNumber } from '../lib/dates'
import { useApp } from '../lib/state'
import type { Destination } from '../lib/theme'
import { useProjectBrowser } from '../lib/use-project-browser'

/** Everything Studio keeps in its sidebar and the tab bar has no room for. */
export function MoreScreen() {
    const { say, t, theme, locale } = useApp()
    const router = useRouter()
    const approvals = useApprovalCount()
    const browser = useProjectBrowser()
    const row = (
        icon: IconName,
        label: string,
        href: Href,
        extra: { readonly value?: string; readonly destination?: Destination } = {}
    ) => (
        <SettingsRow
            key={label}
            icon={
                <SolarIcon
                    name={icon}
                    color={
                        extra.destination === undefined
                            ? theme.muted
                            : theme.destinations[extra.destination]
                    }
                    size={22}
                />
            }
            label={label}
            {...(extra.value === undefined ? {} : { value: extra.value })}
            onPress={() => router.push(href)}
        />
    )
    return (
        <Screen>
            <ScrollView contentContainerStyle={{ paddingVertical: 16, gap: 24 }}>
                <View style={{ paddingHorizontal: 12, gap: 24 }}>
                    <GroupedSection title={say('nav_work')}>
                        {row(
                            'check',
                            t('approvals_title'),
                            '/approvals',
                            approvals > 0 ? { value: formatLocaleNumber(locale, approvals) } : {}
                        )}
                        {row('lightbulb', say('ideas_title'), '/ideas', { destination: 'ideas' })}
                        {row('chart', say('nav_performance'), '/performance', {
                            destination: 'performance',
                        })}
                        {row('bot', t('assistant_title'), '/assistant')}
                        {row('workflow', say('automations_title'), '/automations', {
                            destination: 'automations',
                        })}
                    </GroupedSection>
                    <GroupedSection title={say('nav_project')}>
                        {row('plug', say('nav_channels'), '/channels', { destination: 'channels' })}
                        {row('gallery', say('nav_media'), '/media', { destination: 'media' })}
                        {browser
                            ? row('globe', say('assistant_browser_title'), '/assistant/browser')
                            : null}
                        {row('tag', say('project_tags_title'), '/tags')}
                        {row('user', say('access_members_title'), '/people')}
                        {row('upload', say('csv_import_open'), '/import-posts')}
                        {row('clock', say('activity_feed_title'), '/activity')}
                        {row('trash', t('trash_title'), '/trash')}
                        {row('settings', say('nav_project_configuration'), '/project-settings')}
                    </GroupedSection>
                    <GroupedSection title={say('nav_workspace')}>
                        {row('buildings', say('nav_workspace'), '/workspace')}
                    </GroupedSection>
                    <GroupedSection title={say('nav_personal_settings')}>
                        {row('settings', t('settings_title'), '/settings')}
                    </GroupedSection>
                </View>
            </ScrollView>
        </Screen>
    )
}
