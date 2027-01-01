import {
    canDownloadProjectArchive,
    canImportProjectArchive,
    projectArchiveImportSummary,
    projectArchiveSkippedSummary,
    validateProjectArchiveFile,
} from '@postdot/core/project-archive-rules'
import { useEffect, useRef, useState } from 'react'
import { ActivityIndicator, View } from 'react-native'

import { isAuthenticationError } from '../../lib/api'
import { askBefore } from '../../lib/ask'
import {
    archiveRefusal,
    askArchive,
    importArchive,
    isPreparing,
    pickArchive,
    readLastArchive,
    saveArchive,
    type ImportedProject,
} from '../../lib/project-archive'
import { queryCache, queryKeys } from '../../lib/query-cache'
import { refusalWord } from '../../lib/refusals'
import { useApp } from '../../lib/state'
import { useCachedQuery } from '../../lib/use-query'
import { readWorkspaces } from '../../lib/workspaces'
import { SolarIcon } from '../Icon'
import { ActionButton } from '../primitives/ActionButton'
import { BottomSheet } from '../primitives/BottomSheet'
import { GroupedSection } from '../primitives/GroupedSection'
import { SettingsRow } from '../primitives/SettingsRow'
import { showToast } from '../Toast'
import { ErrorBanner, MutedText } from '../ui'
import { useProjectRole } from './use-project-role'

/** How often an archive in the making is looked at, as in Studio. */
const LOOK_AGAIN_MS = 3_000

/** Takes the project away as a file, and makes a new one of such a file. */
export function ArchivesBlock({ onOpened }: { readonly onOpened: () => void }) {
    const { say, theme, client, connection, projectId, projects, renewProjects } = useApp()
    const { setProjectId, expireSession } = useApp()
    const canExport = canDownloadProjectArchive(useProjectRole())
    const workspaces = useCachedQuery(client === null ? null : queryKeys.workspaceList(), () =>
        readWorkspaces(client!)
    )
    const home = projects.find(({ id }) => id === projectId)?.workspaceId ?? null
    const workspace = workspaces.data?.workspaces.find(({ id }) => id === home)
    const canImport = canImportProjectArchive(workspace?.role)

    const key =
        client === null || projectId === null || !canExport
            ? null
            : queryKeys.projectArchive(projectId)
    const query = useCachedQuery(key, () => readLastArchive(client!, projectId!))
    const latest = query.data ?? null
    const preparing = isPreparing(latest)
    /** The archive somebody waits for: it is saved as soon as it is ready. */
    const awaited = useRef<string | null>(null)
    const [busy, setBusy] = useState<'export' | 'import' | null>(null)
    const [error, setError] = useState<string | null>(null)
    const [made, setMade] = useState<ImportedProject | null>(null)

    const refused = (caught: unknown, word = refusalWord) => {
        if (isAuthenticationError(caught)) void expireSession()
        else setError(say(word(caught)))
    }

    async function save(path: string) {
        if (connection === null || projectId === null) return
        setBusy('export')
        try {
            if (await saveArchive(connection, projectId, path))
                showToast(say('project_archive_downloaded_message'))
        } catch {
            // The link may have run out: the next press asks for a new archive.
            setError(say('project_archive_failed_message'))
            void query.refresh()
        } finally {
            setBusy(null)
        }
    }

    const { refresh } = query
    useEffect(() => {
        if (!preparing) return
        const again = setInterval(() => void refresh(), LOOK_AGAIN_MS)
        return () => clearInterval(again)
    }, [preparing, refresh])
    useEffect(() => {
        if (latest === null || latest.id !== awaited.current || isPreparing(latest)) return
        awaited.current = null
        if (latest.downloadUrl !== null) void save(latest.downloadUrl)
        // Only the archive that was awaited starts it.
    }, [latest])

    async function download() {
        if (client === null || projectId === null || key === null) return
        setError(null)
        if (latest?.status === 'ready' && latest.downloadUrl !== null)
            return save(latest.downloadUrl)
        setBusy('export')
        try {
            const asked = await askArchive(client, projectId)
            awaited.current = asked.id
            queryCache.set(key, asked)
            void query.refresh()
        } catch (caught) {
            refused(caught)
        } finally {
            setBusy(null)
        }
    }

    async function choose() {
        setError(null)
        const file = await pickArchive().catch(() => null)
        if (file === null || connection === null) return
        if (validateProjectArchiveFile(file) !== null)
            return setError(say('project_archive_too_large_message'))
        askBefore(
            {
                destructive: false,
                title: say('project_archive_import_title'),
                detail: [
                    say('project_archive_import_dialog_description'),
                    say('project_archive_import_note'),
                ].join('\n\n'),
                yes: say('project_archive_confirm_button'),
                no: say('common_cancel'),
            },
            () => void send(file)
        )
    }

    async function send(file: Parameters<typeof importArchive>[1]) {
        if (connection === null) return
        setBusy('import')
        try {
            setMade(await importArchive(connection, file, home))
            queryCache.invalidate(queryKeys.projectsHome())
            await renewProjects().catch(() => undefined)
        } catch (caught) {
            refused(caught, archiveRefusal)
        } finally {
            setBusy(null)
        }
    }

    if (!canExport && !canImport) return null
    const failed =
        error ?? (latest?.status === 'failed' ? say('project_archive_failed_message') : null)
    const working = <ActivityIndicator color={theme.muted} size="small" />
    return (
        <View style={{ gap: 8 }}>
            <GroupedSection title={say('project_archive_title')}>
                {canExport ? (
                    <SettingsRow
                        icon={
                            preparing || busy === 'export' ? (
                                working
                            ) : (
                                <SolarIcon name="download" color={theme.muted} size={20} />
                            )
                        }
                        label={say('project_archive_export_title')}
                        disabled={preparing || busy !== null}
                        onPress={() => void download()}
                        showChevron={false}
                    />
                ) : null}
                {canImport ? (
                    <SettingsRow
                        icon={
                            busy === 'import' ? (
                                working
                            ) : (
                                <SolarIcon name="upload" color={theme.muted} size={20} />
                            )
                        }
                        label={say('project_archive_import_title')}
                        disabled={busy !== null}
                        onPress={() => void choose()}
                        showChevron={false}
                    />
                ) : null}
            </GroupedSection>
            {failed === null ? (
                <View style={{ paddingHorizontal: 4 }}>
                    <MutedText>
                        {preparing
                            ? say('project_archive_preparing_message')
                            : canExport
                              ? say('project_archive_export_description')
                              : say('project_archive_import_description')}
                    </MutedText>
                </View>
            ) : (
                <ErrorBanner message={failed} />
            )}
            <BottomSheet
                visible={made !== null}
                onClose={() => setMade(null)}
                title={say('project_archive_import_title')}>
                {made === null ? null : (
                    <View style={{ gap: 16 }}>
                        <Outcome made={made} />
                        <ActionButton
                            label={say('project_archive_open_button')}
                            onPress={() => {
                                setMade(null)
                                void setProjectId(made.projectId)
                                onOpened()
                            }}
                        />
                    </View>
                )}
            </BottomSheet>
        </View>
    )
}

/** What was made of an archive, and what it held that was left out. */
function Outcome({ made }: { readonly made: ImportedProject }) {
    const { say } = useApp()
    const { posts, tags, signatures } = projectArchiveImportSummary(made.counts)
    const left = projectArchiveSkippedSummary(made.skipped)
    const sentences = [
        say('project_archive_imported_posts_message', { count: posts }),
        tags > 0 && say('project_archive_imported_tags_message', { count: tags }),
        signatures > 0 && say('project_archive_imported_signatures_message', { count: signatures }),
        left.channels && say('project_archive_skipped_channels_message'),
        left.comments && say('project_archive_skipped_comments_message'),
        left.media && say('project_archive_skipped_media_message'),
        left.feeds && say('project_archive_skipped_feeds_message'),
        left.sourcesPrivate && say('project_archive_skipped_sources_private_message'),
        left.sources && !left.sourcesPrivate && say('project_archive_skipped_sources_message'),
        left.guidelines && say('project_archive_skipped_guidelines_message'),
    ].filter(sentence => sentence !== false)
    return (
        <View style={{ gap: 6 }}>
            {sentences.map(sentence => (
                <MutedText key={sentence}>{sentence}</MutedText>
            ))}
        </View>
    )
}
