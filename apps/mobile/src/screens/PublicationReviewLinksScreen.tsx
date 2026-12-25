import { canSharePublicationForReview } from '@postdot/core'
import * as Clipboard from 'expo-clipboard'
import { useCallback, useEffect, useMemo, useState } from 'react'
import { Pressable, ScrollView, Share, Text, View } from 'react-native'
import { KeyboardAvoidingView } from 'react-native-keyboard-controller'

import { Page } from '../components/PageState'
import { ActionButton } from '../components/primitives/ActionButton'
import { ButtonGroup } from '../components/primitives/ButtonGroup'
import { GroupedSection } from '../components/primitives/GroupedSection'
import { channelPicture } from '../components/primitives/menu-types'
import { MenuRow } from '../components/primitives/MenuRow'
import { TextField } from '../components/primitives/TextField'
import { showToast } from '../components/Toast'
import { ErrorBanner } from '../components/ui'
import { isAuthenticationError, listPublicationsPage } from '../lib/api'
import { askBefore } from '../lib/ask'
import { formatDateTime } from '../lib/dates'
import {
    createPublicationReviewLink,
    listPublicationReviewLinks,
    resolveShareUrl,
    revokePublicationReviewLink,
    type PublicationReviewLink,
} from '../lib/post-actions-api'
import { invalidateProjectQueries, queryKeys } from '../lib/query-cache'
import { useApp } from '../lib/state'
import { studioKey } from '../lib/studio-messages'
import { contentTextStyle } from '../lib/text-direction'
import { fontFor, RADIUS } from '../lib/theme'
import { useCachedQuery } from '../lib/use-query'

type ExpiryDays = 1 | 7 | 30

const EXPIRY_OPTIONS = [
    [1, studioKey('review_links_one_day')],
    [7, studioKey('review_links_one_week')],
    [30, studioKey('review_links_one_month')],
] as const

function stateLabel(
    say: ReturnType<typeof useApp>['say'],
    state: PublicationReviewLink['state']
): string {
    switch (state) {
        case 'active':
            return say('review_links_state_active')
        case 'decided':
            return say('review_links_state_decided')
        case 'revoked':
            return say('review_links_state_revoked')
        case 'expired':
            return say('review_links_state_expired')
    }
}

/**
 * Create, share and revoke external client review links for an unpublished
 * destination. Opens the phone's share sheet with the one-time link address.
 */
export function PublicationReviewLinksScreen({
    publicationId: initialPublicationId,
    postId,
    onClose,
}: {
    readonly publicationId: string
    readonly postId: string
    readonly onClose: () => void
}) {
    const { say, t, theme, locale, client, projectId, connection, projectTimeZone, expireSession } =
        useApp()
    const [publicationId, setPublicationId] = useState(initialPublicationId)
    const [reviewerName, setReviewerName] = useState('')
    const [reviewerEmail, setReviewerEmail] = useState('')
    const [expiry, setExpiry] = useState<ExpiryDays>(7)
    const [busy, setBusy] = useState(false)
    const [nameError, setNameError] = useState<string | null>(null)
    const [error, setError] = useState<string | null>(null)
    const [shareUrl, setShareUrl] = useState<string | null>(null)

    const loadDestinations = useCallback(
        async (signal: AbortSignal) => {
            if (client === null || projectId === null || postId === '') return []
            const page = await listPublicationsPage(client, projectId, {
                signal,
                includeSummary: false,
                limit: 100,
                postId,
            })
            return page.publications
        },
        [client, projectId, postId]
    )
    const destinationsQuery = useCachedQuery(
        client === null || projectId === null || postId === ''
            ? null
            : queryKeys.postPublications(projectId, postId),
        loadDestinations
    )
    const destinations = useMemo(
        () =>
            (destinationsQuery.data ?? []).filter(item => canSharePublicationForReview(item.state)),
        [destinationsQuery.data]
    )

    const loadLinks = useCallback(
        async (signal: AbortSignal) => {
            if (client === null || projectId === null || publicationId === '') return []
            return listPublicationReviewLinks(client, projectId, publicationId, signal)
        },
        [client, projectId, publicationId]
    )
    const linksQuery = useCachedQuery(
        client === null || projectId === null || publicationId === ''
            ? null
            : queryKeys.publicationReviewLinks(projectId, publicationId),
        loadLinks
    )

    useEffect(() => {
        if (isAuthenticationError(linksQuery.error)) void expireSession()
    }, [linksQuery.error, expireSession])

    const activeFirst = useMemo(
        () =>
            [...(linksQuery.data ?? [])].sort(
                (one, other) => Number(one.state !== 'active') - Number(other.state !== 'active')
            ),
        [linksQuery.data]
    )

    const selectedDestination = destinations.find(item => item.id === publicationId)
    const expiryKey =
        EXPIRY_OPTIONS.find(([days]) => days === expiry)?.[1] ?? 'review_links_one_week'

    async function shareLink(url: string) {
        try {
            await Share.share({ message: url })
        } catch {
            // Cancelled or unavailable share sheet: keep the URL visible to copy.
        }
    }

    async function create() {
        if (client === null || projectId === null || connection === null || busy) return
        const name = reviewerName.trim()
        if (name === '') {
            setNameError(say('review_links_name_required'))
            return
        }
        setBusy(true)
        setNameError(null)
        setError(null)
        try {
            const created = await createPublicationReviewLink(client, projectId, publicationId, {
                reviewerName: name,
                ...(reviewerEmail.trim() === '' ? {} : { reviewerEmail: reviewerEmail.trim() }),
                expiresInDays: expiry,
            })
            const fullUrl = resolveShareUrl(created.url, connection.serverUrl)
            setShareUrl(fullUrl)
            setReviewerName('')
            setReviewerEmail('')
            invalidateProjectQueries(projectId)
            await linksQuery.refresh()
            await shareLink(fullUrl)
        } catch (caught) {
            if (isAuthenticationError(caught)) {
                void expireSession()
                return
            }
            setError(say('review_links_failed'))
        } finally {
            setBusy(false)
        }
    }

    function confirmRevoke(link: PublicationReviewLink) {
        if (client === null || projectId === null || busy) return
        askBefore(
            {
                title: say('review_links_turn_off'),
                detail: link.reviewerName,
                yes: say('review_links_turn_off'),
                no: say('common_cancel'),
            },
            () => {
                setBusy(true)
                setError(null)
                void revokePublicationReviewLink(client, projectId, publicationId, link.id)
                    .then(async () => {
                        invalidateProjectQueries(projectId)
                        await linksQuery.refresh()
                        showToast(say('review_links_state_revoked'))
                    })
                    .catch(caught => {
                        if (isAuthenticationError(caught)) void expireSession()
                        else setError(t('pub_action_failed'))
                    })
                    .finally(() => setBusy(false))
            }
        )
    }

    async function copyCreatedUrl(url: string) {
        try {
            if (await Clipboard.setStringAsync(url)) showToast(say('review_links_copied'))
        } catch {
            showToast(t('pub_copy_failed'))
        }
    }

    return (
        <Page title={say('review_links_title')} onClose={onClose} query={linksQuery}>
            {() => (
                <KeyboardAvoidingView style={{ flex: 1 }} behavior="padding">
                    <ScrollView
                        keyboardShouldPersistTaps="handled"
                        contentContainerStyle={{ padding: 16, paddingBottom: 48, gap: 16 }}>
                        <Text
                            style={{
                                color: theme.muted,
                                fontFamily: fontFor(400, locale),
                                fontSize: 14,
                                lineHeight: 20,
                            }}>
                            {say('review_links_intro')}
                        </Text>

                        {destinations.length > 1 ? (
                            <GroupedSection>
                                <MenuRow
                                    label={say('add_destination_channel')}
                                    value={selectedDestination?.channelName ?? ''}
                                    groups={[
                                        destinations.map(dest => ({
                                            id: dest.id,
                                            label: dest.channelName,
                                            picture: channelPicture({
                                                ...dest,
                                                name: dest.channelName,
                                            }),
                                            selected: dest.id === publicationId,
                                            onPress: () => {
                                                setPublicationId(dest.id)
                                                setShareUrl(null)
                                                setError(null)
                                            },
                                        })),
                                    ]}
                                />
                            </GroupedSection>
                        ) : null}

                        <TextField
                            label={say('review_links_reviewer_label')}
                            value={reviewerName}
                            onChangeText={next => {
                                setReviewerName(next.slice(0, 120))
                                setNameError(null)
                                setError(null)
                            }}
                            error={nameError ?? undefined}
                            autoCapitalize="sentences"
                            editable={!busy}
                        />
                        <TextField
                            label={say('review_links_email')}
                            value={reviewerEmail}
                            onChangeText={next => setReviewerEmail(next.slice(0, 320))}
                            keyboardType="email-address"
                            autoCapitalize="none"
                            ltr
                            editable={!busy}
                        />
                        <GroupedSection>
                            <MenuRow
                                label={say('review_links_validity_label')}
                                value={say(expiryKey)}
                                groups={[
                                    EXPIRY_OPTIONS.map(([days, key]) => ({
                                        id: String(days),
                                        label: say(key),
                                        selected: days === expiry,
                                        onPress: () => setExpiry(days),
                                    })),
                                ]}
                            />
                        </GroupedSection>

                        {error !== null ? <ErrorBanner message={error} /> : null}

                        <ActionButton
                            label={say('review_links_create')}
                            icon="share"
                            loading={busy}
                            disabled={busy}
                            onPress={() => void create()}
                        />

                        {shareUrl !== null ? (
                            <View
                                style={{
                                    gap: 10,
                                    padding: 14,
                                    borderRadius: RADIUS,
                                    borderCurve: 'continuous',
                                    backgroundColor: theme.surface,
                                }}>
                                <Text
                                    selectable
                                    style={{
                                        color: theme.ink,
                                        fontFamily: fontFor(400, locale),
                                        fontSize: 14,
                                        lineHeight: 20,
                                        writingDirection: 'ltr',
                                    }}>
                                    {shareUrl}
                                </Text>
                                <ButtonGroup>
                                    <ActionButton
                                        label={say('manual_kit_share')}
                                        icon="share"
                                        style={{ flex: 1 }}
                                        onPress={() => void shareLink(shareUrl)}
                                    />
                                    <ActionButton
                                        label={say('review_links_copy')}
                                        icon="copy"
                                        variant="secondary"
                                        onPress={() => void copyCreatedUrl(shareUrl)}
                                    />
                                </ButtonGroup>
                            </View>
                        ) : null}

                        {activeFirst.length > 0 ? (
                            <GroupedSection>
                                {activeFirst.map(link => {
                                    const active = link.state === 'active'
                                    const expiryNote = active
                                        ? say('review_links_valid_until', {
                                              date: formatDateTime(
                                                  locale,
                                                  link.expiresAt,
                                                  projectTimeZone
                                              ),
                                          })
                                        : null
                                    return (
                                        <View
                                            key={link.id}
                                            style={{
                                                flexDirection: 'row',
                                                alignItems: 'center',
                                                gap: 12,
                                                paddingHorizontal: 16,
                                                paddingVertical: 12,
                                                opacity: active ? 1 : 0.6,
                                            }}>
                                            <View style={{ flex: 1, minWidth: 0, gap: 2 }}>
                                                <Text
                                                    numberOfLines={1}
                                                    style={{
                                                        color: theme.ink,
                                                        fontFamily: fontFor(500, locale),
                                                        fontSize: 15,
                                                        ...contentTextStyle(link.reviewerName),
                                                    }}>
                                                    {link.reviewerName}
                                                </Text>
                                                <Text
                                                    style={{
                                                        color: theme.muted,
                                                        fontFamily: fontFor(400, locale),
                                                        fontSize: 13,
                                                    }}>
                                                    {stateLabel(say, link.state)}
                                                </Text>
                                                {expiryNote !== null ? (
                                                    <Text
                                                        style={{
                                                            color: theme.muted,
                                                            fontFamily: fontFor(400, locale),
                                                            fontSize: 12,
                                                        }}>
                                                        {expiryNote}
                                                    </Text>
                                                ) : null}
                                            </View>
                                            {active ? (
                                                <Pressable
                                                    accessibilityRole="button"
                                                    accessibilityLabel={say(
                                                        'review_links_turn_off'
                                                    )}
                                                    disabled={busy}
                                                    onPress={() => confirmRevoke(link)}
                                                    style={({ pressed }) => ({
                                                        minHeight: 44,
                                                        justifyContent: 'center',
                                                        paddingHorizontal: 8,
                                                        opacity: busy ? 0.45 : pressed ? 0.6 : 1,
                                                    })}>
                                                    <Text
                                                        style={{
                                                            color: theme.danger,
                                                            fontFamily: fontFor(500, locale),
                                                            fontSize: 14,
                                                        }}>
                                                        {say('review_links_turn_off')}
                                                    </Text>
                                                </Pressable>
                                            ) : null}
                                        </View>
                                    )
                                })}
                            </GroupedSection>
                        ) : null}
                    </ScrollView>
                </KeyboardAvoidingView>
            )}
        </Page>
    )
}
