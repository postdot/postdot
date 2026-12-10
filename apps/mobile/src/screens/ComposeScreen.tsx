import type { Channel } from '@postdot/client'
import * as ImagePicker from 'expo-image-picker'
import { useCallback, useEffect, useState } from 'react'
import { Image, Pressable, Text, View } from 'react-native'

import { SolarIcon } from '../components/Icon'
import {
    AppButton,
    ErrorBanner,
    LoadingRow,
    MutedText,
    ScrollScreen,
    Segmented,
    TextField,
    TitleRow,
} from '../components/ui'
import { createPost, listChannels, uploadPickedMedia, type PickedMediaFile } from '../lib/api'
import { parseLocalDateTimeInput, toDateTimeInputValue } from '../lib/dates'
import { useApp } from '../lib/state'

type ScheduleMode = 'now' | 'later'

export function ComposeScreen({ onCreated }: { readonly onCreated: () => void }) {
    const { t, client, projectId, theme, connection } = useApp()
    const [channels, setChannels] = useState<readonly Channel[] | null>(null)
    const [selected, setSelected] = useState<ReadonlySet<string>>(new Set())
    const [title, setTitle] = useState('')
    const [text, setText] = useState('')
    const [mode, setMode] = useState<ScheduleMode>('now')
    const [when, setWhen] = useState(() => {
        const tomorrow = new Date(Date.now() + 24 * 3_600_000)
        tomorrow.setMinutes(0, 0, 0)
        return toDateTimeInputValue(tomorrow.getTime())
    })
    const [media, setMedia] = useState<readonly PickedMediaFile[]>([])
    const [error, setError] = useState<string | null>(null)
    const [done, setDone] = useState(false)
    const [busy, setBusy] = useState(false)

    const loadChannels = useCallback(async () => {
        if (client === null || projectId === null) return
        try {
            const loaded = await listChannels(client, projectId)
            const active = loaded.filter(channel => channel.state === 'active')
            setChannels(active)
            setSelected(new Set(active.map(channel => channel.id)))
        } catch {
            setError(t('queue_load_failed'))
        }
    }, [client, projectId, t])

    useEffect(() => {
        void loadChannels()
    }, [loadChannels])

    async function pickMedia() {
        const permission = await ImagePicker.requestMediaLibraryPermissionsAsync()
        if (!permission.granted) return
        const result = await ImagePicker.launchImageLibraryAsync({
            mediaTypes: ['images'],
            quality: 0.85,
        })
        if (result.canceled || result.assets.length === 0) return
        const asset = result.assets[0]!
        setMedia(current => [
            ...current,
            {
                uri: asset.uri,
                fileName: asset.fileName ?? `photo-${Date.now()}.jpg`,
                mimeType: asset.mimeType ?? null,
            },
        ])
    }

    function toggleChannel(channelId: string) {
        setSelected(current => {
            const next = new Set(current)
            if (next.has(channelId)) next.delete(channelId)
            else next.add(channelId)
            return next
        })
    }

    async function submit() {
        if (client === null || projectId === null || connection === null) return
        setError(null)
        setDone(false)
        if (text.trim().length === 0) {
            setError(t('compose_text_required'))
            return
        }
        if (selected.size === 0) {
            setError(t('compose_select_channel'))
            return
        }
        let scheduledAt: number | null = null
        if (mode === 'later') {
            scheduledAt = parseLocalDateTimeInput(when)
            if (scheduledAt === null || scheduledAt <= Date.now()) {
                setError(t('schedule_date_label'))
                return
            }
        }
        setBusy(true)
        try {
            const assetIds: string[] = []
            for (const file of media) {
                assetIds.push(
                    await uploadPickedMedia(
                        connection.serverUrl,
                        client,
                        connection.credentials,
                        projectId,
                        file
                    )
                )
            }
            await createPost(client, projectId, {
                title,
                text: text.trim(),
                channelIds: [...selected],
                deliveryMode: 'manual',
                scheduledAt,
                mediaAssetIds: assetIds,
            })
            setDone(true)
            setText('')
            setTitle('')
            setMedia([])
        } catch {
            setError(t('queue_load_failed'))
        } finally {
            setBusy(false)
        }
    }

    return (
        <ScrollScreen>
            <TitleRow title={t('compose_title')} />
            <TextField
                label={t('compose_title_label')}
                value={title}
                onChangeText={setTitle}
                testID="compose-title"
            />
            <TextField
                label={t('compose_text_label')}
                value={text}
                onChangeText={setText}
                hint={t('compose_text_hint')}
                multiline
                autoCapitalize="sentences"
                testID="compose-text"
            />

            <View style={{ gap: 8 }}>
                <Text style={{ color: theme.foreground, fontSize: 14, fontWeight: '500' }}>
                    {t('channels_label')}
                </Text>
                {channels === null ? <LoadingRow label={t('common_loading')} /> : null}
                {(channels ?? []).map(channel => {
                    const isSelected = selected.has(channel.id)
                    return (
                        <Pressable
                            key={channel.id}
                            accessibilityRole="checkbox"
                            accessibilityLabel={channel.name}
                            accessibilityState={{ checked: isSelected }}
                            onPress={() => toggleChannel(channel.id)}
                            style={{
                                flexDirection: 'row',
                                alignItems: 'center',
                                gap: 10,
                                minHeight: 44,
                                paddingHorizontal: 12,
                                borderRadius: 3,
                                borderWidth: 1,
                                borderColor: theme.border,
                                backgroundColor: theme.raised,
                            }}>
                            <View
                                style={{
                                    width: 20,
                                    height: 20,
                                    borderRadius: 3,
                                    borderWidth: 1,
                                    borderColor: theme.border,
                                    backgroundColor: isSelected ? theme.action : 'transparent',
                                    alignItems: 'center',
                                    justifyContent: 'center',
                                }}>
                                {isSelected ? (
                                    <SolarIcon
                                        name="check"
                                        color={theme.actionForeground}
                                        size={13}
                                    />
                                ) : null}
                            </View>
                            <Text style={{ color: theme.foreground, fontSize: 15 }}>
                                {channel.name}
                            </Text>
                        </Pressable>
                    )
                })}
            </View>

            <View style={{ gap: 8 }}>
                <Text style={{ color: theme.foreground, fontSize: 14, fontWeight: '500' }}>
                    {t('schedule_label')}
                </Text>
                <Segmented<ScheduleMode>
                    label={t('schedule_label')}
                    value={mode}
                    onChange={setMode}
                    options={[
                        { value: 'now', label: t('schedule_now') },
                        { value: 'later', label: t('schedule_later') },
                    ]}
                />
                {mode === 'later' ? (
                    <TextField
                        label={t('schedule_date_label')}
                        value={when}
                        onChangeText={setWhen}
                        hint="YYYY-MM-DD HH:mm"
                        testID="compose-when"
                    />
                ) : null}
                <MutedText>{t('compose_hint_delivery')}</MutedText>
            </View>

            <View style={{ gap: 8 }}>
                <Text style={{ color: theme.foreground, fontSize: 14, fontWeight: '500' }}>
                    {t('media_label')}
                </Text>
                {media.length > 0 ? (
                    <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 10 }}>
                        {media.map((file, index) => (
                            <View key={`${file.uri}-${index}`}>
                                <Image
                                    source={{ uri: file.uri }}
                                    accessibilityLabel={file.fileName}
                                    style={{
                                        width: 84,
                                        height: 84,
                                        borderRadius: 3,
                                        backgroundColor: theme.recessed,
                                    }}
                                />
                                <Pressable
                                    accessibilityRole="button"
                                    accessibilityLabel={t('media_remove')}
                                    onPress={() =>
                                        setMedia(current => current.filter((_, i) => i !== index))
                                    }
                                    style={{
                                        position: 'absolute',
                                        top: -8,
                                        right: -8,
                                        width: 28,
                                        height: 28,
                                        borderRadius: 14,
                                        backgroundColor: theme.raised,
                                        borderWidth: 1,
                                        borderColor: theme.border,
                                        alignItems: 'center',
                                        justifyContent: 'center',
                                    }}>
                                    <SolarIcon name="close" color={theme.foreground} size={15} />
                                </Pressable>
                            </View>
                        ))}
                    </View>
                ) : null}
                <AppButton
                    label={t('media_add')}
                    variant="secondary"
                    icon="gallery"
                    onPress={() => void pickMedia()}
                />
            </View>

            {error !== null ? <ErrorBanner message={error} /> : null}
            {done ? (
                <View style={{ gap: 8 }}>
                    <Text
                        accessibilityLiveRegion="polite"
                        style={{ color: theme.foreground, fontSize: 14 }}>
                        {t('compose_done')}
                    </Text>
                    <AppButton label={t('nav_queue')} variant="secondary" onPress={onCreated} />
                </View>
            ) : null}
            <AppButton
                label={busy ? t('compose_saving') : t('compose_submit')}
                disabled={busy}
                onPress={() => void submit()}
            />
        </ScrollScreen>
    )
}
