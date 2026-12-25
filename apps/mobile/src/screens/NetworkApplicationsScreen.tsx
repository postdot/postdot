import type { PostdotClient } from '@postdot/client'
import { useRouter } from 'expo-router'
import { useState } from 'react'
import { Linking, Pressable, RefreshControl, ScrollView, Text, View } from 'react-native'

import { providerLabel } from '../components/brand/provider-brand-marks'
import { ProviderLogo } from '../components/brand/ProviderLogo'
import { SolarIcon } from '../components/Icon'
import { Page } from '../components/PageState'
import { ActionButton } from '../components/primitives/ActionButton'
import { GroupedSection } from '../components/primitives/GroupedSection'
import type { MenuItem, MenuProps } from '../components/primitives/menu-types'
import { MenuRow } from '../components/primitives/MenuRow'
import { useChange } from '../components/project/use-project-change'
import { SecretBox } from '../components/SecretBox'
import { showToast } from '../components/Toast'
import { EmptyState, MutedText } from '../components/ui'
import { isPlatform, platformIds } from '../lib/application-platforms'
import { askBefore } from '../lib/ask'
import {
    changeApplication,
    disableLoss,
    publicUrlProblem,
    readApplications,
    readUsage,
    reviewWords,
    stateWords,
    testLines,
    testSetup,
    type NetworkApplication,
    type SetupRow,
} from '../lib/network-applications'
import { queryCache, queryKeys } from '../lib/query-cache'
import { useApp } from '../lib/state'
import { fontFor } from '../lib/theme'
import { useCachedQuery } from '../lib/use-query'

const DOCS = 'https://postdot.app/docs'

/** The applications channels are connected through, and what each network still needs. */
export function NetworkApplicationsScreen({ onClose }: { readonly onClose: () => void }) {
    const { say, theme, locale, client } = useApp()
    const router = useRouter()
    const query = useCachedQuery(
        client === null ? null : queryKeys.installationApplications(),
        () => readApplications(client!)
    )
    const { busy, change } = useChange(() =>
        queryCache.invalidate(queryKeys.installationApplications())
    )
    if (client === null) return null
    const edit = (applicationId: string) =>
        router.push({ pathname: '/installation-application', params: { applicationId } })
    const add = (platform: string) =>
        router.push({ pathname: '/installation-application', params: { platform } })
    const set = (application: NetworkApplication, input: Parameters<typeof changeApplication>[2]) =>
        void change(async () => {
            await changeApplication(client, application.id, input)
            showToast(say('provider_apps_updated'))
        })
    /** What would stop is read first, so that the question can say it. */
    const askToDisable = (application: NetworkApplication) =>
        void change(async () => {
            const usage = await readUsage(client, application.id)
            askBefore(
                {
                    title: say('provider_apps_disable_confirm_title', { name: application.name }),
                    detail: disableLoss(usage, say, locale),
                    yes: say('provider_apps_disable'),
                    no: say('common_cancel'),
                },
                () => set(application, { state: 'disabled', isDefault: false })
            )
        })
    const menu = (application: NetworkApplication): MenuProps['groups'] => {
        const active = application.state === 'active'
        return [
            [
                {
                    id: 'edit',
                    icon: 'pen',
                    label: say('provider_apps_edit_action'),
                    onPress: () => edit(application.id),
                },
                ...(active && !application.isDefault
                    ? [
                          {
                              id: 'default',
                              icon: 'check' as const,
                              label: say('provider_apps_make_default'),
                              onPress: () => set(application, { isDefault: true, state: 'active' }),
                          },
                      ]
                    : []),
            ],
            [
                active
                    ? {
                          id: 'disable',
                          icon: 'lock',
                          destructive: true,
                          label: say('provider_apps_disable'),
                          onPress: () => askToDisable(application),
                      }
                    : {
                          id: 'enable',
                          icon: 'restart',
                          label: say('provider_apps_enable'),
                          onPress: () =>
                              set(application, {
                                  state: 'active',
                                  isDefault: application.isDefault,
                              }),
                      },
            ],
        ]
    }
    const additions: MenuItem[] = platformIds.map(id => ({
        id,
        label: providerLabel(id) ?? id,
        onPress: () => add(id),
    }))

    return (
        <Page
            title={say('provider_apps_title')}
            onClose={onClose}
            query={query}
            action={{ icon: 'plus', label: say('provider_apps_new'), groups: [additions] }}>
            {({ applications, publicUrl, providers }) => {
                const problem = publicUrlProblem(publicUrl, say)
                return (
                    <ScrollView
                        contentContainerStyle={{ padding: 16, gap: 24, paddingBottom: 48 }}
                        refreshControl={
                            <RefreshControl
                                refreshing={query.isRefreshing}
                                onRefresh={() => void query.refresh()}
                                tintColor={theme.action}
                            />
                        }>
                        {problem === null ? null : (
                            <View style={{ gap: 12 }}>
                                <MutedText style={{ color: theme.ink }}>{problem}</MutedText>
                                <ActionButton
                                    variant="secondary"
                                    label={say('provider_setup_public_url_link')}
                                    onPress={() => open(`${DOCS}/provider-configuration`)}
                                />
                            </View>
                        )}
                        {applications.length === 0 ? (
                            <EmptyState
                                icon="plug"
                                title={say('provider_apps_empty')}
                                description={say('provider_apps_empty_description')}
                            />
                        ) : (
                            <GroupedSection>
                                {applications.map(application => (
                                    <MenuRow
                                        key={application.id}
                                        actions
                                        icon={
                                            <ProviderLogo
                                                profileId={application.providerId}
                                                size={22}
                                            />
                                        }
                                        label={application.name}
                                        detail={[
                                            application.state === 'active'
                                                ? say('provider_apps_active')
                                                : say('provider_apps_disabled'),
                                            application.isDefault
                                                ? `(${say('provider_apps_default')})`
                                                : '',
                                        ]
                                            .filter(Boolean)
                                            .join(' ')}
                                        disabled={busy}
                                        groups={menu(application)}
                                    />
                                ))}
                            </GroupedSection>
                        )}
                        <GroupedSection title={say('provider_setup_title')}>
                            {providers.map(row => (
                                <SetupRowItem
                                    key={row.providerId}
                                    row={row}
                                    client={client}
                                    onConfigure={() =>
                                        row.application === null
                                            ? add(row.providerId)
                                            : edit(row.application.id)
                                    }
                                />
                            ))}
                        </GroupedSection>
                        {problem === null && publicUrl.value !== null ? (
                            <MutedText>
                                {say('provider_setup_public_url_ok', { origin: publicUrl.value })}
                            </MutedText>
                        ) : null}
                    </ScrollView>
                )
            }}
        </Page>
    )

    function open(url: string) {
        void Linking.openURL(url).catch(() => showToast(say('api_action_unfinished')))
    }
}

/** One network, and under it the steps to set it up. */
function SetupRowItem({
    row,
    client,
    onConfigure,
}: {
    readonly row: SetupRow
    readonly client: PostdotClient
    readonly onConfigure: () => void
}) {
    const { say, theme, locale } = useApp()
    const [open, setOpen] = useState(false)
    const name = providerLabel(row.providerId) ?? row.providerId
    const waiting = row.state === 'needs_callback' || row.state === 'needs_review'
    return (
        <View>
            <Pressable
                accessibilityRole="button"
                accessibilityLabel={`${name}: ${say(stateWords[row.state])}`}
                accessibilityState={{ expanded: open }}
                onPress={() => setOpen(now => !now)}
                style={({ pressed }) => ({
                    flexDirection: 'row',
                    alignItems: 'center',
                    gap: 12,
                    minHeight: 56,
                    paddingHorizontal: 16,
                    paddingVertical: 10,
                    backgroundColor: pressed ? theme.recessed : 'transparent',
                })}>
                <ProviderLogo profileId={row.providerId} size={22} />
                <Text
                    style={{
                        flex: 1,
                        color: theme.ink,
                        fontFamily: fontFor(500, locale),
                        fontSize: 15,
                    }}>
                    {name}
                </Text>
                <Text
                    style={{
                        color: waiting ? theme.attention : theme.muted,
                        fontFamily: fontFor(400, locale),
                        fontSize: 13,
                    }}>
                    {say(stateWords[row.state])}
                </Text>
                <View style={open ? { transform: [{ rotate: '180deg' }] } : undefined}>
                    <SolarIcon name="chevronDown" color={theme.muted} size={16} />
                </View>
            </Pressable>
            {open ? <SetupSteps row={row} client={client} onConfigure={onConfigure} /> : null}
        </View>
    )
}

function SetupSteps({
    row,
    client,
    onConfigure,
}: {
    readonly row: SetupRow
    readonly client: PostdotClient
    readonly onConfigure: () => void
}) {
    const { say } = useApp()
    const [testing, setTesting] = useState(false)
    const [found, setFound] = useState<readonly string[]>([])
    async function test() {
        setTesting(true)
        setFound([])
        try {
            setFound(testLines(await testSetup(client, row.providerId), say))
        } catch {
            setFound([say('provider_setup_test_failed_notice')])
        } finally {
            setTesting(false)
        }
    }
    const deployed = row.application === null && row.state !== 'not_set_up'
    return (
        <View style={{ gap: 20, paddingHorizontal: 16, paddingTop: 4, paddingBottom: 20 }}>
            <SetupCallback row={row} />
            <Step title={say('provider_setup_step_review_heading')}>
                <MutedText>{say(reviewWords[row.review])}</MutedText>
            </Step>
            <Step title={say('provider_setup_step_credentials_heading')}>
                <MutedText>
                    {row.credential === 'token'
                        ? say('provider_setup_credentials_token_note')
                        : deployed
                          ? say('provider_setup_credentials_deployment_note')
                          : say('provider_setup_credentials_application_note')}
                </MutedText>
                {row.credential === 'application' && isPlatform(row.providerId) ? (
                    <ActionButton
                        variant="secondary"
                        label={
                            row.application === null
                                ? say('provider_setup_credentials_add')
                                : say('provider_setup_credentials_edit')
                        }
                        onPress={onConfigure}
                    />
                ) : null}
            </Step>
            <Step title={say('provider_setup_step_test_heading')}>
                {found.map(line => (
                    <MutedText key={line}>{line}</MutedText>
                ))}
                <ActionButton
                    variant="secondary"
                    label={
                        testing
                            ? say('provider_setup_test_running_label')
                            : say('provider_setup_test_button')
                    }
                    loading={testing}
                    onPress={() => void test()}
                />
            </Step>
            <ActionButton
                variant="ghost"
                label={say('common_setup_guide')}
                onPress={() =>
                    void Linking.openURL(`${DOCS}/providers/${row.guide}`).catch(() =>
                        showToast(say('api_action_unfinished'))
                    )
                }
            />
        </View>
    )
}

/** What the application of the network has to be given: the address to come back to, and scopes. */
export function SetupCallback({ row }: { readonly row: SetupRow }) {
    const { say } = useApp()
    return (
        <>
            <Step title={say('provider_setup_step_callback_heading')}>
                {row.callbackUrl === null ? (
                    <MutedText>{say('provider_setup_callback_none_note')}</MutedText>
                ) : (
                    <>
                        <MutedText>{say('provider_setup_callback_note')}</MutedText>
                        <SecretBox text={row.callbackUrl} />
                    </>
                )}
            </Step>
            {row.scopes.length === 0 ? null : (
                <Step title={say('provider_setup_step_scopes_heading')}>
                    <SecretBox text={row.scopes.join('\n')} />
                </Step>
            )}
        </>
    )
}

function Step({ title, children }: { readonly title: string; readonly children: React.ReactNode }) {
    const { theme, locale } = useApp()
    return (
        <View style={{ gap: 8 }}>
            <Text
                accessibilityRole="header"
                style={{ color: theme.ink, fontFamily: fontFor(600, locale), fontSize: 14 }}>
                {title}
            </Text>
            {children}
        </View>
    )
}
