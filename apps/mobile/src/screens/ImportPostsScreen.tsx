import {
    buildCsvTemplate,
    csvMediaColumnHasValues,
    MAX_CSV_IMPORT_BYTES,
    type CsvImportRowResult,
} from '@postdot/core/csv-import'
import { useEffect, useRef, useState } from 'react'
import { ScrollView, Text, View } from 'react-native'
import { useSafeAreaInsets } from 'react-native-safe-area-context'

import { Page } from '../components/PageState'
import { ActionButton } from '../components/primitives/ActionButton'
import { GroupedSection } from '../components/primitives/GroupedSection'
import { channelPicture } from '../components/primitives/menu-types'
import { MenuRow } from '../components/primitives/MenuRow'
import { SettingsRow } from '../components/primitives/SettingsRow'
import { SwitchRow } from '../components/primitives/SwitchRow'
import { Block } from '../components/project/Block'
import { showToast } from '../components/Toast'
import { ErrorBanner, LoadingRow, MutedText } from '../components/ui'
import { isAuthenticationError, listChannels, MobileApiError } from '../lib/api'
import {
    canBeRead,
    CSV_FIELDS,
    CSV_PRESETS,
    csvFileFrom,
    DATE_FORMATS,
    detectCsv,
    importCsv,
    previewCsv,
    rowsInOrder,
    withColumn,
    withResult,
    type CsvFile,
} from '../lib/csv-posts'
import { formatDateTime } from '../lib/dates'
import { replyRandomByte, replyRequestId } from '../lib/inbox'
import { formatList } from '../lib/list-format'
import { invalidateProjectQueries, queryKeys } from '../lib/query-cache'
import { pickTextFile, saveTextFile } from '../lib/share'
import { useApp } from '../lib/state'
import { studioKey } from '../lib/studio-messages'
import { contentTextStyle } from '../lib/text-direction'
import { fontFor } from '../lib/theme'
import { useCachedQuery } from '../lib/use-query'

/** What phones call a CSV file, which is often a spreadsheet's or plain text's name. */
const CSV_TYPES = ['text/*', 'application/csv', 'application/vnd.ms-excel']

const statusWords = {
    valid: studioKey('csv_import_status_valid_label'),
    created: studioKey('csv_import_status_created'),
    error: studioKey('csv_import_status_error'),
    in_progress: studioKey('csv_import_status_in_progress_label'),
} as const

type Channels = Awaited<ReturnType<typeof listChannels>>

/** Posts made from a spreadsheet: the file, how it is read, and what it will make. */
export function ImportPostsScreen({ onClose }: { readonly onClose: () => void }) {
    const { say, client, projectId } = useApp()
    const channels = useCachedQuery(
        client === null || projectId === null ? null : queryKeys.channels(projectId),
        signal => listChannels(client!, projectId!, signal)
    )
    return (
        <Page title={say('csv_import_title')} onClose={onClose} query={channels}>
            {data => (
                <Import
                    key={projectId}
                    channels={data.filter(({ state }) => state === 'active')}
                    onClose={onClose}
                />
            )}
        </Page>
    )
}

function Import({
    channels,
    onClose,
}: {
    readonly channels: Channels
    readonly onClose: () => void
}) {
    const { say, t, theme, connection, projectId, projectTimeZone, expireSession } = useApp()
    const insets = useSafeAreaInsets()
    const [file, setFile] = useState<CsvFile | null>(null)
    const [rows, setRows] = useState<readonly CsvImportRowResult[] | null>(null)
    const [busy, setBusy] = useState<'reading' | 'importing' | null>(null)
    const [checking, setChecking] = useState(false)
    const [error, setError] = useState<string | null>(null)

    function fail(caught: unknown) {
        if (isAuthenticationError(caught)) void expireSession()
        // The server names the row or the header at fault.
        else setError(caught instanceof MobileApiError ? caught.message : t('api_request_failed'))
    }
    const failRef = useRef(fail)
    useEffect(() => {
        failRef.current = fail
    })

    // Every change of the reading is tried at once; only the last answer counts.
    useEffect(() => {
        if (file === null || connection === null || projectId === null) return
        if (!canBeRead(file)) {
            setRows(null)
            return
        }
        let live = true
        setChecking(true)
        setError(null)
        previewCsv(connection, projectId, file, projectTimeZone)
            .then(
                next => live && setRows(next),
                (caught: unknown) => {
                    if (!live) return
                    setRows(null)
                    failRef.current(caught)
                }
            )
            .finally(() => live && setChecking(false))
        return () => {
            live = false
            setChecking(false)
        }
    }, [file, connection, projectId, projectTimeZone])

    async function choose() {
        if (connection === null || projectId === null || busy !== null) return
        setBusy('reading')
        setError(null)
        try {
            const picked = await pickTextFile(CSV_TYPES, MAX_CSV_IMPORT_BYTES)
            if (picked === null) return
            if (picked.text === 'too_large') {
                setError(say('csv_import_file_too_large'))
                return
            }
            const found = await detectCsv(connection, projectId, picked.text)
            setRows(null)
            setFile(
                csvFileFrom(
                    {
                        name: picked.name,
                        csv: picked.text,
                        importId: replyRequestId(replyRandomByte),
                    },
                    found,
                    channels
                )
            )
        } catch (caught) {
            fail(caught)
        } finally {
            setBusy(null)
        }
    }

    async function saveTemplate() {
        try {
            const saved = await saveTextFile(
                'postdot-posts-template.csv',
                'text/csv',
                buildCsvTemplate(channels[0]?.name)
            )
            if (saved) showToast(say('editor_saved'))
        } catch {
            showToast(t('pub_action_failed'))
        }
    }

    async function send() {
        if (connection === null || projectId === null || file === null || busy !== null) return
        setBusy('importing')
        setError(null)
        try {
            const result = await importCsv(connection, projectId, file, projectTimeZone)
            invalidateProjectQueries(projectId)
            showToast(
                [
                    say('csv_import_result_created', { count: result.createdCount }),
                    ...(result.failedCount === 0
                        ? []
                        : [say('csv_import_result_failed', { count: result.failedCount })]),
                ].join('. ')
            )
            if (result.failedCount === 0) onClose()
            else setFile(withResult(file, result))
        } catch (caught) {
            fail(caught)
        } finally {
            setBusy(null)
        }
    }

    const ready = (rows ?? []).filter(({ status }) => status === 'valid').length
    return (
        <>
            <ScrollView
                contentContainerStyle={{ padding: 16, gap: 24, paddingBottom: 48 }}
                keyboardShouldPersistTaps="handled">
                <Block note={say('csv_import_description')}>
                    <GroupedSection>
                        <SettingsRow
                            label={
                                file === null
                                    ? say('csv_import_choose_file')
                                    : say('csv_import_change_file')
                            }
                            {...(file === null ? {} : { value: file.name })}
                            disabled={busy !== null}
                            onPress={() => void choose()}
                        />
                        <SettingsRow
                            label={say('csv_import_download_template')}
                            onPress={() => void saveTemplate()}
                        />
                    </GroupedSection>
                </Block>
                {error === null ? null : <ErrorBanner message={error} />}
                {file === null ? (
                    busy === 'reading' ? (
                        <LoadingRow label={say('csv_import_checking')} />
                    ) : null
                ) : (
                    <>
                        <Reading
                            file={file}
                            channels={channels}
                            disabled={busy !== null}
                            onChange={setFile}
                        />
                        <Preview
                            rows={rows === null ? file.settled : rowsInOrder(file.settled, rows)}
                            known={rows !== null}
                            checking={checking}
                            media={csvMediaColumnHasValues(file.csv, file.mapping.mediaUrl)}
                        />
                    </>
                )}
            </ScrollView>
            {file === null ? null : (
                <View
                    style={{
                        paddingHorizontal: 16,
                        paddingTop: 12,
                        paddingBottom: insets.bottom + 12,
                        backgroundColor: theme.background,
                    }}>
                    <ActionButton
                        label={
                            busy === 'importing'
                                ? say('csv_import_importing')
                                : say('csv_import_import_button', { count: ready })
                        }
                        loading={busy === 'importing'}
                        disabled={ready === 0 || checking || busy !== null}
                        onPress={() => void send()}
                    />
                </View>
            )}
        </>
    )
}

/** Which column says what. What was recognized needs no touch. */
function Reading({
    file,
    channels,
    disabled,
    onChange,
}: {
    readonly file: CsvFile
    readonly channels: Channels
    readonly disabled: boolean
    readonly onChange: (next: CsvFile) => void
}) {
    const { say, projectTimeZone } = useApp()
    const ignore = say('csv_import_mapping_field_ignore_label')
    const custom = say('csv_import_mapping_preset_custom_label')
    const noChannel = say('csv_import_mapping_no_channel_match_label')
    const named = (id: string | undefined) => channels.find(channel => channel.id === id)?.name
    const columns = (
        <GroupedSection title={say('csv_import_mapping_description')}>
            <MenuRow
                label={say('csv_import_mapping_preset_label')}
                value={CSV_PRESETS.find(({ id }) => id === file.presetId)?.label ?? custom}
                disabled={disabled}
                groups={[
                    [{ id: null, label: custom }, ...CSV_PRESETS].map(({ id, label }) => ({
                        id: id ?? 'custom',
                        label,
                        selected: id === file.presetId,
                        onPress: () => onChange({ ...file, presetId: id }),
                    })),
                ]}
            />
            {CSV_FIELDS.map(({ key, label }) => (
                <MenuRow
                    key={key}
                    label={say(label)}
                    value={file.mapping[key] ?? ignore}
                    disabled={disabled}
                    groups={[
                        file.headers.map(header => ({
                            id: header,
                            label: header,
                            selected: header === file.mapping[key],
                            onPress: () => onChange(withColumn(file, key, header)),
                        })),
                        [
                            {
                                id: 'ignore',
                                label: ignore,
                                selected: file.mapping[key] === null,
                                onPress: () => onChange(withColumn(file, key, null)),
                            },
                        ],
                    ]}
                />
            ))}
            {file.mapping.scheduledAt === null ? null : (
                <MenuRow
                    label={say('csv_import_mapping_date_format_label')}
                    value={say(
                        file.dateFormat === null
                            ? studioKey('csv_import_mapping_date_format_choose_label')
                            : DATE_FORMATS[file.dateFormat]
                    )}
                    disabled={disabled}
                    groups={[
                        (['iso', 'us', 'eu'] as const).map(format => ({
                            id: format,
                            label: say(DATE_FORMATS[format]),
                            selected: format === file.dateFormat,
                            onPress: () => onChange({ ...file, dateFormat: format }),
                        })),
                    ]}
                />
            )}
        </GroupedSection>
    )
    return (
        <>
            {file.mapping.scheduledAt === null ? (
                columns
            ) : (
                <Block
                    note={
                        file.dateFormat === null
                            ? say('csv_import_mapping_date_ambiguous_hint')
                            : say('csv_import_mapping_timezone_hint', {
                                  timeZone: projectTimeZone,
                              })
                    }>
                    {columns}
                </Block>
            )}
            {file.channelValues.length === 0 ? null : (
                <Block
                    note={
                        file.presetId === 'metricool'
                            ? say('csv_import_mapping_network_flags_help')
                            : say('csv_import_mapping_channel_mapping_help')
                    }>
                    <GroupedSection title={say('csv_import_mapping_channel_mapping_title')}>
                        {file.channelValues.map(value => {
                            const { [value]: chosen, ...others } = file.channelIds
                            return (
                                <MenuRow
                                    key={value}
                                    label={value}
                                    value={named(chosen) ?? noChannel}
                                    disabled={disabled}
                                    groups={[
                                        channels.map(channel => ({
                                            id: channel.id,
                                            label: channel.name,
                                            picture: channelPicture(channel),
                                            selected: channel.id === chosen,
                                            onPress: () =>
                                                onChange({
                                                    ...file,
                                                    channelIds: { ...others, [value]: channel.id },
                                                }),
                                        })),
                                        [
                                            {
                                                id: 'none',
                                                label: noChannel,
                                                selected: chosen === undefined,
                                                onPress: () =>
                                                    onChange({ ...file, channelIds: others }),
                                            },
                                        ],
                                    ]}
                                />
                            )
                        })}
                    </GroupedSection>
                </Block>
            )}
            {channels.length === 0 ? null : (
                <Block note={say('csv_import_default_channels_help')}>
                    <GroupedSection title={say('csv_import_default_channels')}>
                        {channels.map(({ id, name }) => (
                            <SwitchRow
                                key={id}
                                label={name}
                                value={file.defaultChannelIds.includes(id)}
                                disabled={disabled}
                                onChange={on =>
                                    onChange({
                                        ...file,
                                        defaultChannelIds: on
                                            ? [...file.defaultChannelIds, id]
                                            : file.defaultChannelIds.filter(one => one !== id),
                                    })
                                }
                            />
                        ))}
                    </GroupedSection>
                </Block>
            )}
        </>
    )
}

function Preview({
    rows,
    known,
    checking,
    media,
}: {
    readonly rows: readonly CsvImportRowResult[]
    /** False until the file could be read. */
    readonly known: boolean
    readonly checking: boolean
    readonly media: boolean
}) {
    const { say, theme, locale, projectTimeZone } = useApp()
    if (rows.length === 0)
        return checking ? (
            <LoadingRow label={say('csv_import_checking')} />
        ) : known ? (
            <MutedText>{say('csv_import_no_rows_empty')}</MutedText>
        ) : null
    return (
        <View style={{ gap: 8, opacity: checking ? 0.6 : 1 }}>
            {media ? <MutedText>{say('csv_import_preview_media_warning')}</MutedText> : null}
            <GroupedSection title={say('csv_import_column_status')}>
                {rows.map(row => {
                    const failed = row.status === 'error'
                    return (
                        <View
                            key={row.rowNumber}
                            accessible
                            style={{ paddingHorizontal: 16, paddingVertical: 10, gap: 3 }}>
                            <Text
                                numberOfLines={2}
                                style={{
                                    color: theme.ink,
                                    fontFamily: fontFor(500, locale),
                                    fontSize: 15,
                                    ...contentTextStyle(row.textPreview),
                                }}>
                                {row.textPreview}
                            </Text>
                            <Text
                                style={{
                                    color: failed ? theme.danger : theme.muted,
                                    fontFamily: fontFor(400, locale),
                                    fontSize: 13,
                                    lineHeight: 18,
                                }}>
                                {formatList(locale, [
                                    `${say('csv_import_column_row_label')} ${row.rowNumber}`,
                                    say(statusWords[row.status]),
                                    ...(failed
                                        ? []
                                        : [
                                              row.scheduledAt === null
                                                  ? say('csv_import_draft')
                                                  : formatDateTime(
                                                        locale,
                                                        row.scheduledAt,
                                                        projectTimeZone
                                                    ),
                                              ...row.resolvedChannels.map(({ name }) => name),
                                          ]),
                                ])}
                            </Text>
                            {row.error === undefined ? null : <MutedText>{row.error}</MutedText>}
                        </View>
                    )
                })}
            </GroupedSection>
        </View>
    )
}
