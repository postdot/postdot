import { useEffect, useState } from 'react'
import { TextInput, View } from 'react-native'

import { createIdea, MobileApiError } from '../lib/api'
import { useApp } from '../lib/state'
import { contentTextStyle } from '../lib/text-direction'
import { fontFor, RADIUS_SM } from '../lib/theme'
import { ActionButton } from './primitives/ActionButton'
import { BottomSheet } from './primitives/BottomSheet'
import { showToast } from './Toast'
import { ErrorBanner } from './ui'

/**
 * An idea, written in a moment: it becomes a post without a channel and waits
 * with the others. Without a network it waits on the phone first.
 */
export function IdeaCaptureSheet({
    visible,
    initialText = '',
    onClose,
}: {
    readonly visible: boolean
    /** What another app shared, to be completed. */
    readonly initialText?: string
    readonly onClose: () => void
}) {
    const { say, t, theme, client, projectId, locale, keepIdea } = useApp()
    const [text, setText] = useState(initialText)
    const [busy, setBusy] = useState(false)
    const [failed, setFailed] = useState(false)

    useEffect(() => {
        if (!visible) return
        setText(initialText)
        setFailed(false)
    }, [visible, initialText])

    async function save() {
        const value = text.trim()
        if (value === '' || client === null || projectId === null || busy) return
        setBusy(true)
        setFailed(false)
        try {
            await createIdea(client, projectId, value)
            showToast(t('ideas_saved_message'))
            onClose()
        } catch (caught) {
            // No answer is not a refusal: the idea is safe here until there is one.
            if (caught instanceof MobileApiError && caught.status >= 400) setFailed(true)
            else {
                await keepIdea(value)
                showToast(t('idea_kept_offline'))
                onClose()
            }
        } finally {
            setBusy(false)
        }
    }

    return (
        <BottomSheet visible={visible} onClose={onClose} title={say('ideas_capture_label')}>
            <View style={{ gap: 12 }}>
                <TextInput
                    accessibilityLabel={t('ideas_capture_label')}
                    value={text}
                    onChangeText={setText}
                    placeholder={t('ideas_capture_placeholder')}
                    placeholderTextColor={theme.muted}
                    autoFocus
                    multiline
                    style={{
                        minHeight: 112,
                        maxHeight: 260,
                        padding: 14,
                        borderRadius: RADIUS_SM,
                        borderCurve: 'continuous',
                        backgroundColor: theme.recessed,
                        color: theme.ink,
                        fontFamily: fontFor(400, locale),
                        fontSize: 16,
                        lineHeight: 23,
                        textAlignVertical: 'top',
                        ...contentTextStyle(text || t('ideas_capture_placeholder')),
                    }}
                />
                {failed ? <ErrorBanner message={t('api_request_failed')} /> : null}
                <ActionButton
                    label={say('common_save')}
                    disabled={text.trim() === '' || busy}
                    loading={busy}
                    onPress={() => void save()}
                />
            </View>
        </BottomSheet>
    )
}
