import { useEffect, useRef, useState } from 'react'
import { View } from 'react-native'

import { MobileApiError } from '../../lib/api'
import { downloadBackup, pickBackup, uploadBackup, type PickedBackup } from '../../lib/backup-files'
import {
    backupRefusal,
    checkBackup,
    problemText,
    restoreBackup,
    restoreFacts,
    saveBucket,
    stepWord,
    type Backup,
    type BackupCheck,
    type Backups,
} from '../../lib/backups'
import { formatDateTime, formatLocaleNumber } from '../../lib/dates'
import { useApp } from '../../lib/state'
import { PasswordField } from '../account/PasswordField'
import { FactRow } from '../FactRow'
import { useSending } from '../FormBody'
import { ActionButton } from '../primitives/ActionButton'
import { BottomSheet } from '../primitives/BottomSheet'
import { GroupedSection } from '../primitives/GroupedSection'
import { SubPage } from '../primitives/SubPage'
import { TextField } from '../primitives/TextField'
import { showToast } from '../Toast'
import { ErrorBanner, MutedText } from '../ui'
import { Progress } from './Progress'

function useBackupSending() {
    const { say, locale } = useApp()
    return useSending(caught => backupRefusal(caught, say, locale))
}

/** The password of the person holding the phone. Nothing to type for those who have none. */
function Password({
    confirmation,
    value,
    onChange,
    busy,
}: {
    readonly confirmation: Backups['confirmation']
    readonly value: string
    readonly onChange: (value: string) => void
    readonly busy: boolean
}) {
    const { say } = useApp()
    return confirmation === 'password' ? (
        <PasswordField
            label={say('backups_password_label')}
            value={value}
            onChangeText={onChange}
            editable={!busy}
        />
    ) : null
}

export function DownloadSheet({
    backup,
    confirmation,
    onClose,
    onDone,
}: {
    readonly backup: Backup
    readonly confirmation: Backups['confirmation']
    readonly onClose: () => void
    readonly onDone: () => void
}) {
    const { say, client, connection } = useApp()
    const [password, setPassword] = useState('')
    const { busy, error, send } = useBackupSending()
    return (
        <BottomSheet
            visible
            onClose={onClose}
            canDismiss={() => !busy}
            title={say('backups_download_title')}>
            <View style={{ gap: 14 }}>
                <MutedText>{say('backups_download_description')}</MutedText>
                <Password
                    confirmation={confirmation}
                    value={password}
                    onChange={setPassword}
                    busy={busy}
                />
                {error === null ? null : <ErrorBanner message={error} />}
                <ActionButton
                    icon="download"
                    label={say('backups_download_action')}
                    loading={busy}
                    disabled={busy || (confirmation === 'password' && password === '')}
                    onPress={() =>
                        void send(async () => {
                            await downloadBackup(
                                { client: client!, ...connection! },
                                backup.name,
                                password
                            )
                            onDone()
                            onClose()
                        })
                    }
                />
            </View>
        </BottomSheet>
    )
}

/** Brings a file of the phone, then hands it to the check like any other backup. */
export function UploadSheet({
    onClose,
    onUploaded,
}: {
    readonly onClose: () => void
    readonly onUploaded: (name: string) => void
}) {
    const { say, locale, client, connection } = useApp()
    const [picked, setPicked] = useState<PickedBackup | null>(null)
    const [sentBytes, setSentBytes] = useState(0)
    const stop = useRef<AbortController | null>(null)
    const { error, setError, send } = useSending(caught =>
        caught instanceof MobileApiError && caught.status >= 400 && caught.status < 500
            ? backupRefusal(caught, say, locale)
            : say('backups_upload_failed')
    )
    // Leaving the page stops what is being sent.
    useEffect(() => () => stop.current?.abort(), [])
    async function choose() {
        const chosen = await pickBackup().catch(() => null)
        if (chosen === null) return
        const controller = new AbortController()
        stop.current = controller
        setPicked(chosen)
        setSentBytes(0)
        await send(async () => {
            const name = await uploadBackup(
                { client: client!, ...connection! },
                chosen,
                setSentBytes,
                controller.signal
            )
            if (!controller.signal.aborted) onUploaded(name)
        })
        setPicked(null)
        if (controller.signal.aborted) setError(null)
    }
    return (
        <BottomSheet visible onClose={onClose} title={say('backups_upload_open')}>
            <View style={{ gap: 14 }}>
                <MutedText>{say('backups_upload_description')}</MutedText>
                {error === null ? null : <ErrorBanner message={error} />}
                {picked === null ? (
                    <ActionButton
                        icon="upload"
                        label={say('backups_upload_choose')}
                        onPress={() => void choose()}
                    />
                ) : (
                    <>
                        <Progress
                            label={say('backups_upload_sending')}
                            doneBytes={sentBytes}
                            totalBytes={picked.size}
                        />
                        <ActionButton
                            variant="secondary"
                            label={say('common_cancel')}
                            onPress={() => {
                                stop.current?.abort()
                                onClose()
                            }}
                        />
                    </>
                )}
            </View>
        </BottomSheet>
    )
}

/** The server compares the two addresses the same way. */
const sameAddress = (one: string, other: string) =>
    one.replace(/\/$/, '').toLowerCase() === other.replace(/\/$/, '').toLowerCase()

export function BucketSheet({
    bucket,
    confirmation,
    onClose,
    onDone,
}: {
    readonly bucket: Backups['bucket']
    readonly confirmation: Backups['confirmation']
    readonly onClose: () => void
    readonly onDone: () => void
}) {
    const { say, client } = useApp()
    const [form, setForm] = useState({
        endpoint: bucket?.endpoint ?? '',
        region: bucket?.region ?? '',
        bucket: bucket?.bucket ?? '',
        prefix: bucket?.prefix ?? 'postdot-backups',
        accessKeyId: bucket?.accessKeyId ?? '',
        secretAccessKey: '',
    })
    const [password, setPassword] = useState('')
    const { busy, error, send } = useBackupSending()
    const field = (key: keyof typeof form) => ({
        value: form[key],
        editable: !busy,
        ltr: true,
        onChangeText: (typed: string) => setForm(now => ({ ...now, [key]: typed.trim() })),
    })
    // The saved secret belongs to one address and one access key.
    const keepsSecret =
        bucket?.hasSecret === true &&
        sameAddress(form.endpoint, bucket.endpoint) &&
        form.accessKeyId === bucket.accessKeyId
    const complete =
        form.bucket !== '' &&
        form.accessKeyId !== '' &&
        (form.secretAccessKey !== '' || keepsSecret) &&
        (confirmation !== 'password' || password !== '')
    return (
        <SubPage
            visible
            onClose={onClose}
            canDismiss={() => !busy}
            title={say('backups_bucket_off')}>
            <View style={{ gap: 14 }}>
                <MutedText>{say('backups_bucket_off_description')}</MutedText>
                <TextField
                    label={say('backups_bucket_endpoint')}
                    hint={say('backups_bucket_endpoint_hint')}
                    placeholder="https://s3.example.com"
                    keyboardType="url"
                    {...field('endpoint')}
                />
                <TextField label={say('backups_bucket_name')} {...field('bucket')} />
                <TextField
                    label={say('backups_bucket_region')}
                    placeholder="eu-west-3"
                    {...field('region')}
                />
                <TextField
                    label={say('backups_bucket_folder_label')}
                    hint={say('backups_bucket_folder_hint')}
                    {...field('prefix')}
                />
                <TextField label={say('backups_bucket_access_key')} {...field('accessKeyId')} />
                <View style={{ gap: 8 }}>
                    <PasswordField
                        label={say('backups_bucket_secret')}
                        value={form.secretAccessKey}
                        editable={!busy}
                        onChangeText={typed =>
                            setForm(now => ({ ...now, secretAccessKey: typed.trim() }))
                        }
                    />
                    {keepsSecret ? (
                        <MutedText>{say('backups_bucket_secret_saved')}</MutedText>
                    ) : null}
                </View>
                <Password
                    confirmation={confirmation}
                    value={password}
                    onChange={setPassword}
                    busy={busy}
                />
                {error === null ? null : <ErrorBanner message={error} />}
                <ActionButton
                    label={say('backups_bucket_save')}
                    loading={busy}
                    disabled={busy || !complete}
                    onPress={() =>
                        void send(async () => {
                            await saveBucket(client!, form, password)
                            showToast(say('backups_bucket_saved'))
                            onDone()
                            onClose()
                        })
                    }
                />
            </View>
        </SubPage>
    )
}

/**
 * Reads the backup first, then says what a restore brings and what it takes away, and only then
 * asks. Closing it at any time leaves everything as it was.
 */
export function RestoreSheet({
    name,
    state,
    onClose,
    onAsked,
    onStarted,
}: {
    readonly name: string
    readonly state: Backups
    readonly onClose: () => void
    /** The server began to read the backup: what it says of it is on its way. */
    readonly onAsked: () => Promise<unknown>
    readonly onStarted: (startedAt: number) => void
}) {
    const { say, locale, client } = useApp()
    const { error, send } = useBackupSending()
    const [asked, setAsked] = useState(false)
    const begun = useRef(false)
    useEffect(() => {
        if (begun.current || client === null) return
        begun.current = true
        void send(async () => {
            await checkBackup(client, name)
            // What is on the page is about an earlier look until the state is read again.
            await onAsked()
            setAsked(true)
        })
    })
    const running = state.activity?.kind === 'check' ? state.activity : null
    const check = asked && running === null && state.check?.name === name ? state.check : null
    const refused =
        error ?? (check?.problem == null ? null : problemText(check.problem, say, locale))
    if (check !== null && refused === null)
        return (
            <ConfirmRestore check={check} state={state} onClose={onClose} onStarted={onStarted} />
        )
    return (
        <BottomSheet
            visible
            onClose={onClose}
            title={refused === null ? say('backups_step_checking') : say('backups_refused_title')}>
            <View style={{ gap: 14 }}>
                <MutedText>
                    {refused === null
                        ? say('backups_check_description')
                        : say('backups_refused_description')}
                </MutedText>
                {refused === null ? (
                    <Progress
                        label={say(stepWord(running?.step ?? 'preparing'))}
                        doneBytes={running?.doneBytes ?? 0}
                        totalBytes={running?.totalBytes ?? 0}
                    />
                ) : (
                    <ErrorBanner message={refused} />
                )}
                <ActionButton
                    variant="secondary"
                    label={refused === null ? say('common_cancel') : say('common_close')}
                    onPress={onClose}
                />
            </View>
        </BottomSheet>
    )
}

function ConfirmRestore({
    check,
    state,
    onClose,
    onStarted,
}: {
    readonly check: BackupCheck
    readonly state: Backups
    readonly onClose: () => void
    readonly onStarted: (startedAt: number) => void
}) {
    const { say, theme, locale, client } = useApp()
    const [address, setAddress] = useState('')
    const [password, setPassword] = useState('')
    const { busy, error, send } = useBackupSending()
    const warning = { color: theme.ink }
    return (
        <BottomSheet
            visible
            onClose={onClose}
            canDismiss={() => !busy}
            title={say('backups_restore_title', {
                date: formatDateTime(locale, check.createdAt ?? check.checkedAt),
            })}>
            <View style={{ gap: 14 }}>
                <MutedText style={warning}>{say('backups_restore_warning')}</MutedText>
                <GroupedSection>
                    {restoreFacts(check, say).map(([label, count]) => (
                        <FactRow
                            key={label}
                            title={label}
                            word={formatLocaleNumber(locale, count)}
                        />
                    ))}
                </GroupedSection>
                {check.accounts === 'lost' ? (
                    <MutedText style={warning}>{say('backups_restore_accounts_lost')}</MutedText>
                ) : null}
                <MutedText>{say('backups_restore_after')}</MutedText>
                {state.restart === 'nobody' ? (
                    <MutedText style={warning}>{say('backups_restore_nobody')}</MutedText>
                ) : null}
                <TextField
                    label={say('backups_restore_address_label', {
                        address: `\u2068${state.address}\u2069`,
                    })}
                    value={address}
                    keyboardType="url"
                    ltr
                    editable={!busy}
                    onChangeText={setAddress}
                />
                <Password
                    confirmation={state.confirmation}
                    value={password}
                    onChange={setPassword}
                    busy={busy}
                />
                {error === null ? null : <ErrorBanner message={error} />}
                <ActionButton
                    variant="destructive"
                    label={say('backups_restore_submit')}
                    loading={busy}
                    disabled={
                        busy ||
                        address.trim() === '' ||
                        (state.confirmation === 'password' && password === '')
                    }
                    onPress={() =>
                        void send(async () => {
                            const { startedAt } = await restoreBackup(
                                client!,
                                check.id,
                                address.trim(),
                                password
                            )
                            onStarted(startedAt)
                        })
                    }
                />
            </View>
        </BottomSheet>
    )
}
