import { useState } from 'react'
import { Pressable, Share, Text, View } from 'react-native'

import { askBefore } from '../../lib/ask'
import { formatDate } from '../../lib/dates'
import { formatList } from '../../lib/list-format'
import { queryCache, queryKeys } from '../../lib/query-cache'
import { useApp } from '../../lib/state'
import { studioKey, type StudioMessageKey } from '../../lib/studio-messages'
import { fontFor, RADIUS } from '../../lib/theme'
import { useCachedQuery } from '../../lib/use-query'
import {
    clientHues,
    createClientLink,
    listClientLinks,
    turnOffClientLink,
    type ClientLink,
    type ClientOfWorkspace,
    type LinkDays,
    type LinkPage,
} from '../../lib/workspaces'
import { ProjectMark } from '../brand/ProjectMark'
import { ChoiceRow } from '../ChoiceRow'
import { SolarIcon } from '../Icon'
import { ActionButton } from '../primitives/ActionButton'
import { BottomSheet } from '../primitives/BottomSheet'
import { MenuRow } from '../primitives/MenuRow'
import { SettingsRow } from '../primitives/SettingsRow'
import { TextField } from '../primitives/TextField'
import { useChange } from '../project/use-project-change'
import { ErrorBanner, LoadingRow, MutedText, Segmented } from '../ui'

/** The mark of a client in each colour it can have, its own first. */
export function ClientColorSheet({
    client,
    onClose,
    onChoose,
}: {
    readonly client: ClientOfWorkspace
    readonly onClose: () => void
    readonly onChoose: (hue: number | null) => void
}) {
    const { say, theme } = useApp()
    return (
        <BottomSheet visible onClose={onClose} title={say('clients_color_label')}>
            <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 12, paddingBottom: 8 }}>
                {[null, ...clientHues].map(hue => {
                    const chosen = hue === client.color
                    return (
                        <Pressable
                            key={String(hue)}
                            accessibilityRole="radio"
                            accessibilityLabel={
                                hue === null ? say('clients_color_automatic') : String(hue)
                            }
                            accessibilityState={{ checked: chosen }}
                            onPress={() => onChoose(hue)}
                            style={({ pressed }) => ({
                                width: 56,
                                height: 56,
                                alignItems: 'center',
                                justifyContent: 'center',
                                borderRadius: RADIUS,
                                borderWidth: 2,
                                borderColor: chosen ? theme.accent : 'transparent',
                                opacity: pressed ? 0.6 : 1,
                            })}>
                            <ProjectMark project={client} hue={hue} server={null} size={44} />
                        </Pressable>
                    )
                })}
            </View>
        </BottomSheet>
    )
}

const days: Readonly<Record<LinkDays, StudioMessageKey>> = {
    7: studioKey('share_links_seven_days'),
    30: studioKey('share_links_thirty_days'),
    90: studioKey('share_links_ninety_days'),
}
const DAYS = [7, 30, 90] as const

/** The pages a client reads without an account: those that exist, and a new one. */
export function ClientLinksSheet({
    workspaceId,
    of,
    onClose,
}: {
    readonly workspaceId: string
    readonly of: ClientOfWorkspace
    readonly onClose: () => void
}) {
    const { say, t, theme, locale, client } = useApp()
    const key = queryKeys.clientLinks(of.id)
    const query = useCachedQuery(client === null ? null : key, () =>
        listClientLinks(client!, workspaceId, of.id)
    )
    const { busy, change } = useChange(() => queryCache.invalidate(key))
    const [error, setError] = useState<string | null>(null)
    const [making, setMaking] = useState(false)
    const [url, setUrl] = useState<string | null>(null)
    const pageWord = (kind: LinkPage) =>
        kind === 'calendar' ? say('nav_calendar') : say('share_links_kind_report')

    async function run(work: () => Promise<void>) {
        setError(null)
        await change(work, setError)
    }

    const stateOf = ({ state, expiresAt }: ClientLink) =>
        state === 'revoked'
            ? say('review_links_state_revoked')
            : state === 'expired'
              ? say('review_links_state_expired')
              : expiresAt === null
                ? say('share_links_no_expiration')
                : say('review_links_valid_until', { date: formatDate(locale, expiresAt) })

    return (
        <BottomSheet
            visible
            onClose={onClose}
            canDismiss={() => !busy}
            // The way back from a new link is the list, not the page under it.
            onCloseRequest={() => {
                if (!making) return false
                setMaking(false)
                return true
            }}
            title={making ? say('review_links_create') : say('share_links_title')}>
            {error === null ? null : <ErrorBanner message={error} />}
            {url !== null ? (
                <View style={{ gap: 12 }}>
                    <Text
                        selectable
                        style={{
                            color: theme.ink,
                            fontFamily: fontFor(400, locale),
                            fontSize: 15,
                            lineHeight: 22,
                            writingDirection: 'ltr',
                        }}>
                        {url}
                    </Text>
                    <ActionButton
                        icon="share"
                        label={say('manual_kit_share')}
                        onPress={() => void Share.share({ message: url }).catch(() => undefined)}
                    />
                </View>
            ) : making ? (
                <NewLink
                    busy={busy}
                    pageWord={pageWord}
                    onCreate={link =>
                        void run(async () =>
                            setUrl(await createClientLink(client!, workspaceId, of.id, link))
                        )
                    }
                />
            ) : (
                <View style={{ gap: 8 }}>
                    <MutedText>
                        {say('share_links_client_description', { name: of.name })}
                    </MutedText>
                    {query.data === undefined ? (
                        query.error === null ? (
                            <LoadingRow label={t('common_loading')} />
                        ) : (
                            <ErrorBanner
                                message={say('common_list_error_message')}
                                onRetry={() => void query.refresh()}
                            />
                        )
                    ) : query.data.length === 0 ? (
                        <MutedText>{say('share_links_empty')}</MutedText>
                    ) : (
                        <View style={{ marginHorizontal: -16 }}>
                            {query.data.map(link => (
                                <MenuRow
                                    key={link.id}
                                    actions
                                    label={link.label}
                                    detail={formatList(locale, [
                                        pageWord(link.kind),
                                        stateOf(link),
                                    ])}
                                    disabled={busy}
                                    groups={
                                        link.state !== 'active'
                                            ? []
                                            : [
                                                  [
                                                      {
                                                          id: 'off',
                                                          icon: 'close',
                                                          destructive: true,
                                                          label: say('review_links_turn_off'),
                                                          onPress: () =>
                                                              askBefore(
                                                                  {
                                                                      title: say(
                                                                          'review_links_turn_off'
                                                                      ),
                                                                      detail: link.label,
                                                                      yes: say(
                                                                          'review_links_turn_off'
                                                                      ),
                                                                      no: say('common_cancel'),
                                                                  },
                                                                  () =>
                                                                      void run(() =>
                                                                          turnOffClientLink(
                                                                              client!,
                                                                              workspaceId,
                                                                              of.id,
                                                                              link.id
                                                                          )
                                                                      )
                                                              ),
                                                      },
                                                  ],
                                              ]
                                    }
                                />
                            ))}
                        </View>
                    )}
                    <View style={{ marginHorizontal: -16 }}>
                        <SettingsRow
                            icon={<SolarIcon name="plus" color={theme.muted} size={22} />}
                            label={say('review_links_create')}
                            showChevron={false}
                            onPress={() => {
                                setError(null)
                                setMaking(true)
                            }}
                        />
                    </View>
                </View>
            )}
        </BottomSheet>
    )
}

function NewLink({
    busy,
    pageWord,
    onCreate,
}: {
    readonly busy: boolean
    readonly pageWord: (kind: LinkPage) => string
    readonly onCreate: (link: Parameters<typeof createClientLink>[3]) => void
}) {
    const { say } = useApp()
    const [label, setLabel] = useState('')
    const [kind, setKind] = useState<LinkPage>('calendar')
    const [period, setPeriod] = useState<LinkDays>(30)
    const [drafts, setDrafts] = useState(false)
    const [expiry, setExpiry] = useState<LinkDays | null>(30)
    return (
        <View style={{ gap: 14 }}>
            <TextField
                label={say('share_links_label')}
                placeholder={say('share_links_label_placeholder')}
                value={label}
                maxLength={120}
                autoCapitalize="sentences"
                editable={!busy}
                onChangeText={setLabel}
            />
            <Segmented<LinkPage>
                label={say('share_links_kind_label')}
                value={kind}
                options={(['calendar', 'report'] as const).map(value => ({
                    value,
                    label: pageWord(value),
                }))}
                onChange={setKind}
            />
            {kind === 'report' ? (
                <View style={{ gap: 8 }}>
                    <MutedText>{say('share_links_period_label')}</MutedText>
                    <Segmented
                        label={say('share_links_period_label')}
                        value={String(period)}
                        options={DAYS.map(value => ({
                            value: String(value),
                            label: say(days[value]),
                        }))}
                        onChange={value => setPeriod(DAYS.find(one => String(one) === value) ?? 30)}
                    />
                </View>
            ) : (
                <View>
                    <ChoiceRow
                        label={say('share_links_include_drafts')}
                        checked={drafts}
                        disabled={busy}
                        onPress={() => setDrafts(!drafts)}
                    />
                    <MutedText>{say('share_links_include_drafts_hint')}</MutedText>
                </View>
            )}
            <View>
                <MutedText>{say('review_links_validity_label')}</MutedText>
                {([...DAYS, null] as const).map(value => (
                    <ChoiceRow
                        key={String(value)}
                        only
                        label={value === null ? say('share_links_no_expiration') : say(days[value])}
                        checked={expiry === value}
                        disabled={busy}
                        onPress={() => setExpiry(value)}
                    />
                ))}
            </View>
            <ActionButton
                label={say('review_links_create')}
                loading={busy}
                disabled={busy || label.trim() === ''}
                onPress={() =>
                    onCreate({
                        kind,
                        label: label.trim(),
                        expiresInDays: expiry,
                        ...(kind === 'calendar'
                            ? { includeDrafts: drafts }
                            : { periodDays: period }),
                    })
                }
            />
        </View>
    )
}
