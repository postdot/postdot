import type { PostdotClient } from '@postdot/client'
import { useEffect, useState } from 'react'
import { Linking, RefreshControl, View } from 'react-native'

import {
    BucketSheet,
    DownloadSheet,
    RestoreSheet,
    UploadSheet,
} from '../components/backups/BackupSheets'
import { Progress } from '../components/backups/Progress'
import { Restoring } from '../components/backups/Restoring'
import { FactRow } from '../components/FactRow'
import { Page } from '../components/PageState'
import { ActionButton } from '../components/primitives/ActionButton'
import { BottomSheet } from '../components/primitives/BottomSheet'
import { Disclosure } from '../components/primitives/Disclosure'
import { GroupedSection } from '../components/primitives/GroupedSection'
import type { MenuProps } from '../components/primitives/menu-types'
import { MenuRow } from '../components/primitives/MenuRow'
import { PageScroll } from '../components/primitives/PageScroll'
import { SettingsRow } from '../components/primitives/SettingsRow'
import { SwitchRow } from '../components/primitives/SwitchRow'
import { Block } from '../components/project/Block'
import { useChange } from '../components/project/use-project-change'
import { showToast } from '../components/Toast'
import { EmptyState, ErrorBanner, LoadingRow, MutedText } from '../components/ui'
import { isAuthenticationError } from '../lib/api'
import { askBefore } from '../lib/ask'
import {
    backupFacts,
    backupRefusal,
    bucketProblem,
    deleteBackup,
    eventWord,
    failureText,
    forgetCheck,
    readBackupHistory,
    readBackups,
    removeBucket,
    saveSchedule,
    startBackup,
    stepWord,
    type Backup,
    type Backups,
    type BackupSchedule,
} from '../lib/backups'
import { deviceTimeZone } from '../lib/date-time'
import { formatDateTime, formatHour, formatLocaleNumber } from '../lib/dates'
import { queryCache, queryKeys } from '../lib/query-cache'
import { useApp } from '../lib/state'
import { useCachedQuery } from '../lib/use-query'

const GUIDE = 'https://postdot.app/docs/operations'
const HOURS = Array.from({ length: 24 }, (_, hour) => hour)
const KEPT = [7, 14, 30] as const
const POLL_MS = 1_000
/** A restore that ended this long ago is history, not news. */
const NEWS_MS = 7 * 24 * 60 * 60 * 1_000

type Opened =
    | { readonly kind: 'download'; readonly backup: Backup }
    | { readonly kind: 'restore'; readonly name: string }
    | { readonly kind: 'upload' | 'bucket' | 'hour' }
    | null

/** The backups of the installation: made, brought elsewhere, and put back. */
export function BackupsScreen({ onClose }: { readonly onClose: () => void }) {
    const { say, client } = useApp()
    const [restoring, setRestoring] = useState<{
        readonly startedAt: number
        readonly restart: Backups['restart']
    } | null>(null)
    if (client === null) return null
    if (restoring !== null)
        return (
            <Page
                title={say('installation_backups_title')}
                onClose={onClose}
                query={{ data: restoring, error: null, refresh: () => Promise.resolve(true) }}>
                {({ startedAt, restart }) => (
                    <Restoring
                        startedAt={startedAt}
                        restart={restart}
                        onFailed={() => {
                            queryCache.invalidate(queryKeys.backups())
                            setRestoring(null)
                        }}
                    />
                )}
            </Page>
        )
    return <BackupList client={client} onClose={onClose} onRestoring={setRestoring} />
}

function BackupList({
    client,
    onClose,
    onRestoring,
}: {
    readonly client: PostdotClient
    readonly onClose: () => void
    readonly onRestoring: (restore: {
        readonly startedAt: number
        readonly restart: Backups['restart']
    }) => void
}) {
    const { say, theme, locale } = useApp()
    const [opened, setOpened] = useState<Opened>(null)
    const query = useCachedQuery(queryKeys.backups(), () => readBackups(client))
    const again = () => {
        queryCache.invalidate(queryKeys.backups())
        queryCache.invalidate(queryKeys.backupHistory())
    }
    const { busy, change } = useChange(again)
    /** Refused, it says why in the words of backups. */
    const run = (work: () => Promise<void>, done?: string) =>
        void change(async () => {
            try {
                await work()
            } catch (caught) {
                if (isAuthenticationError(caught)) throw caught
                return showToast(backupRefusal(caught, say, locale))
            }
            if (done !== undefined) showToast(done)
        })
    const state = query.data
    const active = state?.activity != null
    // Read again while something runs.
    useEffect(() => {
        if (!active) return
        const timer = setInterval(() => queryCache.invalidate(queryKeys.backups()), POLL_MS)
        return () => {
            clearInterval(timer)
            queryCache.invalidate(queryKeys.backupHistory())
        }
    }, [active])
    const close = () => setOpened(null)
    const no = say('common_cancel')

    const menu = (backup: Backup): MenuProps['groups'] => {
        const date = formatDateTime(locale, backup.createdAt)
        return [
            [
                ...(backup.contents === null
                    ? []
                    : [
                          {
                              id: 'restore',
                              icon: 'restart' as const,
                              label: say('backups_restore_action'),
                              disabled: active,
                              onPress: () => setOpened({ kind: 'restore', name: backup.name }),
                          },
                      ]),
                {
                    id: 'download',
                    icon: 'download',
                    label: say('backups_download_action'),
                    onPress: () => setOpened({ kind: 'download', backup }),
                },
            ],
            [
                {
                    id: 'delete',
                    icon: 'trash',
                    destructive: true,
                    disabled: active,
                    label: say('common_delete'),
                    onPress: () =>
                        askBefore(
                            {
                                title: say('backups_delete_title'),
                                detail:
                                    backup.inBucket && backup.onServer
                                        ? say('backups_delete_everywhere_description', { date })
                                        : say('backups_delete_description', { date }),
                                yes: say('common_delete'),
                                no,
                            },
                            () =>
                                run(() => deleteBackup(client, backup.name), say('backups_deleted'))
                        ),
                },
            ],
        ]
    }

    return (
        <>
            <Page title={say('installation_backups_title')} onClose={onClose} query={query}>
                {data =>
                    data.available ? (
                        <PageScroll
                            contentContainerStyle={{ padding: 16, gap: 24, paddingBottom: 48 }}
                            refreshControl={
                                <RefreshControl
                                    refreshing={query.isRefreshing}
                                    onRefresh={() => void query.refresh()}
                                    tintColor={theme.action}
                                />
                            }>
                            <News state={data} />
                            {data.activity === null || opened?.kind === 'restore' ? (
                                <ActionButton
                                    label={say('backups_create')}
                                    disabled={busy || active}
                                    onPress={() => run(() => startBackup(client))}
                                />
                            ) : (
                                <Progress
                                    label={say(stepWord(data.activity.step))}
                                    doneBytes={data.activity.doneBytes}
                                    totalBytes={data.activity.totalBytes}
                                />
                            )}
                            <View style={{ gap: 8 }}>
                                <GroupedSection title={say('backups_list_title')}>
                                    {data.backups.length === 0 ? (
                                        <FactRow title={say('backups_list_empty')} />
                                    ) : (
                                        data.backups.map(backup => (
                                            <MenuRow
                                                key={backup.name}
                                                actions
                                                label={formatDateTime(locale, backup.createdAt)}
                                                detail={backupFacts(backup, say, locale).join('\n')}
                                                detailLines={3}
                                                disabled={busy}
                                                groups={menu(backup)}
                                            />
                                        ))
                                    )}
                                    <SettingsRow
                                        label={say('backups_upload_open')}
                                        disabled={busy || active}
                                        onPress={() => setOpened({ kind: 'upload' })}
                                    />
                                </GroupedSection>
                                <View style={{ gap: 6, paddingHorizontal: 4 }}>
                                    {data.mediaInBucket ? (
                                        <MutedText>{say('backups_media_apart_note')}</MutedText>
                                    ) : null}
                                    {data.bucket === null ? (
                                        <MutedText>{say('backups_same_disk_note')}</MutedText>
                                    ) : null}
                                    <MutedText>{say('backups_key_note')}</MutedText>
                                </View>
                                <ActionButton
                                    variant="ghost"
                                    label={say('backups_key_link')}
                                    onPress={openGuide}
                                />
                            </View>
                            {data.settings === null ? null : (
                                <Schedule
                                    saved={data.settings}
                                    nextAt={data.nextAutomaticAt}
                                    busy={busy}
                                    onHour={() => setOpened({ kind: 'hour' })}
                                    onChange={keep}
                                />
                            )}
                            <Bucket
                                bucket={data.bucket}
                                busy={busy}
                                onEdit={() => setOpened({ kind: 'bucket' })}
                                onRemove={() =>
                                    askBefore(
                                        {
                                            title: say('backups_bucket_remove'),
                                            detail: say('backups_bucket_remove_description'),
                                            yes: say('backups_bucket_remove'),
                                            no,
                                        },
                                        () => run(() => removeBucket(client))
                                    )
                                }
                            />
                            <Disclosure label={say('backups_history_title')}>
                                <History client={client} />
                            </Disclosure>
                        </PageScroll>
                    ) : (
                        <View style={{ padding: 16, gap: 16 }}>
                            <EmptyState
                                icon="folder"
                                title={say('backups_postgres_title')}
                                description={say('backups_postgres_description')}
                            />
                            <ActionButton
                                variant="secondary"
                                label={say('common_setup_guide')}
                                onPress={openGuide}
                            />
                        </View>
                    )
                }
            </Page>
            {state === undefined ? null : opened?.kind === 'download' ? (
                <DownloadSheet
                    backup={opened.backup}
                    confirmation={state.confirmation}
                    onClose={close}
                    onDone={again}
                />
            ) : opened?.kind === 'upload' ? (
                <UploadSheet
                    onClose={close}
                    onUploaded={name => {
                        again()
                        setOpened({ kind: 'restore', name })
                    }}
                />
            ) : opened?.kind === 'bucket' ? (
                <BucketSheet
                    bucket={state.bucket}
                    confirmation={state.confirmation}
                    onClose={close}
                    onDone={again}
                />
            ) : opened?.kind === 'restore' ? (
                <RestoreSheet
                    key={opened.name}
                    name={opened.name}
                    state={state}
                    onAsked={query.refresh}
                    onClose={() => {
                        close()
                        void forgetCheck(client)
                            .catch(() => undefined)
                            .then(again)
                    }}
                    onStarted={startedAt => onRestoring({ startedAt, restart: state.restart })}
                />
            ) : null}
            <BottomSheet
                visible={opened?.kind === 'hour' && state?.settings != null}
                onClose={close}
                title={say('backups_schedule_hour')}>
                {HOURS.map(hour => (
                    <SettingsRow
                        key={hour}
                        label={formatHour(locale, hour)}
                        selected={hour === state?.settings?.hour}
                        showChevron={false}
                        onPress={() => {
                            close()
                            if (state?.settings != null) keep({ ...state.settings, hour })
                        }}
                    />
                ))}
            </BottomSheet>
        </>
    )

    function keep(schedule: BackupSchedule) {
        run(
            // The hour is read on the clock of the person who sets it.
            () => saveSchedule(client, { ...schedule, timeZone: deviceTimeZone() }),
            say('backups_schedule_saved')
        )
    }
    function openGuide() {
        void Linking.openURL(GUIDE).catch(() => showToast(say('api_action_unfinished')))
    }
}

/** The one thing a person must know when they open the page, when there is one. */
function News({ state }: { readonly state: Backups }) {
    const { say, theme, locale } = useApp()
    const [openedAt] = useState(Date.now)
    const failure = failureText(state, say, locale)
    const { lastRestore } = state
    return (
        <>
            {failure === null ? null : (
                <ErrorBanner message={`${say('backups_failure_title')}. ${failure}`} />
            )}
            {lastRestore === null || openedAt - lastRestore.at >= NEWS_MS ? null : (
                <MutedText style={{ color: theme.ink }}>
                    {lastRestore.succeeded
                        ? [
                              say('backups_last_restore_done', {
                                  date: formatDateTime(
                                      locale,
                                      lastRestore.backupCreatedAt ?? lastRestore.at
                                  ),
                                  at: formatDateTime(locale, lastRestore.at),
                              }),
                              lastRestore.accounts === 'lost'
                                  ? say('backups_last_restore_accounts_label')
                                  : '',
                          ]
                              .filter(Boolean)
                              .join(' ')
                        : say('backups_last_restore_failed', {
                              at: formatDateTime(locale, lastRestore.at),
                          })}
                </MutedText>
            )}
        </>
    )
}

function Schedule({
    saved,
    nextAt,
    busy,
    onHour,
    onChange,
}: {
    readonly saved: BackupSchedule
    readonly nextAt: number | null
    readonly busy: boolean
    readonly onHour: () => void
    readonly onChange: (schedule: BackupSchedule) => void
}) {
    const { say, locale } = useApp()
    const section = (
        <GroupedSection title={say('backups_schedule_title')}>
            <SwitchRow
                label={say('backups_schedule_switch')}
                {...(nextAt === null || !saved.automatic
                    ? {}
                    : {
                          hint: say('backups_schedule_next', {
                              date: formatDateTime(locale, nextAt),
                          }),
                      })}
                value={saved.automatic}
                disabled={busy}
                onChange={automatic => onChange({ ...saved, automatic })}
            />
            {saved.automatic ? (
                <SettingsRow
                    label={say('backups_schedule_hour')}
                    value={formatHour(locale, saved.hour)}
                    disabled={busy}
                    onPress={onHour}
                />
            ) : null}
            {saved.automatic ? (
                <MenuRow
                    label={say('backups_schedule_keep')}
                    value={formatLocaleNumber(locale, saved.keepCount)}
                    disabled={busy}
                    groups={[
                        KEPT.map(keepCount => ({
                            id: String(keepCount),
                            label: formatLocaleNumber(locale, keepCount),
                            selected: keepCount === saved.keepCount,
                            onPress: () => {
                                if (keepCount !== saved.keepCount) onChange({ ...saved, keepCount })
                            },
                        })),
                    ]}
                />
            ) : null}
        </GroupedSection>
    )
    return saved.automatic ? (
        <Block note={say('backups_schedule_keep_description')}>{section}</Block>
    ) : (
        section
    )
}

function Bucket({
    bucket,
    busy,
    onEdit,
    onRemove,
}: {
    readonly bucket: Backups['bucket']
    readonly busy: boolean
    readonly onEdit: () => void
    readonly onRemove: () => void
}) {
    const { say } = useApp()
    if (bucket === null)
        return (
            <Block note={say('backups_bucket_off_description')}>
                <GroupedSection title={say('backups_bucket_title')}>
                    <SettingsRow
                        label={say('backups_bucket_off')}
                        disabled={busy}
                        onPress={onEdit}
                    />
                </GroupedSection>
            </Block>
        )
    return (
        <View style={{ gap: 8 }}>
            <GroupedSection title={say('backups_bucket_title')}>
                <MenuRow
                    actions
                    label={[bucket.bucket, bucket.prefix].filter(Boolean).join('/')}
                    detail={say('backups_bucket_on_description')}
                    disabled={busy}
                    groups={[
                        [
                            {
                                id: 'edit',
                                icon: 'pen',
                                label: say('backups_bucket_edit'),
                                onPress: onEdit,
                            },
                        ],
                        [
                            {
                                id: 'remove',
                                icon: 'close',
                                destructive: true,
                                label: say('backups_bucket_remove'),
                                onPress: onRemove,
                            },
                        ],
                    ]}
                />
            </GroupedSection>
            {bucket.failure === null ? null : (
                <ErrorBanner message={say(bucketProblem(bucket.failure))} />
            )}
        </View>
    )
}

/** Read when it is opened. */
function History({ client }: { readonly client: PostdotClient }) {
    const { say, t, locale } = useApp()
    const query = useCachedQuery(queryKeys.backupHistory(), () => readBackupHistory(client))
    if (query.data === undefined)
        return query.error === null ? (
            <LoadingRow label={t('common_loading')} />
        ) : (
            <ErrorBanner message={t('api_request_failed')} onRetry={() => void query.refresh()} />
        )
    return (
        <GroupedSection>
            {query.data.length === 0 ? (
                <FactRow title={say('backups_list_empty')} />
            ) : (
                query.data.map(({ id, action, by, occurredAt }) => (
                    <FactRow
                        key={id}
                        title={eventWord(action, say)}
                        word={by ?? say('backups_origin_automatic')}
                        lines={[formatDateTime(locale, occurredAt)]}
                    />
                ))
            )}
        </GroupedSection>
    )
}
