import type { Channel } from '@postdot/client'
import { signatureMaxLength } from '@postdot/core'
import { useRouter } from 'expo-router'
import { useState, type ReactNode } from 'react'
import { Pressable, Text, View } from 'react-native'

import { isAuthenticationError } from '../../lib/api'
import { askBefore } from '../../lib/ask'
import {
    deleteSet,
    deleteSignature,
    readChannelTools,
    saveSignature,
    toolRefusal,
    type KeptSet,
    type KeptSignature,
    type SignatureInput,
} from '../../lib/channel-tools'
import { formatList } from '../../lib/list-format'
import { invalidateProjectQueries, queryKeys } from '../../lib/query-cache'
import { useApp } from '../../lib/state'
import { studioKey, type StudioMessageKey } from '../../lib/studio-messages'
import { contentTextStyle } from '../../lib/text-direction'
import { fontFor } from '../../lib/theme'
import { useCachedQuery } from '../../lib/use-query'
import { ChoiceRow } from '../ChoiceRow'
import { SolarIcon } from '../Icon'
import { ActionButton } from '../primitives/ActionButton'
import { BottomSheet } from '../primitives/BottomSheet'
import { Menu } from '../primitives/Menu'
import type { MenuProps } from '../primitives/menu-types'
import { TextField } from '../primitives/TextField'
import { showToast } from '../Toast'
import { ErrorBanner, LoadingRow, MutedText } from '../ui'

/** Under the channels, what the composer does with them: the sets and the signatures. */
export function ToolsSections({ channels }: { readonly channels: readonly Channel[] }) {
    const { say, locale, client, projectId, expireSession } = useApp()
    const router = useRouter()
    const [busy, setBusy] = useState(false)
    const [writing, setWriting] = useState<KeptSignature | 'new' | null>(null)
    const query = useCachedQuery(
        client === null || projectId === null ? null : queryKeys.channelTools(projectId),
        () => readChannelTools(client!, projectId!)
    )

    async function change(work: () => Promise<void>, otherwise: StudioMessageKey) {
        if (projectId === null || busy) return
        setBusy(true)
        try {
            await work()
        } catch (caught) {
            if (isAuthenticationError(caught)) void expireSession()
            else showToast(say(toolRefusal(caught, otherwise)))
        } finally {
            invalidateProjectQueries(projectId)
            setBusy(false)
        }
    }

    if (query.data === undefined)
        return (
            <View style={{ padding: 20 }}>
                {query.error === null ? (
                    <LoadingRow label={say('common_loading')} />
                ) : (
                    <ErrorBanner
                        message={say('channel_sets_load_error')}
                        onRetry={() => void query.refresh()}
                    />
                )}
            </View>
        )

    const { sets, canSet, signatures, canSign } = query.data
    const edit = (onPress: () => void) => ({
        id: 'edit',
        icon: 'pen' as const,
        label: say('common_edit'),
        onPress,
    })
    const remove = (title: StudioMessageKey, detail: string, onYes: () => void) => ({
        id: 'delete',
        icon: 'trash' as const,
        destructive: true,
        label: say('common_delete'),
        onPress: () =>
            askBefore(
                {
                    title: say(title),
                    detail,
                    yes: say('common_delete'),
                    no: say('common_cancel'),
                },
                onYes
            ),
    })
    const setMenu = (set: KeptSet): MenuProps['groups'] => [
        [edit(() => router.push({ pathname: '/channel-set', params: { setId: set.id } }))],
        [
            remove(
                studioKey('channel_sets_delete_confirm'),
                set.name,
                () =>
                    void change(
                        () => deleteSet(client!, projectId!, set),
                        studioKey('channel_sets_save_error')
                    )
            ),
        ],
    ]
    const signatureMenu = (signature: KeptSignature): MenuProps['groups'] => [
        [
            edit(() => setWriting(signature)),
            {
                id: 'default',
                icon: 'pin',
                label: say('signatures_default_label'),
                selected: signature.isDefault,
                onPress: () =>
                    void change(
                        () =>
                            saveSignature(
                                client!,
                                projectId!,
                                { text: signature.text, isDefault: !signature.isDefault },
                                signature
                            ),
                        studioKey('signatures_save_error')
                    ),
            },
        ],
        [
            remove(
                studioKey('signatures_delete_confirm'),
                signature.text,
                () =>
                    void change(
                        () => deleteSignature(client!, projectId!, signature),
                        studioKey('signatures_save_error')
                    )
            ),
        ],
    ]

    return (
        <View>
            <Section
                title={say('channel_sets_title')}
                note={
                    sets.length === 0 ? say('channel_sets_empty') : say('channel_sets_description')
                }
                {...(canSet
                    ? { add: say('channel_sets_add'), onAdd: () => router.push('/channel-set') }
                    : {})}>
                {sets.map(set => (
                    <Line
                        key={set.id}
                        text={set.name}
                        second={formatList(
                            locale,
                            set.channelIds.map(
                                id =>
                                    channels.find(
                                        channel => channel.id === id && channel.state === 'active'
                                    )?.name ?? say('channel_sets_unavailable_channel')
                            )
                        )}
                        disabled={busy || !canSet}
                        groups={setMenu(set)}
                    />
                ))}
            </Section>
            <Section
                title={say('signatures_title')}
                note={
                    signatures.length === 0
                        ? say('signatures_empty')
                        : say('signatures_description')
                }
                {...(canSign
                    ? { add: say('signatures_add'), onAdd: () => setWriting('new') }
                    : {})}>
                {signatures.map(signature => (
                    <Line
                        key={signature.id}
                        text={signature.text}
                        second={signature.isDefault ? say('signatures_default_badge') : ''}
                        disabled={busy || !canSign}
                        groups={signatureMenu(signature)}
                    />
                ))}
            </Section>
            {writing === null ? null : (
                <SignatureSheet
                    // The newest one: refused once, the next try is on what it became.
                    signature={
                        writing === 'new'
                            ? null
                            : (signatures.find(({ id }) => id === writing.id) ?? writing)
                    }
                    onClose={() => setWriting(null)}
                />
            )}
        </View>
    )
}

function Section({
    title,
    note,
    add,
    onAdd,
    children,
}: {
    readonly title: string
    readonly note: string
    readonly add?: string
    readonly onAdd?: () => void
    readonly children: ReactNode
}) {
    const { theme, locale } = useApp()
    return (
        <View style={{ paddingTop: 28 }}>
            <View style={{ paddingHorizontal: 20, paddingBottom: 6, gap: 4 }}>
                <Text
                    accessibilityRole="header"
                    style={{ color: theme.ink, fontFamily: fontFor(600, locale), fontSize: 15 }}>
                    {title}
                </Text>
                <MutedText style={{ lineHeight: 18 }}>{note}</MutedText>
            </View>
            {children}
            {add === undefined ? null : (
                <Pressable
                    accessibilityRole="button"
                    onPress={onAdd}
                    style={({ pressed }) => ({
                        flexDirection: 'row',
                        alignItems: 'center',
                        gap: 12,
                        minHeight: 52,
                        paddingHorizontal: 20,
                        backgroundColor: pressed ? theme.recessed : 'transparent',
                    })}>
                    <SolarIcon name="plus" color={theme.muted} size={20} />
                    <Text
                        style={{
                            color: theme.ink,
                            fontFamily: fontFor(500, locale),
                            fontSize: 15,
                        }}>
                        {add}
                    </Text>
                </Pressable>
            )}
        </View>
    )
}

function Line({
    text,
    second,
    disabled,
    groups,
}: {
    readonly text: string
    readonly second: string
    readonly disabled: boolean
    readonly groups: MenuProps['groups']
}) {
    const { theme, locale } = useApp()
    return (
        <Menu
            row
            label={[text, second].filter(Boolean).join(', ')}
            disabled={disabled}
            groups={groups}
            style={{
                justifyContent: 'center',
                gap: 2,
                minHeight: 60,
                paddingHorizontal: 20,
                paddingVertical: 8,
            }}>
            <Text
                numberOfLines={3}
                style={{
                    color: theme.ink,
                    fontFamily: fontFor(500, locale),
                    fontSize: 15,
                    lineHeight: 21,
                    ...contentTextStyle(text),
                }}>
                {text}
            </Text>
            {second === '' ? null : (
                <MutedText numberOfLines={2} style={{ lineHeight: 18 }}>
                    {second}
                </MutedText>
            )}
        </Menu>
    )
}

function SignatureSheet({
    signature,
    onClose,
}: {
    readonly signature: KeptSignature | null
    readonly onClose: () => void
}) {
    const { say, client, projectId, expireSession } = useApp()
    const [text, setText] = useState(signature?.text ?? '')
    const [isDefault, setIsDefault] = useState(signature?.isDefault ?? false)
    const [busy, setBusy] = useState(false)
    const [error, setError] = useState<string | null>(null)

    async function save(input: SignatureInput) {
        if (client === null || projectId === null || busy) return
        setBusy(true)
        setError(null)
        try {
            await saveSignature(client, projectId, input, signature)
            onClose()
        } catch (caught) {
            if (isAuthenticationError(caught)) void expireSession()
            else setError(say(toolRefusal(caught, studioKey('signatures_save_error'))))
        } finally {
            invalidateProjectQueries(projectId)
            setBusy(false)
        }
    }

    return (
        <BottomSheet
            visible
            onClose={onClose}
            canDismiss={() => !busy}
            title={signature === null ? say('signatures_add') : say('common_edit')}>
            {error === null ? null : <ErrorBanner message={error} />}
            <TextField
                multiline
                label={say('signatures_text_label')}
                placeholder={say('signatures_text_placeholder')}
                value={text}
                maxLength={signatureMaxLength}
                autoCapitalize="sentences"
                editable={!busy}
                onChangeText={setText}
            />
            <ChoiceRow
                label={say('signatures_default_label')}
                checked={isDefault}
                disabled={busy}
                onPress={() => setIsDefault(!isDefault)}
            />
            <ActionButton
                label={say('common_save')}
                loading={busy}
                disabled={busy || text.trim() === ''}
                onPress={() => void save({ text, isDefault })}
            />
        </BottomSheet>
    )
}
