import { useEffect, useRef, useState } from 'react'
import { TextInput, View } from 'react-native'

import { createIdea, isUnanswered } from '../lib/api'
import { newIdeaRequestId } from '../lib/idea-outbox'
import { refusalWord } from '../lib/refusals'
import { useApp } from '../lib/state'
import type { StudioMessageKey } from '../lib/studio-messages'
import { contentTextStyle } from '../lib/text-direction'
import { fontFor, RADIUS } from '../lib/theme'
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
    const [failed, setFailed] = useState<StudioMessageKey | null>(null)
    const requestIdRef = useRef<string | null>(null)

    useEffect(() => {
        if (!visible) return
        setText(initialText)
        setFailed(null)
        requestIdRef.current = null
    }, [visible, initialText])

    async function save() {
        const value = text.trim()
        if (value === '' || client === null || projectId === null || busy) return
        setBusy(true)
        setFailed(null)
        const requestId = (requestIdRef.current ??= newIdeaRequestId())
        try {
            await createIdea(client, projectId, value, requestId)
            requestIdRef.current = null
            showToast(t('ideas_saved_message'))
            onClose()
        } catch (caught) {
            // No answer is not a refusal: the idea is safe here until there is one.
            if (!isUnanswered(caught)) {
                requestIdRef.current = null
                setFailed(refusalWord(caught))
            } else {
                await keepIdea(value, requestId)
                requestIdRef.current = null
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
                    onChangeText={nextText => {
                        setText(nextText)
                        requestIdRef.current = null
                    }}
                    placeholder={t('ideas_capture_placeholder')}
                    placeholderTextColor={theme.muted}
                    autoFocus
                    multiline
                    style={{
                        minHeight: 112,
                        maxHeight: 260,
                        padding: 14,
                        borderRadius: RADIUS,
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
                {failed !== null ? <ErrorBanner message={say(failed)} /> : null}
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
