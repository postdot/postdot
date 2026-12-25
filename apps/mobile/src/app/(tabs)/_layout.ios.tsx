import { Redirect } from 'expo-router'
import { NativeTabs } from 'expo-router/native-tabs'
import { useState } from 'react'
import { View } from 'react-native'

import { SearchOverlay } from '../../components/SearchOverlay'
import { CreateButton } from '../../components/tabs/CreateButton'
import { approvalBadgeText } from '../../components/tabs/tabs-logic'
import { TopBar } from '../../components/tabs/TopBar'
import { useApprovalCount } from '../../components/tabs/use-approval-count'
import { useInboxCount } from '../../components/tabs/use-inbox-count'
import { useApp } from '../../lib/state'

/**
 * iOS keeps the real native tab bar, which holds destinations only: what the
 * middle of the Android bar creates is the button above the bar here.
 */
export default function TabsLayout() {
    const { say, t, theme, connection, projectId, locale } = useApp()
    const approvalCount = useApprovalCount()
    const inboxCount = useInboxCount()
    const [searching, setSearching] = useState(false)
    const badge = approvalBadgeText(approvalCount, locale)
    const inboxBadge = approvalBadgeText(inboxCount, locale)

    if (connection === null || projectId === null) return <Redirect href="/connect" />

    return (
        <View style={{ flex: 1, backgroundColor: theme.background }}>
            <TopBar onSearch={() => setSearching(true)} />
            <NativeTabs tintColor={theme.ink} backgroundColor={theme.background}>
                <NativeTabs.Trigger name="index">
                    <NativeTabs.Trigger.Icon sf="house" />
                    <NativeTabs.Trigger.Label>{say('nav_home')}</NativeTabs.Trigger.Label>
                </NativeTabs.Trigger>
                <NativeTabs.Trigger name="planning">
                    <NativeTabs.Trigger.Icon sf="calendar" />
                    <NativeTabs.Trigger.Label>{say('planning_title')}</NativeTabs.Trigger.Label>
                </NativeTabs.Trigger>
                <NativeTabs.Trigger name="inbox">
                    <NativeTabs.Trigger.Icon sf="tray" />
                    <NativeTabs.Trigger.Label>{t('nav_inbox')}</NativeTabs.Trigger.Label>
                    {inboxBadge !== undefined ? (
                        <NativeTabs.Trigger.Badge>{inboxBadge}</NativeTabs.Trigger.Badge>
                    ) : null}
                </NativeTabs.Trigger>
                <NativeTabs.Trigger name="more">
                    <NativeTabs.Trigger.Icon sf="square.grid.2x2" />
                    <NativeTabs.Trigger.Label>
                        {say('publication_gif_more')}
                    </NativeTabs.Trigger.Label>
                    {badge !== undefined ? (
                        <NativeTabs.Trigger.Badge>{badge}</NativeTabs.Trigger.Badge>
                    ) : null}
                </NativeTabs.Trigger>
            </NativeTabs>
            <CreateButton />
            {searching ? <SearchOverlay onClose={() => setSearching(false)} /> : null}
        </View>
    )
}
