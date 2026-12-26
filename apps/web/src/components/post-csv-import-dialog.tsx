import {
    buildCsvTemplate,
    csvDateFormatReady,
    csvMediaColumnHasValues,
    excludeCsvRows,
    MAX_CSV_IMPORT_BYTES,
    remapCsvRowNumbers,
    type CsvDateFormatChoice,
    type CsvImportResult,
    type CsvImportRowResult,
} from '@postdot/core/csv-import'
import { Button, buttonVariants } from '@postdot/ui/components/button'
import { Checkbox } from '@postdot/ui/components/checkbox'
import {
    Dialog,
    DialogContent,
    DialogDescription,
    DialogFooter,
    DialogHeader,
    DialogTitle,
} from '@postdot/ui/components/dialog'
import { Field, FieldLabel } from '@postdot/ui/components/field'
import {
    Select,
    SelectContent,
    SelectItem,
    SelectTrigger,
    SelectValue,
} from '@postdot/ui/components/select'
import { toast } from '@postdot/ui/components/toast'
import { DownloadMinimalisticIcon } from '@solar-icons/react/linear/download-minimalistic'
import { useQueryClient } from '@tanstack/react-query'
import { useEffect, useRef, useState } from 'react'

import { api, formatApiError } from '@/lib/api'
import { formatDateTime } from '@/lib/format'
import { useLanguage } from '@/lib/i18n'
import { refreshPublicationResources } from '@/lib/project-query-invalidation'
import { randomId } from '@/lib/random-id'
import * as m from '@/paraglide/messages.js'

interface ImportChannel {
    readonly id: string
    readonly name: string
}

interface ColumnMapping {
    text: string | null
    scheduledAt: string | null
    title: string | null
    channels: string | null
    mediaUrl: string | null
    link: string | null
    tags: string | null
}

interface DetectResult {
    headers: string[]
    detected: ColumnMapping
    preset: { id: string; label: string; verified: boolean } | null
    dateFormat: 'iso' | 'us' | 'eu'
    dateFormatAmbiguous: boolean
    channelValues: string[]
    rowCount: number
}

type Step = 'upload' | 'mapping' | 'preview'

const targetFields = [
    { key: 'text', label: () => m.csv_import_mapping_field_text_label() },
    { key: 'scheduledAt', label: () => m.csv_import_mapping_field_date_label() },
    { key: 'title', label: () => m.csv_import_mapping_field_title() },
    { key: 'channels', label: () => m.csv_import_mapping_field_channel_label() },
    { key: 'mediaUrl', label: () => m.csv_import_mapping_field_media_label() },
    { key: 'link', label: () => m.csv_import_mapping_field_link_label() },
    { key: 'tags', label: () => m.csv_import_mapping_field_tags_label() },
] as const

type TargetFieldKey = (typeof targetFields)[number]['key']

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
    const [step, setStep] = useState<Step>('upload')
    const [csv, setCsv] = useState<string | null>(null)
    const [fileName, setFileName] = useState<string | null>(null)
    const [defaultChannelIds, setDefaultChannelIds] = useState<string[]>([])
    const [preview, setPreview] = useState<CsvImportResult | null>(null)
    const [previewError, setPreviewError] = useState<string | null>(null)
    const [checking, setChecking] = useState(false)
    const [importing, setImporting] = useState(false)

    // Mapping step state
    const [detection, setDetection] = useState<DetectResult | null>(null)
    const [mapping, setMapping] = useState<ColumnMapping | null>(null)
    const [dateChoice, setDateChoice] = useState<CsvDateFormatChoice | null>(null)
    const [presetId, setPresetId] = useState<string | null>(null)
    const [channelNameToId, setChannelNameToId] = useState<Record<string, string>>({})
    const [detecting, setDetecting] = useState(false)
    // Rows a finished import already created, by source row number, kept so
    // the preview skips them. Real imports resend the whole file under one
    // stable import id per session: the server replays its receipts for
    // these rows instead of creating them again.
    const [createdRowNumbers, setCreatedRowNumbers] = useState<number[]>([])
    const [importedRows, setImportedRows] = useState<readonly CsvImportRowResult[]>([])
    const [importId, setImportId] = useState(() => randomId())

    const previewRun = useRef(0)

    useEffect(() => {
        if (!open) return
        setStep('upload')
        setCsv(null)
        setFileName(null)
        setDefaultChannelIds([])
        setPreview(null)
        setPreviewError(null)
        setChecking(false)
        setImporting(false)
        setDetection(null)
        setMapping(null)
        setDateChoice(null)
        setPresetId(null)
        setChannelNameToId({})
        setDetecting(false)
        setCreatedRowNumbers([])
        setImportedRows([])
        setImportId(randomId())
    }, [open])

    async function chooseFile(file: File | undefined) {
        if (file === undefined) return
        if (file.size > MAX_CSV_IMPORT_BYTES) {
            setPreviewError(m.csv_import_file_too_large())
            return
        }
        const text = await file.text()
        setFileName(file.name)
        setCsv(text)
        // A new file starts a new import session, so importing the same
        // file again on purpose gets a fresh id and creates new posts.
        setImportId(randomId())
        setDetecting(true)
        setPreviewError(null)
        try {
            const result = await api.detectCsvMapping(projectId, text)
            setDetection(result)
            setMapping(result.detected)
            // Ambiguous slash dates start unchosen: the person picks the
            // format instead of inheriting the detection guess.
            setDateChoice(result.dateFormatAmbiguous ? null : result.dateFormat)
            setPresetId(result.preset?.id ?? null)
            setCreatedRowNumbers([])
            setImportedRows([])
            // Auto-resolve channel names that match exactly one project channel.
            const resolved: Record<string, string> = {}
            for (const value of result.channelValues) {
                const matches = channels.filter(
                    c => c.name.trim().toLowerCase() === value.trim().toLowerCase()
                )
                if (matches.length === 1) resolved[value] = matches[0]!.id
            }
            setChannelNameToId(resolved)
            setStep('mapping')
        } catch (error) {
            setPreviewError(formatApiError(error))
        } finally {
            setDetecting(false)
        }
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

    const dateFormat: CsvDateFormatChoice = dateChoice ?? detection?.dateFormat ?? 'iso'
    const dateReady =
        detection === null || csvDateFormatReady(detection.dateFormatAmbiguous, dateChoice)
    const networkFlags = presetId === 'metricool'

    // Run the preview whenever the mapping step is confirmed or default channels change.
    // Already-created rows stay out of every later payload in this session.
    useEffect(() => {
        if (step !== 'preview' || csv === null) return
        const run = ++previewRun.current
        const filtered = excludeCsvRows(csv, new Set(createdRowNumbers))
        setChecking(true)
        setPreviewError(null)
        void api
            .importPostsCsv(projectId, {
                csv: filtered.csv,
                dryRun: true,
                defaultChannelIds,
                preset: presetId ?? undefined,
                mapping: mapping ?? undefined,
                dateFormat,
                timeZone,
                channelNameToId:
                    Object.keys(channelNameToId).length > 0 ? channelNameToId : undefined,
            })
            .then(result => {
                if (previewRun.current === run) {
                    setPreview({
                        ...result,
                        rows: remapCsvRowNumbers(result.rows, filtered.keptRowNumbers),
                    })
                }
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
    }, [
        step,
        csv,
        defaultChannelIds,
        projectId,
        presetId,
        mapping,
        dateFormat,
        channelNameToId,
        createdRowNumbers,
        timeZone,
    ])

    const validCount =
        preview === null ? 0 : preview.rows.filter(row => row.status === 'valid').length
    const displayRows = [
        ...importedRows,
        ...(preview?.rows ?? []).filter(
            row => !importedRows.some(imported => imported.rowNumber === row.rowNumber)
        ),
    ].toSorted((a, b) => a.rowNumber - b.rowNumber)
    const hasMediaValues =
        csv !== null && mapping !== null ? csvMediaColumnHasValues(csv, mapping.mediaUrl) : false

    async function importRows() {
        if (csv === null || validCount === 0 || importing) return
        setImporting(true)
        try {
            // Send the whole file under this session's stable import id.
            // Rows an earlier attempt already created replay their post
            // instead of duplicating, so a lost response stays safe to retry.
            const result = await api.importPostsCsv(projectId, {
                csv,
                dryRun: false,
                importId,
                defaultChannelIds,
                preset: presetId ?? undefined,
                mapping: mapping ?? undefined,
                dateFormat,
                timeZone,
                channelNameToId:
                    Object.keys(channelNameToId).length > 0 ? channelNameToId : undefined,
            })
            const createdRows = result.rows.filter(row => row.status === 'created')
            const settledRows = [
                ...createdRows,
                ...result.rows.filter(row => row.status === 'in_progress'),
            ]
            if (createdRows.length > 0) {
                setCreatedRowNumbers(current => [
                    ...new Set([...current, ...createdRows.map(row => row.rowNumber)]),
                ])
            }
            if (settledRows.length > 0) {
                setImportedRows(current => [
                    ...current.filter(
                        row => !settledRows.some(settled => settled.rowNumber === row.rowNumber)
                    ),
                    ...settledRows,
                ])
            }
            await refreshPublicationResources(queryClient, projectId)
            toast.add({
                title: m.csv_import_title(),
                description: `${m.csv_import_result_created({ count: result.createdCount })}. ${m.csv_import_result_failed({ count: result.failedCount })}.`,
                type: result.failedCount > 0 ? 'warning' : 'success',
            })
            if (result.failedCount === 0) {
                onOpenChange(false)
            }
        } catch (error) {
            toast.add({ title: formatApiError(error), type: 'error' })
        } finally {
            setImporting(false)
        }
    }

    function updateMappingField(field: TargetFieldKey, value: string) {
        // Network-flag presets read channels from flag columns, not from a
        // channels column. Choosing one by hand leaves that mode behind.
        if (field === 'channels' && presetId === 'metricool') setPresetId(null)
        setMapping(current => {
            if (current === null) return current
            // Clear any other field that currently uses this header.
            const next = { ...current }
            for (const key of Object.keys(next) as TargetFieldKey[]) {
                if (next[key] === value && key !== field) next[key] = null
            }
            next[field] = value === '__ignore__' ? null : value
            return next
        })
    }

    function mappingValueFor(field: TargetFieldKey): string {
        if (mapping === null) return '__ignore__'
        return mapping[field] ?? '__ignore__'
    }

    return (
        <Dialog open={open} onOpenChange={onOpenChange}>
            <DialogContent size="form" className="max-h-[90vh] overflow-y-auto">
                <DialogHeader>
                    <DialogTitle className="text-lg font-semibold tracking-tight">
                        {m.csv_import_title()}
                    </DialogTitle>
                    {step === 'upload' ? (
                        <DialogDescription>{m.csv_import_description()}</DialogDescription>
                    ) : null}
                </DialogHeader>

                {step === 'upload' ? (
                    <div className="space-y-4 py-1">
                        <div className="flex flex-wrap items-center gap-2.5">
                            <label
                                className={buttonVariants({
                                    variant: 'default',
                                    className: 'cursor-pointer',
                                })}
                                htmlFor="csv-import-file">
                                {fileName === null
                                    ? m.csv_import_choose_file()
                                    : `${m.csv_import_change_file()}: ${fileName}`}
                            </label>
                            <Button type="button" variant="outline" onClick={downloadTemplate}>
                                <DownloadMinimalisticIcon aria-hidden="true" />
                                {m.csv_import_download_template()}
                            </Button>
                            <input
                                accept=".csv,text/csv"
                                className="sr-only"
                                id="csv-import-file"
                                onChange={event => void chooseFile(event.target.files?.[0])}
                                type="file"
                            />
                        </div>
                        {detecting ? (
                            <p className="text-sm text-muted-foreground" role="status">
                                {m.csv_import_checking()}
                            </p>
                        ) : null}
                        {previewError !== null ? (
                            <p className="text-sm text-state-failed" role="alert">
                                {previewError}
                            </p>
                        ) : null}
                    </div>
                ) : null}

                {step === 'mapping' && detection !== null && mapping !== null ? (
                    <>
                        <p className="text-sm text-muted-foreground">
                            {m.csv_import_mapping_description()}
                        </p>

                        {detection.preset !== null ? (
                            <p className="text-sm text-muted-foreground">
                                {m.csv_import_mapping_detected_preset_label({
                                    name: detection.preset.label,
                                })}
                            </p>
                        ) : null}

                        <Field className="gap-1.5">
                            <FieldLabel>{m.csv_import_mapping_preset_label()}</FieldLabel>
                            <Select
                                value={presetId ?? '__custom__'}
                                onValueChange={value => {
                                    if (value === null) return
                                    setPresetId(value === '__custom__' ? null : value)
                                }}>
                                <SelectTrigger aria-label={m.csv_import_mapping_preset_label()}>
                                    <SelectValue />
                                </SelectTrigger>
                                <SelectContent>
                                    <SelectItem value="__custom__">
                                        {m.csv_import_mapping_preset_custom_label()}
                                    </SelectItem>
                                    <SelectItem value="hootsuite">Hootsuite</SelectItem>
                                    <SelectItem value="metricool">Metricool</SelectItem>
                                </SelectContent>
                            </Select>
                        </Field>

                        <div className="flex flex-col gap-2">
                            {targetFields.map(field => (
                                <div className="flex items-center gap-2" key={field.key}>
                                    <span className="w-28 shrink-0 text-sm text-muted-foreground">
                                        {field.label()}
                                    </span>
                                    <Select
                                        value={mappingValueFor(field.key)}
                                        onValueChange={value => {
                                            if (value === null) return
                                            updateMappingField(field.key, value)
                                        }}>
                                        <SelectTrigger
                                            className="flex-1"
                                            aria-label={field.label()}>
                                            <SelectValue />
                                        </SelectTrigger>
                                        <SelectContent>
                                            <SelectItem value="__ignore__">
                                                {m.csv_import_mapping_field_ignore_label()}
                                            </SelectItem>
                                            {detection.headers.map(header => (
                                                <SelectItem key={header} value={header}>
                                                    {header}
                                                </SelectItem>
                                            ))}
                                        </SelectContent>
                                    </Select>
                                </div>
                            ))}
                        </div>

                        <Field className="gap-1.5">
                            <FieldLabel>{m.csv_import_mapping_date_format_label()}</FieldLabel>
                            <Select
                                value={dateChoice ?? ''}
                                onValueChange={value => {
                                    if (value === null) return
                                    setDateChoice(value as CsvDateFormatChoice)
                                }}>
                                <SelectTrigger
                                    aria-label={m.csv_import_mapping_date_format_label()}>
                                    <SelectValue
                                        placeholder={m.csv_import_mapping_date_format_choose_label()}
                                    />
                                </SelectTrigger>
                                <SelectContent>
                                    <SelectItem value="iso">
                                        {m.csv_import_mapping_date_format_iso_label()}
                                    </SelectItem>
                                    <SelectItem value="us">
                                        {m.csv_import_mapping_date_format_us_label()}
                                    </SelectItem>
                                    <SelectItem value="eu">
                                        {m.csv_import_mapping_date_format_eu_label()}
                                    </SelectItem>
                                </SelectContent>
                            </Select>
                            {detection.dateFormatAmbiguous && dateChoice === null ? (
                                <p className="text-xs text-muted-foreground" role="status">
                                    {m.csv_import_mapping_date_ambiguous_hint()}
                                </p>
                            ) : null}
                            {mapping.scheduledAt !== null ? (
                                <p className="text-xs text-muted-foreground">
                                    {m.csv_import_mapping_timezone_hint({ timeZone })}
                                </p>
                            ) : null}
                        </Field>

                        {detection.channelValues.length > 0 ? (
                            <Field className="gap-1.5">
                                <FieldLabel>
                                    {m.csv_import_mapping_channel_mapping_title()}
                                </FieldLabel>
                                <p className="text-xs text-muted-foreground">
                                    {networkFlags
                                        ? m.csv_import_mapping_network_flags_help()
                                        : m.csv_import_mapping_channel_mapping_help()}
                                </p>
                                <div className="flex flex-col gap-1.5">
                                    {detection.channelValues.map(value => (
                                        <div className="flex items-center gap-2" key={value}>
                                            <span className="w-36 shrink-0 truncate text-sm">
                                                {value}
                                            </span>
                                            <Select
                                                value={channelNameToId[value] ?? '__none__'}
                                                onValueChange={channelId => {
                                                    if (channelId === null) return
                                                    setChannelNameToId(current => {
                                                        const next = { ...current }
                                                        if (channelId === '__none__') {
                                                            delete next[value]
                                                        } else {
                                                            next[value] = channelId
                                                        }
                                                        return next
                                                    })
                                                }}>
                                                <SelectTrigger
                                                    className="flex-1"
                                                    aria-label={value}>
                                                    <SelectValue />
                                                </SelectTrigger>
                                                <SelectContent>
                                                    <SelectItem value="__none__">
                                                        {m.csv_import_mapping_no_channel_match_label()}
                                                    </SelectItem>
                                                    {channels.map(channel => (
                                                        <SelectItem
                                                            key={channel.id}
                                                            value={channel.id}>
                                                            {channel.name}
                                                        </SelectItem>
                                                    ))}
                                                </SelectContent>
                                            </Select>
                                        </div>
                                    ))}
                                </div>
                            </Field>
                        ) : null}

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
                                                            : current.filter(
                                                                  id => id !== channel.id
                                                              )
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
                    </>
                ) : null}

                {step === 'preview' ? (
                    <>
                        {checking ? (
                            <p className="text-sm text-muted-foreground" role="status">
                                {m.csv_import_checking()}
                            </p>
                        ) : null}
                        {previewError !== null ? (
                            <p className="text-sm text-destructive-foreground" role="alert">
                                {previewError}
                            </p>
                        ) : null}
                        {hasMediaValues ? (
                            <p className="text-sm text-muted-foreground" role="status">
                                {m.csv_import_preview_media_warning()}
                            </p>
                        ) : null}
                        {preview !== null || importedRows.length > 0 ? (
                            displayRows.length === 0 ? (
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
                                            {displayRows.map(row => (
                                                <tr
                                                    className="border-b align-top last:border-0"
                                                    key={row.rowNumber}>
                                                    <td className="py-1.5 pe-2">{row.rowNumber}</td>
                                                    <td className="max-w-56 py-1.5 pe-2">
                                                        <span className="line-clamp-2">
                                                            {row.textPreview}
                                                        </span>
                                                        {row.error ? (
                                                            <span className="mt-0.5 block text-xs text-destructive-foreground">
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
                                                              : row.status === 'in_progress'
                                                                ? m.csv_import_status_in_progress_label()
                                                                : m.csv_import_status_valid_label()}
                                                    </td>
                                                </tr>
                                            ))}
                                        </tbody>
                                    </table>
                                </div>
                            )
                        ) : null}
                    </>
                ) : null}

                <DialogFooter>
                    {step === 'upload' ? (
                        <Button
                            type="button"
                            variant="ghost"
                            disabled={importing}
                            onClick={() => onOpenChange(false)}>
                            {m.common_cancel()}
                        </Button>
                    ) : null}
                    {step === 'mapping' ? (
                        <>
                            <Button type="button" variant="ghost" onClick={() => setStep('upload')}>
                                {m.csv_import_mapping_back_button()}
                            </Button>
                            <Button
                                type="button"
                                disabled={mapping?.text === null || !dateReady}
                                onClick={() => setStep('preview')}>
                                {m.csv_import_mapping_continue_button()}
                            </Button>
                        </>
                    ) : null}
                    {step === 'preview' ? (
                        <>
                            <Button
                                type="button"
                                variant="ghost"
                                disabled={importing}
                                onClick={() => setStep('mapping')}>
                                {m.csv_import_mapping_back_button()}
                            </Button>
                            <Button
                                type="button"
                                disabled={validCount === 0 || checking || importing}
                                onClick={() => void importRows()}>
                                {importing
                                    ? m.csv_import_importing()
                                    : m.csv_import_import_button({
                                          count: validCount,
                                      })}
                            </Button>
                        </>
                    ) : null}
                </DialogFooter>
            </DialogContent>
        </Dialog>
    )
}
