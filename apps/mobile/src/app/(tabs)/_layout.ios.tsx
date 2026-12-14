import { Redirect } from 'expo-router'
import { Badge, Icon, Label, NativeTabs } from 'expo-router/unstable-native-tabs'
import { View } from 'react-native'

import { approvalBadgeText } from '../../components/tabs/tabs-logic'
import { TopBar } from '../../components/tabs/TopBar'
import { useApprovalCount } from '../../components/tabs/use-approval-count'
import { useApp } from '../../lib/state'

export default function TabsLayout() {
    const { t, theme, connection, projectId } = useApp()
    const approvalCount = useApprovalCount()
    const badge = approvalBadgeText(approvalCount)

    if (connection === null || projectId === null) return <Redirect href="/connect" />

    return (
        <View style={{ flex: 1, backgroundColor: theme.background }}>
            <TopBar />
            <NativeTabs tintColor={theme.foreground} backgroundColor={theme.background}>
                <NativeTabs.Trigger name="index">
                    <Icon sf="list.bullet" />
                    <Label>{t('nav_queue')}</Label>
                </NativeTabs.Trigger>
                <NativeTabs.Trigger name="calendar">
                    <Icon sf="calendar" />
                    <Label>{t('nav_calendar')}</Label>
                </NativeTabs.Trigger>
                <NativeTabs.Trigger name="compose">
                    <Icon sf="square.and.pencil" />
                    <Label>{t('nav_compose')}</Label>
                </NativeTabs.Trigger>
                <NativeTabs.Trigger name="approvals">
                    <Icon sf="checkmark.circle" />
                    <Label>{t('nav_approvals')}</Label>
                    {badge !== undefined ? <Badge>{badge}</Badge> : null}
                </NativeTabs.Trigger>
            </NativeTabs>
        </View>
    )
}
