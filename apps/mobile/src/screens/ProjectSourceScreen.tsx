import type { Project } from '@postdot/client'
import { useRouter } from 'expo-router'
import { useEffect, useState } from 'react'
import { FlatList, Linking, Pressable, RefreshControl, Text, View } from 'react-native'
import { KeyboardAvoidingView } from 'react-native-keyboard-controller'
import { SafeAreaView } from 'react-native-safe-area-context'

import { useBots } from '../components/bots/use-bots'
import { SolarIcon } from '../components/Icon'
import { LoadError } from '../components/LoadError'
import { Toggle } from '../components/primitives/Toggle'
import { SourceMenu, SourceStateLine } from '../components/project/SourceRow'
import { LoadingRow } from '../components/ui'
import { botWords } from '../lib/bot-words'
import {
    documentName,
    inReadingOrder,
    readSource,
    readSources,
    sourcePlace,
    sourceSize,
    type ProjectSource,
    type SourceDocument,
} from '../lib/project-sources'
import { queryKeys } from '../lib/query-cache'
import { useApp } from '../lib/state'
import { contentTextStyle } from '../lib/text-direction'
import { fontFor, RADIUS } from '../lib/theme'
import { useCachedQuery } from '../lib/use-query'
import { useSourceActions } from '../lib/use-source-actions'
import { NoteField } from './ProjectBotsScreen'

/** One source: how it is, whether it is ours, and what was read of it. */
export function ProjectSourceScreen({
    project,
    sourceId,
    onClose,
}: {
    readonly project: Project
    readonly sourceId: string
    readonly onClose: () => void
}) {
    const { say, t, theme, locale, rtl, connection } = useApp()
    const actions = useSourceActions(project.id)
    /** Without bots on this server, there is nobody to publish by itself. */
    const hasBots = useBots().data != null
    const list = useCachedQuery(
        connection === null ? null : queryKeys.projectSources(project.id),
        async signal =>
            (connection === null ? null : await readSources(connection, project.id, signal)) ?? {
                sources: [],
                canManage: false,
            }
    )
    const source = list.data?.sources.find(({ id }) => id === sourceId)
    const canManage = list.data?.canManage === true
    const detail = useCachedQuery(
        connection === null || source === undefined
            ? null
            : `${queryKeys.projectSource(project.id, sourceId)}:${source.lastReadAt}`,
        () => readSource(connection!, project.id, sourceId)
    )
    const reading = source?.state === 'reading'
    const { refresh } = list
    useEffect(() => {
        if (!reading) return
        const timer = setInterval(() => void refresh(), 3_000)
        return () => clearInterval(timer)
    }, [reading, refresh])
    // Removed somewhere else while it was open.
    const gone = list.data !== undefined && source === undefined
    useEffect(() => {
        if (gone) onClose()
    }, [gone, onClose])

    const documents =
        source === undefined || source.kind === 'note'
            ? []
            : source.kind === 'repository'
              ? inReadingOrder(detail.data?.documents ?? [])
              : (detail.data?.documents ?? [])
    return (
        <SafeAreaView
            style={{ flex: 1, backgroundColor: theme.background }}
            edges={['top', 'left', 'right']}>
            <View
                style={{
                    flexDirection: 'row',
                    alignItems: 'center',
                    gap: 8,
                    paddingHorizontal: 12,
                    paddingVertical: 6,
                }}>
                <Pressable
                    accessibilityRole="button"
                    accessibilityLabel={t('common_close')}
                    onPress={onClose}
                    hitSlop={6}
                    style={({ pressed }) => ({
                        width: 48,
                        height: 48,
                        alignItems: 'center',
                        justifyContent: 'center',
                        opacity: pressed ? 0.6 : 1,
                    })}>
                    <SolarIcon
                        name={rtl ? 'chevronRight' : 'chevronLeft'}
                        color={theme.ink}
                        size={24}
                    />
                </Pressable>
                <View style={{ flex: 1 }}>
                    <Text
                        accessibilityRole="header"
                        numberOfLines={1}
                        style={{
                            alignSelf: 'flex-start',
                            color: theme.ink,
                            fontFamily: fontFor(600, locale),
                            fontSize: 19,
                            ...contentTextStyle(source?.name ?? ''),
                        }}>
                        {source?.name ?? ''}
                    </Text>
                </View>
                {source === undefined ? null : (
                    <SourceMenu projectId={project.id} source={source} canManage={canManage} />
                )}
            </View>
            {source === undefined ? (
                <View style={{ padding: 20 }}>
                    {list.error === null ? (
                        <LoadingRow label={t('common_loading')} />
                    ) : (
                        <LoadError query={list} />
                    )}
                </View>
            ) : (
                <KeyboardAvoidingView style={{ flex: 1 }} behavior="padding">
                    <FlatList
                        data={documents}
                        keyExtractor={({ id }) => id}
                        contentContainerStyle={{ paddingHorizontal: 16, paddingBottom: 48 }}
                        keyboardShouldPersistTaps="handled"
                        refreshControl={
                            <RefreshControl
                                refreshing={list.isRefreshing}
                                onRefresh={() => void refresh()}
                                tintColor={theme.action}
                            />
                        }
                        ListHeaderComponent={
                            <View style={{ gap: 14, paddingBottom: 8 }}>
                                <View style={{ paddingHorizontal: 4 }}>
                                    {sourcePlace(source, say) === source.name ? null : (
                                        <Quiet>{sourcePlace(source, say)}</Quiet>
                                    )}
                                    <SourceStateLine source={source} timeZone={project.timeZone} />
                                </View>
                                {hasBots ? (
                                    <Ours
                                        source={source}
                                        canManage={canManage}
                                        onChange={ours => actions.setOurs(source, ours)}
                                    />
                                ) : null}
                                {source.kind === 'note' && detail.data !== undefined ? (
                                    <Note
                                        key={detail.data.text}
                                        text={detail.data.text ?? ''}
                                        canManage={canManage}
                                        onSave={text => actions.write(source, text)}
                                    />
                                ) : null}
                                {documents.length === 0 ? null : (
                                    <View style={{ paddingHorizontal: 4, paddingTop: 6 }}>
                                        <Quiet strong>
                                            {sourceSize(source, say) ??
                                                say('source_read_in_postdot_button')}
                                        </Quiet>
                                    </View>
                                )}
                            </View>
                        }
                        renderItem={({ item, index }) => (
                            <DocumentRow
                                document={item}
                                source={source}
                                projectId={project.id}
                                first={index === 0}
                                last={index === documents.length - 1}
                            />
                        )}
                    />
                </KeyboardAvoidingView>
            )}
        </SafeAreaView>
    )
}

function Quiet({ children, strong }: { readonly children: string; readonly strong?: boolean }) {
    const { theme, locale } = useApp()
    return (
        <Text
            style={{
                color: theme.muted,
                fontFamily: fontFor(strong ? 500 : 400, locale),
                fontSize: 14,
                lineHeight: 20,
            }}>
            {children}
        </Text>
    )
}

/** Whether the people of the project write everything in it, and what that changes. */
function Ours({
    source,
    canManage,
    onChange,
}: {
    readonly source: ProjectSource
    readonly canManage: boolean
    readonly onChange: (ours: boolean) => Promise<boolean>
}) {
    const { say, theme, locale } = useApp()
    const [saving, setSaving] = useState<boolean | null>(null)
    const repository = source.kind === 'repository'
    const words = { bot: botWords(say).bot, level: say('permission_level_alone_label') }
    const ours = saving ?? source.ours
    const about = [
        ...(ours ? [] : [say('source_ours_off_hint', words)]),
        ...(repository ? [say('source_ours_issues_hint', words)] : []),
    ].join(' ')
    return (
        <View style={{ gap: 8 }}>
            <View
                style={{
                    flexDirection: 'row',
                    gap: 16,
                    padding: 14,
                    borderRadius: RADIUS,
                    borderCurve: 'continuous',
                    backgroundColor: theme.surface,
                }}>
                <View style={{ flex: 1, gap: 2 }}>
                    <Text
                        style={{
                            color: theme.ink,
                            fontFamily: fontFor(500, locale),
                            fontSize: 16,
                            lineHeight: 22,
                        }}>
                        {say('source_ours_label')}
                    </Text>
                    <Quiet>
                        {repository
                            ? say('source_ours_repository_description', words)
                            : say('source_ours_description', words)}
                    </Quiet>
                </View>
                <Toggle
                    accessibilityLabel={say('source_ours_label')}
                    value={ours}
                    disabled={!canManage || saving !== null}
                    onValueChange={next => {
                        setSaving(next)
                        void onChange(next).finally(() => setSaving(null))
                    }}
                />
            </View>
            {about === '' ? null : (
                <View style={{ paddingHorizontal: 4 }}>
                    <Quiet>{about}</Quiet>
                </View>
            )}
        </View>
    )
}

/** A note is read first, and written over in its place. */
function Note({
    text,
    canManage,
    onSave,
}: {
    readonly text: string
    readonly canManage: boolean
    readonly onSave: (text: string) => Promise<boolean>
}) {
    const { say, t, theme, locale } = useApp()
    const [draft, setDraft] = useState<string | null>(null)
    const [saving, setSaving] = useState(false)
    if (draft !== null)
        return (
            <NoteField
                value={draft}
                pending={saving}
                yes={say('common_save')}
                no={t('common_cancel')}
                onChange={setDraft}
                onCancel={() => setDraft(null)}
                onSave={next => {
                    setSaving(true)
                    void onSave(next).then(done => {
                        setSaving(false)
                        if (done) setDraft(null)
                    })
                }}
            />
        )
    return (
        <Pressable
            accessibilityRole={canManage ? 'button' : 'text'}
            accessibilityHint={canManage ? say('common_edit') : undefined}
            disabled={!canManage}
            onPress={() => setDraft(text)}
            style={({ pressed }) => ({
                flexDirection: 'row',
                gap: 12,
                padding: 14,
                borderRadius: RADIUS,
                borderCurve: 'continuous',
                backgroundColor: pressed ? theme.recessed : theme.surface,
            })}>
            <Text
                style={{
                    flex: 1,
                    color: theme.ink,
                    fontFamily: fontFor(400, locale),
                    fontSize: 16,
                    lineHeight: 24,
                    ...contentTextStyle(text),
                }}>
                {text}
            </Text>
            {canManage ? <SolarIcon name="pen" color={theme.muted} size={20} /> : null}
        </Pressable>
    )
}

function DocumentRow({
    document,
    source,
    projectId,
    first,
    last,
}: {
    readonly document: SourceDocument
    readonly source: ProjectSource
    readonly projectId: string
    readonly first: boolean
    readonly last: boolean
}) {
    const { say, theme, locale, rtl } = useApp()
    const router = useRouter()
    const inside = source.connectionId != null || source.kind === 'file'
    const name = documentName(document.path, document.title, say)
    return (
        <Pressable
            accessibilityRole={inside ? 'button' : 'link'}
            onPress={() =>
                inside
                    ? router.push({
                          pathname: '/project-source-document',
                          params: {
                              projectId,
                              sourceId: source.id,
                              documentId: document.id,
                          },
                      })
                    : void Linking.openURL(document.address).catch(() => undefined)
            }
            style={({ pressed }) => ({
                flexDirection: 'row',
                alignItems: 'center',
                gap: 12,
                minHeight: 50,
                paddingHorizontal: 14,
                paddingVertical: 10,
                backgroundColor: pressed ? theme.recessed : theme.surface,
                borderTopStartRadius: first ? RADIUS : 0,
                borderTopEndRadius: first ? RADIUS : 0,
                borderBottomStartRadius: last ? RADIUS : 0,
                borderBottomEndRadius: last ? RADIUS : 0,
            })}>
            <View style={{ flex: 1 }}>
                <Text
                    style={{
                        alignSelf: 'flex-start',
                        color: theme.ink,
                        fontFamily: fontFor(400, locale),
                        fontSize: 16,
                        lineHeight: 22,
                        ...contentTextStyle(name),
                    }}>
                    {name}
                </Text>
            </View>
            <SolarIcon name="arrowOut" color={theme.muted} size={18} mirrored={rtl} />
        </Pressable>
    )
}
