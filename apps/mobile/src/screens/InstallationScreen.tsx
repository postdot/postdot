import { errorReportingDsnMaxLength, parseErrorReportingDsn } from '@postdot/browser-errors/dsn'
import type { PostdotClient } from '@postdot/client'
import { useRouter } from 'expo-router'
import { RefreshControl } from 'react-native'

import { SolarIcon } from '../components/Icon'
import { Page } from '../components/PageState'
import { ActionButton } from '../components/primitives/ActionButton'
import { GroupedSection } from '../components/primitives/GroupedSection'
import { MenuRow } from '../components/primitives/MenuRow'
import { PageScroll } from '../components/primitives/PageScroll'
import { SettingsRow } from '../components/primitives/SettingsRow'
import { SwitchRow } from '../components/primitives/SwitchRow'
import { Block } from '../components/project/Block'
import { useChange } from '../components/project/use-project-change'
import { askBefore, askName } from '../lib/ask'
import { formatLocaleNumber } from '../lib/dates'
import {
    budgetText,
    labsWords,
    readInstallation,
    resumeAfterRestore,
    setBrowserAccess,
    setErrorReporting,
    setFeeds,
    setGifPicker,
    setLabsFeature,
    setMediaRules,
    setTelemetry,
    setTrashDays,
    setUpdateCheck,
    typedBudget,
    type ErrorReporting,
    type GifPicker,
    type Installation,
    type MediaRules,
} from '../lib/installation'
import { RETENTION_MAX_DAYS, RETENTION_MIN_DAYS, typedDays } from '../lib/project-settings'
import { queryCache, queryKeys } from '../lib/query-cache'
import { useApp } from '../lib/state'
import { studioKey } from '../lib/studio-messages'
import { useCachedQuery } from '../lib/use-query'

/** The switches of the whole installation, for its administrators. Each is kept when pressed. */
export function InstallationScreen({ onClose }: { readonly onClose: () => void }) {
    const { say, theme, client } = useApp()
    const query = useCachedQuery(client === null ? null : queryKeys.installation(), () =>
        readInstallation(client!)
    )
    const { busy, change } = useChange(() => void query.refresh())
    return (
        <Page title={say('nav_installation')} onClose={onClose} query={query}>
            {data =>
                client === null ? null : (
                    <PageScroll
                        contentContainerStyle={{ padding: 16, gap: 24, paddingBottom: 48 }}
                        refreshControl={
                            <RefreshControl
                                refreshing={query.isRefreshing}
                                onRefresh={() => void query.refresh()}
                                tintColor={theme.action}
                            />
                        }>
                        <Blocks
                            data={data}
                            client={client}
                            busy={busy}
                            run={work => void change(work)}
                        />
                    </PageScroll>
                )
            }
        </Page>
    )
}

interface BlockProps {
    readonly client: PostdotClient
    readonly busy: boolean
    readonly run: (work: () => Promise<void>) => void
}

/** What has a page of its own, in the order somebody setting up a server needs them. */
const pages = [
    ['shield', studioKey('installation_security_title'), '/installation-sign-in'],
    ['user', studioKey('access_instance_title'), '/installation-people'],
    ['plug', studioKey('provider_apps_title'), '/installation-applications'],
    ['inbox', studioKey('installation_email_title'), '/installation-email'],
    ['folder', studioKey('installation_backups_title'), '/installation-backups'],
    ['bug', studioKey('diagnostics_title'), '/diagnostics'],
] as const

function Blocks({ data, client, busy, run }: BlockProps & { readonly data: Installation }) {
    const { say, theme } = useApp()
    const router = useRouter()
    const askDays = useAskDays()
    const { telemetry } = data
    const { recoveryToken } = data
    return (
        <>
            {recoveryToken === null ? null : (
                <Block note={`${say('recovery_notice')} ${say('recovery_description')}`}>
                    <ActionButton
                        label={say('recovery_resume')}
                        disabled={busy}
                        onPress={() =>
                            askBefore(
                                {
                                    title: say('recovery_title'),
                                    detail: say('recovery_confirmation'),
                                    yes: say('recovery_resume'),
                                    no: say('common_cancel'),
                                },
                                () =>
                                    run(async () => {
                                        await resumeAfterRestore(client, recoveryToken)
                                        queryCache.invalidate('project:')
                                    })
                            )
                        }
                    />
                </Block>
            )}
            <GroupedSection>
                {pages.map(([icon, label, path]) => (
                    <SettingsRow
                        key={path}
                        icon={<SolarIcon name={icon} color={theme.muted} size={20} />}
                        label={say(label)}
                        onPress={() => router.push(path)}
                    />
                ))}
            </GroupedSection>

            <GroupedSection title={say('installation_general_title')}>
                <SwitchRow
                    label={say('installation_updates_check_for_updates')}
                    hint={say('installation_updates_check_for_updates_description')}
                    value={data.checkForUpdates}
                    disabled={busy}
                    onChange={on => run(() => setUpdateCheck(client, on))}
                />
                <SwitchRow
                    label={say('usage_telemetry_enable')}
                    hint={
                        telemetry.doNotTrack
                            ? say('usage_telemetry_do_not_track', {
                                  state: telemetry.savedEnabled
                                      ? say('usage_telemetry_state_on')
                                      : say('usage_telemetry_state_off'),
                              })
                            : telemetry.endpointConfigured
                              ? say('usage_telemetry_enable_description')
                              : say('usage_telemetry_endpoint_unset')
                    }
                    value={telemetry.savedEnabled}
                    disabled={busy}
                    onChange={on => run(() => setTelemetry(client, on))}
                />
                <SwitchRow
                    label={say('feeds_installation_enable_label')}
                    hint={say('feeds_installation_enable_description')}
                    value={data.feeds}
                    disabled={busy}
                    onChange={on => run(() => setFeeds(client, on))}
                />
            </GroupedSection>

            <ErrorsBlock errors={data.errorReporting} client={client} busy={busy} run={run} />

            <Block note={say('trash_settings_retention_description')}>
                <GroupedSection title={say('trash_settings_title')}>
                    <DaysRow
                        label={say('trash_settings_retention')}
                        days={data.postRetentionDays}
                        disabled={busy}
                        onPress={() =>
                            askDays(say('trash_settings_retention'), data.postRetentionDays, days =>
                                run(() => setTrashDays(client, days))
                            )
                        }
                    />
                </GroupedSection>
            </Block>

            {data.media === null ? null : (
                <MediaBlock rules={data.media} client={client} busy={busy} run={run} />
            )}
            {data.gif === null ? null : (
                <GifBlock gif={data.gif} client={client} busy={busy} run={run} />
            )}

            <Block note={say('labs_settings_description')}>
                <GroupedSection title={say('labs_settings_title')}>
                    {data.labs.map(({ id, enabled, name, description }) => {
                        const words = labsWords[id]
                        const hint = words === undefined ? description : say(words.hint)
                        return (
                            <SwitchRow
                                key={id}
                                label={words === undefined ? (name ?? id) : say(words.name)}
                                {...(hint === undefined ? {} : { hint })}
                                value={enabled}
                                disabled={busy}
                                onChange={on => run(() => setLabsFeature(client, id, on))}
                            />
                        )
                    })}
                    <MenuRow
                        label={say('labs_browser_access_label')}
                        value={say(accessWords[data.browserAccess])}
                        disabled={busy}
                        groups={[
                            (['editors', 'owners'] as const).map(access => ({
                                id: access,
                                label: say(accessWords[access]),
                                selected: access === data.browserAccess,
                                onPress: () => run(() => setBrowserAccess(client, access)),
                            })),
                        ]}
                    />
                </GroupedSection>
            </Block>
        </>
    )
}

const accessWords = {
    editors: studioKey('labs_browser_access_editors'),
    owners: studioKey('labs_browser_access_owners'),
} as const

/** Asks for a number of days the server would take. */
function useAskDays() {
    const { say } = useApp()
    return (title: string, days: number, then: (days: number) => void) =>
        askName(
            {
                title,
                detail: say('trash_settings_days_unit'),
                value: String(days),
                keyboardType: 'number',
                maxLength: 4,
                yes: say('common_save'),
                no: say('common_cancel'),
                validate: typed =>
                    typedDays(typed) === null
                        ? say('trash_settings_invalid', {
                              min: RETENTION_MIN_DAYS,
                              max: RETENTION_MAX_DAYS,
                          })
                        : null,
            },
            typed => {
                const next = typedDays(typed)
                if (next !== null && next !== days) then(next)
            }
        )
}

function DaysRow({
    label,
    days,
    disabled,
    onPress,
}: {
    readonly label: string
    readonly days: number
    readonly disabled: boolean
    readonly onPress: () => void
}) {
    const { say, locale } = useApp()
    return (
        <SettingsRow
            label={label}
            value={`${formatLocaleNumber(locale, days)} ${say('trash_settings_days_unit')}`}
            disabled={disabled}
            onPress={onPress}
        />
    )
}

function ErrorsBlock({
    errors,
    client,
    busy,
    run,
}: BlockProps & { readonly errors: ErrorReporting }) {
    const { say } = useApp()
    const askTracker = (enabled: boolean) =>
        askName(
            {
                title: say('error_reporting_dsn'),
                detail: say('error_reporting_invalid'),
                value: errors.dsn ?? '',
                allowEmpty: errors.dsn !== null && !enabled,
                keyboardType: 'url',
                maxLength: errorReportingDsnMaxLength,
                yes: say('common_save'),
                no: say('common_cancel'),
                validate: typed =>
                    typed === '' || parseErrorReportingDsn(typed) !== null
                        ? null
                        : say('error_reporting_invalid'),
            },
            typed => run(() => setErrorReporting(client, { enabled, dsn: typed || null }))
        )
    return (
        <Block note={say('error_reporting_reload')}>
            <GroupedSection title={say('error_reporting_title')}>
                <SwitchRow
                    label={say('error_reporting_enable')}
                    hint={say('error_reporting_description')}
                    value={errors.enabled}
                    disabled={busy}
                    onChange={on =>
                        // Nothing can be sent without a tracker: turning it on asks for one.
                        on && errors.dsn === null
                            ? askTracker(true)
                            : run(() => setErrorReporting(client, { ...errors, enabled: on }))
                    }
                />
                <SettingsRow
                    label={say('error_reporting_dsn')}
                    value={trackerName(errors.dsn)}
                    disabled={busy}
                    onPress={() => askTracker(errors.enabled)}
                />
            </GroupedSection>
        </Block>
    )
}

/** The server a tracker is on: the rest of its address says nothing to a person. */
const trackerName = (dsn: string | null) =>
    dsn === null ? '' : (parseErrorReportingDsn(dsn)?.origin.replace(/^https?:\/\//u, '') ?? dsn)

function MediaBlock({ rules, client, busy, run }: BlockProps & { readonly rules: MediaRules }) {
    const { say } = useApp()
    const askDays = useAskDays()
    const save = (next: Partial<MediaRules>) =>
        run(() => setMediaRules(client, { ...rules, ...next }))
    const budget = budgetText(rules.maxSourceBytes)
    return (
        <Block note={say('media_settings_budget_description')}>
            <GroupedSection title={say('media_settings_title')}>
                <SettingsRow
                    label={say('media_settings_budget')}
                    value={
                        budget === ''
                            ? say('image_filter_none')
                            : `${budget} ${say('media_settings_budget_unit')}`
                    }
                    disabled={busy}
                    onPress={() =>
                        askName(
                            {
                                title: say('media_settings_budget'),
                                detail: say('media_settings_budget_unit'),
                                value: budget,
                                allowEmpty: true,
                                keyboardType: 'number',
                                maxLength: 10,
                                yes: say('common_save'),
                                no: say('common_cancel'),
                                validate: typed =>
                                    typedBudget(typed) === undefined
                                        ? say('media_settings_invalid_budget')
                                        : null,
                            },
                            typed => save({ maxSourceBytes: typedBudget(typed) ?? null })
                        )
                    }
                />
                <DaysRow
                    label={say('media_settings_retention')}
                    days={rules.temporaryVideoRetentionDays}
                    disabled={busy}
                    onPress={() =>
                        askDays(
                            say('media_settings_retention'),
                            rules.temporaryVideoRetentionDays,
                            temporaryVideoRetentionDays => save({ temporaryVideoRetentionDays })
                        )
                    }
                />
                <SwitchRow
                    label={say('media_settings_draw_designs_label')}
                    hint={say('media_settings_draw_designs_description')}
                    value={rules.drawDesigns}
                    disabled={busy}
                    onChange={drawDesigns => save({ drawDesigns })}
                />
            </GroupedSection>
        </Block>
    )
}

const providers = { klipy: 'Klipy', giphy: 'GIPHY' } as const

function GifBlock({ gif, client, busy, run }: BlockProps & { readonly gif: GifPicker }) {
    const { say } = useApp()
    /** The key goes to the server and is never read back. */
    const askKey = (enabled: boolean) =>
        askName(
            {
                title: say('gif_settings_api_key'),
                detail: say('gif_settings_api_key_hint'),
                value: '',
                maxLength: 512,
                yes: say('common_save'),
                no: say('common_cancel'),
            },
            apiKey => run(() => setGifPicker(client, { enabled, apiKey }))
        )
    return (
        <Block note={say('gif_settings_terms')}>
            <GroupedSection title={say('gif_settings_title')}>
                <SwitchRow
                    label={say('gif_settings_enable')}
                    hint={say('gif_settings_enable_description')}
                    value={gif.enabled}
                    disabled={busy}
                    onChange={on =>
                        // Nothing can be searched without a key: turning it on asks for one.
                        on && !gif.hasApiKey
                            ? askKey(true)
                            : run(() => setGifPicker(client, { enabled: on }))
                    }
                />
                <MenuRow
                    label={say('assistant_settings_provider')}
                    value={providers[gif.provider]}
                    disabled={busy}
                    groups={[
                        (['klipy', 'giphy'] as const).map(provider => ({
                            id: provider,
                            label: providers[provider],
                            selected: provider === gif.provider,
                            onPress: () => {
                                if (provider === gif.provider) return
                                run(() => setGifPicker(client, { enabled: gif.enabled, provider }))
                            },
                        })),
                    ]}
                />
                <MenuRow
                    actions
                    label={say('gif_settings_api_key')}
                    value={gif.hasApiKey ? say('gif_settings_api_key_stored') : ''}
                    disabled={busy}
                    groups={[
                        [
                            {
                                id: 'change',
                                icon: 'key',
                                label: say('common_edit'),
                                onPress: () => askKey(gif.enabled),
                            },
                        ],
                        gif.hasApiKey
                            ? [
                                  {
                                      id: 'remove',
                                      icon: 'trash',
                                      destructive: true,
                                      label: say('common_remove'),
                                      onPress: () =>
                                          askBefore(
                                              {
                                                  title: say('gif_settings_api_key'),
                                                  detail: say('gif_settings_api_key_stored'),
                                                  yes: say('common_remove'),
                                                  no: say('common_cancel'),
                                              },
                                              () =>
                                                  run(() =>
                                                      setGifPicker(client, {
                                                          enabled: false,
                                                          apiKey: null,
                                                      })
                                                  )
                                          ),
                                  },
                              ]
                            : [],
                    ]}
                />
            </GroupedSection>
        </Block>
    )
}
