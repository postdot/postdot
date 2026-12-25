import { useState } from 'react'
import { RefreshControl, ScrollView } from 'react-native'

import { ApiKeySheet } from '../components/account/ApiKeySheet'
import { SolarIcon } from '../components/Icon'
import { Page } from '../components/PageState'
import { GroupedSection } from '../components/primitives/GroupedSection'
import { MenuRow } from '../components/primitives/MenuRow'
import { SettingsRow } from '../components/primitives/SettingsRow'
import { Block } from '../components/project/Block'
import { showToast } from '../components/Toast'
import { EmptyState } from '../components/ui'
import { isAuthenticationError } from '../lib/api'
import {
    readKeysAndAgents,
    revokeGrant,
    revokeKey,
    type ApiKey,
    type Grant,
    type Reach,
} from '../lib/api-keys'
import { askBefore } from '../lib/ask'
import { formatDate } from '../lib/dates'
import { formatList } from '../lib/list-format'
import { queryCache, queryKeys } from '../lib/query-cache'
import { refusalWord } from '../lib/refusals'
import { useApp } from '../lib/state'
import { useCachedQuery } from '../lib/use-query'

/** The keys of the person for scripts and tools, and the agents they signed in. */
export function ApiKeysScreen({ onClose }: { readonly onClose: () => void }) {
    const { say, theme, locale, client, expireSession } = useApp()
    const [opened, setOpened] = useState<{ readonly key: ApiKey | null } | null>(null)
    const [busy, setBusy] = useState(false)
    const query = useCachedQuery(client === null ? null : queryKeys.apiKeys(), () =>
        readKeysAndAgents(client!)
    )
    const again = () => queryCache.invalidate(queryKeys.apiKeys())

    async function revoke(work: () => Promise<void>) {
        if (busy) return
        setBusy(true)
        try {
            await work()
        } catch (caught) {
            if (isAuthenticationError(caught)) void expireSession()
            else showToast(say(refusalWord(caught)))
        } finally {
            setBusy(false)
            again()
        }
    }

    const reach = (projects: Reach, actions: Reach) =>
        formatList(locale, [
            projects === 'all'
                ? say('api_keys_scope_all')
                : say('api_keys_scope_selected_chip', { count: projects.length }),
            actions === 'all'
                ? say('api_keys_capability_all_chip')
                : say('api_keys_capability_limited_chip', { count: actions.length }),
        ])
    const lastUse = ({ lastUsedAt, lastClient }: Pick<ApiKey, 'lastUsedAt' | 'lastClient'>) =>
        lastUsedAt === null
            ? say('api_keys_never_used')
            : formatList(locale, [
                  say('api_keys_last_used', { date: formatDate(locale, lastUsedAt) }),
                  ...(lastClient === null ? [] : [lastClient]),
              ])

    const keyRow = (key: ApiKey) => (
        <MenuRow
            key={key.id}
            actions
            icon={<SolarIcon name="key" color={theme.muted} size={20} />}
            label={key.name}
            detailLines={5}
            detail={[
                ...(key.origin === 'quick-start' ? [say('api_keys_origin_quick_start')] : []),
                reach(key.projectAccess, key.actionAccess),
                key.expiresAt === null
                    ? say('common_never_expires')
                    : say('common_expires_on', { date: formatDate(locale, key.expiresAt) }),
                lastUse(key),
            ].join('\n')}
            disabled={busy}
            groups={[
                [
                    {
                        id: 'edit',
                        icon: 'pen',
                        label: say('api_keys_edit_actions'),
                        onPress: () => setOpened({ key }),
                    },
                ],
                [
                    {
                        id: 'revoke',
                        icon: 'trash',
                        destructive: true,
                        label: say('api_keys_revoke'),
                        onPress: () =>
                            askBefore(
                                {
                                    title: say('api_keys_revoke_title'),
                                    detail: say('api_keys_revoke_description', { name: key.name }),
                                    yes: say('api_keys_revoke'),
                                    no: say('common_cancel'),
                                },
                                () => void revoke(() => revokeKey(client!, key.id))
                            ),
                    },
                ],
            ]}
        />
    )
    const grantRow = (grant: Grant) => (
        <MenuRow
            key={grant.id}
            actions
            icon={<SolarIcon name="bot" color={theme.muted} size={20} />}
            label={grant.clientName}
            detailLines={3}
            detail={[reach(grant.projectIds, grant.capabilities), lastUse(grant)].join('\n')}
            disabled={busy}
            groups={[
                [
                    {
                        id: 'revoke',
                        icon: 'trash',
                        destructive: true,
                        label: say('api_keys_revoke'),
                        onPress: () =>
                            askBefore(
                                {
                                    title: say('oauth_grants_revoke_title'),
                                    detail: say('oauth_grants_revoke_description', {
                                        client: grant.clientName,
                                    }),
                                    yes: say('api_keys_revoke'),
                                    no: say('common_cancel'),
                                },
                                () => void revoke(() => revokeGrant(client!, grant.id))
                            ),
                    },
                ],
            ]}
        />
    )

    return (
        <>
            <Page
                title={say('api_keys_title')}
                onClose={onClose}
                query={query}
                action={{
                    icon: 'plus',
                    label: say('api_keys_create'),
                    onPress: () => setOpened({ key: null }),
                }}>
                {({ keys, grants }) => (
                    <ScrollView
                        contentContainerStyle={{ padding: 12, paddingBottom: 48, gap: 24 }}
                        refreshControl={
                            <RefreshControl
                                refreshing={query.isRefreshing}
                                onRefresh={() => void query.refresh()}
                                tintColor={theme.action}
                            />
                        }>
                        {keys.length === 0 ? (
                            <EmptyState
                                icon="key"
                                title={say('api_keys_empty')}
                                description={say('api_keys_empty_description')}
                            />
                        ) : (
                            <GroupedSection>{keys.map(keyRow)}</GroupedSection>
                        )}
                        {grants === null ? null : (
                            <Block note={say('oauth_grants_description')}>
                                <GroupedSection title={say('oauth_grants_title')}>
                                    {grants.length === 0 ? (
                                        <SettingsRow label={say('oauth_grants_empty')} />
                                    ) : (
                                        grants.map(grantRow)
                                    )}
                                </GroupedSection>
                            </Block>
                        )}
                    </ScrollView>
                )}
            </Page>
            {opened === null ? null : (
                <ApiKeySheet
                    apiKey={opened.key}
                    onClose={() => setOpened(null)}
                    onChanged={again}
                />
            )}
        </>
    )
}
