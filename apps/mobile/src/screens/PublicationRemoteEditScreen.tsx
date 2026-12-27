import type { RemoteEditContent } from '@postdot/core'
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { ScrollView, Text, View } from 'react-native'
import { KeyboardAvoidingView } from 'react-native-keyboard-controller'

import { Page } from '../components/PageState'
import { ActionButton } from '../components/primitives/ActionButton'
import { TextField } from '../components/primitives/TextField'
import { showToast } from '../components/Toast'
import { ErrorBanner } from '../components/ui'
import { isAuthenticationError, MobileApiError } from '../lib/api'
import { askBefore } from '../lib/ask'
import { formatLocaleNumber } from '../lib/dates'
import { replyRandomByte, replyRequestId } from '../lib/inbox'
import {
    editPublicationOnPlatform,
    getPublicationPlatformEdit,
    type PublicationPlatformEditDetails,
    type RemoteEditField,
} from '../lib/post-actions-api'
import { invalidateProjectQueries, queryKeys } from '../lib/query-cache'
import { useApp } from '../lib/state'
import { fontFor } from '../lib/theme'
import { useCachedQuery } from '../lib/use-query'

function fieldInitialValue(content: RemoteEditContent, field: RemoteEditField): string {
    return field === 'tags' ? (content.tags ?? []).join(', ') : (content[field] ?? '')
}

function fieldLabel(
    say: ReturnType<typeof useApp>['say'],
    field: RemoteEditField,
    notice: PublicationPlatformEditDetails['notice']
): string {
    switch (field) {
        case 'text':
            return notice === 'caption'
                ? say('publication_edit_caption')
                : say('profile_field_body')
        case 'title':
            return say('profile_field_headline')
        case 'tags':
            return say('publication_edit_tags')
        case 'coverUrl':
            return say('publication_edit_cover')
        case 'canonicalUrl':
            return say('devto_field_canonical_url')
        case 'series':
            return say('devto_field_series')
    }
}

/**
 * Full-screen editor for a published post on its platform. Gives room for the
 * text and limits, states plainly that it edits the live post, confirms before
 * sending, and reuses the same request id on retry without ever sending twice
 * after an uncertain outcome.
 */
export function PublicationRemoteEditScreen({
    publicationId,
    platform,
    channel,
    thread,
    onClose,
}: {
    readonly publicationId: string
    readonly platform: string
    readonly channel: string
    readonly thread: boolean
    readonly onClose: () => void
}) {
    const { say, client, projectId, expireSession } = useApp()
    const load = useCallback(
        async (signal: AbortSignal) => {
            if (client === null || projectId === null) return null
            return getPublicationPlatformEdit(client, projectId, publicationId, signal)
        },
        [client, projectId, publicationId]
    )
    const query = useCachedQuery(
        client === null || projectId === null
            ? null
            : queryKeys.publicationRemoteEdit(projectId, publicationId),
        load,
        // Always read the current revision and live content on entry.
        { ttlMs: 0 }
    )

    useEffect(() => {
        if (isAuthenticationError(query.error)) void expireSession()
    }, [query.error, expireSession])

    return (
        <Page title={say('publication_edit_action', { platform })} onClose={onClose} query={query}>
            {details => (
                <RemoteEditForm
                    details={details}
                    publicationId={publicationId}
                    platform={platform}
                    channel={channel}
                    thread={thread}
                    onClose={onClose}
                />
            )}
        </Page>
    )
}

function RemoteEditForm({
    details,
    publicationId,
    platform,
    channel,
    thread,
    onClose,
}: {
    readonly details: PublicationPlatformEditDetails
    readonly publicationId: string
    readonly platform: string
    readonly channel: string
    readonly thread: boolean
    readonly onClose: () => void
}) {
    const { say, t, theme, locale, client, projectId, expireSession } = useApp()
    const [changes, setChanges] = useState<Partial<Record<RemoteEditField, string>>>({})
    const [pending, setPending] = useState(false)
    const [uncertain, setUncertain] = useState(false)
    const [error, setError] = useState<string | null>(null)
    // Kept stable across retries of the same payload; cleared when text changes or on definitive failure.
    const requestIdRef = useRef<string | null>(null)

    const dirtyFields = useMemo(
        () =>
            details.fields.filter(
                field =>
                    changes[field] !== undefined &&
                    changes[field] !== fieldInitialValue(details.content, field)
            ),
        [details, changes]
    )

    const currentText = changes.text ?? fieldInitialValue(details.content, 'text')
    const textOverLimit =
        details.maxTextLength !== undefined && currentText.length > details.maxTextLength

    function updateField(field: RemoteEditField, next: string) {
        requestIdRef.current = null
        setError(null)
        setChanges(previous => ({ ...previous, [field]: next }))
    }

    async function sendEdit() {
        if (
            client === null ||
            projectId === null ||
            pending ||
            uncertain ||
            dirtyFields.length === 0
        )
            return
        const requestId = (requestIdRef.current ??= replyRequestId(replyRandomByte))
        const content = Object.fromEntries(
            dirtyFields.map(field => {
                const raw = changes[field] ?? ''
                if (field === 'tags') {
                    return [
                        field,
                        raw
                            .split(',')
                            .map(tag => tag.trim())
                            .filter(Boolean),
                    ]
                }
                if (field === 'coverUrl' || field === 'canonicalUrl' || field === 'series') {
                    return [field, raw.trim() || null]
                }
                return [field, raw]
            })
        ) as RemoteEditContent

        setPending(true)
        setError(null)
        try {
            const outcome = await editPublicationOnPlatform(client, projectId, publicationId, {
                requestId,
                expectedExternalId: details.externalId,
                expectedRevision: details.revision,
                content,
            })
            if (outcome.state === 'updated') {
                invalidateProjectQueries(projectId)
                showToast(say('publication_edit_updated', { platform }))
                onClose()
                return
            }
            if (outcome.state === 'uncertain') {
                setUncertain(true)
                invalidateProjectQueries(projectId)
                setError(say('publication_edit_uncertain', { platform }))
                return
            }
            // Definitive refusal: the next edit gets a fresh request id.
            requestIdRef.current = null
            setError(outcome.message || t('pub_action_failed'))
        } catch (caught) {
            if (isAuthenticationError(caught)) {
                void expireSession()
                return
            }
            if (caught instanceof MobileApiError && caught.code === 'destination_changed') {
                setError(say('publication_edit_destination_changed'))
            } else if (caught instanceof MobileApiError && caught.message.trim() !== '') {
                setError(caught.message)
            } else {
                setError(t('pub_action_failed'))
            }
        } finally {
            setPending(false)
        }
    }

    function confirmAndSend() {
        if (pending || uncertain || dirtyFields.length === 0 || textOverLimit) return
        askBefore(
            {
                title: say('publication_edit_action', { platform }),
                detail: say('publication_edit_confirmation', { platform, channel }),
                yes: say('publication_edit_confirm'),
                no: say('common_cancel'),
                destructive: false,
            },
            () => void sendEdit()
        )
    }

    return (
        <KeyboardAvoidingView style={{ flex: 1 }} behavior="padding">
            <ScrollView
                keyboardShouldPersistTaps="handled"
                contentContainerStyle={{ padding: 16, paddingBottom: 40, gap: 16 }}>
                <Text
                    style={{
                        color: theme.muted,
                        fontFamily: fontFor(400, locale),
                        fontSize: 14,
                        lineHeight: 20,
                    }}>
                    {say('publication_edit_confirmation', { platform, channel })}
                </Text>
                {thread ? (
                    <Text
                        style={{
                            color: theme.muted,
                            fontFamily: fontFor(400, locale),
                            fontSize: 13,
                            lineHeight: 19,
                        }}>
                        {say('publication_edit_thread_first')}
                    </Text>
                ) : null}
                {details.notice === 'poll_votes' || details.notice === 'one_edit' ? (
                    <Text
                        style={{
                            color: theme.muted,
                            fontFamily: fontFor(400, locale),
                            fontSize: 13,
                            lineHeight: 19,
                        }}>
                        {details.notice === 'one_edit'
                            ? say('publication_edit_once_notice', { platform })
                            : say('publication_edit_poll_votes')}
                    </Text>
                ) : null}
                {details.fields.map(field => {
                    const value = changes[field] ?? fieldInitialValue(details.content, field)
                    const isUrl = field === 'coverUrl' || field === 'canonicalUrl'
                    const isBody = field === 'text'
                    return (
                        <View key={field} style={{ gap: 6 }}>
                            <TextField
                                label={fieldLabel(say, field, details.notice)}
                                value={value}
                                onChangeText={next => updateField(field, next)}
                                multiline={isBody}
                                editable={!pending && !uncertain}
                                keyboardType={isUrl ? 'url' : 'default'}
                                autoCapitalize={isUrl ? 'none' : 'sentences'}
                                ltr={isUrl}
                                invalid={isBody && textOverLimit}
                            />
                            {isBody && details.maxTextLength !== undefined ? (
                                <Text
                                    style={{
                                        alignSelf: 'flex-end',
                                        color: textOverLimit ? theme.danger : theme.muted,
                                        fontFamily: fontFor(500, locale),
                                        fontSize: 13,
                                        fontVariant: ['tabular-nums'],
                                    }}>
                                    {`${formatLocaleNumber(locale, value.length)} / ${formatLocaleNumber(locale, details.maxTextLength)}`}
                                </Text>
                            ) : null}
                        </View>
                    )
                })}
                {error !== null ? <ErrorBanner message={error} /> : null}
                {!uncertain ? (
                    <ActionButton
                        label={say('publication_edit_confirm')}
                        loading={pending}
                        disabled={pending || dirtyFields.length === 0 || textOverLimit}
                        onPress={confirmAndSend}
                    />
                ) : null}
            </ScrollView>
        </KeyboardAvoidingView>
    )
}
