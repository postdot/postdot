import { Checkbox } from '@postdot/ui/components/checkbox'
import {
    DropdownMenu,
    DropdownMenuContent,
    DropdownMenuItem,
    DropdownMenuSeparator,
    DropdownMenuTrigger,
} from '@postdot/ui/components/dropdown-menu'
import { Field, FieldLabel } from '@postdot/ui/components/field'
import { IconButton } from '@postdot/ui/components/icon-button'
import { Input } from '@postdot/ui/components/input'
import {
    Tooltip,
    TooltipContent,
    TooltipProvider,
    TooltipTrigger,
} from '@postdot/ui/components/tooltip'
import { DownloadMinimalisticIcon } from '@solar-icons/react/linear/download-minimalistic'
import { FolderOpenIcon } from '@solar-icons/react/linear/folder-open'
import { GalleryEditIcon } from '@solar-icons/react/linear/gallery-edit'
import { InfoCircleIcon } from '@solar-icons/react/linear/info-circle'
import { MenuDotsVerticalIcon } from '@solar-icons/react/linear/menu-dots-vertical'
import { TrashBinMinimalisticIcon } from '@solar-icons/react/linear/trash-bin-minimalistic'
import { UndoLeftIcon } from '@solar-icons/react/linear/undo-left'
import { VideoFrameIcon } from '@solar-icons/react/linear/video-frame'
import { useState } from 'react'

import {
    isAiGeneratedMediaAsset,
    MediaAiGeneratedBadge,
} from '@/components/media-ai-generated-badge'
import { api, type MediaReference } from '@/lib/api'
import { formatBytes, formatNumber } from '@/lib/format'
import { useLanguage } from '@/lib/i18n'
import { mediaFormatLabel } from '@/lib/media-format-label'
import { mediaImageSources } from '@/lib/media-image-sources'
import { formatMediaDeletionDeadline } from '@/lib/media-retention'
import type { MediaSelection } from '@/lib/target-media'
import * as m from '@/paraglide/messages.js'

// A card opens its preview on click, but its own controls must keep their click:
// the shared checkbox is a focusable element of its own, not a native input.
const cardControlSelector =
    'button, [data-slot="checkbox"], input, label, textarea, a, select, [data-media-asset-action]'

interface MediaAssetCardProps {
    readonly asset: MediaReference
    readonly interactionDisabled: boolean
    readonly layout?: MediaAssetCardLayout
    readonly projectId: string
    readonly retentionMs?: number
    readonly restoreAvailable?: boolean
    readonly selected: MediaSelection | undefined
    readonly selectable?: boolean
    readonly showAccessibilityText?: boolean
    readonly showActions?: boolean
    readonly actionSelectionEnabled?: boolean
    readonly actionSelectionVisible?: boolean
    readonly actionSelected?: boolean
    readonly onAccessibilityTextChange?: (assetId: string, text: string) => void
    readonly onActionSelectionToggle?: (asset: MediaReference) => void
    readonly onDownload?: (asset: MediaReference) => void
    readonly onEdit?: (asset: MediaReference) => void
    readonly onInfo?: (asset: MediaReference) => void
    readonly onOpen?: (asset: MediaReference) => void
    readonly onRequestDelete?: (asset: MediaReference) => void
    readonly onPermanentlyDelete?: (asset: MediaReference) => void
    readonly onRestore?: (asset: MediaReference) => void
    readonly onToggle: (asset: MediaReference) => void
    readonly onPreview?: (asset: MediaReference) => void
    readonly previewUrl?: string
}

export type MediaAssetCardLayout = 'grid' | 'compact' | 'list'

export function MediaAssetCard({
    asset,
    interactionDisabled,
    layout = 'list',
    projectId,
    retentionMs,
    restoreAvailable = false,
    selected,
    selectable = true,
    showAccessibilityText = true,
    showActions = true,
    actionSelectionEnabled = false,
    actionSelected = false,
    actionSelectionVisible = false,
    onAccessibilityTextChange,
    onActionSelectionToggle,
    onDownload,
    onEdit,
    onInfo,
    onOpen,
    onRequestDelete,
    onPermanentlyDelete,
    onRestore,
    onToggle,
    onPreview,
    previewUrl,
}: MediaAssetCardProps) {
    const { locale } = useLanguage()
    const representation = displayRepresentation(asset)
    const isGrid = layout === 'grid'
    const isCompact = layout === 'compact'
    const attachmentSelected = selectable && selected !== undefined
    const previewClassName = isGrid
        ? 'flex aspect-[4/3] w-full items-center justify-center overflow-hidden rounded-md bg-muted text-xs font-medium uppercase text-muted-foreground object-cover'
        : isCompact
          ? 'flex size-12 items-center justify-center rounded-md bg-muted text-xs font-medium uppercase text-muted-foreground object-cover'
          : 'flex size-20 items-center justify-center rounded-md bg-muted text-xs font-medium uppercase text-muted-foreground object-cover'

    return (
        <article
            data-media-card-layout={layout}
            data-media-bulk-selection-card={
                actionSelectionEnabled || onOpen !== undefined ? 'true' : undefined
            }
            data-media-selection-card={selectable ? 'true' : undefined}
            data-media-selection-active={attachmentSelected || undefined}
            data-media-action-selected={actionSelected || undefined}
            style={{
                contentVisibility: 'auto',
                containIntrinsicSize: isGrid ? '0 17rem' : isCompact ? '0 5rem' : '0 7rem',
            }}
            onClick={event => {
                if (interactionDisabled || asset.asset.state !== 'ready') return
                if (
                    event.target instanceof Element &&
                    event.target.closest(cardControlSelector) !== null
                ) {
                    return
                }
                if (selectable) {
                    onToggle(asset)
                } else {
                    onOpen?.(asset)
                }
            }}
            className={`group relative rounded-lg border border-border bg-surface-raised ${isGrid || isCompact ? 'p-2' : 'p-3'} transition-colors ${
                actionSelected
                    ? 'cursor-pointer bg-primary/5 ring-1 ring-primary/75'
                    : attachmentSelected
                      ? 'cursor-pointer bg-primary/5 ring-1 ring-primary/70'
                      : (actionSelectionEnabled || onOpen !== undefined || selectable) &&
                          asset.asset.state === 'ready'
                        ? 'cursor-pointer hover:bg-surface-hover'
                        : ''
            }`}>
            {actionSelectionEnabled ? (
                <Checkbox
                    aria-label={
                        actionSelected
                            ? m.media_bulk_deselect_asset({
                                  filename: asset.asset.originalFilename,
                              })
                            : m.media_bulk_select_asset({
                                  filename: asset.asset.originalFilename,
                              })
                    }
                    checked={actionSelected}
                    className={`absolute top-3 start-3 z-10 size-5 rounded-md border-foreground/50 bg-surface-raised shadow-field transition-opacity ${actionSelectionVisible ? 'opacity-100' : 'opacity-0 group-hover:opacity-100 group-focus-within:opacity-100 max-page-sm:opacity-100'}`}
                    data-media-bulk-selection-toggle="true"
                    disabled={
                        interactionDisabled ||
                        asset.asset.state !== 'ready' ||
                        !onActionSelectionToggle
                    }
                    onCheckedChange={() => onActionSelectionToggle?.(asset)}
                />
            ) : null}
            <div
                className={
                    isGrid ? 'flex min-w-0 flex-col gap-2' : 'flex min-w-0 items-center gap-3'
                }>
                {selectable ? (
                    <div
                        data-media-preview="true"
                        data-media-preview-asset={asset.asset.id}
                        className={`${isGrid ? 'block w-full' : 'shrink-0'} cursor-pointer rounded-md focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary`}>
                        <MediaPreview
                            projectId={projectId}
                            asset={asset}
                            representation={representation}
                            className={previewClassName}
                            src={previewUrl}
                            variant={isGrid ? 'preview' : 'thumbnail'}
                        />
                    </div>
                ) : (
                    <button
                        type="button"
                        disabled={
                            interactionDisabled ||
                            representation === undefined ||
                            onPreview === undefined
                        }
                        aria-label={m.media_view_asset({ filename: asset.asset.originalFilename })}
                        data-media-preview="true"
                        data-media-preview-asset={asset.asset.id}
                        onClick={() => onPreview?.(asset)}
                        className={`${isGrid ? 'block w-full' : 'shrink-0'} cursor-zoom-in rounded-md focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary disabled:cursor-not-allowed disabled:opacity-50`}>
                        <MediaPreview
                            projectId={projectId}
                            asset={asset}
                            representation={representation}
                            className={previewClassName}
                            src={previewUrl}
                            variant={isGrid ? 'preview' : 'thumbnail'}
                        />
                    </button>
                )}
                {selectable ? (
                    <div
                        className={`flex min-w-0 flex-1 items-start gap-2 ${isGrid ? 'items-start' : 'items-center'}`}>
                        <button
                            type="button"
                            aria-label={
                                selected !== undefined
                                    ? m.media_bulk_deselect_asset({
                                          filename: asset.asset.originalFilename,
                                      })
                                    : m.media_bulk_select_asset({
                                          filename: asset.asset.originalFilename,
                                      })
                            }
                            aria-pressed={selected !== undefined}
                            data-media-selection-toggle="true"
                            disabled={interactionDisabled || asset.asset.state !== 'ready'}
                            onClick={() => onToggle(asset)}
                            className={`flex min-w-0 flex-1 gap-3 rounded-sm text-start outline-none focus-visible:ring-2 focus-visible:ring-ring disabled:cursor-not-allowed disabled:opacity-50 ${isGrid ? 'items-start' : 'items-center'}`}>
                            <AssetDetails
                                asset={asset}
                                locale={locale}
                                representation={representation}
                                retentionMs={retentionMs}
                                restoreAvailable={restoreAvailable}
                            />
                            {selected !== undefined ? (
                                <span className="sr-only">{m.media_attached()}</span>
                            ) : null}
                        </button>
                        {showActions ? (
                            <MediaAssetActions
                                asset={asset}
                                interactionDisabled={interactionDisabled}
                                onOpen={onOpen}
                                representation={representation}
                            />
                        ) : null}
                    </div>
                ) : (
                    <div className="flex min-w-0 flex-1 items-start gap-2">
                        <div className="min-w-0 flex-1">
                            <AssetDetails
                                asset={asset}
                                locale={locale}
                                representation={representation}
                                retentionMs={retentionMs}
                                restoreAvailable={restoreAvailable}
                            />
                        </div>
                        {showActions ? (
                            <MediaAssetActions
                                asset={asset}
                                interactionDisabled={interactionDisabled}
                                onDownload={onDownload}
                                onEdit={onEdit}
                                onInfo={onInfo}
                                onOpen={onOpen}
                                onRequestDelete={onRequestDelete}
                                onPermanentlyDelete={onPermanentlyDelete}
                                onRestore={restoreAvailable ? onRestore : undefined}
                                representation={representation}
                            />
                        ) : null}
                    </div>
                )}
            </div>
            {selectable && selected !== undefined && showAccessibilityText ? (
                <Field className="mt-3 gap-1">
                    <FieldLabel className="text-xs" htmlFor={`media-alt-${asset.asset.id}`}>
                        {m.media_accessibility_text()}
                    </FieldLabel>
                    <Input
                        id={`media-alt-${asset.asset.id}`}
                        value={selected.accessibilityText ?? ''}
                        disabled={interactionDisabled}
                        onChange={event =>
                            onAccessibilityTextChange?.(asset.asset.id, event.target.value)
                        }
                        placeholder={m.media_accessibility_placeholder()}
                        className="h-8 text-xs"
                    />
                </Field>
            ) : null}
        </article>
    )
}

function MediaAssetActions({
    asset,
    interactionDisabled,
    onDownload,
    onEdit,
    onInfo,
    onOpen,
    onRequestDelete,
    onPermanentlyDelete,
    onRestore,
    representation,
}: {
    readonly asset: MediaReference
    readonly interactionDisabled: boolean
    readonly onDownload?: (asset: MediaReference) => void
    readonly onEdit?: (asset: MediaReference) => void
    readonly onInfo?: (asset: MediaReference) => void
    readonly onOpen?: (asset: MediaReference) => void
    readonly onRequestDelete?: (asset: MediaReference) => void
    readonly onPermanentlyDelete?: (asset: MediaReference) => void
    readonly onRestore?: (asset: MediaReference) => void
    readonly representation: ReturnType<typeof readyRepresentation>
}) {
    if (
        onOpen === undefined &&
        onDownload === undefined &&
        onEdit === undefined &&
        onInfo === undefined &&
        onRequestDelete === undefined &&
        onPermanentlyDelete === undefined &&
        onRestore === undefined
    )
        return null

    return (
        <div className="flex shrink-0 items-center gap-1">
            {onEdit !== undefined &&
            representation?.family === 'image' &&
            asset.asset.state === 'ready' ? (
                <IconButton
                    type="button"
                    variant="ghost"
                    size="icon-sm"
                    disabled={interactionDisabled}
                    data-media-asset-edit="true"
                    label={m.media_edit_image()}
                    onClick={() => onEdit(asset)}
                    className="text-muted-foreground opacity-0 transition-opacity hover:bg-surface-raised hover:text-foreground focus-visible:opacity-100 group-hover:opacity-100 group-focus-within:opacity-100 max-page-sm:opacity-100">
                    <GalleryEditIcon aria-hidden="true" />
                </IconButton>
            ) : null}
            <DropdownMenu modal={false}>
                <DropdownMenuTrigger
                    render={
                        <IconButton
                            type="button"
                            variant="ghost"
                            size="icon-sm"
                            disabled={interactionDisabled}
                            data-media-asset-actions="true"
                            label={m.media_asset_actions({
                                filename: asset.asset.originalFilename,
                            })}
                            className="text-muted-foreground hover:bg-surface-raised hover:text-foreground">
                            <MenuDotsVerticalIcon aria-hidden="true" />
                        </IconButton>
                    }
                />

                <DropdownMenuContent align="end" className="min-w-44">
                    {onRestore !== undefined ? (
                        <DropdownMenuItem
                            data-media-asset-action="restore"
                            disabled={interactionDisabled}
                            onClick={() => onRestore(asset)}>
                            <UndoLeftIcon aria-hidden="true" />
                            {m.media_trash_restore()}
                        </DropdownMenuItem>
                    ) : null}
                    {onInfo !== undefined ? (
                        <DropdownMenuItem
                            data-media-asset-action="info"
                            disabled={interactionDisabled}
                            onClick={() => onInfo(asset)}>
                            <InfoCircleIcon aria-hidden="true" />
                            {m.media_info_action()}
                        </DropdownMenuItem>
                    ) : null}
                    {onOpen !== undefined ? (
                        <DropdownMenuItem
                            data-media-asset-action="open"
                            disabled={
                                interactionDisabled ||
                                asset.asset.state !== 'ready' ||
                                representation === undefined
                            }
                            onClick={() => onOpen(asset)}>
                            <FolderOpenIcon aria-hidden="true" />
                            {m.media_open_action()}
                        </DropdownMenuItem>
                    ) : null}
                    {onDownload !== undefined ? (
                        <DropdownMenuItem
                            data-media-asset-action="download"
                            disabled={interactionDisabled || asset.asset.state !== 'ready'}
                            onClick={() => onDownload(asset)}>
                            <DownloadMinimalisticIcon aria-hidden="true" />
                            {m.media_download_action()}
                        </DropdownMenuItem>
                    ) : null}
                    {onEdit !== undefined ? (
                        <DropdownMenuItem
                            data-media-asset-action="edit"
                            disabled={
                                interactionDisabled ||
                                asset.asset.state !== 'ready' ||
                                representation?.family !== 'image'
                            }
                            onClick={() => onEdit(asset)}>
                            <GalleryEditIcon aria-hidden="true" />
                            {m.media_edit_image()}
                        </DropdownMenuItem>
                    ) : null}
                    {onRequestDelete !== undefined ? (
                        <>
                            {onOpen !== undefined ||
                            onDownload !== undefined ||
                            onEdit !== undefined ||
                            onInfo !== undefined ? (
                                <DropdownMenuSeparator />
                            ) : null}
                            <DropdownMenuItem
                                data-media-asset-action="delete"
                                variant="destructive"
                                disabled={interactionDisabled || asset.asset.state !== 'ready'}
                                onClick={() => onRequestDelete(asset)}>
                                <TrashBinMinimalisticIcon aria-hidden="true" />
                                {m.media_delete_confirm()}
                            </DropdownMenuItem>
                        </>
                    ) : null}
                    {onPermanentlyDelete !== undefined ? (
                        <>
                            {onRestore !== undefined ? <DropdownMenuSeparator /> : null}
                            <DropdownMenuItem
                                data-media-asset-action="permanent-delete"
                                variant="destructive"
                                disabled={interactionDisabled}
                                onClick={() => onPermanentlyDelete(asset)}>
                                <TrashBinMinimalisticIcon aria-hidden="true" />
                                {m.media_trash_delete_permanently()}
                            </DropdownMenuItem>
                        </>
                    ) : null}
                </DropdownMenuContent>
            </DropdownMenu>
        </div>
    )
}

/**
 * RC-080 pass 2: file names sharing a long prefix were indistinguishable when
 * truncated at the end ("field-notes-cover-…" twice). The name splits into a head
 * that may truncate (its CSS ellipsis marks the cut) and a tail that always stays
 * visible, so the distinguishing end — suffix and extension — survives at any
 * width. Head and tail rejoin seamlessly when the whole name fits.
 */
export function splitFilenameForMiddleTruncation(name: string): {
    readonly head: string
    readonly tail: string
} {
    const tailLength = Math.min(16, Math.floor(name.length / 2))
    if (tailLength === 0) return { head: name, tail: '' }
    return {
        head: name.slice(0, name.length - tailLength),
        tail: name.slice(name.length - tailLength),
    }
}

function AssetDetails({
    asset,
    locale,
    representation,
    retentionMs,
    restoreAvailable,
}: {
    readonly asset: MediaReference
    readonly locale: string
    readonly representation: ReturnType<typeof readyRepresentation>
    readonly retentionMs?: number
    readonly restoreAvailable: boolean
}) {
    const filename = splitFilenameForMiddleTruncation(asset.asset.originalFilename)
    return (
        <span className="min-w-0 flex-1">
            <TooltipProvider delay={450}>
                <Tooltip>
                    <TooltipTrigger
                        render={
                            <span
                                dir="auto"
                                className="flex w-fit max-w-full min-w-0 text-sm font-medium"
                            />
                        }>
                        <span className="min-w-0 truncate">{filename.head}</span>
                        {filename.tail ? <span className="shrink-0">{filename.tail}</span> : null}
                    </TooltipTrigger>
                    <TooltipContent dir="auto">{asset.asset.originalFilename}</TooltipContent>
                </Tooltip>
            </TooltipProvider>
            <span className="mt-1 flex flex-wrap gap-x-2 gap-y-0.5 text-xs text-muted-foreground">
                {mediaSummaryParts(asset, representation, locale).map(part => (
                    <span key={part}>{part}</span>
                ))}
            </span>
            {isAiGeneratedMediaAsset(asset.asset) ? (
                <span className="mt-1 block">
                    <MediaAiGeneratedBadge />
                </span>
            ) : null}
            {asset.asset.state === 'deletion_requested' &&
            asset.asset.deletionRequestedAt !== null &&
            retentionMs !== undefined ? (
                <span
                    data-media-trash-expires-at="true"
                    className="mt-1 block text-xs text-muted-foreground">
                    {m.media_trash_expires_at({
                        date: formatMediaDeletionDeadline(
                            asset.asset.deletionRequestedAt + retentionMs,
                            locale
                        ),
                    })}
                </span>
            ) : null}
            {asset.asset.state === 'deletion_requested' && !restoreAvailable ? (
                <span className="mt-1 block text-xs text-state-attention">
                    {m.media_trash_not_restorable()}
                </span>
            ) : null}
        </span>
    )
}

export function readyRepresentation(asset: MediaReference) {
    return (
        asset.representations.find(
            representation => representation.state === 'ready' && representation.kind === 'original'
        ) ?? asset.representations.find(representation => representation.state === 'ready')
    )
}

function displayRepresentation(asset: MediaReference) {
    if (asset.asset.state !== 'deletion_requested') return readyRepresentation(asset)
    return (
        asset.representations.find(
            representation =>
                representation.state === 'deletion_requested' && representation.kind === 'original'
        ) ??
        asset.representations.find(representation => representation.state === 'deletion_requested')
    )
}

function mediaSummaryParts(
    asset: MediaReference,
    representation: ReturnType<typeof readyRepresentation>,
    locale: string
): string[] {
    // M2: a person reads "WebP", not "image/webp".
    const details = [
        mediaFormatLabel(
            representation?.detectedContentType ?? representation?.declaredContentType
        ),
    ]
    if (representation?.byteSize !== null && representation?.byteSize !== undefined) {
        details.push(formatBytes(representation.byteSize, locale))
    }
    if (
        representation !== undefined &&
        representation.width !== null &&
        representation.height !== null
    ) {
        details.push(
            `${formatNumber(representation.width, locale)} × ${formatNumber(representation.height, locale)}`
        )
    }
    if (asset.asset.state !== 'ready') details.push(mediaStateLabel(asset.asset.state))
    return details.filter((detail): detail is string => detail !== null && detail !== undefined)
}

export function MediaPreview({
    alt = '',
    projectId,
    asset,
    representation,
    className,
    draggable,
    src,
    playable = false,
    variant: requestedVariant = 'thumbnail',
    sizes,
}: {
    readonly alt?: string
    readonly projectId: string
    readonly asset: MediaReference
    readonly representation: ReturnType<typeof readyRepresentation>
    readonly className?: string
    readonly draggable?: boolean
    readonly src?: string
    readonly playable?: boolean
    readonly variant?: 'thumbnail' | 'preview' | 'original'
    /**
     * The rendered width, as the `sizes` attribute of an image. Given, the browser picks the
     * smallest ready width at least that large and `variant` is ignored: use it wherever the
     * picture is shown larger than a thumbnail, such as a channel preview or a dialog.
     */
    readonly sizes?: string
}) {
    // A video poster has no width set, so a sized preview takes the larger stored poster.
    const variant =
        sizes !== undefined && requestedVariant === 'thumbnail' ? 'preview' : requestedVariant
    if (representation?.family === 'video') {
        const poster = asset.representations.find(
            item =>
                item.kind === 'derived' &&
                item.state === 'ready' &&
                item.processorId === 'postdot-image-preview' &&
                item.recipeJson !== null &&
                JSON.parse(item.recipeJson).variant ===
                    (variant === 'original' ? 'preview' : variant)
        )
        const posterUrl = poster
            ? api.mediaContentUrl(
                  projectId,
                  asset.asset.id,
                  variant === 'thumbnail' ? 'thumbnail' : 'preview'
              )
            : undefined
        if (!playable)
            return posterUrl ? (
                <MediaPreviewImage
                    key={posterUrl}
                    src={posterUrl}
                    alt={alt}
                    className={className}
                    draggable={draggable}
                />
            ) : (
                <span
                    data-video-placeholder="true"
                    aria-label={alt || asset.asset.originalFilename}
                    className={`${className ?? 'size-12 rounded-md'} flex items-center justify-center bg-muted text-muted-foreground`}>
                    <VideoFrameIcon className="size-8" aria-hidden="true" />
                </span>
            )
        return (
            <video
                src={src ?? api.mediaContentUrl(projectId, asset.asset.id)}
                aria-label={alt || asset.asset.originalFilename}
                controls={playable}
                poster={posterUrl}
                preload="metadata"
                playsInline
                muted={!playable}
                className={className ?? 'size-12 rounded-md object-cover shadow-field'}
            />
        )
    }
    if (representation?.family === 'image') {
        const derived = asset.representations.find(
            item =>
                item.kind === 'derived' &&
                item.state === 'ready' &&
                item.processorId === 'postdot-image-preview' &&
                item.recipeJson !== null &&
                JSON.parse(item.recipeJson).variant === variant
        )
        const placeholder = derived?.recipeJson
            ? (JSON.parse(derived.recipeJson).placeholder as string)
            : undefined
        const responsive =
            src === undefined && sizes !== undefined
                ? mediaImageSources(asset, size =>
                      api.mediaContentUrl(projectId, asset.asset.id, size)
                  )
                : undefined
        const url =
            responsive?.src ??
            src ??
            api.mediaContentUrl(
                projectId,
                asset.asset.id,
                variant === 'original' ? undefined : variant
            )
        // "sizes=auto" makes the browser contain the image's size and draw it 300 by 150 until
        // it knows the shape: the original's dimensions give it back its own.
        const original = asset.representations.find(
            item => item.kind === 'original' && item.state === 'ready'
        )
        const dimensions =
            responsive?.srcSet && original?.width && original.height
                ? { width: original.width, height: original.height }
                : undefined
        return (
            <MediaPreviewImage
                key={url}
                src={url}
                srcSet={responsive?.srcSet}
                sizes={responsive?.srcSet ? sizes : undefined}
                dimensions={dimensions}
                placeholder={placeholder}
                alt={alt}
                draggable={draggable}
                className={className}
            />
        )
    }
    return (
        <span
            className={
                className ??
                'flex size-12 shrink-0 items-center justify-center rounded-md bg-muted text-xs font-medium uppercase text-muted-foreground shadow-field'
            }>
            {representation?.family?.slice(0, 3) ?? m.media_file_type()}
        </span>
    )
}

export function mediaStateLabel(state: MediaReference['asset']['state']) {
    switch (state) {
        case 'reserved':
            return m.media_state_reserved()
        case 'stored':
            return m.media_state_stored()
        case 'inspecting':
            return m.media_state_inspecting()
        case 'ready':
            return m.media_state_ready()
        case 'failed':
            return m.media_state_failed()
        case 'deletion_requested':
            return m.media_state_deletion_requested()
        case 'deleted':
            return m.media_state_deleted()
        default:
            return m.media_state_unknown()
    }
}

function MediaPreviewImage({
    src,
    srcSet,
    sizes,
    dimensions,
    placeholder,
    alt,
    draggable,
    className,
}: {
    readonly src: string
    readonly srcSet?: string
    readonly sizes?: string
    readonly dimensions?: { readonly width: number; readonly height: number }
    readonly placeholder?: string
    readonly alt: string
    readonly draggable?: boolean
    readonly className?: string
}) {
    const [loaded, setLoaded] = useState(false)
    return (
        <img
            srcSet={srcSet}
            sizes={sizes}
            width={dimensions?.width}
            height={dimensions?.height}
            src={src}
            alt={alt}
            loading="lazy"
            decoding="async"
            draggable={draggable}
            onLoad={() => setLoaded(true)}
            style={
                !loaded && placeholder
                    ? {
                          backgroundImage: `url("${placeholder}")`,
                          backgroundSize: 'cover',
                          backgroundPosition: 'center',
                      }
                    : undefined
            }
            className={className ?? 'size-12 rounded-md object-cover shadow-field'}
        />
    )
}
