import { Button } from '@postdot/ui/components/button'
import {
    Dialog,
    DialogClose,
    DialogContent,
    DialogDescription,
    DialogHeader,
    DialogTitle,
} from '@postdot/ui/components/dialog'
import { Field, FieldLabel } from '@postdot/ui/components/field'
import { IconButton } from '@postdot/ui/components/icon-button'
import { Switch } from '@postdot/ui/components/switch'
import { AltArrowRightIcon } from '@solar-icons/react/linear/alt-arrow-right'
import { CloseIcon } from '@solar-icons/react/linear/close'
import { LinkIcon } from '@solar-icons/react/linear/link'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { Link } from '@tanstack/react-router'
import { useEffect, useState, type ReactNode } from 'react'

import { publicationStateLabel } from '@/components/dashboard-publication-parts'
import {
    isAiGeneratedMediaAsset,
    MediaAiGeneratedBadge,
} from '@/components/media-ai-generated-badge'
import { MediaPreview, readyRepresentation } from '@/components/media-asset-card'
import { api, type MediaAssetUsage, type MediaReference } from '@/lib/api'
import { formatViewerDateTime, getBrowserTimeZone } from '@/lib/date-time'
import { formatBytes, formatList, formatNumber } from '@/lib/format'
import { useLanguage } from '@/lib/i18n'
import { mediaFormatLabel } from '@/lib/media-format-label'
import { mediaPreviewSizes } from '@/lib/media-image-sources'
import * as m from '@/paraglide/messages.js'
import { getLocale } from '@/paraglide/runtime.js'

export function MediaInformationDialog({
    asset,
    canEdit,
    onOpenChange,
    open,
}: {
    readonly asset: MediaReference | null
    readonly canEdit: boolean
    readonly onOpenChange: (open: boolean) => void
    readonly open: boolean
}) {
    const { locale } = useLanguage()
    const [usage, setUsage] = useState<MediaAssetUsage | null>(null)
    const [usageLoading, setUsageLoading] = useState(false)
    const [usageError, setUsageError] = useState(false)

    useEffect(() => {
        if (!open || asset === null) {
            setUsage(null)
            setUsageLoading(false)
            setUsageError(false)
            return
        }

        let active = true
        setUsage(null)
        setUsageLoading(true)
        setUsageError(false)
        void api
            .getMediaUsage(asset.asset.projectId, asset.asset.id)
            .then(result => {
                if (active) setUsage(result)
            })
            .catch(() => {
                if (active) setUsageError(true)
            })
            .finally(() => {
                if (active) setUsageLoading(false)
            })

        return () => {
            active = false
        }
    }, [asset?.asset.id, asset?.asset.projectId, open])

    if (asset === null) return null

    const representation = readyRepresentation(asset)
    const timeZone = getBrowserTimeZone()
    const dimensions =
        representation?.width !== null &&
        representation?.width !== undefined &&
        representation.height !== null &&
        representation.height !== undefined
            ? `${formatNumber(representation.width, locale)} × ${formatNumber(representation.height, locale)}`
            : null
    const format =
        mediaFormatLabel(
            representation?.detectedContentType ?? representation?.declaredContentType
        ) ??
        representation?.detectedFormat?.toUpperCase() ??
        null
    const hasAccessibilityText =
        asset.asset.defaultAccessibilityText !== null &&
        asset.asset.defaultAccessibilityText.trim() !== ''
    const hasTechnicalDetails =
        representation !== undefined &&
        (representation.durationMs !== null ||
            representation.pageCount !== null ||
            representation.isAnimated !== null)
    const generation = isAiGeneratedMediaAsset(asset.asset) ? asset.asset.generation : undefined
    const generatedAtMs =
        generation?.generatedAt !== undefined && generation.generatedAt !== ''
            ? Date.parse(generation.generatedAt)
            : Number.NaN

    return (
        <Dialog open={open} onOpenChange={onOpenChange}>
            <DialogContent
                size="form"
                padding="none"
                showCloseButton={false}
                data-media-info-dialog="true"
                className="max-h-[min(46rem,calc(100dvh-2rem))] gap-0 overflow-hidden">
                <DialogHeader className="px-5 pt-5 pb-3 sm:px-6">
                    <DialogTitle className="flex min-w-0 items-center gap-2 pe-8">
                        {m.media_info_title()}
                        {isAiGeneratedMediaAsset(asset.asset) ? <MediaAiGeneratedBadge /> : null}
                    </DialogTitle>
                    <DialogDescription dir="auto" className="w-fit max-w-full truncate">
                        {asset.asset.originalFilename}
                    </DialogDescription>
                </DialogHeader>

                <DialogClose
                    render={
                        <IconButton
                            type="button"
                            variant="ghost"
                            size="icon-sm"
                            label={m.common_close()}
                            className="absolute top-2 end-2"
                        />
                    }>
                    <CloseIcon aria-hidden="true" />
                </DialogClose>

                <div
                    data-media-info-body="true"
                    className="min-h-0 overflow-y-auto px-5 py-4 sm:px-6">
                    <div className="grid gap-5 sm:grid-cols-[minmax(0,1.35fr)_minmax(0,1fr)]">
                        <div
                            data-media-info-preview="true"
                            className="flex min-h-48 items-center justify-center overflow-hidden rounded-lg bg-surface-inset sm:min-h-72">
                            <MediaPreview
                                sizes={mediaPreviewSizes}
                                projectId={asset.asset.projectId}
                                asset={asset}
                                representation={representation}
                                className="flex size-full items-center justify-center object-contain text-xs font-medium text-muted-foreground"
                            />
                        </div>

                        <section aria-labelledby="media-info-details" className="min-w-0">
                            <h2 id="media-info-details" className="text-sm font-medium">
                                {m.media_info_details()}
                            </h2>
                            <dl className="mt-4 grid gap-2.5">
                                <InfoRow label={m.media_info_format()} value={format ?? '-'} />
                                <InfoRow
                                    label={m.media_info_size()}
                                    value={
                                        representation?.byteSize === null ||
                                        representation?.byteSize === undefined
                                            ? '-'
                                            : formatBytes(representation.byteSize, locale)
                                    }
                                />
                                {dimensions !== null ? (
                                    <InfoRow label={m.media_info_dimensions()} value={dimensions} />
                                ) : null}
                                {hasTechnicalDetails ? (
                                    <TechnicalInfoRows
                                        representation={representation}
                                        locale={locale}
                                    />
                                ) : null}
                                {/* When the file was added belongs to the reader, not to a
                                    schedule: it prints in the reader's own zone and needs no
                                    zone label (the rule lives in lib/format). */}
                                <InfoRow
                                    label={m.media_info_created()}
                                    value={formatViewerDateTime(
                                        asset.asset.createdAt,
                                        locale,
                                        timeZone
                                    )}
                                />
                                <InfoRow
                                    label={m.media_info_updated()}
                                    value={formatViewerDateTime(
                                        asset.asset.updatedAt,
                                        locale,
                                        timeZone
                                    )}
                                />
                                {hasAccessibilityText ? (
                                    <InfoRow
                                        label={m.media_accessibility_text()}
                                        value={asset.asset.defaultAccessibilityText ?? '-'}
                                    />
                                ) : null}
                                {generation?.model ? (
                                    <InfoRow
                                        label={m.media_info_ai_model_label()}
                                        value={generation.model}
                                    />
                                ) : null}
                                {generation?.prompt ? (
                                    <InfoRow
                                        label={m.media_info_ai_prompt_label()}
                                        value={generation.prompt}
                                    />
                                ) : null}
                                {Number.isFinite(generatedAtMs) ? (
                                    <InfoRow
                                        label={m.media_info_ai_generated_at_label()}
                                        value={formatViewerDateTime(
                                            generatedAtMs,
                                            locale,
                                            timeZone
                                        )}
                                    />
                                ) : null}
                            </dl>
                        </section>
                    </div>

                    {open && representation?.family === 'video' && asset.asset.state === 'ready' ? (
                        <VideoRetention
                            projectId={asset.asset.projectId}
                            assetId={asset.asset.id}
                            canEdit={canEdit}
                            timeZone={timeZone}
                        />
                    ) : null}
                    <MediaUsageSection
                        asset={asset}
                        usage={usage}
                        usageError={usageError}
                        usageLoading={usageLoading}
                    />
                </div>
            </DialogContent>
        </Dialog>
    )
}

function VideoRetention({
    projectId,
    assetId,
    canEdit,
    timeZone,
}: {
    readonly projectId: string
    readonly assetId: string
    readonly canEdit: boolean
    readonly timeZone: string
}) {
    const { locale } = useLanguage()
    const client = useQueryClient()
    const queryKey = ['video-retention', projectId, assetId] as const
    const policy = useQuery({ queryKey, queryFn: () => api.getVideoRetention(projectId, assetId) })
    const update = useMutation({
        mutationFn: (temporary: boolean) => api.setVideoRetention(projectId, assetId, temporary),
        onSuccess: data => client.setQueryData(queryKey, data),
    })
    if (!policy.data) return null
    const { temporary, retentionMs, expiresAt } = policy.data
    const fieldId = `video-retention-${assetId}`

    const days = Math.max(1, Math.round(retentionMs / 86_400_000))

    return (
        <section className="mt-7 grid gap-2" aria-labelledby={`${fieldId}-heading`}>
            <h2 id={`${fieldId}-heading`} className="text-sm font-medium">
                {m.media_video_retention_title()}
            </h2>
            <Field orientation="horizontal">
                <Switch
                    id={fieldId}
                    checked={temporary}
                    disabled={!canEdit || update.isPending}
                    onCheckedChange={value => update.mutate(value)}
                />
                <FieldLabel htmlFor={fieldId}>{m.media_video_retention_temporary()}</FieldLabel>
            </Field>
            {temporary ? (
                <div className="flex flex-wrap items-center justify-between gap-2 text-sm">
                    <p className="text-foreground" data-video-retention-notice="true">
                        {expiresAt === null
                            ? m.media_video_retention_scheduled({
                                  days: formatNumber(days, locale),
                              })
                            : m.media_video_retention_date({
                                  date: formatViewerDateTime(expiresAt, locale, timeZone),
                              })}
                    </p>
                    {canEdit ? (
                        <Button
                            size="sm"
                            variant="ghost"
                            disabled={update.isPending}
                            onClick={() => update.mutate(false)}>
                            {m.media_video_retention_cancel()}
                        </Button>
                    ) : null}
                </div>
            ) : (
                <p className="text-sm text-muted-foreground">
                    {m.media_video_retention_hint({ days: formatNumber(days, locale) })}
                </p>
            )}
            {update.isError ? (
                <p role="alert" className="text-sm text-destructive-foreground">
                    {m.media_video_retention_error()}
                </p>
            ) : null}
        </section>
    )
}

function InfoRow({ label, value }: { readonly label: string; readonly value: ReactNode }) {
    return (
        <div className="grid min-w-0 grid-cols-[minmax(6.5rem,auto)_minmax(0,1fr)] items-start gap-3 text-sm">
            <dt className="text-muted-foreground">{label}</dt>
            <dd className="min-w-0 break-words text-end">{value}</dd>
        </div>
    )
}

function TechnicalInfoRows({
    locale,
    representation,
}: {
    readonly locale: string
    readonly representation: ReturnType<typeof readyRepresentation>
}) {
    if (representation === undefined) return null

    return (
        <>
            {representation.durationMs !== null ? (
                <InfoRow
                    label={m.media_info_duration()}
                    value={formatDuration(representation.durationMs, locale)}
                />
            ) : null}
            {representation.pageCount !== null ? (
                <InfoRow
                    label={m.media_info_pages()}
                    value={formatNumber(representation.pageCount, locale)}
                />
            ) : null}
            {representation.isAnimated !== null ? (
                <InfoRow
                    label={m.media_info_animation()}
                    value={representation.isAnimated ? m.media_info_yes() : m.media_info_no()}
                />
            ) : null}
        </>
    )
}

function MediaUsageSection({
    asset,
    usage,
    usageError,
    usageLoading,
}: {
    readonly asset: MediaReference
    readonly usage: MediaAssetUsage | null
    readonly usageError: boolean
    readonly usageLoading: boolean
}) {
    const hasUsage =
        usage !== null &&
        (usage.active.length > 0 ||
            usage.history.length > 0 ||
            usage.auditEventCount > 0 ||
            usage.designs.length > 0)

    return (
        <section
            aria-labelledby="media-info-usage"
            data-media-info-usage="true"
            className="mt-7 pb-2">
            <h2 id="media-info-usage" className="text-sm font-medium">
                {m.media_info_usage()}
            </h2>

            {usageLoading ? (
                <p aria-busy="true" className="mt-3 text-sm text-muted-foreground">
                    {m.media_info_usage_loading()}
                </p>
            ) : usageError ? (
                <p role="alert" className="mt-3 text-sm text-state-attention">
                    {m.media_info_usage_error()}
                </p>
            ) : usage === null ? null : !hasUsage ? (
                <p className="mt-3 text-sm text-muted-foreground">{m.media_info_usage_none()}</p>
            ) : (
                <div className="mt-3 grid gap-4">
                    {usage.active.length > 0 ? (
                        <UsageGroup
                            asset={asset}
                            references={usage.active}
                            title={m.media_info_usage_active()}
                        />
                    ) : null}
                    {usage.history.length > 0 ? (
                        <UsageGroup
                            asset={asset}
                            references={usage.history}
                            title={m.media_info_usage_history()}
                        />
                    ) : null}
                    {usage.designs.length > 0 ? (
                        <div className="grid gap-1 text-sm">
                            <h3 className="text-xs font-medium text-muted-foreground">
                                {m.image_designs_title()}
                            </h3>
                            {usage.designs.map(design => (
                                <span key={design.id} dir="auto" className="truncate">
                                    {design.name}
                                </span>
                            ))}
                        </div>
                    ) : null}
                    {usage.auditEventCount > 0 ? (
                        <p className="text-xs text-muted-foreground">
                            {m.media_usage_audit({
                                count: usage.auditEventCount,
                            })}
                        </p>
                    ) : null}
                </div>
            )}
        </section>
    )
}

function UsageGroup({
    asset,
    references,
    title,
}: {
    readonly asset: MediaReference
    readonly references: MediaAssetUsage['active']
    readonly title: string
}) {
    return (
        <div className="grid gap-2">
            <h3 className="text-xs font-medium text-muted-foreground">{title}</h3>
            <ul className="divide-y divide-border overflow-hidden rounded-lg border border-border bg-surface-raised">
                {references.map(reference => (
                    <UsageReference
                        key={`${reference.kind}:${reference.id}`}
                        asset={asset}
                        reference={reference}
                    />
                ))}
            </ul>
        </div>
    )
}

function UsageReference({
    asset,
    reference,
}: {
    readonly asset: MediaReference
    readonly reference: MediaAssetUsage['active'][number]
}) {
    const title = reference.title ?? m.media_info_untitled()
    const context =
        reference.kind === 'post'
            ? m.media_info_usage_source()
            : (reference.channelName ?? m.media_info_usage_publication())
    const state =
        reference.publicationState === null
            ? null
            : publicationStateLabel(reference.publicationState)
    const locations = formatList(
        reference.locations.map(mediaUsageLocationLabel),
        getLocale(),
        'unit'
    )

    const content = (
        <>
            <div className="flex min-w-0 items-start justify-between gap-3">
                <span dir="auto" className="min-w-0 truncate text-sm font-medium">
                    {title}
                </span>
                {reference.publicationId !== null ? (
                    <AltArrowRightIcon
                        aria-hidden="true"
                        className="mt-0.5 size-4 shrink-0 rtl:-scale-x-100"
                    />
                ) : null}
            </div>
            <p className="mt-1 truncate text-xs text-muted-foreground">
                {context}
                {state === null ? '' : ` (${state})`}
            </p>
            <p className="mt-1 flex items-center gap-1.5 text-xs text-muted-foreground">
                <LinkIcon aria-hidden="true" className="size-3.5 shrink-0" />
                {locations}
            </p>
        </>
    )

    return (
        <li className="min-w-0 px-3 py-2.5">
            {reference.publicationId !== null ? (
                <Link
                    to="/dashboard/projects/$projectId/publications/$publicationId"
                    params={{
                        projectId: asset.asset.projectId,
                        publicationId: reference.publicationId,
                    }}
                    className="block min-w-0 rounded-sm outline-none focus-visible:ring-2 focus-visible:ring-ring">
                    {content}
                </Link>
            ) : (
                content
            )}
        </li>
    )
}

function mediaUsageLocationLabel(location: MediaAssetUsage['active'][number]['locations'][number]) {
    switch (location) {
        case 'source':
            return m.media_info_usage_source()
        case 'draft':
            return m.media_info_usage_draft()
        case 'target':
            return m.media_info_usage_target()
        case 'execution':
            return m.media_info_usage_execution()
    }
}

function formatDuration(durationMs: number, locale: string) {
    const totalSeconds = Math.max(0, Math.round(durationMs / 1_000))
    const hours = Math.floor(totalSeconds / 3_600)
    const minutes = Math.floor((totalSeconds % 3_600) / 60)
    const seconds = totalSeconds % 60
    if (hours > 0) {
        return `${formatNumber(hours, locale)}:${String(minutes).padStart(2, '0')}:${String(seconds).padStart(2, '0')}`
    }
    return `${formatNumber(minutes, locale)}:${String(seconds).padStart(2, '0')}`
}
