import {
    linksPageAccents,
    linksPageAddress,
    linksPageAppearances,
    linksPageLimits,
    linksPageNameProblem,
    linksPagePostCounts,
    normalizeLinksPageName,
    type LinksPageAccent,
    type LinksPageAppearance,
    type LinksPageContent,
    type LinksPageLink,
} from '@postdot/core'
import * as Clipboard from 'expo-clipboard'
import * as WebBrowser from 'expo-web-browser'
import { useEffect, useRef, useState, type ReactNode } from 'react'
import { RefreshControl, ScrollView, Share, Switch, Text, TextInput, View } from 'react-native'

import { ProviderLogo } from '../components/brand/ProviderLogo'
import { ChoiceRow } from '../components/ChoiceRow'
import { SolarIcon } from '../components/Icon'
import { Page } from '../components/PageState'
import { GroupedSection } from '../components/primitives/GroupedSection'
import { Menu } from '../components/primitives/Menu'
import type { MenuItem } from '../components/primitives/menu-types'
import { SettingsRow } from '../components/primitives/SettingsRow'
import { showToast } from '../components/Toast'
import { MutedText } from '../components/ui'
import { isAuthenticationError } from '../lib/api'
import { askName } from '../lib/ask'
import { formatLocaleNumber } from '../lib/dates'
import {
    linksPageRefusal,
    moveLink,
    readLinksPage,
    saveLinksPage,
    type LinksPageChanges,
    type LinksPageView,
} from '../lib/links-page'
import { queryCache, queryKeys } from '../lib/query-cache'
import { useApp } from '../lib/state'
import { studioKey, type StudioMessageKey } from '../lib/studio-messages'
import { contentTextStyle } from '../lib/text-direction'
import { fontFor } from '../lib/theme'
import { useCachedQuery } from '../lib/use-query'

const accents: Readonly<Record<LinksPageAccent, StudioMessageKey>> = {
    ink: studioKey('links_page_black_label'),
    blue: studioKey('campaign_color_blue_label'),
    violet: studioKey('campaign_color_violet_label'),
    pink: studioKey('campaign_color_pink_label'),
    red: studioKey('links_page_red_label'),
    orange: studioKey('links_page_orange_label'),
    green: studioKey('campaign_color_green_label'),
    teal: studioKey('links_page_teal_label'),
}
const appearances: Readonly<Record<LinksPageAppearance, StudioMessageKey>> = {
    auto: studioKey('common_automatic'),
    light: studioKey('theme_option_light'),
    dark: studioKey('theme_option_dark'),
    color: studioKey('campaign_color_label'),
}
const nameProblems = {
    length: studioKey('links_page_name_length_message'),
    characters: studioKey('links_page_name_characters_message'),
    reserved: studioKey('links_page_name_reserved_message'),
}
const refusals: Readonly<Record<string, StudioMessageKey>> = {
    links_page_name_taken: studioKey('links_page_name_taken_message'),
    links_page_owner_required: studioKey('links_page_owner_note'),
}

/** The public page of links of the project. What is changed here is kept at once. */
export function LinksPageScreen({ onClose }: { readonly onClose: () => void }) {
    const { say, theme, client, projectId, expireSession } = useApp()
    const [busy, setBusy] = useState(false)
    const key = projectId === null ? null : queryKeys.linksPage(projectId)
    const query = useCachedQuery(key, async () =>
        client === null || projectId === null ? null : readLinksPage(client, projectId)
    )

    // Leaving a field by pressing a switch keeps two things: one after the other, each made on
    // what the one before it kept.
    const turn = useRef<Promise<void>>(Promise.resolve())
    const kept = useRef<LinksPageView['page'] | null>(null)
    function save(changes: LinksPageChanges): Promise<void> {
        turn.current = turn.current.then(() => keep(changes))
        return turn.current
    }
    async function keep(changes: LinksPageChanges): Promise<void> {
        const read = query.data?.page
        if (client === null || projectId === null || !read) return
        const last = kept.current
        const page = last?.projectId === projectId && last.revision > read.revision ? last : read
        setBusy(true)
        try {
            kept.current = await saveLinksPage(client, projectId, page, changes)
        } catch (caught) {
            if (isAuthenticationError(caught)) void expireSession()
            const known = refusals[linksPageRefusal(caught) ?? '']
            showToast(say(known ?? 'guideline_save_error'))
        } finally {
            setBusy(false)
            queryCache.invalidate(queryKeys.linksPage(projectId))
        }
    }

    const page = query.data?.page
    const address = page?.enabled === true ? page.url : null
    return (
        <Page
            title={say('links_page_title')}
            onClose={onClose}
            query={query}
            {...(address === null
                ? {}
                : {
                      action: {
                          icon: 'eye' as const,
                          label: say('builder_preview'),
                          onPress: () =>
                              void WebBrowser.openBrowserAsync(address).catch(() => undefined),
                      },
                  })}>
            {view => (
                <ScrollView
                    contentContainerStyle={{ padding: 12, paddingBottom: 48, gap: 24 }}
                    keyboardShouldPersistTaps="handled"
                    refreshControl={
                        <RefreshControl
                            refreshing={query.isRefreshing}
                            onRefresh={() => void query.refresh()}
                            tintColor={theme.action}
                        />
                    }>
                    <AddressBlock view={view} busy={busy} onSave={save} />
                    <AboutBlock key={`about:${projectId}`} view={view} onSave={save} />
                    <LinksBlock view={view} busy={busy} onSave={save} />
                    <PostsBlock view={view} busy={busy} onSave={save} />
                    <LookBlock view={view} busy={busy} onSave={save} />
                </ScrollView>
            )}
        </Page>
    )
}

interface BlockProps {
    readonly view: LinksPageView
    readonly busy: boolean
    readonly onSave: (changes: LinksPageChanges) => Promise<void>
}

function AddressBlock({ view, busy, onSave }: BlockProps) {
    const { say, t } = useApp()
    const { page, suggestedName, canPublish } = view
    const name = page.name ?? suggestedName
    const url = page.url

    const ask = (then: (name: string) => void) =>
        askName(
            {
                title: say('browser_address'),
                value: name,
                maxLength: linksPageLimits.nameMax,
                keyboardType: 'url',
                validate: typed => {
                    const problem = linksPageNameProblem(normalizeLinksPageName(typed))
                    return problem === null ? null : say(nameProblems[problem])
                },
                yes: say('common_save'),
                no: t('common_cancel'),
            },
            typed => then(normalizeLinksPageName(typed))
        )

    return (
        <Noted
            note={
                canPublish
                    ? page.revision === 0
                        ? say('links_page_start_note')
                        : say('links_page_description')
                    : say('links_page_owner_note')
            }>
            <GroupedSection>
                <SwitchRow
                    label={say('links_page_public_label')}
                    note={
                        page.enabled
                            ? say('links_page_public_on_description')
                            : say('links_page_public_off_description')
                    }
                    value={page.enabled}
                    disabled={busy || !canPublish}
                    onChange={enabled => {
                        if (!enabled) return void onSave({ enabled })
                        if (page.name !== null) return void onSave({ enabled })
                        // The address is the one thing a page cannot be opened without.
                        ask(chosen => void onSave({ enabled, name: chosen }))
                    }}
                />
                <MenuRow
                    label={say('browser_address')}
                    value={page.name === null ? '' : `/l/${page.name}`}
                    disabled={busy || (!canPublish && url === null)}
                    items={[
                        ...(canPublish
                            ? [
                                  {
                                      id: 'edit',
                                      icon: 'pen' as const,
                                      label: say('common_edit'),
                                      onPress: () =>
                                          ask(chosen => {
                                              if (chosen !== page.name)
                                                  void onSave({ name: chosen })
                                          }),
                                  },
                              ]
                            : []),
                        ...(url === null
                            ? []
                            : [
                                  {
                                      id: 'copy',
                                      icon: 'copy' as const,
                                      label: say('links_page_copy_label'),
                                      onPress: () =>
                                          void Clipboard.setStringAsync(url).then(copied => {
                                              if (copied)
                                                  showToast(say('links_page_copied_message'))
                                          }),
                                  },
                                  {
                                      id: 'share',
                                      icon: 'share' as const,
                                      label: say('manual_kit_share'),
                                      onPress: () =>
                                          void Share.share({ message: url }).catch(() => undefined),
                                  },
                              ]),
                    ]}
                />
            </GroupedSection>
        </Noted>
    )
}

/** Written in place, and kept when the person leaves the field. */
function AboutBlock({ view, onSave }: Omit<BlockProps, 'busy'>) {
    const { say, projects, projectId } = useApp()
    const { content } = view.page
    const projectName = projects.find(({ id }) => id === projectId)?.name ?? ''
    return (
        <GroupedSection title={say('links_page_about_heading')}>
            <TextRow
                label={say('editor_source_headline')}
                saved={content.title}
                placeholder={projectName}
                maxLength={linksPageLimits.title}
                editable={view.canEdit}
                onSave={title => void onSave({ content: { title } })}
            />
            <TextRow
                multiline
                label={say('links_page_about_label')}
                saved={content.description}
                maxLength={linksPageLimits.description}
                editable={view.canEdit}
                onSave={description => void onSave({ content: { description } })}
            />
        </GroupedSection>
    )
}

function LinksBlock({ view, busy, onSave }: BlockProps) {
    const { say, t, theme, locale } = useApp()
    const { links } = view.page.content
    const keep = (next: readonly LinksPageLink[]) => void onSave({ content: { links: next } })
    const change = (id: string, patch: Partial<LinksPageLink>) =>
        keep(links.map(link => (link.id === id ? { ...link, ...patch } : link)))

    const askLabel = (value: string, then: (label: string) => void) =>
        askName(
            {
                title: say('signatures_text_label'),
                value,
                maxLength: linksPageLimits.label,
                yes: value === '' ? say('common_continue') : say('common_save'),
                no: t('common_cancel'),
            },
            then
        )
    const askAddress = (value: string, then: (url: string) => void) =>
        askName(
            {
                title: say('browser_address'),
                value,
                placeholder: 'https://',
                maxLength: linksPageLimits.url,
                keyboardType: 'url',
                validate: typed =>
                    linksPageAddress(typed) === null ? say('links_page_address_message') : null,
                yes: say('common_save'),
                no: t('common_cancel'),
            },
            then
        )

    return (
        <GroupedSection title={say('links_page_links_heading')}>
            {links.map((link, index) => (
                <Menu
                    key={link.id}
                    row
                    label={
                        link.featured
                            ? `${link.label}, ${say('links_page_featured_label')}`
                            : link.label
                    }
                    disabled={busy || !view.canEdit}
                    groups={[
                        [
                            {
                                id: 'text',
                                icon: 'pen',
                                label: say('signatures_text_label'),
                                onPress: () =>
                                    askLabel(link.label, label => change(link.id, { label })),
                            },
                            {
                                id: 'address',
                                icon: 'pen',
                                label: say('browser_address'),
                                onPress: () =>
                                    askAddress(link.url, url => change(link.id, { url })),
                            },
                            {
                                id: 'feature',
                                icon: 'lightbulb',
                                label: link.featured
                                    ? say('links_page_feature_remove_label')
                                    : say('links_page_feature_label'),
                                onPress: () =>
                                    keep(
                                        links.map(other => ({
                                            ...other,
                                            featured: other.id === link.id && !link.featured,
                                        }))
                                    ),
                            },
                        ],
                        [
                            {
                                id: 'up',
                                label: say('links_page_move_up_label'),
                                disabled: index === 0,
                                onPress: () => keep(moveLink(links, link.id, -1)),
                            },
                            {
                                id: 'down',
                                label: say('links_page_move_down_label'),
                                disabled: index === links.length - 1,
                                onPress: () => keep(moveLink(links, link.id, 1)),
                            },
                        ],
                        [
                            {
                                id: 'remove',
                                icon: 'trash',
                                label: say('common_remove'),
                                destructive: true,
                                onPress: () => keep(links.filter(({ id }) => id !== link.id)),
                            },
                        ],
                    ]}
                    style={{
                        flexDirection: 'row',
                        alignItems: 'center',
                        gap: 12,
                        minHeight: 60,
                        paddingHorizontal: 16,
                        paddingVertical: 8,
                    }}>
                    <View style={{ flex: 1, gap: 2 }}>
                        <Text
                            numberOfLines={1}
                            style={{
                                color: theme.ink,
                                fontFamily: fontFor(link.featured ? 600 : 400, locale),
                                fontSize: 15,
                                ...contentTextStyle(link.label),
                            }}>
                            {link.label}
                        </Text>
                        <Text
                            numberOfLines={1}
                            style={{
                                color: theme.muted,
                                fontFamily: fontFor(400, locale),
                                fontSize: 13,
                                writingDirection: 'ltr',
                            }}>
                            {link.url.replace(/^(https?:\/\/|mailto:|tel:)/, '').replace(/\/$/, '')}
                        </Text>
                    </View>
                    {link.featured ? (
                        <Text
                            style={{
                                color: theme.muted,
                                fontFamily: fontFor(400, locale),
                                fontSize: 13,
                            }}>
                            {say('links_page_featured_label')}
                        </Text>
                    ) : null}
                </Menu>
            ))}
            {view.canEdit ? (
                <SettingsRow
                    icon={<SolarIcon name="plus" color={theme.muted} size={22} />}
                    label={say('links_page_add_label')}
                    showChevron={false}
                    disabled={busy || links.length >= linksPageLimits.links}
                    onPress={() =>
                        askLabel('', label =>
                            askAddress('', url =>
                                keep([
                                    ...links,
                                    // The server gives a new link its id.
                                    { label, url, featured: false } as LinksPageLink,
                                ])
                            )
                        )
                    }
                />
            ) : links.length === 0 ? (
                <SettingsRow label={say('links_page_links_empty')} />
            ) : null}
        </GroupedSection>
    )
}

function PostsBlock({ view, busy, onSave }: BlockProps) {
    const { say, theme, locale } = useApp()
    const { content } = view.page
    const disabled = busy || !view.canEdit
    const keep = (patch: Partial<LinksPageContent>) => void onSave({ content: patch })
    const countName = (count: number) =>
        count === 0 ? say('image_filter_none') : formatLocaleNumber(locale, count)
    const channels = view.channels.filter(
        ({ id, problem }) => problem !== 'archived' || content.channelIds.includes(id)
    )
    return (
        <>
            <Noted note={say('links_page_posts_note')}>
                <GroupedSection title={say('links_page_posts_heading')}>
                    <MenuRow
                        label={say('links_page_count_label')}
                        value={countName(content.postCount)}
                        disabled={disabled}
                        items={linksPagePostCounts.map(count => ({
                            id: String(count),
                            label: countName(count),
                            selected: count === content.postCount,
                            onPress: () => keep({ postCount: count }),
                        }))}
                    />
                    {content.postCount === 0
                        ? null
                        : channels.map(channel => {
                              const checked = content.channelIds.includes(channel.id)
                              return (
                                  <View key={channel.id} style={{ paddingHorizontal: 16 }}>
                                      <ChoiceRow
                                          label={
                                              channel.problem === null
                                                  ? channel.name
                                                  : `${channel.name}, ${
                                                        channel.problem === 'archived'
                                                            ? say('common_archived')
                                                            : say('links_page_closed_note')
                                                    }`
                                          }
                                          mark={
                                              <ProviderLogo
                                                  profileId={channel.network ?? ''}
                                                  size={20}
                                                  color={theme.ink}
                                              />
                                          }
                                          checked={checked}
                                          disabled={
                                              disabled || channel.problem === 'closed_network'
                                          }
                                          onPress={() =>
                                              keep({
                                                  channelIds: checked
                                                      ? content.channelIds.filter(
                                                            id => id !== channel.id
                                                        )
                                                      : [...content.channelIds, channel.id],
                                              })
                                          }
                                      />
                                  </View>
                              )
                          })}
                </GroupedSection>
            </Noted>
            {content.postCount === 0 || !view.canEdit ? null : (
                <GroupedSection title={say('links_page_choose_label')}>
                    {view.posts.length === 0 ? (
                        <SettingsRow label={say('links_page_posts_empty')} />
                    ) : (
                        view.posts.map(post => {
                            const name = post.label || say('activity_kind_post_label')
                            return (
                                <Menu
                                    key={post.id}
                                    row
                                    label={name}
                                    disabled={disabled}
                                    groups={[
                                        [
                                            {
                                                id: 'pin',
                                                icon: 'pin',
                                                label: say('links_page_pin_label', { name }),
                                                selected: post.pinned,
                                                disabled: post.hidden,
                                                onPress: () =>
                                                    keep({
                                                        pinnedPostId: post.pinned ? null : post.id,
                                                    }),
                                            },
                                            {
                                                id: 'hide',
                                                icon: 'close',
                                                label: say('links_page_hide_label', { name }),
                                                selected: post.hidden,
                                                onPress: () =>
                                                    keep({
                                                        hiddenPostIds: post.hidden
                                                            ? content.hiddenPostIds.filter(
                                                                  id => id !== post.id
                                                              )
                                                            : [...content.hiddenPostIds, post.id],
                                                        ...(post.pinned
                                                            ? { pinnedPostId: null }
                                                            : {}),
                                                    }),
                                            },
                                        ],
                                    ]}
                                    style={{
                                        flexDirection: 'row',
                                        alignItems: 'center',
                                        gap: 12,
                                        minHeight: 52,
                                        paddingHorizontal: 16,
                                        opacity: post.hidden ? 0.55 : 1,
                                    }}>
                                    <Text
                                        numberOfLines={1}
                                        style={{
                                            flex: 1,
                                            color: theme.ink,
                                            fontFamily: fontFor(400, locale),
                                            fontSize: 15,
                                            ...(post.hidden
                                                ? { textDecorationLine: 'line-through' as const }
                                                : {}),
                                            ...contentTextStyle(name),
                                        }}>
                                        {name}
                                    </Text>
                                    {post.pinned ? (
                                        <SolarIcon name="pin" color={theme.muted} size={18} />
                                    ) : null}
                                </Menu>
                            )
                        })
                    )}
                </GroupedSection>
            )}
        </>
    )
}

function LookBlock({ view, busy, onSave }: BlockProps) {
    const { say, theme } = useApp()
    const { content } = view.page
    const disabled = busy || !view.canEdit
    const keep = (patch: Partial<LinksPageContent>) => void onSave({ content: patch })
    return (
        <GroupedSection>
            <MenuRow
                label={say('links_page_look_heading')}
                value={say(appearances[content.appearance])}
                disabled={disabled}
                items={linksPageAppearances.map(appearance => ({
                    id: appearance,
                    label: say(appearances[appearance]),
                    selected: appearance === content.appearance,
                    onPress: () => keep({ appearance }),
                }))}
            />
            <MenuRow
                label={say('links_page_accent_label')}
                value={say(accents[content.accent])}
                disabled={disabled}
                items={(Object.keys(linksPageAccents) as LinksPageAccent[]).map(accent => ({
                    id: accent,
                    label: say(accents[accent]),
                    selected: accent === content.accent,
                    onPress: () => keep({ accent }),
                }))}
                mark={
                    <View
                        style={{
                            width: 16,
                            height: 16,
                            borderRadius: 8,
                            borderWidth: 1,
                            borderColor: theme.border,
                            backgroundColor: linksPageAccents[content.accent],
                        }}
                    />
                }
            />
            <SwitchRow
                label={say('links_page_credit_label')}
                value={content.showCredit}
                disabled={disabled}
                onChange={showCredit => keep({ showCredit })}
            />
            <SwitchRow
                label={say('links_page_indexing_label')}
                value={content.allowIndexing}
                disabled={disabled}
                onChange={allowIndexing => keep({ allowIndexing })}
            />
        </GroupedSection>
    )
}

/** A group with one quiet sentence below it. */
function Noted({ note, children }: { readonly note: string; readonly children: ReactNode }) {
    return (
        <View style={{ gap: 8 }}>
            {children}
            <View style={{ paddingHorizontal: 4 }}>
                <MutedText>{note}</MutedText>
            </View>
        </View>
    )
}

/** A value and the menu it is chosen from, held to its row. */
function MenuRow({
    label,
    value,
    items,
    mark,
    disabled,
}: {
    readonly label: string
    readonly value: string
    readonly items: readonly MenuItem[]
    readonly mark?: ReactNode
    readonly disabled: boolean
}) {
    const { theme, locale } = useApp()
    return (
        <Menu
            row
            label={value === '' ? label : `${label}: ${value}`}
            disabled={disabled}
            groups={[items]}
            style={{
                flexDirection: 'row',
                alignItems: 'center',
                gap: 12,
                minHeight: 52,
                paddingHorizontal: 16,
            }}>
            <Text style={{ color: theme.ink, fontFamily: fontFor(400, locale), fontSize: 15 }}>
                {label}
            </Text>
            <View style={{ flex: 1, alignItems: 'flex-end' }}>
                <Text
                    numberOfLines={1}
                    style={{
                        color: theme.muted,
                        fontFamily: fontFor(400, locale),
                        fontSize: 15,
                        // An address begins with a slash, whatever the language around it.
                        ...(value.startsWith('/')
                            ? { writingDirection: 'ltr' as const }
                            : contentTextStyle(value)),
                    }}>
                    {value}
                </Text>
            </View>
            {mark}
        </Menu>
    )
}

function SwitchRow({
    label,
    note,
    value,
    disabled,
    onChange,
}: {
    readonly label: string
    readonly note?: string
    readonly value: boolean
    readonly disabled: boolean
    readonly onChange: (value: boolean) => void
}) {
    const { theme, locale } = useApp()
    return (
        <View
            style={{
                flexDirection: 'row',
                alignItems: 'center',
                gap: 12,
                minHeight: 56,
                paddingHorizontal: 16,
                paddingVertical: 8,
            }}>
            <View style={{ flex: 1, gap: 2 }}>
                <Text
                    style={{
                        color: theme.ink,
                        fontFamily: fontFor(400, locale),
                        fontSize: 15,
                        lineHeight: 21,
                    }}>
                    {label}
                </Text>
                {note === undefined ? null : <MutedText>{note}</MutedText>}
            </View>
            <Switch
                accessibilityLabel={label}
                value={value}
                disabled={disabled}
                onValueChange={onChange}
                trackColor={{ false: theme.border, true: theme.action }}
                thumbColor={theme.surface}
            />
        </View>
    )
}

function TextRow({
    label,
    saved,
    placeholder,
    maxLength,
    multiline = false,
    editable,
    onSave,
}: {
    readonly label: string
    readonly saved: string
    readonly placeholder?: string
    readonly maxLength: number
    readonly multiline?: boolean
    readonly editable: boolean
    readonly onSave: (text: string) => void
}) {
    const { theme, locale } = useApp()
    const [typed, setTyped] = useState<string | null>(null)
    // Once kept, the field follows the page again.
    useEffect(() => setTyped(null), [saved])
    const text = typed ?? saved
    return (
        <View style={{ paddingHorizontal: 16, paddingVertical: 10, gap: 2 }}>
            <MutedText>{label}</MutedText>
            <TextInput
                accessibilityLabel={label}
                value={text}
                placeholder={placeholder}
                placeholderTextColor={theme.muted}
                maxLength={maxLength}
                multiline={multiline}
                editable={editable}
                returnKeyType={multiline ? undefined : 'done'}
                onChangeText={setTyped}
                onBlur={() => {
                    if (typed !== null && typed.trim() !== saved) onSave(typed.trim())
                    else setTyped(null)
                }}
                style={{
                    minHeight: multiline ? 66 : 28,
                    padding: 0,
                    color: theme.ink,
                    fontFamily: fontFor(400, locale),
                    fontSize: 16,
                    textAlignVertical: multiline ? 'top' : 'center',
                    ...contentTextStyle(text === '' ? placeholder : text),
                }}
            />
        </View>
    )
}
