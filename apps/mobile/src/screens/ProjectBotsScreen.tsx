import type { Project } from '@postdot/client'
import { maxPastedFileBytes, projectSourceLimits, readSourceAddress } from '@postdot/core'
import { File } from 'expo-file-system'
import { useRouter } from 'expo-router'
import { Fragment, useEffect, useState, useSyncExternalStore, type ReactNode } from 'react'
import { Pressable, RefreshControl, Text, TextInput, View } from 'react-native'
import { KeyboardAvoidingView } from 'react-native-keyboard-controller'

import { SolarIcon, type IconName } from '../components/Icon'
import { Page } from '../components/PageState'
import { ActionButton } from '../components/primitives/ActionButton'
import { PageScroll } from '../components/primitives/PageScroll'
import { HowTheyWrite } from '../components/project/HowTheyWrite'
import { ServiceMark, SourceMark } from '../components/project/SourceMark'
import { SourceMenu, SourceStateLine } from '../components/project/SourceRow'
import { ServicePanel } from '../components/services/ServicePanel'
import { botWords } from '../lib/bot-words'
import type { Identity } from '../lib/identity'
import {
    readSources,
    removedSources,
    sourcePlace,
    type NewSource,
    type ProjectSource,
} from '../lib/project-sources'
import { queryKeys } from '../lib/query-cache'
import { needsService, serviceNames, type ServiceId } from '../lib/services'
import { useApp } from '../lib/state'
import { studioKey, type StudioMessageKey } from '../lib/studio-messages'
import { contentTextStyle } from '../lib/text-direction'
import { fontFor, RADIUS } from '../lib/theme'
import { useCachedQuery } from '../lib/use-query'
import { useSourceActions } from '../lib/use-source-actions'

/**
 * What the Assistant and the bots of the project read, then how they write. An address is added in the field that is
 * always there; everything else is held to the line of a source.
 */
export function ProjectBotsScreen({
    project,
    onClose,
}: {
    readonly project: Project
    readonly onClose: () => void
}) {
    const { say, t, theme, locale, connection } = useApp()
    const projectId = project.id
    const actions = useSourceActions(projectId)
    /** The service whose panel is open. */
    const [open, setOpen] = useState<{
        readonly service: ServiceId
        readonly reconnect?: boolean
    } | null>(null)
    const query = useCachedQuery(
        connection === null ? null : queryKeys.projectSources(projectId),
        async signal =>
            (connection === null ? null : await readSources(connection, projectId, signal)) ?? {
                sources: [],
                canManage: false,
            }
    )
    const removed = useSyncExternalStore(removedSources.subscribe, removedSources.now)
    // A reading ends on the server: the line follows it.
    const reading = query.data?.sources.some(({ state }) => state === 'reading') === true
    const { refresh } = query
    useEffect(() => {
        if (!reading) return
        const timer = setInterval(() => void refresh(), 3_000)
        return () => clearInterval(timer)
    }, [reading, refresh])

    return (
        <Page title={say('project_bots_tab')} onClose={onClose} query={query}>
            {({ sources, canManage }) => {
                const known = new Set(sources.map(({ id }) => id))
                const rows = [
                    ...sources.map(source => ({ source, gone: false })),
                    ...removed
                        .filter(row => row.projectId === projectId && !known.has(row.source.id))
                        .map(({ source }) => ({ source, gone: true })),
                ].sort((a, b) => a.source.createdAt - b.source.createdAt)
                return (
                    <KeyboardAvoidingView style={{ flex: 1 }} behavior="padding">
                        <PageScroll
                            keyboardShouldPersistTaps="handled"
                            contentContainerStyle={{ padding: 16, paddingBottom: 48, gap: 14 }}
                            refreshControl={
                                <RefreshControl
                                    refreshing={query.isRefreshing}
                                    onRefresh={() => void refresh()}
                                    tintColor={theme.action}
                                />
                            }>
                            <View style={{ gap: 4 }}>
                                <Text
                                    accessibilityRole="header"
                                    style={{
                                        color: theme.ink,
                                        fontFamily: fontFor(600, locale),
                                        fontSize: 17,
                                        lineHeight: 24,
                                    }}>
                                    {say('project_bots_read_title')}
                                </Text>
                                <Muted>
                                    {[
                                        say('source_description', {
                                            bots: botWords(say).bots,
                                            project: project.name,
                                        }),
                                        ...(sources.some(({ address }) => address !== null)
                                            ? [say('source_daily_note')]
                                            : []),
                                    ].join(' ')}
                                </Muted>
                            </View>
                            {canManage ? (
                                <AddAddress
                                    website={(project as Identity).websiteUrl ?? null}
                                    empty={rows.length === 0}
                                    onAdd={actions.add}
                                />
                            ) : null}
                            {rows.length > 0 ? (
                                <Raised>
                                    {rows.map(({ source, gone }) =>
                                        gone ? (
                                            <GoneRow
                                                key={source.id}
                                                name={source.name}
                                                onUndo={() => void actions.restore(source)}
                                            />
                                        ) : (
                                            <SourceRow
                                                key={source.id}
                                                project={project}
                                                source={source}
                                                canManage={canManage}
                                                onRead={() => void actions.read(source)}
                                                onService={setOpen}
                                            />
                                        )
                                    )}
                                </Raised>
                            ) : canManage ? null : (
                                <Muted>{say('source_empty_message')}</Muted>
                            )}
                            {canManage ? (
                                <AddWords
                                    onAdd={actions.add}
                                    onService={service => setOpen({ service })}
                                />
                            ) : null}
                            {canManage && open !== null ? (
                                <Raised>
                                    <View style={{ gap: 12, padding: 14, paddingTop: 6 }}>
                                        <View
                                            style={{
                                                flexDirection: 'row',
                                                alignItems: 'center',
                                                gap: 12,
                                                minHeight: 48,
                                            }}>
                                            <ServiceMark service={open.service} color={theme.ink} />
                                            <View style={{ flex: 1 }}>
                                                <Name>{serviceNames[open.service]}</Name>
                                                <Muted>
                                                    {say('service_scope_label', {
                                                        project: project.name,
                                                    })}
                                                </Muted>
                                            </View>
                                            <Pressable
                                                accessibilityRole="button"
                                                accessibilityLabel={t('common_close')}
                                                hitSlop={6}
                                                onPress={() => setOpen(null)}
                                                style={{
                                                    width: 44,
                                                    height: 44,
                                                    alignItems: 'center',
                                                    justifyContent: 'center',
                                                    marginEnd: -10,
                                                }}>
                                                <SolarIcon
                                                    name="close"
                                                    size={20}
                                                    color={theme.muted}
                                                />
                                            </Pressable>
                                        </View>
                                        <ServicePanel
                                            key={`${open.service}:${open.reconnect ?? false}`}
                                            project={project}
                                            service={open.service}
                                            sources={sources}
                                            reconnect={open.reconnect ?? false}
                                            onGiven={() => void refresh()}
                                        />
                                    </View>
                                </Raised>
                            ) : null}
                            <HowTheyWrite projectId={projectId} />
                        </PageScroll>
                    </KeyboardAvoidingView>
                )
            }}
        </Page>
    )
}

function Muted({ children }: { readonly children: string }) {
    const { theme, locale, rtl } = useApp()
    return (
        <Text
            style={{
                // A sentence may begin with a name written the other way.
                writingDirection: rtl ? 'rtl' : 'ltr',
                color: theme.muted,
                fontFamily: fontFor(400, locale),
                fontSize: 14,
                lineHeight: 20,
            }}>
            {children}
        </Text>
    )
}

function Raised({ children }: { readonly children: ReactNode }) {
    const { theme } = useApp()
    return (
        <View
            style={{
                paddingVertical: 4,
                borderRadius: RADIUS,
                borderCurve: 'continuous',
                backgroundColor: theme.surface,
            }}>
            {children}
        </View>
    )
}

function Name({ children, lines }: { readonly children: string; readonly lines?: number }) {
    const { theme, locale } = useApp()
    return (
        <Text
            numberOfLines={lines}
            style={{
                alignSelf: 'flex-start',
                color: theme.ink,
                fontFamily: fontFor(500, locale),
                fontSize: 16,
                lineHeight: 22,
                ...contentTextStyle(children),
            }}>
            {children}
        </Text>
    )
}

function SourceRow({
    project,
    source,
    canManage,
    onRead,
    onService,
}: {
    readonly project: Project
    readonly source: ProjectSource
    readonly canManage: boolean
    readonly onRead: () => void
    readonly onService: (open: { readonly service: ServiceId; readonly reconnect: boolean }) => void
}) {
    const { say, theme } = useApp()
    const router = useRouter()
    const place = sourcePlace(source, say)
    const needs = needsService(source)
    return (
        <View style={{ flexDirection: 'row', alignItems: 'center', paddingEnd: 6 }}>
            <Pressable
                accessibilityRole="button"
                onPress={() =>
                    router.push({
                        pathname: '/project-source',
                        params: { projectId: project.id, sourceId: source.id },
                    })
                }
                style={({ pressed }) => ({
                    flex: 1,
                    flexDirection: 'row',
                    gap: 14,
                    paddingStart: 14,
                    paddingVertical: 12,
                    opacity: pressed ? 0.6 : 1,
                })}>
                <View style={{ paddingTop: 1 }}>
                    <SourceMark kind={source.kind} address={source.address} color={theme.ink} />
                </View>
                <View style={{ flex: 1, gap: 1 }}>
                    <Name lines={2}>{source.name}</Name>
                    {place === source.name ? null : <Muted>{place}</Muted>}
                    <SourceStateLine source={source} timeZone={project.timeZone} />
                    {canManage && source.state === 'failed' && source.address !== null ? (
                        <ActionButton
                            variant="secondary"
                            label={
                                needs === null
                                    ? say('source_read_again_button')
                                    : needs.expired
                                      ? say('service_reconnect_button')
                                      : say('provider_connect_title', { provider: 'GitHub' })
                            }
                            style={{ alignSelf: 'flex-start', marginTop: 8 }}
                            onPress={
                                needs === null
                                    ? onRead
                                    : () =>
                                          onService({
                                              service: needs.service,
                                              reconnect: needs.expired,
                                          })
                            }
                        />
                    ) : null}
                </View>
            </Pressable>
            <SourceMenu projectId={project.id} source={source} canManage={canManage} />
        </View>
    )
}

/** It is gone, and one gesture brings it back. */
function GoneRow({ name, onUndo }: { readonly name: string; readonly onUndo: () => void }) {
    const { say } = useApp()
    return (
        <View
            accessibilityLiveRegion="polite"
            style={{
                flexDirection: 'row',
                flexWrap: 'wrap',
                alignItems: 'center',
                columnGap: 12,
                minHeight: 56,
                paddingStart: 14,
                paddingEnd: 6,
            }}>
            <View style={{ flexGrow: 1, flexShrink: 1 }}>
                <Muted>{say('source_removed_message', { name })}</Muted>
            </View>
            <ActionButton variant="ghost" label={say('common_undo')} onPress={onUndo} />
        </View>
    )
}

/** The field, and under it what the address is before it is added. */
function AddAddress({
    website,
    empty,
    onAdd,
}: {
    /** The website of the project, offered while there is nothing yet. */
    readonly website: string | null
    readonly empty: boolean
    readonly onAdd: (source: NewSource) => Promise<boolean>
}) {
    const { say, theme, locale, rtl } = useApp()
    const [typed, setTyped] = useState('')
    const [whole, setWhole] = useState(true)
    const [focused, setFocused] = useState(false)
    const [pending, setPending] = useState(false)
    const [wrong, setWrong] = useState(false)
    const found = readSourceAddress(typed)
    const site = website === null ? null : readSourceAddress(website)

    async function add(source: NewSource): Promise<void> {
        setPending(true)
        if (await onAdd(source)) {
            setTyped('')
            setWhole(true)
        }
        setPending(false)
    }
    function submit() {
        if (pending || typed.trim() === '') return
        if (found === null) return setWrong(true)
        void add(
            found.kind === 'repository'
                ? { kind: 'repository', address: found.address }
                : found.page === null || whole
                  ? { kind: 'site', address: found.site }
                  : { kind: 'page', address: found.page }
        )
    }
    return (
        <View style={{ gap: 14 }}>
            <View
                style={{
                    flexDirection: rtl && typed !== '' ? 'row-reverse' : 'row',
                    alignItems: 'center',
                    gap: 6,
                    minHeight: 56,
                    paddingStart: 4,
                    paddingEnd: 6,
                    borderWidth: 1,
                    borderColor: wrong ? theme.danger : focused ? theme.accent : theme.border,
                    borderRadius: RADIUS,
                    borderCurve: 'continuous',
                    backgroundColor: theme.surface,
                }}>
                <TextInput
                    accessibilityLabel={say('source_address_label')}
                    placeholder={say('source_address_label')}
                    placeholderTextColor={theme.muted}
                    autoCapitalize="none"
                    autoComplete="url"
                    autoCorrect={false}
                    keyboardType="url"
                    returnKeyType="done"
                    submitBehavior="submit"
                    value={typed}
                    onChangeText={text => {
                        setTyped(text)
                        setWrong(false)
                    }}
                    onSubmitEditing={submit}
                    onFocus={() => setFocused(true)}
                    onBlur={() => setFocused(false)}
                    style={{
                        flex: 1,
                        minHeight: 48,
                        paddingHorizontal: 10,
                        color: theme.ink,
                        fontFamily: fontFor(400, locale),
                        fontSize: 16,
                        ...(typed === ''
                            ? contentTextStyle(say('source_address_label'))
                            : { writingDirection: 'ltr' as const, textAlign: 'left' as const }),
                    }}
                />
                <ActionButton
                    variant={found === null ? 'secondary' : 'primary'}
                    label={say('common_add')}
                    disabled={pending || typed.trim() === ''}
                    onPress={submit}
                />
            </View>
            {wrong ? (
                <Text
                    accessibilityLiveRegion="polite"
                    style={{
                        color: theme.danger,
                        fontFamily: fontFor(400, locale),
                        fontSize: 14,
                        lineHeight: 20,
                    }}>
                    {say('source_error_address_message')}
                </Text>
            ) : null}
            {found !== null ? (
                <Raised>
                    <View
                        accessibilityLiveRegion="polite"
                        style={{ flexDirection: 'row', gap: 14, padding: 14, paddingVertical: 10 }}>
                        <View style={{ paddingTop: 1 }}>
                            <SourceMark
                                kind={found.kind === 'repository' ? 'repository' : 'site'}
                                address={found.kind === 'repository' ? found.address : found.site}
                                color={theme.ink}
                            />
                        </View>
                        <View style={{ flex: 1, gap: 1 }}>
                            <Name>
                                {found.kind === 'repository'
                                    ? say('source_repository_label', {
                                          service: found.service === 'github' ? 'GitHub' : 'GitLab',
                                      })
                                    : say('source_site_label')}
                            </Name>
                            <Muted>
                                {found.kind === 'repository'
                                    ? say('source_repository_note')
                                    : found.host}
                            </Muted>
                            {found.kind === 'web' && found.page !== null ? (
                                <WholeOrPage whole={whole} onChange={setWhole} />
                            ) : null}
                        </View>
                    </View>
                </Raised>
            ) : empty && site?.kind === 'web' ? (
                <Raised>
                    <View
                        style={{
                            flexDirection: 'row',
                            alignItems: 'center',
                            gap: 14,
                            paddingStart: 14,
                            paddingEnd: 8,
                            paddingVertical: 8,
                        }}>
                        <SourceMark kind="site" address={site.site} color={theme.ink} />
                        <View style={{ flex: 1 }}>
                            <Name lines={1}>{site.host}</Name>
                            <Muted>{say('source_project_site_label')}</Muted>
                        </View>
                        <ActionButton
                            variant="secondary"
                            label={say('common_add')}
                            accessibilityLabel={`${say('common_add')}, ${site.host}`}
                            disabled={pending}
                            onPress={() => void add({ kind: 'site', address: site.site })}
                        />
                    </View>
                </Raised>
            ) : null}
        </View>
    )
}

/** The address leads to one page: the whole site, or that page only. */
function WholeOrPage({
    whole,
    onChange,
}: {
    readonly whole: boolean
    readonly onChange: (whole: boolean) => void
}) {
    const { say, theme, locale } = useApp()
    const option = (value: boolean, label: string) => (
        <Pressable
            accessibilityRole="radio"
            accessibilityState={{ selected: whole === value }}
            onPress={() => onChange(value)}
            style={{
                flex: 1,
                minHeight: 44,
                alignItems: 'center',
                justifyContent: 'center',
                paddingHorizontal: 8,
                paddingVertical: 6,
                borderRadius: RADIUS,
                backgroundColor: whole === value ? theme.action : 'transparent',
            }}>
            <Text
                style={{
                    color: whole === value ? theme.actionInk : theme.muted,
                    textAlign: 'center',
                    fontFamily: fontFor(500, locale),
                    fontSize: 14,
                }}>
                {label}
            </Text>
        </Pressable>
    )
    return (
        <View
            accessibilityRole="radiogroup"
            accessibilityLabel={say('source_site_label')}
            style={{
                flexDirection: 'row',
                gap: 2,
                marginTop: 10,
                borderRadius: RADIUS,
                backgroundColor: theme.selected,
            }}>
            {option(true, say('source_whole_site_label'))}
            {option(false, say('source_one_page_label'))}
        </View>
    )
}

/** A file, a note, or a service to connect: what has no address to write. */
function AddWords({
    onAdd,
    onService,
}: {
    readonly onAdd: (source: NewSource) => Promise<boolean>
    readonly onService: (service: ServiceId) => void
}) {
    const { say, t, theme, locale } = useApp()
    const [note, setNote] = useState<string | null>(null)
    const [pending, setPending] = useState(false)
    const [problem, setProblem] = useState<StudioMessageKey | null>(null)

    async function add(source: NewSource): Promise<boolean> {
        setPending(true)
        setProblem(null)
        const done = await onAdd(source)
        setPending(false)
        return done
    }
    async function send() {
        const picked = await File.pickFileAsync({
            mimeTypes: ['text/*', 'application/pdf'],
        }).catch(() => null)
        if (picked === null || picked.canceled) return
        const file = picked.result
        if (file.size > maxPastedFileBytes)
            return setProblem(studioKey('source_error_large_message'))
        await add({ file: { name: file.name, base64: await file.base64() } })
    }
    const icon = (name: IconName) => <SolarIcon name={name} color={theme.muted} size={20} />
    const choice = (mark: ReactNode, label: string, onPress: () => void) => (
        <Pressable
            accessibilityRole="button"
            disabled={pending}
            onPress={onPress}
            style={({ pressed }) => ({
                flexDirection: 'row',
                alignItems: 'center',
                gap: 8,
                minHeight: 48,
                paddingHorizontal: 8,
                opacity: pressed || pending ? 0.6 : 1,
            })}>
            {mark}
            <Text style={{ color: theme.muted, fontFamily: fontFor(500, locale), fontSize: 15 }}>
                {label}
            </Text>
        </Pressable>
    )
    if (note !== null)
        return (
            <NoteField
                value={note}
                pending={pending}
                yes={say('common_add')}
                no={t('common_cancel')}
                onChange={setNote}
                onCancel={() => setNote(null)}
                onSave={text =>
                    void add({ kind: 'note', text }).then(done => done && setNote(null))
                }
            />
        )
    return (
        <View>
            {problem === null ? null : <Muted>{say(problem)}</Muted>}
            <View style={{ flexDirection: 'row', flexWrap: 'wrap', columnGap: 12 }}>
                {choice(icon('paperclip'), say('source_file_label'), () => void send())}
                {choice(icon('note'), say('source_note_label'), () => setNote(''))}
                {(Object.keys(serviceNames) as ServiceId[]).map(service => (
                    <Fragment key={service}>
                        {choice(
                            <ServiceMark service={service} color={theme.muted} />,
                            serviceNames[service],
                            () => onService(service)
                        )}
                    </Fragment>
                ))}
            </View>
        </View>
    )
}

/** A note, written in its place. */
export function NoteField({
    value,
    pending,
    yes,
    no,
    onChange,
    onCancel,
    onSave,
}: {
    readonly value: string
    readonly pending: boolean
    readonly yes: string
    readonly no: string
    readonly onChange: (text: string) => void
    readonly onCancel: () => void
    readonly onSave: (text: string) => void
}) {
    const { say, theme, locale } = useApp()
    return (
        <Raised>
            <View style={{ gap: 10, padding: 12 }}>
                <TextInput
                    autoFocus
                    multiline
                    accessibilityLabel={say('source_note_label')}
                    placeholder={say('source_note_hint')}
                    placeholderTextColor={theme.muted}
                    maxLength={projectSourceLimits.maxNoteChars}
                    value={value}
                    onChangeText={onChange}
                    style={{
                        minHeight: 110,
                        maxHeight: 320,
                        padding: 12,
                        borderRadius: RADIUS,
                        backgroundColor: theme.recessed,
                        color: theme.ink,
                        fontFamily: fontFor(400, locale),
                        fontSize: 16,
                        lineHeight: 23,
                        textAlignVertical: 'top',
                        ...contentTextStyle(value || say('source_note_hint')),
                    }}
                />
                <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8 }}>
                    <ActionButton
                        label={yes}
                        disabled={pending || value.trim() === ''}
                        onPress={() => onSave(value.trim())}
                    />
                    <ActionButton variant="ghost" label={no} onPress={onCancel} />
                </View>
            </View>
        </Raised>
    )
}
