import { useState } from 'react'
import { Text, View } from 'react-native'

import { createIdea } from '../lib/api'
import { useApp } from '../lib/state'
import { fontFor } from '../lib/theme'
import { ActionButton } from './primitives/ActionButton'
import { BottomSheet } from './primitives/BottomSheet'
import { TextField } from './primitives/TextField'

/**
 * One-line idea capture from the queue header: the text becomes a
 * destination-less post and waits in the project Ideas backlog. Saving
 * confirms in place and closes; nothing else on the queue moves.
 */
export function IdeaCaptureSheet({
    visible,
    onClose,
}: {
    readonly visible: boolean
    readonly onClose: () => void
}) {
    const { t, theme, client, projectId, locale } = useApp()
    const [text, setText] = useState('')
    const [busy, setBusy] = useState(false)
    const [saved, setSaved] = useState(false)
    const [failed, setFailed] = useState(false)

    async function save() {
        const value = text.trim()
        if (value === '' || client === null || projectId === null || busy) return
        setBusy(true)
        setFailed(false)
        try {
            await createIdea(client, projectId, value)
            setText('')
            setSaved(true)
        } catch {
            setFailed(true)
        } finally {
            setBusy(false)
        }
    }

    return (
        <BottomSheet
            visible={visible}
            onClose={() => {
                setText('')
                setSaved(false)
                setFailed(false)
                onClose()
            }}>
            <View style={{ gap: 12 }}>
                <TextField
                    label={t('ideas_capture_label')}
                    value={text}
                    onChangeText={value => {
                        setText(value)
                        setSaved(false)
                    }}
                    placeholder={t('ideas_capture_placeholder')}
                    accessibilityLabel={t('ideas_capture_label')}
                />
                {saved ? (
                    <Text
                        accessibilityLiveRegion="polite"
                        style={{
                            color: theme.published,
                            fontFamily: fontFor(400, locale),
                            fontSize: 14,
                        }}>
                        {t('ideas_saved_message')}
                    </Text>
                ) : null}
                {failed ? (
                    <Text
                        accessibilityLiveRegion="polite"
                        style={{
                            color: theme.danger,
                            fontFamily: fontFor(400, locale),
                            fontSize: 14,
                        }}>
                        {t('api_request_failed')}
                    </Text>
                ) : null}
                <ActionButton
                    label={t('ideas_capture_label')}
                    icon="lightbulb"
                    disabled={text.trim() === '' || busy}
                    loading={busy}
                    onPress={() => void save()}
                />
            </View>
        </BottomSheet>
    )
}
