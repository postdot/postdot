import { useRouter, type Href } from 'expo-router'
import { ScrollView, View } from 'react-native'

import { SolarIcon, type IconName } from '../components/Icon'
import { GroupedSection } from '../components/primitives/GroupedSection'
import { SettingsRow } from '../components/primitives/SettingsRow'
import { useApprovalCount } from '../components/tabs/use-approval-count'
import { Screen } from '../components/ui'
import { formatLocaleNumber } from '../lib/dates'
import { useApp } from '../lib/state'

/** Everything Studio keeps in its sidebar and the tab bar has no room for. */
export function MoreScreen() {
    const { say, t, theme, locale } = useApp()
    const router = useRouter()
    const approvals = useApprovalCount()
    const row = (icon: IconName, label: string, href: Href, value?: string) => (
        <SettingsRow
            key={label}
            icon={<SolarIcon name={icon} color={theme.muted} size={22} />}
            label={label}
            {...(value === undefined ? {} : { value })}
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
                            approvals > 0 ? formatLocaleNumber(locale, approvals) : undefined
                        )}
                        {row('lightbulb', say('ideas_title'), '/ideas')}
                        {row('chart', say('nav_performance'), '/performance')}
                        {row('chat', t('assistant_title'), '/assistant')}
                        {row('restart', say('automations_title'), '/automations')}
                    </GroupedSection>
                    <GroupedSection title={say('nav_project')}>
                        {row('link', say('nav_channels'), '/channels')}
                        {row('gallery', say('nav_media'), '/media')}
                        {row('tag', say('project_tags_title'), '/tags')}
                        {row('user', say('access_members_title'), '/people')}
                        {row('clock', say('activity_feed_title'), '/activity')}
                        {row('trash', t('trash_title'), '/trash')}
                    </GroupedSection>
                    <GroupedSection title={say('nav_personal_settings')}>
                        {row('settings', t('settings_title'), '/settings')}
                    </GroupedSection>
                </View>
            </ScrollView>
        </Screen>
    )
}
