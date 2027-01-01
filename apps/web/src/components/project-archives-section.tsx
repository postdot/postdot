import {
    projectArchiveImportErrorKind,
    projectArchiveImportSummary,
    projectArchiveSkippedSummary,
    validateProjectArchiveFile,
    type ProjectArchiveImportErrorKind,
} from '@postdot/core/project-archive-rules'
import { Button } from '@postdot/ui/components/button'
import {
    Dialog,
    DialogContent,
    DialogDescription,
    DialogFooter,
    DialogHeader,
    DialogTitle,
} from '@postdot/ui/components/dialog'
import { toast } from '@postdot/ui/components/toast'
import { DownloadMinimalisticIcon } from '@solar-icons/react/linear/download-minimalistic'
import { UploadMinimalisticIcon } from '@solar-icons/react/linear/upload-minimalistic'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import { useNavigate } from '@tanstack/react-router'
import { useCallback, useEffect, useRef, useState, type ReactNode } from 'react'

import {
    SettingsCard,
    SettingsSection,
    SettingsRow,
    SettingsStatusLine,
} from '@/components/settings-layout'
import { api, formatApiError, type ProjectArchiveImportResult, type ProjectExport } from '@/lib/api'
import { useLanguage } from '@/lib/i18n'
import { downloadFile } from '@/lib/manual-publication-media'
import * as m from '@/paraglide/messages.js'

type ArchiveStatusMessage = {
    readonly tone: 'status' | 'alert'
    readonly text: string
}

/**
 * The two archive rows of Project settings, above the Danger zone: download
 * this project as an archive, and import an archive as a new project. A
 * person without editor access never gets the download row, and only a
 * workspace owner or administrator gets the import row, matching the API.
 * The download button keeps its label while the archive is prepared; the
 * preparing state rides on `aria-busy` and the status line under the rows.
 */
export function ProjectArchivesSectionView({
    canExport,
    canImport,
    downloading,
    onDownload,
    onImport,
    preparing,
    statusMessage,
}: {
    readonly canExport: boolean
    readonly canImport: boolean
    readonly downloading: boolean
    readonly onDownload: () => void
    readonly onImport: () => void
    readonly preparing: boolean
    readonly statusMessage: ArchiveStatusMessage | null
}) {
    useLanguage()
    const busy = preparing || downloading
    return (
        <SettingsSection id="project-archive" title={m.project_archive_title()}>
            <SettingsCard>
                {canExport ? (
                    <SettingsRow
                        icon={<DownloadMinimalisticIcon aria-hidden="true" />}
                        title={m.project_archive_export_title()}
                        description={m.project_archive_export_description()}
                        control={
                            <Button
                                variant="outline"
                                aria-busy={busy}
                                disabled={busy}
                                onClick={onDownload}>
                                {m.project_archive_export_button()}
                            </Button>
                        }
                    />
                ) : null}
                {canImport ? (
                    <SettingsRow
                        icon={<UploadMinimalisticIcon aria-hidden="true" />}
                        title={m.project_archive_import_title()}
                        description={m.project_archive_import_description()}
                        control={
                            <Button variant="outline" onClick={onImport}>
                                {m.project_archive_import_button()}
                            </Button>
                        }
                    />
                ) : null}
                {statusMessage !== null ? (
                    <div className="px-4 pb-3">
                        <SettingsStatusLine warning={statusMessage.tone === 'alert'}>
                            {statusMessage.text}
                        </SettingsStatusLine>
                    </div>
                ) : null}
            </SettingsCard>
        </SettingsSection>
    )
}

function importErrorText(error: unknown): string {
    const kind: ProjectArchiveImportErrorKind = projectArchiveImportErrorKind(error)
    switch (kind) {
        case 'too_large':
            return m.project_archive_too_large_message()
        case 'too_many_files':
            return m.project_archive_too_many_files_message()
        case 'not_archive':
            return m.project_archive_not_archive_message()
        case 'newer_version':
            return m.project_archive_newer_message()
        case 'damaged':
            return m.project_archive_damaged_message()
        case 'empty':
            return m.project_archive_empty_message()
        case 'forbidden':
            return m.project_archive_forbidden_message()
        case 'failed':
            return formatApiError(error)
    }
}

/** The import dialog shell; its panel content is `ProjectArchiveImportDialogBody`. */
export function ProjectArchiveImportDialogView({
    busy,
    errorMessage,
    onConfirmImport,
    onOpenChange,
    onOpenProject,
    open,
    result,
}: {
    readonly busy: boolean
    readonly errorMessage: string | null
    readonly onConfirmImport: (file: File) => void
    readonly onOpenChange: (open: boolean) => void
    readonly onOpenProject: () => void
    readonly open: boolean
    readonly result: ProjectArchiveImportResult | null
}) {
    useLanguage()
    return (
        <Dialog
            open={open}
            onOpenChange={next => {
                if (!busy) onOpenChange(next)
            }}>
            <DialogContent size="form" className="max-h-[90vh] overflow-y-auto">
                <ProjectArchiveImportDialogBody
                    busy={busy}
                    errorMessage={errorMessage}
                    onConfirmImport={onConfirmImport}
                    onOpenChange={onOpenChange}
                    onOpenProject={onOpenProject}
                    result={result}
                />
            </DialogContent>
        </Dialog>
    )
}

/**
 * Import confirmation: choose an archive file, then confirm. The result
 * stays in the dialog: what was recreated, and what the archive carried
 * that an import does not recreate, each in plain words. The panel unmounts
 * when the dialog closes, so the chosen file starts empty on the next open.
 */
export function ProjectArchiveImportDialogBody({
    busy,
    errorMessage,
    onConfirmImport,
    onOpenChange,
    onOpenProject,
    result,
}: {
    readonly busy: boolean
    readonly errorMessage: string | null
    readonly onConfirmImport: (file: File) => void
    readonly onOpenChange: (open: boolean) => void
    readonly onOpenProject: () => void
    readonly result: ProjectArchiveImportResult | null
}) {
    useLanguage()
    const [file, setFile] = useState<File | null>(null)
    const [fileError, setFileError] = useState<'too_large' | null>(null)

    function chooseFile(next: File | undefined) {
        if (next === undefined) return
        if (validateProjectArchiveFile(next) === 'too_large') {
            setFile(null)
            setFileError('too_large')
            return
        }
        setFileError(null)
        setFile(next)
    }

    const summary = result === null ? null : projectArchiveImportSummary(result.counts)
    const skipped = result === null ? null : projectArchiveSkippedSummary(result.skipped)

    return (
        <>
            <DialogHeader>
                <DialogTitle>{m.project_archive_import_title()}</DialogTitle>
            </DialogHeader>
            <DialogDescription>{m.project_archive_import_dialog_description()}</DialogDescription>
            <p className="text-sm text-muted-foreground">{m.project_archive_import_note()}</p>
            <p className="text-sm text-muted-foreground">{m.project_archive_import_limit_note()}</p>

            <div className="flex flex-wrap items-center gap-2">
                <label
                    className="inline-flex cursor-pointer items-center gap-2 rounded-md border border-input bg-background px-3 py-2 text-sm font-medium hover:bg-accent"
                    htmlFor="project-archive-import-file">
                    {file === null
                        ? m.project_archive_choose_file_label()
                        : `${m.project_archive_change_file_label()}: ${file.name}`}
                </label>
                <input
                    accept=".zip,application/zip"
                    className="sr-only"
                    id="project-archive-import-file"
                    onChange={event => chooseFile(event.target.files?.[0])}
                    type="file"
                />
            </div>

            {fileError !== null ? (
                <p className="text-sm text-destructive-foreground" role="alert">
                    {m.project_archive_too_large_message()}
                </p>
            ) : null}
            {errorMessage !== null ? (
                <p className="text-sm text-destructive-foreground" role="alert">
                    {errorMessage}
                </p>
            ) : null}

            {result !== null && summary !== null && skipped !== null ? (
                <div className="space-y-1.5 text-sm" role="status">
                    <p>{m.project_archive_imported_posts_message({ count: summary.posts })}</p>
                    {summary.tags > 0 ? (
                        <p>{m.project_archive_imported_tags_message({ count: summary.tags })}</p>
                    ) : null}
                    {summary.signatures > 0 ? (
                        <p>
                            {m.project_archive_imported_signatures_message({
                                count: summary.signatures,
                            })}
                        </p>
                    ) : null}
                    {skipped.channels ? (
                        <p className="text-muted-foreground">
                            {m.project_archive_skipped_channels_message()}
                        </p>
                    ) : null}
                    {skipped.comments ? (
                        <p className="text-muted-foreground">
                            {m.project_archive_skipped_comments_message()}
                        </p>
                    ) : null}
                    {skipped.media ? (
                        <p className="text-muted-foreground">
                            {m.project_archive_skipped_media_message()}
                        </p>
                    ) : null}
                    {skipped.sourcesPrivate ? (
                        <p className="text-muted-foreground">
                            {m.project_archive_skipped_sources_private_message()}
                        </p>
                    ) : null}
                    {skipped.sources && !skipped.sourcesPrivate ? (
                        <p className="text-muted-foreground">
                            {m.project_archive_skipped_sources_message()}
                        </p>
                    ) : null}
                    {skipped.guidelines ? (
                        <p className="text-muted-foreground">
                            {m.project_archive_skipped_guidelines_message()}
                        </p>
                    ) : null}
                    {skipped.feeds ? (
                        <p className="text-muted-foreground">
                            {m.project_archive_skipped_feeds_message()}
                        </p>
                    ) : null}
                </div>
            ) : null}

            <DialogFooter>
                {result !== null ? (
                    <Button type="button" onClick={onOpenProject}>
                        {m.project_archive_open_button()}
                    </Button>
                ) : (
                    <>
                        <Button
                            type="button"
                            variant="ghost"
                            disabled={busy}
                            onClick={() => onOpenChange(false)}>
                            {m.common_cancel()}
                        </Button>
                        <Button
                            type="button"
                            aria-busy={busy}
                            disabled={file === null || busy}
                            onClick={() => {
                                if (file !== null) onConfirmImport(file)
                            }}>
                            {m.project_archive_confirm_button()}
                        </Button>
                    </>
                )}
            </DialogFooter>
        </>
    )
}

/**
 * Owns the archive reads and writes for a project: the newest requested
 * archive (polled while it is prepared, downloaded when it is ready), and
 * the import that recreates an archive as a new project.
 */
export function ProjectArchivesSection({
    canExport,
    canImport,
    projectId,
    workspaceId,
}: {
    readonly canExport: boolean
    readonly canImport: boolean
    readonly projectId: string
    readonly workspaceId: string | null
}) {
    useLanguage()
    const queryClient = useQueryClient()
    const navigate = useNavigate()
    const exportsQuery = useQuery({
        queryKey: ['project-exports', projectId],
        queryFn: () => api.listProjectExports(projectId),
        enabled: canExport,
        retry: false,
        refetchInterval: query => {
            const first = query.state.data?.exports[0]
            return first !== undefined && ['queued', 'running'].includes(first.status)
                ? 3000
                : false
        },
    })
    const latest: ProjectExport | null = exportsQuery.data?.exports[0] ?? null
    const preparing = latest?.status === 'queued' || latest?.status === 'running'
    const [downloading, setDownloading] = useState(false)
    const [statusError, setStatusError] = useState<string | null>(null)
    const pendingDownloadId = useRef<string | null>(null)
    const [importOpen, setImportOpen] = useState(false)
    const [importing, setImporting] = useState(false)
    const [importError, setImportError] = useState<unknown>(null)
    const [importResult, setImportResult] = useState<ProjectArchiveImportResult | null>(null)

    const download = useCallback(
        async (ready: ProjectExport) => {
            if (ready.downloadUrl === null) return
            setDownloading(true)
            setStatusError(null)
            try {
                const fetched = await api.fetchProjectArchiveDownload(
                    ready.downloadUrl,
                    `postdot-${projectId}.zip`
                )
                const url = URL.createObjectURL(fetched.blob)
                try {
                    downloadFile(url, fetched.filename)
                } finally {
                    window.setTimeout(() => URL.revokeObjectURL(url), 1000)
                }
                toast.add({ title: m.project_archive_downloaded_message(), type: 'success' })
            } catch (caught) {
                setStatusError(formatApiError(caught))
                await exportsQuery.refetch()
            } finally {
                setDownloading(false)
            }
        },
        [exportsQuery, projectId]
    )

    // A download the person asked for starts saving itself once its archive
    // is ready; the ref clears first so a poll cannot start it twice.
    useEffect(() => {
        if (pendingDownloadId.current === null || latest?.id !== pendingDownloadId.current) return
        if (latest.status === 'ready' && latest.downloadUrl !== null) {
            pendingDownloadId.current = null
            void download(latest)
        } else if (latest.status === 'failed') {
            pendingDownloadId.current = null
        }
    }, [download, latest])

    async function requestDownload() {
        if (latest?.status === 'ready' && latest.downloadUrl !== null) {
            await download(latest)
            return
        }
        if (preparing) return
        setStatusError(null)
        try {
            const created = await api.createProjectExport(projectId)
            pendingDownloadId.current = created.id
            queryClient.setQueryData<{ readonly exports: readonly ProjectExport[] }>(
                ['project-exports', projectId],
                current =>
                    current === undefined
                        ? { exports: [created] }
                        : {
                              exports: [
                                  created,
                                  ...current.exports.filter(item => item.id !== created.id),
                              ],
                          }
            )
        } catch (caught) {
            setStatusError(formatApiError(caught))
        }
    }

    async function confirmImport(file: File) {
        setImporting(true)
        setImportError(null)
        try {
            const result = await api.importProjectArchive({
                archive: file,
                ...(workspaceId === null ? {} : { workspaceId }),
            })
            setImportResult(result)
            await queryClient.invalidateQueries({ queryKey: ['projects'] })
        } catch (caught) {
            setImportError(caught)
        } finally {
            setImporting(false)
        }
    }

    function openImportDialog() {
        setImportResult(null)
        setImportError(null)
        setImportOpen(true)
    }

    if (!canExport && !canImport) return null

    const statusMessage: ArchiveStatusMessage | null =
        statusError !== null
            ? { tone: 'alert', text: statusError }
            : preparing
              ? { tone: 'status', text: m.project_archive_preparing_message() }
              : latest?.status === 'failed'
                ? { tone: 'alert', text: m.project_archive_failed_message() }
                : null

    const dialog: ReactNode = (
        <ProjectArchiveImportDialogView
            busy={importing}
            errorMessage={importError === null ? null : importErrorText(importError)}
            onConfirmImport={file => void confirmImport(file)}
            onOpenChange={setImportOpen}
            onOpenProject={() => {
                if (importResult === null) return
                setImportOpen(false)
                void navigate({
                    to: '/dashboard/projects/$projectId/overview',
                    params: { projectId: importResult.projectId },
                })
            }}
            open={importOpen}
            result={importResult}
        />
    )

    return (
        <>
            <ProjectArchivesSectionView
                canExport={canExport}
                canImport={canImport}
                downloading={downloading}
                onDownload={() => void requestDownload()}
                onImport={openImportDialog}
                preparing={preparing}
                statusMessage={statusMessage}
            />
            {dialog}
        </>
    )
}
