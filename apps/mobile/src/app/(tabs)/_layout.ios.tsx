import { Redirect } from 'expo-router'
import { Badge, Icon, Label, NativeTabs } from 'expo-router/unstable-native-tabs'
import { View } from 'react-native'

import { approvalBadgeText } from '../../components/tabs/tabs-logic'
import { TopBar } from '../../components/tabs/TopBar'
import { useApprovalCount } from '../../components/tabs/use-approval-count'
import { useInboxCount } from '../../components/tabs/use-inbox-count'
import { useApp } from '../../lib/state'

/**
 * iOS keeps the real native tab bar. Three destinations: Queue, Calendar and
 * Approvals. Composing is an action, reached from the queue, the calendar or
 * its floating control, so it never takes a slot here.
 */
export default function TabsLayout() {
    const { t, theme, connection, projectId, locale } = useApp()
    const approvalCount = useApprovalCount()
    const inboxCount = useInboxCount()
    const badge = approvalBadgeText(approvalCount, locale)
    const inboxBadge = approvalBadgeText(inboxCount, locale)

    if (connection === null || projectId === null) return <Redirect href="/connect" />

    return (
        <View style={{ flex: 1, backgroundColor: theme.background }}>
            <TopBar />
            <NativeTabs tintColor={theme.ink} backgroundColor={theme.background}>
                <NativeTabs.Trigger name="index">
                    <Icon sf="list.bullet" />
                    <Label>{t('nav_queue')}</Label>
                </NativeTabs.Trigger>
                <NativeTabs.Trigger name="calendar">
                    <Icon sf="calendar" />
                    <Label>{t('nav_calendar')}</Label>
                </NativeTabs.Trigger>
                <NativeTabs.Trigger name="inbox">
                    <Icon sf="bubble.left.and.bubble.right" />
                    <Label>{t('inbox_title')}</Label>
                    {inboxBadge !== undefined ? <Badge>{inboxBadge}</Badge> : null}
                </NativeTabs.Trigger>
                <NativeTabs.Trigger name="performance">
                    <Icon sf="chart.bar" />
                    <Label>{t('performance_title')}</Label>
                </NativeTabs.Trigger>
                <NativeTabs.Trigger name="approvals">
                    <Icon sf="checkmark" />
                    <Label>{t('nav_approvals')}</Label>
                    {badge !== undefined ? <Badge>{badge}</Badge> : null}
                </NativeTabs.Trigger>
            </NativeTabs>
        </View>
    )
}
