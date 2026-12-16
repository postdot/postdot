import { Button } from '@postdot/ui/components/button'
import { Checkbox } from '@postdot/ui/components/checkbox'
import {
    Dialog,
    DialogContent,
    DialogFooter,
    DialogHeader,
    DialogTitle,
} from '@postdot/ui/components/dialog'
import { Field, FieldLabel } from '@postdot/ui/components/field'
import { toast } from '@postdot/ui/components/toast'
import { DownloadMinimalisticIcon } from '@solar-icons/react/linear/download-minimalistic'
import { useQueryClient } from '@tanstack/react-query'
import { useEffect, useRef, useState } from 'react'

import { api, formatApiError } from '@/lib/api'
import { formatDateTime } from '@/lib/format'
import { useLanguage } from '@/lib/i18n'
import { formatMessageNumber } from '@/lib/message-number'
import { buildCsvTemplate, MAX_CSV_IMPORT_BYTES, type CsvImportResult } from '@/lib/post-csv-import'
import { refreshPublicationResources } from '@/lib/project-query-invalidation'
import * as m from '@/paraglide/messages.js'

interface ImportChannel {
    readonly id: string
    readonly name: string
}

export function PostCsvImportDialog({
    channels,
    onOpenChange,
    open,
    projectId,
    timeZone,
}: {
    readonly channels: readonly ImportChannel[]
    readonly onOpenChange: (open: boolean) => void
    readonly open: boolean
    readonly projectId: string
    readonly timeZone: string
}) {
    const { locale } = useLanguage()
    const queryClient = useQueryClient()
    const [csv, setCsv] = useState<string | null>(null)
    const [fileName, setFileName] = useState<string | null>(null)
    const [defaultChannelIds, setDefaultChannelIds] = useState<string[]>([])
    const [preview, setPreview] = useState<CsvImportResult | null>(null)
    const [previewError, setPreviewError] = useState<string | null>(null)
    const [checking, setChecking] = useState(false)
    const [importing, setImporting] = useState(false)
    const previewRun = useRef(0)

    useEffect(() => {
        if (!open) return
        setCsv(null)
        setFileName(null)
        setDefaultChannelIds([])
        setPreview(null)
        setPreviewError(null)
        setChecking(false)
        setImporting(false)
    }, [open])

    useEffect(() => {
        if (csv === null) return
        const run = ++previewRun.current
        setChecking(true)
        setPreviewError(null)
        void api
            .importPostsCsv(projectId, { csv, dryRun: true, defaultChannelIds })
            .then(result => {
                if (previewRun.current === run) setPreview(result)
            })
            .catch((error: unknown) => {
                if (previewRun.current === run) {
                    setPreview(null)
                    setPreviewError(formatApiError(error))
                }
            })
            .finally(() => {
                if (previewRun.current === run) setChecking(false)
            })
    }, [csv, defaultChannelIds, projectId])

    async function chooseFile(file: File | undefined) {
        if (file === undefined) return
        if (file.size > MAX_CSV_IMPORT_BYTES) {
            setPreviewError(m.csv_import_file_too_large())
            return
        }
        setFileName(file.name)
        setCsv(await file.text())
    }

    function downloadTemplate() {
        const url = URL.createObjectURL(
            new Blob([buildCsvTemplate(channels[0]?.name)], { type: 'text/csv;charset=utf-8' })
        )
        try {
            const link = document.createElement('a')
            link.href = url
            link.download = 'postdot-posts-template.csv'
            document.body.append(link)
            link.click()
            link.remove()
        } finally {
            window.setTimeout(() => URL.revokeObjectURL(url), 1000)
        }
    }

    const validCount =
        preview === null ? 0 : preview.rows.filter(row => row.status === 'valid').length

    async function importRows() {
        if (csv === null || validCount === 0 || importing) return
        setImporting(true)
        try {
            const result = await api.importPostsCsv(projectId, {
                csv,
                dryRun: false,
                defaultChannelIds,
            })
            await refreshPublicationResources(queryClient, projectId)
            toast.add({
                title: m.csv_import_title(),
                description: `${m.csv_import_result_created({ count: formatMessageNumber(result.createdCount) })}. ${m.csv_import_result_failed({ count: formatMessageNumber(result.failedCount) })}.`,
                type: result.failedCount > 0 ? 'warning' : 'success',
            })
            if (result.failedCount > 0) {
                // Keep the per-row results visible so the person sees which
                // rows failed and why. The created rows stay imported.
                setPreview(result)
            } else {
                onOpenChange(false)
            }
        } catch (error) {
            toast.add({ title: formatApiError(error), type: 'error' })
        } finally {
            setImporting(false)
        }
    }

    return (
        <Dialog open={open} onOpenChange={onOpenChange}>
            <DialogContent size="form" className="max-h-[90vh] overflow-y-auto">
                <DialogHeader>
                    <DialogTitle>{m.csv_import_title()}</DialogTitle>
                </DialogHeader>
                <p className="text-sm text-muted-foreground">{m.csv_import_description()}</p>
                {/* The sheet's columns are named for a person, not for the storage
                    contract (ADR-103 §1, QA1A-10). The downloaded template keeps its
                    machine-readable header row. */}
                <p className="text-sm text-muted-foreground">{m.csv_import_template_help()}</p>

                <div className="flex flex-wrap items-center gap-2">
                    <Button type="button" variant="outline" onClick={downloadTemplate}>
                        <DownloadMinimalisticIcon aria-hidden="true" />
                        {m.csv_import_download_template()}
                    </Button>
                    <label
                        className="inline-flex cursor-pointer items-center gap-2 rounded-md border border-input bg-background px-3 py-2 text-sm font-medium hover:bg-accent"
                        htmlFor="csv-import-file">
                        {fileName === null
                            ? m.csv_import_choose_file()
                            : `${m.csv_import_change_file()}: ${fileName}`}
                    </label>
                    <input
                        accept=".csv,text/csv"
                        className="sr-only"
                        id="csv-import-file"
                        onChange={event => void chooseFile(event.target.files?.[0])}
                        type="file"
                    />
                </div>

                {channels.length > 0 ? (
                    <Field className="gap-1.5">
                        <FieldLabel>{m.csv_import_default_channels()}</FieldLabel>
                        <div className="flex flex-col gap-1.5">
                            {channels.map(channel => (
                                <label
                                    className="flex cursor-pointer items-center gap-2 text-sm"
                                    key={channel.id}>
                                    <Checkbox
                                        aria-label={channel.name}
                                        checked={defaultChannelIds.includes(channel.id)}
                                        onCheckedChange={checked => {
                                            setDefaultChannelIds(current =>
                                                checked === true
                                                    ? [...current, channel.id]
                                                    : current.filter(id => id !== channel.id)
                                            )
                                        }}
                                    />
                                    {channel.name}
                                </label>
                            ))}
                        </div>
                        <p className="text-xs text-muted-foreground">
                            {m.csv_import_default_channels_help()}
                        </p>
                    </Field>
                ) : null}

                {checking ? (
                    <p className="text-sm text-muted-foreground" role="status">
                        {m.csv_import_checking()}
                    </p>
                ) : null}
                {previewError !== null ? (
                    <p className="text-sm text-destructive" role="alert">
                        {previewError}
                    </p>
                ) : null}

                {preview !== null ? (
                    preview.rows.length === 0 ? (
                        <p className="text-sm text-muted-foreground" role="status">
                            {m.csv_import_no_rows_empty()}
                        </p>
                    ) : (
                        <div className="overflow-x-auto">
                            <table className="w-full text-start text-sm">
                                <thead>
                                    <tr className="border-b text-xs text-muted-foreground">
                                        <th className="py-1.5 pe-2 font-medium" scope="col">
                                            {m.csv_import_column_row_label()}
                                        </th>
                                        <th className="py-1.5 pe-2 font-medium" scope="col">
                                            {m.csv_import_column_text()}
                                        </th>
                                        <th className="py-1.5 pe-2 font-medium" scope="col">
                                            {m.csv_import_column_channels()}
                                        </th>
                                        <th className="py-1.5 pe-2 font-medium" scope="col">
                                            {m.csv_import_column_scheduled()}
                                        </th>
                                        <th className="py-1.5 font-medium" scope="col">
                                            {m.csv_import_column_status()}
                                        </th>
                                    </tr>
                                </thead>
                                <tbody>
                                    {preview.rows.map(row => (
                                        <tr
                                            className="border-b align-top last:border-0"
                                            key={row.rowNumber}>
                                            <td className="py-1.5 pe-2">{row.rowNumber}</td>
                                            <td className="max-w-56 py-1.5 pe-2">
                                                <span className="line-clamp-2">
                                                    {row.textPreview}
                                                </span>
                                                {row.error ? (
                                                    <span className="mt-0.5 block text-xs text-destructive">
                                                        {row.error}
                                                    </span>
                                                ) : null}
                                            </td>
                                            <td className="py-1.5 pe-2">
                                                {row.resolvedChannels
                                                    .map(channel => channel.name)
                                                    .join(', ')}
                                            </td>
                                            <td className="whitespace-nowrap py-1.5 pe-2">
                                                {row.scheduledAt === null
                                                    ? m.csv_import_draft()
                                                    : formatDateTime(
                                                          row.scheduledAt,
                                                          timeZone,
                                                          locale
                                                      )}
                                            </td>
                                            <td className="py-1.5">
                                                {row.status === 'error'
                                                    ? m.csv_import_status_error()
                                                    : row.status === 'created'
                                                      ? m.csv_import_status_created()
                                                      : m.csv_import_status_valid_label()}
                                            </td>
                                        </tr>
                                    ))}
                                </tbody>
                            </table>
                        </div>
                    )
                ) : null}

                <DialogFooter>
                    <Button
                        type="button"
                        variant="ghost"
                        disabled={importing}
                        onClick={() => onOpenChange(false)}>
                        {m.common_cancel()}
                    </Button>
                    <Button
                        type="button"
                        disabled={validCount === 0 || checking || importing}
                        onClick={() => void importRows()}>
                        {importing
                            ? m.csv_import_importing()
                            : m.csv_import_import_button({
                                  count: formatMessageNumber(validCount),
                              })}
                    </Button>
                </DialogFooter>
            </DialogContent>
        </Dialog>
    )
}
