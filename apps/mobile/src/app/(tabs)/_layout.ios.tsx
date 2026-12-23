import { Redirect } from 'expo-router'
import { NativeTabs } from 'expo-router/native-tabs'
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
                    <NativeTabs.Trigger.Icon sf="list.bullet" />
                    <NativeTabs.Trigger.Label>{t('nav_queue')}</NativeTabs.Trigger.Label>
                </NativeTabs.Trigger>
                <NativeTabs.Trigger name="calendar">
                    <NativeTabs.Trigger.Icon sf="calendar" />
                    <NativeTabs.Trigger.Label>{t('nav_calendar')}</NativeTabs.Trigger.Label>
                </NativeTabs.Trigger>
                <NativeTabs.Trigger name="inbox">
                    <NativeTabs.Trigger.Icon sf="bubble.left.and.bubble.right" />
                    <NativeTabs.Trigger.Label>{t('nav_inbox')}</NativeTabs.Trigger.Label>
                    {inboxBadge !== undefined ? (
                        <NativeTabs.Trigger.Badge>{inboxBadge}</NativeTabs.Trigger.Badge>
                    ) : null}
                </NativeTabs.Trigger>
                <NativeTabs.Trigger name="performance">
                    <NativeTabs.Trigger.Icon sf="chart.bar" />
                    <NativeTabs.Trigger.Label>{t('nav_performance')}</NativeTabs.Trigger.Label>
                </NativeTabs.Trigger>
                <NativeTabs.Trigger name="approvals">
                    <NativeTabs.Trigger.Icon sf="checkmark" />
                    <NativeTabs.Trigger.Label>{t('nav_approvals')}</NativeTabs.Trigger.Label>
                    {badge !== undefined ? (
                        <NativeTabs.Trigger.Badge>{badge}</NativeTabs.Trigger.Badge>
                    ) : null}
                </NativeTabs.Trigger>
            </NativeTabs>
        </View>
    )
}
