import { Button } from '@postdot/ui/components/button'
import { Field, FieldLabel } from '@postdot/ui/components/field'
import { IconButton } from '@postdot/ui/components/icon-button'
import { Input } from '@postdot/ui/components/input'
import { Popover, PopoverContent, PopoverTrigger } from '@postdot/ui/components/popover'
import { Textarea } from '@postdot/ui/components/textarea'
import { prefetchMotionFeatures } from '@postdot/ui/motion/prefetch'
import { CloseIcon } from '@solar-icons/react/linear/close'
import { GalleryAddIcon } from '@solar-icons/react/linear/gallery-add'
import { PaperclipIcon } from '@solar-icons/react/linear/paperclip'
import { UploadIcon } from '@solar-icons/react/linear/upload'
import type { Meta, UploadResult } from '@uppy/core'
import { UppyContextProvider, useDropzone, useFileInput, useUppyState } from '@uppy/react'
import {
    lazy,
    Suspense,
    useEffect,
    useId,
    useMemo,
    useRef,
    useState,
    type PointerEvent as ReactPointerEvent,
    type ReactNode,
} from 'react'
import { createPortal } from 'react-dom'

import { EmptyState } from '@/components/empty-state'
import {
    MediaAssetCollection,
    MediaAttachmentLibraryDialog,
    MediaLibraryManagementSurface,
    type MediaLibraryFeatureOptions,
} from '@/components/media'
import { MediaPreview, readyRepresentation } from '@/components/media-asset-card'
import { MediaBulkDeletionDialog } from '@/components/media-bulk-deletion-dialog'
import { MediaDeletionDialog } from '@/components/media-deletion-dialog'
import { MediaInformationDialog } from '@/components/media-information-dialog'
import { MediaPermanentDeletionDialog } from '@/components/media-permanent-deletion-dialog'
import {
    MediaSourcePickerDialog,
    MediaUrlImportDialog,
    type MediaDriveImportFileView,
} from '@/components/media-source-picker-dialog'
import { MediaUploadRecoveryNotice } from '@/components/media-upload-recovery-notice'
import { MediaWebcamDialog } from '@/components/media-webcam-dialog'
import { ImageDesignsLibrary } from '@/components/media/image-designs-library'
import { MediaErrorAlert } from '@/components/media/media-error-alert'
import { MediaLibrarySkeleton } from '@/components/media/media-library-skeleton'
import { GenerateAltTextButton } from '@/components/post-composer/generate-alt-text-button'
import { Application } from '@/components/sources/google-drive-panel'
import { ServiceProjectProvider } from '@/components/sources/service-parts'
import {
    ApiError,
    api,
    type MediaImportSource,
    type MediaListDateFilter,
    type MediaListFamilyFilter,
    type MediaListSort,
    type MediaReference,
} from '@/lib/api'
import { useDashboardUserId, useOptionalDashboardGlobal } from '@/lib/dashboard-context'
import { formatBytes } from '@/lib/format'
import { useLanguage } from '@/lib/i18n'
import type { ImageDesign } from '@/lib/image-designs'
import { isRtlDocument } from '@/lib/locale-direction'
import { MediaVerificationError } from '@/lib/media-errors'
import {
    readMediaLibraryViewMode,
    type MediaLibraryViewMode,
    writeMediaLibraryViewMode,
} from '@/lib/media-library-view'
import { mediaRestrictionMessage, mediaUploadErrorMessage } from '@/lib/media-upload-messages'
import {
    completePostdotMediaUpload,
    createPostdotMediaUploadController,
    uploadPostdotMediaFile,
    type PostdotMediaUploadController,
    type PostdotMediaUppyFile,
} from '@/lib/postdot-media-upload'
import { createOrderedUploadResults } from '@/lib/postdot-media-upload'
import { subscribeMediaPreviewUpdates } from '@/lib/project-realtime'
import { getModifierKey } from '@/lib/shortcuts'
import {
    mediaSelectionsEqual,
    reorderMediaSelections,
    toggleMediaSelection,
    type MediaSelection,
} from '@/lib/target-media'
import * as m from '@/paraglide/messages.js'

const MediaViewer = lazy(async () => {
    const module = await import('@/components/media-viewer')
    return { default: module.MediaViewer }
})
const ImageEditorDialog = lazy(async () => {
    const module = await import('@/components/image-editor/image-editor-dialog')
    return { default: module.ImageEditorDialog }
})

export type { MediaSelection } from '@/lib/target-media'

const MEDIA_PAGE_SIZE = 24

const DEFAULT_MEDIA_IMPORT_SOURCES: readonly MediaImportSource[] = [
    {
        id: 'device',
        transfer: 'browser',
        requiresAuthentication: false,
    },
    {
        id: 'webcam',
        transfer: 'browser',
        requiresAuthentication: false,
    },
]

export type MediaAttachmentPickerVariant = 'library' | 'publication-new' | 'publication-new-inline'
export type MediaAttachmentPickerSelectionMode = 'attach' | 'manage'

export interface MediaAttachmentPickerProps {
    readonly projectId: string
    readonly inspectAssetId?: string
    /** A design to continue in the editor as soon as the library shows. */
    readonly inspectDesignId?: string
    /** The library shows the designs of the project instead of its files. */
    readonly showDesigns?: boolean
    /** The editor closed after a design was saved for the first time. */
    readonly onDesignCreated?: () => void
    readonly onInspectClose?: () => void
    readonly scopeId?: string
    readonly value: readonly MediaSelection[]
    readonly onChange: (value: MediaSelection[]) => void
    readonly onAssetsChange?: (assets: MediaReference[]) => void
    readonly onPreparationChange?: (pending: boolean) => void
    /** Receives every failure the picker reports, so the caller can treat an ended session. */
    readonly onError?: (error: unknown) => void
    readonly triggerContainer?: HTMLElement | null
    /** Custom inline trigger renderer (for example the Assistant composer's + attach menu). */
    readonly renderTrigger?: (actions: {
        readonly disabled: boolean
        readonly onOpenLibrary: () => void
    }) => ReactNode
    /** False where the compose page's keyboard shortcut does not apply, such as the assistant. */
    readonly attachmentShortcut?: boolean
    readonly renderHeader?: (actions: {
        readonly disabled: boolean
        readonly onCreateImage?: () => void
        readonly onImport: () => void
        readonly onImportFromUrl?: () => void
        readonly onImportFromGoogleDrive?: () => void
        readonly onTakePhoto?: () => void
        readonly view: 'library' | 'trash'
        readonly uploading: string | null
    }) => ReactNode
    readonly disabled?: boolean
    readonly readOnly?: boolean
    readonly emptyDescription?: string
    /** Post text the attachments belong to; context for generated alt text. */
    readonly generateAltTextContext?: string
    readonly showAccessibilityText?: boolean
    readonly libraryFeatures?: MediaLibraryFeatureOptions
    readonly variant?: MediaAttachmentPickerVariant
    readonly selectionMode?: MediaAttachmentPickerSelectionMode
}

export function MediaAttachmentPicker(props: MediaAttachmentPickerProps) {
    const ownerId = useDashboardUserId()
    const pickerKey = `${ownerId ?? 'preview'}:${props.projectId}:${props.variant ?? 'library'}:${props.selectionMode ?? 'attach'}${props.scopeId === undefined ? '' : `:${props.scopeId}`}`
    return <MediaAttachmentPickerInstance key={pickerKey} {...props} />
}

function MediaAttachmentPickerInstance(props: MediaAttachmentPickerProps) {
    const ownerId = useDashboardUserId()
    const recoveryId = `postdot-media-${props.projectId}-${props.variant ?? 'library'}-${props.selectionMode ?? 'attach'}${props.scopeId === undefined ? '' : `:${props.scopeId}`}:user:${encodeURIComponent(ownerId ?? 'preview')}`
    const [controller, setController] = useState<PostdotMediaUploadController | null>(null)
    const projectId = props.projectId
    useEffect(() => {
        // Discarded React renders must not install browser persistence or uploader listeners.
        const next = createPostdotMediaUploadController(projectId, api, undefined, undefined, {
            id: recoveryId,
            recoveryEnabled: ownerId !== undefined,
        })
        setController(next)
        return () => next.dispose()
    }, [projectId, recoveryId, ownerId])
    if (controller === null) return null

    return (
        <UppyContextProvider uppy={controller.uppy}>
            <MediaAttachmentPickerView {...props} controller={controller} />
        </UppyContextProvider>
    )
}

function MediaAttachmentPickerView({
    projectId,
    inspectAssetId,
    inspectDesignId,
    showDesigns = false,
    onDesignCreated,
    onInspectClose,
    value,
    onChange,
    onAssetsChange,
    onPreparationChange,
    onError,
    renderHeader,
    triggerContainer,
    renderTrigger,
    attachmentShortcut = true,
    disabled = false,
    readOnly = false,
    emptyDescription,
    generateAltTextContext,
    showAccessibilityText,
    libraryFeatures,
    variant = 'library',
    selectionMode = 'attach',
    controller,
}: MediaAttachmentPickerProps & { readonly controller: PostdotMediaUploadController }) {
    const { locale } = useLanguage()
    const dashboardGlobal = useOptionalDashboardGlobal()
    const [assets, setAssets] = useState<MediaReference[]>([])
    const [restorableAssetIds, setRestorableAssetIds] = useState<Set<string>>(() => new Set())
    const [loading, setLoading] = useState(true)
    const [loadingMore, setLoadingMore] = useState(false)
    const [actionError, setError] = useState<string | null>(null)
    const [listError, setListError] = useState<string | null>(null)
    const error = actionError ?? listError
    const describeError = (cause: unknown) => {
        onError?.(cause)
        return errorMessage(cause)
    }
    const [searchQuery, setSearchQuery] = useState('')
    const [searchPending, setSearchPending] = useState(false)
    const [mediaSort, setMediaSort] = useState<MediaListSort>('newest')
    const [mediaFamilyFilter, setMediaFamilyFilter] = useState<MediaListFamilyFilter>('all')
    const [mediaDateFilter, setMediaDateFilter] = useState<MediaListDateFilter>('all')
    const [mediaLibraryView, setMediaLibraryView] = useState<'library' | 'trash'>('library')
    const [trashCount, setTrashCount] = useState(0)
    const [retentionMs, setRetentionMs] = useState(0)
    const [restorePending, setRestorePending] = useState(false)
    const [statusMessage, setStatusMessage] = useState<string | null>(null)
    const [mediaViewMode, setMediaViewMode] = useState<MediaLibraryViewMode>(() =>
        readMediaLibraryViewMode()
    )
    const [libraryOpen, setLibraryOpen] = useState(false)
    const [pendingLibrarySelection, setPendingLibrarySelection] = useState<MediaSelection[] | null>(
        null
    )
    const pendingLibrarySelectionRef = useRef<MediaSelection[] | null>(null)
    const [listRefreshKey, setListRefreshKey] = useState(0)
    const [nextCursor, setNextCursor] = useState<string | null>(null)
    const [totalAssets, setTotalAssets] = useState(0)
    const attachmentScrollRef = useRef<HTMLDivElement | null>(null)
    const loadMoreSentinelRef = useRef<HTMLDivElement | null>(null)
    const loadMoreAssetsRef = useRef<() => Promise<void>>(async () => {})
    const loadMoreInFlightRef = useRef(false)
    const [viewerAsset, setViewerAsset] = useState<MediaReference | null>(null)
    const [viewerAssets, setViewerAssets] = useState<MediaReference[]>([])
    const [viewerAllowsFileActions, setViewerAllowsFileActions] = useState(false)
    // Warm the async Motion features while the picker is on screen, so the
    // viewer's first shared flight never waits on the feature chunk.
    useEffect(() => {
        prefetchMotionFeatures()
    }, [])
    const [editorAsset, setEditorAsset] = useState<MediaReference | null>(null)
    const [editorBlank, setEditorBlank] = useState(false)
    const [editorStart, setEditorStart] = useState<{ designId: string; asCopy: boolean } | null>(
        null
    )
    const [savingEditor, setSavingEditor] = useState(false)
    const designCreated = useRef(false)
    const [informationAsset, setInformationAsset] = useState<MediaReference | null>(null)
    useEffect(() => {
        if (!inspectAssetId) return
        let active = true
        api.getMedia(projectId, inspectAssetId)
            .then(asset => {
                if (active) {
                    setViewerAssets([asset])
                    setViewerAsset(asset)
                    setViewerAllowsFileActions(false)
                }
            })
            .catch(caughtError => {
                if (active) setError(describeError(caughtError))
            })
        return () => {
            active = false
        }
    }, [projectId, inspectAssetId])
    useEffect(() => {
        if (inspectDesignId === undefined || readOnly) return
        setEditorAsset(null)
        setEditorStart({ designId: inspectDesignId, asCopy: false })
        setEditorBlank(true)
    }, [inspectDesignId, readOnly])
    const [deletionAsset, setDeletionAsset] = useState<MediaReference | null>(null)
    const [deletionPending, setDeletionPending] = useState(false)
    const [deletionError, setDeletionError] = useState<string | null>(null)
    const [removingFailedAssetIds, setRemovingFailedAssetIds] = useState<Set<string>>(
        () => new Set()
    )
    const [permanentDeletionAsset, setPermanentDeletionAsset] = useState<MediaReference | null>(
        null
    )
    const [permanentDeletionPending, setPermanentDeletionPending] = useState(false)
    const [permanentDeletionError, setPermanentDeletionError] = useState<string | null>(null)
    const [bulkSelectedAssetIds, setBulkSelectedAssetIds] = useState<Set<string>>(() => new Set())
    const [bulkDeletionAssets, setBulkDeletionAssets] = useState<MediaReference[]>([])
    const [bulkDeletionPending, setBulkDeletionPending] = useState(false)
    const [bulkSelectionResolutionPending, setBulkSelectionResolutionPending] = useState(false)
    const [bulkDeletionError, setBulkDeletionError] = useState<string | null>(null)
    const [dragActive, setDragActive] = useState(false)
    const dragDepthRef = useRef(0)
    const [sourcePickerOpen, setSourcePickerOpen] = useState(false)
    const [urlImportDialogOpen, setUrlImportDialogOpen] = useState(false)
    const [webcamOpen, setWebcamOpen] = useState(false)
    const [mediaSources, setMediaSources] = useState<MediaImportSource[]>([
        ...DEFAULT_MEDIA_IMPORT_SOURCES,
    ])
    const [mediaSourcesLoading, setMediaSourcesLoading] = useState(false)
    const [urlImportPending, setUrlImportPending] = useState(false)
    const [urlImportError, setUrlImportError] = useState<string | null>(null)
    const [driveImportId, setDriveImportId] = useState<string | null>(null)
    const [driveFiles, setDriveFiles] = useState<readonly MediaDriveImportFileView[]>([])
    const [driveWaiting, setDriveWaiting] = useState(false)
    const [drivePending, setDrivePending] = useState(false)
    const [driveError, setDriveError] = useState<string | null>(null)
    const [driveBlockedUrl, setDriveBlockedUrl] = useState<string | null>(null)
    const [driveSetupOpen, setDriveSetupOpen] = useState(false)
    const driveAttachedRef = useRef<Set<string>>(new Set())
    const [recoveryActionPending, setRecoveryActionPending] = useState(false)
    const uppyFiles = useUppyState(
        controller.uppy,
        state => Object.values(state.files) as PostdotMediaUppyFile[]
    )
    const recoveredState = useUppyState(controller.uppy, state => state.recoveredState)
    const fileInputOptions = useMemo(() => ({ multiple: true }), [])
    const fileInput = useFileInput(fileInputOptions)
    const dropzoneOptions = useMemo(
        () => ({
            noClick: true,
            onDragEnter: () => {
                dragDepthRef.current += 1
                setDragActive(true)
            },
            onDragOver: () => setDragActive(true),
            onDragLeave: () => {
                dragDepthRef.current = Math.max(0, dragDepthRef.current - 1)
                if (dragDepthRef.current === 0) setDragActive(false)
            },
            onDrop: () => {
                dragDepthRef.current = 0
                setDragActive(false)
            },
        }),
        []
    )
    const dropzone = useDropzone(dropzoneOptions)
    const uploadingFile = uppyFiles.find(
        file => file.progress.uploadStarted !== null && !file.progress.complete && !file.error
    )
    const uploading = uploadingFile?.name ?? null
    const compact = variant === 'publication-new' || variant === 'publication-new-inline'
    const inline = variant === 'publication-new-inline'
    const manageOnly = selectionMode === 'manage'
    const canManageLibrary = manageOnly && !readOnly
    const showSelectedAccessibilityText = showAccessibilityText ?? !compact
    const libraryControlsEnabled = manageOnly || compact
    const mediaView = manageOnly ? mediaLibraryView : 'library'
    const normalizedSearchQuery = libraryControlsEnabled ? searchQuery.trim() : ''
    const interactionLocked =
        disabled ||
        savingEditor ||
        uploading !== null ||
        deletionPending ||
        permanentDeletionPending ||
        bulkDeletionPending ||
        restorePending ||
        bulkSelectionResolutionPending ||
        recoveryActionPending
    const mediaWriteDisabled = interactionLocked || readOnly
    const hasBlockingManageDialog =
        sourcePickerOpen ||
        urlImportDialogOpen ||
        webcamOpen ||
        viewerAsset !== null ||
        editorAsset !== null ||
        editorBlank ||
        deletionAsset !== null ||
        permanentDeletionAsset !== null ||
        bulkDeletionAssets.length > 0 ||
        informationAsset !== null
    const canAcceptPageDrop =
        canManageLibrary &&
        mediaView === 'library' &&
        !mediaWriteDisabled &&
        !hasBlockingManageDialog
    useEffect(() => {
        if (!onPreparationChange) return
        const report = () =>
            onPreparationChange?.(
                controller.uppy.getFiles().length > 0 ||
                    urlImportPending ||
                    driveWaiting ||
                    drivePending ||
                    savingEditor
            )
        // Retain the hold through upload-success until the ready asset has been attached and removed.
        controller.uppy.on('state-update', report)
        report()
        return () => {
            controller.uppy.off('state-update', report)
        }
    }, [
        controller,
        onPreparationChange,
        urlImportPending,
        driveWaiting,
        drivePending,
        savingEditor,
    ])

    const orderedUploadResults = useRef(createOrderedUploadResults())
    const currentValueRef = useRef(value)
    const onChangeRef = useRef(onChange)
    const listRequestId = useRef(0)
    const assetsRef = useRef<MediaReference[]>([])
    const selectedMediaByIdRef = useRef(new Map<string, MediaReference>())
    const selectionHydrationRequestId = useRef(0)
    const [hydratingSelection, setHydratingSelection] = useState(false)
    useEffect(() => {
        let active = true
        const unsubscribe = subscribeMediaPreviewUpdates(projectId, () => {
            const ids = assetsRef.current
                .filter(item =>
                    item.representations.some(
                        rep => rep.kind === 'original' && rep.family === 'video'
                    )
                )
                .map(item => item.asset.id)
            void Promise.all(ids.map(id => api.getMedia(projectId, id).catch(() => null))).then(
                updated => {
                    if (!active) return
                    const byId = new Map(
                        updated.filter(item => item !== null).map(item => [item.asset.id, item])
                    )
                    setAssets(current => current.map(item => byId.get(item.asset.id) ?? item))
                }
            )
        })
        return () => {
            active = false
            unsubscribe()
        }
    }, [projectId])
    const selectedAssetIds = [...new Set(value.map(selection => selection.assetId))]
        .sort()
        .join('\u0000')
    const pendingRestrictionErrorRef = useRef<string[] | null>(null)
    const recoveryUploadPendingRef = useRef(false)

    const recoveredFileIds = useMemo(
        () => new Set(Object.keys(recoveredState?.files ?? {})),
        [recoveredState]
    )
    const recoveredFiles = uppyFiles.filter(file => recoveredFileIds.has(file.id))
    const recoverableFiles = recoveredFiles.filter(
        file => !file.isGhost && file.data instanceof Blob
    )
    const ghostFiles = recoveredFiles.filter(file => file.isGhost || !(file.data instanceof Blob))

    useEffect(() => {
        currentValueRef.current = value
        onChangeRef.current = onChange
    }, [onChange, value])

    useEffect(() => {
        assetsRef.current = assets
        for (const asset of assets) {
            selectedMediaByIdRef.current.set(asset.asset.id, asset)
        }
    }, [assets])

    useEffect(() => {
        onAssetsChange?.(assets)
    }, [assets, onAssetsChange])

    useEffect(() => {
        if (libraryControlsEnabled) writeMediaLibraryViewMode(mediaViewMode)
    }, [libraryControlsEnabled, mediaViewMode])

    useEffect(() => {
        let active = true
        void api
            .getMediaUploadPolicy(projectId)
            .then(policy => {
                if (active) controller.setUploadPolicy(policy)
            })
            .catch(() => {
                // Keep the conservative local policy when capabilities cannot be read.
                // The server remains authoritative during reserve and finalization.
            })

        return () => {
            active = false
        }
    }, [controller, projectId])

    useEffect(() => {
        if (!canManageLibrary && !sourcePickerOpen) return

        let active = true
        setMediaSourcesLoading(true)
        void api
            .getMediaImportSources(projectId)
            .then(response => {
                if (active) setMediaSources(response.sources)
            })
            .catch(() => {
                if (active) setMediaSources([...DEFAULT_MEDIA_IMPORT_SOURCES])
            })
            .finally(() => {
                if (active) setMediaSourcesLoading(false)
            })

        return () => {
            active = false
        }
    }, [canManageLibrary, projectId, sourcePickerOpen])

    useEffect(() => {
        if (!manageOnly) return
        if (!canAcceptPageDrop) {
            dragDepthRef.current = 0
            setDragActive(false)
            return
        }

        const hasDraggedFiles = (event: DragEvent) => {
            const types = event.dataTransfer?.types
            if (types && Array.from(types).includes('Files')) return true
            return (event.dataTransfer?.files?.length ?? 0) > 0
        }

        const handleDragEnter = (event: DragEvent) => {
            if (!hasDraggedFiles(event)) return
            event.preventDefault()
            dragDepthRef.current += 1
            setDragActive(true)
        }

        const handleDragOver = (event: DragEvent) => {
            if (!hasDraggedFiles(event)) return
            event.preventDefault()
            if (event.dataTransfer) event.dataTransfer.dropEffect = 'copy'
            setDragActive(true)
        }

        const handleDragLeave = (event: DragEvent) => {
            if (!hasDraggedFiles(event) && dragDepthRef.current === 0) return
            dragDepthRef.current = Math.max(0, dragDepthRef.current - 1)
            if (dragDepthRef.current === 0 || event.relatedTarget === null) {
                dragDepthRef.current = 0
                setDragActive(false)
            }
        }

        const handleDrop = (event: DragEvent) => {
            dragDepthRef.current = 0
            setDragActive(false)
            const files = Array.from(event.dataTransfer?.files ?? [])
            if (files.length === 0) return
            event.preventDefault()
            controller.uppy.addFiles(
                files.map(file => ({
                    name: file.name,
                    type: file.type,
                    data: file,
                }))
            )
        }

        const handleDragEnd = () => {
            dragDepthRef.current = 0
            setDragActive(false)
        }

        window.addEventListener('dragenter', handleDragEnter)
        window.addEventListener('dragover', handleDragOver)
        window.addEventListener('dragleave', handleDragLeave)
        window.addEventListener('drop', handleDrop)
        window.addEventListener('dragend', handleDragEnd)
        window.addEventListener('blur', handleDragEnd)

        return () => {
            window.removeEventListener('dragenter', handleDragEnter)
            window.removeEventListener('dragover', handleDragOver)
            window.removeEventListener('dragleave', handleDragLeave)
            window.removeEventListener('drop', handleDrop)
            window.removeEventListener('dragend', handleDragEnd)
            window.removeEventListener('blur', handleDragEnd)
        }
    }, [canAcceptPageDrop, controller, manageOnly])

    useEffect(() => {
        const handleRestrictionFailed = (file: PostdotMediaUppyFile | undefined) => {
            const message = mediaRestrictionMessage(file, controller.policy, locale)
            const nextMessages = [...(pendingRestrictionErrorRef.current ?? []), message]
            pendingRestrictionErrorRef.current = nextMessages
            setError(nextMessages.join(' '))

            window.setTimeout(() => {
                if (pendingRestrictionErrorRef.current === nextMessages) {
                    pendingRestrictionErrorRef.current = null
                }
            }, 0)
        }

        controller.uppy.on('restriction-failed', handleRestrictionFailed)
        return () => {
            controller.uppy.off('restriction-failed', handleRestrictionFailed)
        }
    }, [controller, locale])

    useEffect(() => {
        if (!canManageLibrary) {
            setBulkSelectedAssetIds(new Set())
        }
    }, [canManageLibrary])

    useEffect(() => {
        let active = true
        const requestId = ++listRequestId.current
        const delay = normalizedSearchQuery === '' ? 0 : 180
        const timer = window.setTimeout(() => {
            setLoading(true)
            setLoadingMore(false)
            setListError(null)
            setNextCursor(null)
            setTotalAssets(0)

            void api
                .listMedia(projectId, {
                    view: mediaView,
                    limit: MEDIA_PAGE_SIZE,
                    search: normalizedSearchQuery || undefined,
                    sort: libraryControlsEnabled && mediaView === 'library' ? mediaSort : undefined,
                    family:
                        libraryControlsEnabled &&
                        mediaView === 'library' &&
                        mediaFamilyFilter !== 'all'
                            ? mediaFamilyFilter
                            : undefined,
                    date:
                        libraryControlsEnabled &&
                        mediaView === 'library' &&
                        mediaDateFilter !== 'all'
                            ? mediaDateFilter
                            : undefined,
                })
                .then(response => {
                    if (active && requestId === listRequestId.current) {
                        setAssets(response.media)
                        setRestorableAssetIds(new Set(response.restorableAssetIds))
                        setNextCursor(response.nextCursor)
                        setTotalAssets(response.total)
                        setTrashCount(response.trashCount)
                        setRetentionMs(response.retentionMs)
                    }
                })
                .catch(caughtError => {
                    if (active && requestId === listRequestId.current) {
                        setListError(describeError(caughtError))
                    }
                })
                .finally(() => {
                    if (active && requestId === listRequestId.current) {
                        setLoading(false)
                        setSearchPending(false)
                    }
                })
        }, delay)

        return () => {
            active = false
            window.clearTimeout(timer)
        }
    }, [
        listRefreshKey,
        mediaDateFilter,
        mediaFamilyFilter,
        mediaView,
        mediaSort,
        libraryControlsEnabled,
        normalizedSearchQuery,
        projectId,
    ])

    useEffect(() => {
        if (manageOnly || selectedAssetIds === '') {
            setHydratingSelection(false)
            return
        }

        const missingAssetIds = selectedAssetIds
            .split('\u0000')
            .filter(assetId => !assetsRef.current.some(asset => asset.asset.id === assetId))
        if (missingAssetIds.length === 0) {
            setHydratingSelection(false)
            return
        }

        let active = true
        const requestId = ++selectionHydrationRequestId.current
        setHydratingSelection(true)
        void Promise.all(
            missingAssetIds.map(assetId => api.getMedia(projectId, assetId).catch(() => null))
        ).then(loadedAssets => {
            if (!active || requestId !== selectionHydrationRequestId.current) return
            const availableAssets = loadedAssets.filter(
                (asset): asset is MediaReference => asset !== null
            )
            if (availableAssets.length > 0) {
                setAssets(current => upsertAssets(current, availableAssets))
            }
            setHydratingSelection(false)
        })

        return () => {
            active = false
        }
    }, [manageOnly, projectId, selectedAssetIds])

    const mounted = useRef(false)
    useEffect(() => {
        mounted.current = true
        return () => {
            mounted.current = false
        }
    }, [])

    function processUploadResult(
        result: UploadResult<Meta, Record<string, never>>,
        restrictionMessages: readonly string[] = []
    ) {
        if (!mounted.current) return []
        if (readOnly) return (result.successful ?? []).map(file => file.id)

        const uploaded = (result.successful ?? [])
            .map(file => controller.mediaByFileId.get(file.id))
            .filter((asset): asset is MediaReference => asset !== undefined)
        if (uploaded.length > 0) {
            const visibleUploaded = uploaded.filter(asset =>
                matchesMediaSearch(asset, normalizedSearchQuery)
            )
            if (manageOnly) {
                setListRefreshKey(current => current + 1)
            } else {
                setAssets(current =>
                    upsertAssets(current, visibleUploaded).slice(0, MEDIA_PAGE_SIZE)
                )
                if (compact && pendingLibrarySelectionRef.current !== null) {
                    stageAssetsForLibrary(uploaded)
                } else {
                    const selected = [...currentValueRef.current]
                    for (const asset of uploaded) {
                        if (!selected.some(item => item.assetId === asset.asset.id)) {
                            selected.push(mediaSelectionFor(asset))
                        }
                    }
                    currentValueRef.current = selected
                    onChangeRef.current(selected)
                }
            }
        }

        const failures = (result.failed ?? []).map(file => {
            const cause =
                controller.errorsByFileId.get(file.id) ??
                new Error(file.error ?? 'media_upload_failed')
            return `${file.name}: ${describeError(cause)}`
        })
        const uploadErrors = [...restrictionMessages, ...failures]
        setError(uploadErrors.length > 0 ? uploadErrors.join(' ') : null)

        return (result.successful ?? []).map(file => file.id)
    }

    useEffect(() => {
        const handleFilesAdded = (files: PostdotMediaUppyFile[]) => {
            if (disabled || readOnly || savingEditor) {
                controller.uppy.removeFiles(files.map(file => file.id))
                return
            }

            const restrictionMessages = pendingRestrictionErrorRef.current ?? []
            pendingRestrictionErrorRef.current = null
            const settle = orderedUploadResults.current.reserve()
            void controller.uppy
                .upload()
                .then(result => {
                    settle(() => {
                        if (result !== undefined) {
                            const completed = processUploadResult(result, restrictionMessages)
                            controller.uppy.removeFiles(completed)
                        }
                    })
                })
                .catch(caughtError =>
                    settle(() => {
                        if (mounted.current) setError(describeError(caughtError))
                    })
                )
        }

        const handleRecoveryComplete = (result: UploadResult<Meta, Record<string, never>>) => {
            if (!recoveryUploadPendingRef.current) return
            recoveryUploadPendingRef.current = false
            setRecoveryActionPending(false)
            const fileIds = processUploadResult(result)
            if (fileIds.length > 0) controller.uppy.removeFiles(fileIds)
        }

        const handleRecoveryError = (error: { message: string }) => {
            if (!recoveryUploadPendingRef.current) return
            recoveryUploadPendingRef.current = false
            setRecoveryActionPending(false)
            setError(describeError(error))
        }

        controller.uppy.on('files-added', handleFilesAdded)
        controller.uppy.on('complete', handleRecoveryComplete)
        controller.uppy.on('error', handleRecoveryError)
        return () => {
            controller.uppy.off('files-added', handleFilesAdded)
            controller.uppy.off('complete', handleRecoveryComplete)
            controller.uppy.off('error', handleRecoveryError)
        }
    }, [controller, disabled, manageOnly, normalizedSearchQuery, readOnly, savingEditor])

    function toggleAsset(asset: MediaReference) {
        if (readOnly || interactionLocked || asset.asset.state !== 'ready') return
        const selected = value.find(item => item.assetId === asset.asset.id)
        if (selected !== undefined) {
            onChange(value.filter(item => item.assetId !== asset.asset.id))
            return
        }

        const defaultAccessibilityText = asset.asset.defaultAccessibilityText
        onChange([
            ...value,
            defaultAccessibilityText === null
                ? { assetId: asset.asset.id }
                : { assetId: asset.asset.id, accessibilityText: defaultAccessibilityText },
        ])
    }

    function openAttachmentLibrary() {
        if (mediaWriteDisabled) return
        const currentDraft = pendingLibrarySelectionRef.current ?? [...value]
        pendingLibrarySelectionRef.current = currentDraft
        setPendingLibrarySelection(currentDraft)
        setLibraryOpen(true)
    }

    function discardAttachmentSelection() {
        pendingLibrarySelectionRef.current = null
        setPendingLibrarySelection(null)
    }

    function handleAttachmentLibraryOpenChange(open: boolean) {
        setLibraryOpen(open)
        if (!open) discardAttachmentSelection()
    }

    function confirmAttachmentSelection() {
        if (readOnly) return
        const nextSelection = pendingLibrarySelectionRef.current ?? value
        const committedSelection = [...nextSelection]
        if (!mediaSelectionsEqual(committedSelection, value)) {
            currentValueRef.current = committedSelection
            onChange(committedSelection)
        }
        discardAttachmentSelection()
        setLibraryOpen(false)
    }

    function toggleLibraryAsset(asset: MediaReference) {
        if (readOnly || interactionLocked || asset.asset.state !== 'ready') return

        const next = toggleMediaSelection(
            pendingLibrarySelectionRef.current ?? value,
            mediaSelectionFor(asset)
        )
        pendingLibrarySelectionRef.current = next
        setPendingLibrarySelection(next)
    }

    function stageAssetsForLibrary(importedAssets: readonly MediaReference[]) {
        if (importedAssets.length === 0) return

        const next = [...(pendingLibrarySelectionRef.current ?? currentValueRef.current)]
        for (const asset of importedAssets) {
            if (!next.some(item => item.assetId === asset.asset.id)) {
                next.push(mediaSelectionFor(asset))
            }
        }
        pendingLibrarySelectionRef.current = next
        setPendingLibrarySelection(next)
        setLibraryOpen(true)
    }

    function toggleBulkAsset(asset: MediaReference) {
        if (!canManageLibrary || interactionLocked || asset.asset.state !== 'ready') return

        setBulkSelectedAssetIds(current => {
            const next = new Set(current)
            if (next.has(asset.asset.id)) {
                next.delete(asset.asset.id)
            } else {
                next.add(asset.asset.id)
            }
            return next
        })
    }

    function toggleVisibleBulkSelection() {
        if (mediaWriteDisabled) return
        const visibleReadyAssets = assets.filter(asset => asset.asset.state === 'ready')
        const allVisibleSelected =
            visibleReadyAssets.length > 0 &&
            visibleReadyAssets.every(asset => bulkSelectedAssetIds.has(asset.asset.id))

        setBulkSelectedAssetIds(current => {
            const next = new Set(current)
            for (const asset of visibleReadyAssets) {
                if (allVisibleSelected) {
                    next.delete(asset.asset.id)
                } else {
                    next.add(asset.asset.id)
                }
            }
            return next
        })
    }

    function clearBulkSelection() {
        setBulkSelectedAssetIds(new Set())
    }

    function updateAccessibilityText(assetId: string, text: string) {
        onChange(
            value.map(item => {
                if (item.assetId !== assetId) return item
                if (text.trim() === '') {
                    const next = { ...item }
                    delete next.accessibilityText
                    return next
                }
                return { ...item, accessibilityText: text }
            })
        )
    }

    function moveSelection(index: number, offset: -1 | 1) {
        if (interactionLocked) return
        const nextIndex = index + offset
        if (nextIndex < 0 || nextIndex >= value.length) return

        const next = [...value]
        const [selection] = next.splice(index, 1)
        if (selection === undefined) return
        next.splice(nextIndex, 0, selection)
        onChange(next)
    }

    function reorderSelection(orderedAssetIds: string[]) {
        if (interactionLocked) return
        const next = reorderMediaSelections(value, orderedAssetIds)
        if (!mediaSelectionsEqual(value, next)) onChange(next)
    }

    // Pointer-based drag reorder for the selected attachments (replaces the
    // motion Reorder group): the handle captures the pointer, the drop target
    // is the preview whose centre is nearest to the pointer, and the drop
    // commits on pointer up.
    interface SelectionDrag {
        pointerId: number
        index: number
        over: number
        startX: number
        startY: number
        group: HTMLElement
        moved: boolean
    }
    const selectionDragRef = useRef<SelectionDrag | null>(null)
    const [draggedIndex, setDraggedIndex] = useState<number | null>(null)

    function selectionDragHandleProps(index: number) {
        return {
            onPointerDown: (event: ReactPointerEvent<HTMLButtonElement>) => {
                if (interactionLocked || value.length < 2) return
                if (event.pointerType === 'mouse' && event.button !== 0) return
                const group = event.currentTarget.closest<HTMLElement>('[data-media-reorder-group]')
                if (group === null) return
                selectionDragRef.current = {
                    pointerId: event.pointerId,
                    index,
                    over: index,
                    startX: event.clientX,
                    startY: event.clientY,
                    group,
                    moved: false,
                }
                setDraggedIndex(index)
                event.currentTarget.setPointerCapture(event.pointerId)
            },
            onPointerMove: (event: ReactPointerEvent<HTMLButtonElement>) => {
                const drag = selectionDragRef.current
                if (drag === null || drag.pointerId !== event.pointerId) return
                if (
                    !drag.moved &&
                    Math.hypot(event.clientX - drag.startX, event.clientY - drag.startY) < 4
                )
                    return
                drag.moved = true
                const items = Array.from(
                    drag.group.querySelectorAll<HTMLElement>('[data-media-selection-preview]')
                )
                let over = items.length
                let best = Number.POSITIVE_INFINITY
                items.forEach((item, itemIndex) => {
                    const rect = item.getBoundingClientRect()
                    const distance = Math.hypot(
                        event.clientX - (rect.left + rect.width / 2),
                        event.clientY - (rect.top + rect.height / 2)
                    )
                    if (distance < best) {
                        best = distance
                        over = itemIndex
                    }
                })
                drag.over = over
            },
            onPointerUp: (event: ReactPointerEvent<HTMLButtonElement>) => {
                const drag = selectionDragRef.current
                if (drag === null || drag.pointerId !== event.pointerId) return
                if (event.currentTarget.hasPointerCapture(event.pointerId))
                    event.currentTarget.releasePointerCapture(event.pointerId)
                selectionDragRef.current = null
                setDraggedIndex(null)
                if (!drag.moved || drag.over === drag.index) return
                const next = [...value]
                const [selection] = next.splice(drag.index, 1)
                if (selection === undefined) return
                next.splice(Math.min(drag.over, next.length), 0, selection)
                reorderSelection(next.map(item => item.assetId))
            },
            onPointerCancel: (event: ReactPointerEvent<HTMLButtonElement>) => {
                const drag = selectionDragRef.current
                if (drag === null || drag.pointerId !== event.pointerId) return
                if (event.currentTarget.hasPointerCapture(event.pointerId))
                    event.currentTarget.releasePointerCapture(event.pointerId)
                selectionDragRef.current = null
                setDraggedIndex(null)
            },
        }
    }

    function removeSelection(assetId: string) {
        onChange(value.filter(item => item.assetId !== assetId))
    }

    async function resolveBulkSelectedAssets(): Promise<MediaReference[] | null> {
        const selectedIds = [...bulkSelectedAssetIds]
        if (selectedIds.length === 0) return []

        const knownAssets = new Map(selectedMediaByIdRef.current)
        for (const asset of assets) knownAssets.set(asset.asset.id, asset)
        const missingAssetIds = selectedIds.filter(assetId => !knownAssets.has(assetId))

        if (missingAssetIds.length > 0) {
            setBulkSelectionResolutionPending(true)
            try {
                const loadedAssets = await Promise.all(
                    missingAssetIds.map(assetId =>
                        api.getMedia(projectId, assetId).catch(() => null)
                    )
                )
                for (const asset of loadedAssets) {
                    if (asset !== null) {
                        knownAssets.set(asset.asset.id, asset)
                        selectedMediaByIdRef.current.set(asset.asset.id, asset)
                    }
                }
            } finally {
                setBulkSelectionResolutionPending(false)
            }
        }

        const unavailableAssetIds = selectedIds.filter(assetId => !knownAssets.has(assetId))
        if (unavailableAssetIds.length > 0) {
            setBulkSelectedAssetIds(current => {
                const next = new Set(current)
                for (const assetId of unavailableAssetIds) next.delete(assetId)
                return next
            })
            setError(m.media_bulk_missing_assets())
            return null
        }

        return selectedIds.map(assetId => knownAssets.get(assetId)!).filter(Boolean)
    }

    async function openViewer(asset: MediaReference) {
        const previewOnly = compact && libraryOpen && pendingLibrarySelectionRef.current !== null

        if (canManageLibrary && bulkSelectedAssetIds.has(asset.asset.id)) {
            const collection = await resolveBulkSelectedAssets()
            if (collection === null || collection.length === 0) return
            setViewerAllowsFileActions(true)
            setViewerAssets(collection)
            setViewerAsset(
                collection.find(candidate => candidate.asset.id === asset.asset.id) ??
                    collection[0]!
            )
            return
        }

        setViewerAllowsFileActions(!previewOnly && !readOnly && mediaView === 'library')
        const collection =
            compact && !libraryOpen
                ? value.flatMap(selection => {
                      const selected = assets.find(
                          candidate => candidate.asset.id === selection.assetId
                      )
                      return selected === undefined ? [] : [selected]
                  })
                : usableAssets
        setViewerAssets(collection.length > 0 ? collection : [asset])
        setViewerAsset(asset)
    }

    async function openSelectedViewer() {
        if (!canManageLibrary) return
        const collection = await resolveBulkSelectedAssets()
        if (collection === null || collection.length === 0) return
        setViewerAllowsFileActions(true)
        setViewerAssets(collection)
        setViewerAsset(collection[0]!)
    }

    function closeViewer() {
        setViewerAsset(null)
        setViewerAssets([])
        setViewerAllowsFileActions(false)
    }

    function openDeletion(asset: MediaReference) {
        if (!canManageLibrary || mediaView !== 'library') return
        closeViewer()
        setDeletionAsset(asset)
        setDeletionError(null)
    }

    function openPermanentDeletion(asset: MediaReference) {
        if (!canManageLibrary || mediaView !== 'trash' || permanentDeletionPending) return
        setPermanentDeletionAsset(asset)
        setPermanentDeletionError(null)
    }

    async function confirmDeletion() {
        if (!canManageLibrary || deletionAsset === null) return

        const asset = deletionAsset
        setDeletionPending(true)
        setDeletionError(null)
        try {
            await api.deleteMedia(projectId, asset.asset.id)
            setAssets(current => current.filter(candidate => candidate.asset.id !== asset.asset.id))
            selectedMediaByIdRef.current.delete(asset.asset.id)
            setBulkSelectedAssetIds(current => {
                if (!current.has(asset.asset.id)) return current
                const next = new Set(current)
                next.delete(asset.asset.id)
                return next
            })
            setListRefreshKey(current => current + 1)
            setStatusMessage(m.media_trash_delete_success())
            const nextValue = currentValueRef.current.filter(
                selection => selection.assetId !== asset.asset.id
            )
            if (nextValue.length !== currentValueRef.current.length) {
                currentValueRef.current = nextValue
                onChangeRef.current(nextValue)
            }
            setDeletionAsset(null)
        } catch (caughtError) {
            setDeletionError(describeError(caughtError))
        } finally {
            setDeletionPending(false)
        }
    }

    async function removeFailedAsset(asset: MediaReference) {
        if (!canManageLibrary || mediaView !== 'library') return
        const assetId = asset.asset.id
        if (removingFailedAssetIds.has(assetId)) return

        setRemovingFailedAssetIds(current => new Set(current).add(assetId))
        setError(null)
        try {
            await api.deleteMedia(projectId, assetId)
            setAssets(current => current.filter(candidate => candidate.asset.id !== assetId))
            selectedMediaByIdRef.current.delete(assetId)
            setListRefreshKey(current => current + 1)
        } catch (caughtError) {
            setError(describeError(caughtError))
        } finally {
            setRemovingFailedAssetIds(current => {
                if (!current.has(assetId)) return current
                const next = new Set(current)
                next.delete(assetId)
                return next
            })
        }
    }

    async function confirmPermanentDeletion() {
        if (
            !canManageLibrary ||
            mediaView !== 'trash' ||
            permanentDeletionAsset === null ||
            permanentDeletionPending
        ) {
            return
        }

        const asset = permanentDeletionAsset
        setPermanentDeletionPending(true)
        setPermanentDeletionError(null)
        try {
            const result = await api.permanentlyDeleteMedia(projectId, asset.asset.id)
            setAssets(current => current.filter(candidate => candidate.asset.id !== asset.asset.id))
            setRestorableAssetIds(current => {
                const next = new Set(current)
                next.delete(asset.asset.id)
                return next
            })
            setListRefreshKey(current => current + 1)
            setStatusMessage(
                result === 'deleted'
                    ? m.media_trash_delete_permanently_success()
                    : m.media_trash_delete_permanently_pending()
            )
            setPermanentDeletionAsset(null)
        } catch (caughtError) {
            const errorMessage =
                caughtError instanceof ApiError && caughtError.code === 'media_in_use'
                    ? m.media_trash_delete_permanently_in_use()
                    : caughtError instanceof ApiError &&
                        caughtError.code === 'media_backup_in_progress'
                      ? m.media_trash_delete_permanently_backup()
                      : m.media_trash_delete_permanently_failed()
            setPermanentDeletionError(errorMessage)
        } finally {
            setPermanentDeletionPending(false)
        }
    }

    function changeMediaLibraryView(view: 'library' | 'trash') {
        if (!manageOnly || view === mediaLibraryView) return
        listRequestId.current += 1
        loadMoreInFlightRef.current = false
        setMediaLibraryView(view)
        setAssets([])
        setRestorableAssetIds(new Set())
        setNextCursor(null)
        setTotalAssets(0)
        setLoading(true)
        setLoadingMore(false)
        setError(null)
        setStatusMessage(null)
        clearBulkSelection()
    }

    async function restoreAsset(asset: MediaReference) {
        if (!canManageLibrary || mediaView !== 'trash' || restorePending) return

        setRestorePending(true)
        setError(null)
        setStatusMessage(null)
        try {
            await api.restoreMedia(projectId, asset.asset.id)
            setAssets(current => current.filter(item => item.asset.id !== asset.asset.id))
            setRestorableAssetIds(current => {
                const next = new Set(current)
                next.delete(asset.asset.id)
                return next
            })
            setListRefreshKey(current => current + 1)
            setStatusMessage(m.media_trash_restored())
        } catch {
            setError(m.media_trash_restore_failed())
        } finally {
            setRestorePending(false)
        }
    }

    async function openBulkDeletion() {
        if (!canManageLibrary || bulkSelectedAssetIds.size === 0) return
        const selectedAssets = await resolveBulkSelectedAssets()
        if (selectedAssets === null || selectedAssets.length === 0) return
        setBulkDeletionError(null)
        setBulkDeletionAssets(selectedAssets)
    }

    async function confirmBulkDeletion() {
        if (!canManageLibrary || bulkDeletionAssets.length === 0) return

        const assetsToDelete = bulkDeletionAssets
        setBulkDeletionPending(true)
        setBulkDeletionError(null)
        try {
            const response = await api.deleteMediaBatch(
                projectId,
                assetsToDelete.map(asset => asset.asset.id)
            )
            const deletionsByAssetId = new Map(
                response.deletions.map(deletion => [deletion.assetId, deletion.status])
            )
            const completedStatuses = new Set([
                'deletion_requested',
                'already_requested',
                'not_found',
            ])
            const completedAssetIds = new Set(
                assetsToDelete
                    .map(asset => asset.asset.id)
                    .filter(assetId => completedStatuses.has(deletionsByAssetId.get(assetId) ?? ''))
            )
            const failedAssets = assetsToDelete.filter(
                asset => !completedAssetIds.has(asset.asset.id)
            )

            if (completedAssetIds.size > 0) {
                setAssets(current =>
                    current.filter(asset => !completedAssetIds.has(asset.asset.id))
                )
                setBulkSelectedAssetIds(current => {
                    const next = new Set(current)
                    for (const assetId of completedAssetIds) next.delete(assetId)
                    return next
                })
                for (const assetId of completedAssetIds) {
                    selectedMediaByIdRef.current.delete(assetId)
                }
                setListRefreshKey(current => current + 1)
                setStatusMessage(
                    m.media_bulk_trash_delete_success({
                        count: completedAssetIds.size,
                    })
                )
            }

            if (failedAssets.length === 0) {
                setBulkDeletionAssets([])
            } else {
                setBulkDeletionAssets(failedAssets)
                setBulkDeletionError(
                    m.media_bulk_delete_partial_error({
                        count: failedAssets.length,
                    })
                )
            }
        } catch (caughtError) {
            setBulkDeletionError(describeError(caughtError))
        } finally {
            setBulkDeletionPending(false)
        }
    }

    function openEditor(asset: MediaReference) {
        if (readOnly) return
        closeViewer()
        setEditorBlank(false)
        setEditorStart(null)
        setEditorAsset(asset)
    }

    function openBlankImageEditor() {
        if (readOnly) return
        setSourcePickerOpen(false)
        setEditorAsset(null)
        setEditorStart(null)
        setEditorBlank(true)
    }

    function openImageDesign(design: ImageDesign, asCopy: boolean) {
        if (readOnly) return
        setEditorAsset(null)
        setEditorStart({ designId: design.id, asCopy })
        setEditorBlank(true)
    }

    async function uploadImageForEditor(file: File) {
        return uploadPostdotMediaFile(api, projectId, {
            data: file,
            filename: file.name,
            expectedSize: file.size,
            contentType: file.type || undefined,
        })
    }

    async function saveEditorImage(file: File, editorState: string, stay: boolean) {
        if (readOnly) return
        setError(null)
        setSavingEditor(true)
        const sourceAssetId = editorAsset?.asset.id ?? null
        try {
            const edited = await uploadAndRegister(file, editorState)

            if (sourceAssetId !== null) {
                swapEditedSelection(sourceAssetId, edited)
            } else if (!manageOnly) {
                const nextValue = toggleMediaSelection(
                    currentValueRef.current,
                    mediaSelectionFor(edited)
                )
                currentValueRef.current = nextValue
                onChangeRef.current(nextValue)
            }
            if (stay) return
            setEditorAsset(null)
            setEditorBlank(false)
            setViewerAsset(null)
        } catch (caughtError) {
            setError(describeError(caughtError))
            throw caughtError
        } finally {
            setSavingEditor(false)
        }
    }

    function openInformation(asset: MediaReference) {
        setInformationAsset(asset)
    }

    function downloadAsset(asset: MediaReference) {
        const link = document.createElement('a')
        link.href = api.mediaContentUrl(projectId, asset.asset.id)
        link.download = asset.asset.originalFilename
        link.rel = 'noreferrer'
        document.body.append(link)
        link.click()
        link.remove()
    }

    // The selection as it is now: attachments can change while an edit uploads.
    function swapEditedSelection(sourceAssetId: string, editedAsset: MediaReference) {
        const selection = currentValueRef.current
        const sourceSelection = selection.find(item => item.assetId === sourceAssetId)
        const draftSelection = pendingLibrarySelectionRef.current?.find(
            item => item.assetId === sourceAssetId
        )
        const swapped = (item: MediaSelection): MediaSelection => {
            if (item.assetId !== sourceAssetId) return item
            if (item.accessibilityText !== undefined) {
                return { ...item, assetId: editedAsset.asset.id }
            }
            const defaultAccessibilityText = editedAsset.asset.defaultAccessibilityText
            return defaultAccessibilityText === null
                ? { assetId: editedAsset.asset.id }
                : {
                      assetId: editedAsset.asset.id,
                      accessibilityText: defaultAccessibilityText,
                  }
        }
        if (sourceSelection !== undefined) {
            const nextValue = selection.map(swapped)
            currentValueRef.current = nextValue
            onChangeRef.current(nextValue)
        } else if (draftSelection !== undefined) {
            const nextDraft = (pendingLibrarySelectionRef.current ?? []).map(swapped)
            pendingLibrarySelectionRef.current = nextDraft
            setPendingLibrarySelection(nextDraft)
        }
    }

    async function uploadAndRegister(file: File, editorState?: string) {
        const uploaded = await uploadPostdotMediaFile(api, projectId, {
            data: file,
            filename: file.name,
            expectedSize: file.size,
            contentType: file.type || undefined,
            editorState,
        })
        if (manageOnly) {
            setListRefreshKey(current => current + 1)
        } else if (matchesMediaSearch(uploaded, normalizedSearchQuery)) {
            setAssets(current => upsertAssets(current, [uploaded]).slice(0, MEDIA_PAGE_SIZE))
        }
        return uploaded
    }

    async function importMediaFromUrl(url: string) {
        if (mediaWriteDisabled) return
        setUrlImportPending(true)
        setUrlImportError(null)
        try {
            const imported = await api.importMediaFromUrl(projectId, url)
            const importedAsset =
                imported.status === 'ready'
                    ? imported.media
                    : imported.status === 'pending'
                      ? await completePostdotMediaUpload(api, projectId, imported.media.intent.id)
                      : (() => {
                            throw new MediaVerificationError(imported.media)
                        })()

            if (manageOnly) {
                setListRefreshKey(current => current + 1)
            } else if (matchesMediaSearch(importedAsset, normalizedSearchQuery)) {
                setAssets(current =>
                    upsertAssets(current, [importedAsset]).slice(0, MEDIA_PAGE_SIZE)
                )
            }

            if (!manageOnly) {
                if (compact) {
                    stageAssetsForLibrary([importedAsset])
                } else {
                    const selected = [...currentValueRef.current]
                    if (!selected.some(item => item.assetId === importedAsset.asset.id)) {
                        selected.push(mediaSelectionFor(importedAsset))
                        currentValueRef.current = selected
                        onChangeRef.current(selected)
                    }
                }
            }

            setSourcePickerOpen(false)
            setUrlImportDialogOpen(false)
        } catch (caughtError) {
            setUrlImportError(describeError(caughtError))
        } finally {
            setUrlImportPending(false)
        }
    }

    function driveProblemMessage(problem: string): string {
        switch (problem) {
            case 'unsupported':
                return m.media_drive_error_unsupported()
            case 'too_large': {
                const limit = controller.policy.maxFileSize
                return limit === null
                    ? m.source_error_large_message()
                    : m.media_drive_error_too_large({ limit: formatBytes(limit, locale) })
            }
            case 'gone':
                return m.media_drive_gone_message()
            case 'access':
                return m.media_drive_error_access()
            case 'quota':
                return m.media_drive_quota_message()
            default:
                return m.media_drive_error_unavailable()
        }
    }

    type DriveImportJob = Awaited<ReturnType<typeof api.getGoogleDriveMediaImport>>
    const driveJobRef = useRef<(job: DriveImportJob) => void>(() => {})

    function applyDriveJob(job: DriveImportJob) {
        setDriveFiles(
            job.files.map(file => ({
                id: file.id,
                title: file.title,
                state: file.status,
                problem: file.problem === null ? null : driveProblemMessage(file.problem),
            }))
        )
        const batch: MediaReference[] = []
        for (const file of job.files) {
            if (file.status === 'ready' && file.media !== undefined) {
                if (!driveAttachedRef.current.has(file.media.asset.id)) {
                    driveAttachedRef.current.add(file.media.asset.id)
                    batch.push(file.media)
                }
            } else if (file.status === 'failed') {
                continue
            } else {
                // A later file waits until the ones before it settle: the order stays the picked one.
                break
            }
        }
        if (batch.length > 0) {
            if (manageOnly) {
                setListRefreshKey(current => current + 1)
            } else {
                const visible = batch.filter(asset =>
                    matchesMediaSearch(asset, normalizedSearchQuery)
                )
                if (visible.length > 0) {
                    setAssets(current => upsertAssets(current, visible).slice(0, MEDIA_PAGE_SIZE))
                }
                if (compact) {
                    // Stage silently: the library reopening over this dialog would hide the
                    // waiting and the refusals. The value carries the files either way, and
                    // a library selection already under way carries them too.
                    if (pendingLibrarySelectionRef.current !== null) {
                        const staged = [...pendingLibrarySelectionRef.current]
                        for (const asset of batch) {
                            if (!staged.some(item => item.assetId === asset.asset.id)) {
                                staged.push(mediaSelectionFor(asset))
                            }
                        }
                        pendingLibrarySelectionRef.current = staged
                        setPendingLibrarySelection(staged)
                    }
                    const selected = [...currentValueRef.current]
                    for (const asset of batch) {
                        if (!selected.some(item => item.assetId === asset.asset.id)) {
                            selected.push(mediaSelectionFor(asset))
                        }
                    }
                    currentValueRef.current = selected
                    onChangeRef.current(selected)
                } else {
                    const selected = [...currentValueRef.current]
                    for (const asset of batch) {
                        if (!selected.some(item => item.assetId === asset.asset.id)) {
                            selected.push(mediaSelectionFor(asset))
                        }
                    }
                    currentValueRef.current = selected
                    onChangeRef.current(selected)
                }
            }
        }
        if (job.status === 'done') setDriveWaiting(false)
    }
    driveJobRef.current = applyDriveJob

    useEffect(() => {
        if (driveImportId === null) return
        let active = true
        let timer: ReturnType<typeof setTimeout> | undefined
        const poll = async () => {
            try {
                const job = await api.getGoogleDriveMediaImport(projectId, driveImportId)
                if (!active) return
                driveJobRef.current(job)
                if (job.status !== 'done') timer = setTimeout(poll, 1500)
            } catch (caughtError) {
                if (!active) return
                if (caughtError instanceof ApiError && caughtError.status === 404) {
                    setDriveError(m.media_drive_try_again_message())
                    setDriveWaiting(false)
                    return
                }
                if (caughtError instanceof ApiError && caughtError.status === 401) {
                    onError?.(caughtError)
                    setDriveWaiting(false)
                    return
                }
                timer = setTimeout(poll, 3000)
            }
        }
        timer = setTimeout(poll, 300)
        return () => {
            active = false
            if (timer !== undefined) clearTimeout(timer)
        }
    }, [driveImportId, projectId, onError])

    async function startGoogleDriveImport() {
        if (mediaWriteDisabled || drivePending) return
        setDrivePending(true)
        setDriveError(null)
        setDriveSetupOpen(false)
        setDriveBlockedUrl(null)
        setDriveFiles([])
        // Opened by the press itself: a browser stops a tab that comes later.
        const tab = window.open('', '_blank')
        try {
            const started = await api.startGoogleDriveMediaImport(projectId)
            driveAttachedRef.current = new Set()
            setDriveImportId(started.importId)
            setDriveWaiting(true)
            if (tab === null) setDriveBlockedUrl(started.authorizationUrl)
            else {
                tab.opener = null
                tab.location.href = started.authorizationUrl
            }
        } catch (caughtError) {
            tab?.close()
            const message = describeError(caughtError)
            if (caughtError instanceof ApiError && caughtError.code === 'not_configured') {
                if (dashboardGlobal?.isInstanceAdmin === true) setDriveSetupOpen(true)
                else setDriveError(m.channel_platform_setup_missing({ platform: 'Google Drive' }))
            } else {
                setDriveError(message)
            }
        } finally {
            setDrivePending(false)
        }
    }

    async function loadMoreAssets() {
        if (
            nextCursor === null ||
            loading ||
            loadingMore ||
            searchPending ||
            loadMoreInFlightRef.current
        )
            return

        const requestId = listRequestId.current
        loadMoreInFlightRef.current = true
        setLoadingMore(true)
        setListError(null)
        try {
            const response = await api.listMedia(projectId, {
                view: mediaView,
                cursor: nextCursor,
                limit: MEDIA_PAGE_SIZE,
                search: normalizedSearchQuery || undefined,
                sort: libraryControlsEnabled && mediaView === 'library' ? mediaSort : undefined,
                family:
                    libraryControlsEnabled && mediaView === 'library' && mediaFamilyFilter !== 'all'
                        ? mediaFamilyFilter
                        : undefined,
                date:
                    libraryControlsEnabled && mediaView === 'library' && mediaDateFilter !== 'all'
                        ? mediaDateFilter
                        : undefined,
            })
            if (requestId !== listRequestId.current) return
            setAssets(current => mergeMediaAssets(current, response.media))
            setRestorableAssetIds(current => new Set([...current, ...response.restorableAssetIds]))
            setNextCursor(response.nextCursor)
            setTotalAssets(response.total)
            setTrashCount(response.trashCount)
            setRetentionMs(response.retentionMs)
        } catch (caughtError) {
            if (requestId === listRequestId.current) setListError(describeError(caughtError))
        } finally {
            loadMoreInFlightRef.current = false
            if (requestId === listRequestId.current) setLoadingMore(false)
        }
    }

    // A library reload cannot retry a rejected file. Failed uploads have their own per-file retry.
    const errorActions =
        actionError !== null
            ? { onDismiss: () => setError(null) }
            : {
                  onRetry: () =>
                      nextCursor === null
                          ? setListRefreshKey(current => current + 1)
                          : void loadMoreAssets(),
              }

    loadMoreAssetsRef.current = loadMoreAssets

    useEffect(() => {
        if (
            !libraryControlsEnabled ||
            listError !== null ||
            nextCursor === null ||
            loading ||
            loadingMore ||
            searchPending ||
            interactionLocked
        ) {
            return
        }

        const scrollRoot = compact ? attachmentScrollRef.current : null
        const sentinel = loadMoreSentinelRef.current
        if (
            sentinel === null ||
            (compact && scrollRoot === null) ||
            typeof IntersectionObserver === 'undefined'
        )
            return

        const observer = new IntersectionObserver(
            entries => {
                if (entries.some(entry => entry.isIntersecting)) {
                    void loadMoreAssetsRef.current()
                }
            },
            { root: scrollRoot, rootMargin: '480px 0px' }
        )
        observer.observe(sentinel)
        return () => observer.disconnect()
    }, [
        attachmentScrollRef,
        compact,
        interactionLocked,
        libraryControlsEnabled,
        mediaView,
        libraryOpen,
        listError,
        loading,
        loadingMore,
        nextCursor,
        searchPending,
    ])

    const selectedAssetById = useMemo(
        () => new Map(value.map(selection => [selection.assetId, selection])),
        [value]
    )
    const attachmentSelection = pendingLibrarySelection ?? value
    const attachmentSelectedAssetById = useMemo(
        () => new Map(attachmentSelection.map(selection => [selection.assetId, selection])),
        [attachmentSelection]
    )
    const assetsById = useMemo(
        () => new Map(assets.map(asset => [asset.asset.id, asset])),
        [assets]
    )
    const selectedAssets = useMemo(
        () =>
            value.map(selection => ({
                selection,
                asset: assetsById.get(selection.assetId),
            })),
        [assetsById, value]
    )
    const bulkSelectedCount = bulkSelectedAssetIds.size
    const failedAssets = useMemo(
        () =>
            mediaView === 'library' ? assets.filter(asset => asset.asset.state === 'failed') : [],
        [assets, mediaView]
    )
    const usableAssets = useMemo(
        () =>
            mediaView === 'library'
                ? assets.filter(asset => asset.asset.state !== 'failed')
                : assets,
        [assets, mediaView]
    )
    const usableTotalAssets =
        mediaView === 'library'
            ? Math.max(usableAssets.length, totalAssets - failedAssets.length)
            : totalAssets
    const visibleReadyAssets = assets.filter(asset => asset.asset.state === 'ready')
    const allVisibleBulkSelected =
        visibleReadyAssets.length > 0 &&
        visibleReadyAssets.every(asset => bulkSelectedAssetIds.has(asset.asset.id))
    const dropzoneRootProps = mediaWriteDisabled ? {} : dropzone.getRootProps()
    const containerDropzoneProps = manageOnly || mediaWriteDisabled ? {} : dropzoneRootProps
    const fileInputProps = fileInput.getInputProps()
    const fileButtonProps = fileInput.getButtonProps()
    const queuedFiles = uppyFiles.filter(
        file => !file.progress.complete && !recoveredFileIds.has(file.id)
    )
    function retryUpload(fileId: string) {
        if (readOnly || disabled || recoveryActionPending) return
        const settle = orderedUploadResults.current.reserve()
        void controller.uppy
            .retryUpload(fileId)
            .then(result =>
                settle(() => {
                    if (result) controller.uppy.removeFiles(processUploadResult(result))
                })
            )
            .catch(error =>
                settle(() => {
                    if (mounted.current) setError(describeError(error))
                })
            )
    }
    const hasRecoveredFiles = recoveredFiles.length > 0
    const dismissRecoveredFiles = () => {
        recoveryUploadPendingRef.current = false
        setRecoveryActionPending(false)
        controller.uppy.removeFiles(recoveredFiles.map(file => file.id))
    }
    const reselectMissingRecoveredFiles = () => {
        fileButtonProps.onClick()
    }
    const resumeRecoveredFiles = () => {
        if (disabled || readOnly || recoveryActionPending || recoverableFiles.length === 0) return
        setRecoveryActionPending(true)
        if (ghostFiles.length > 0) {
            // Available blobs can finish while missing files retain their separate choice.
            void (async () => {
                for (const file of recoverableFiles) {
                    const result = await controller.uppy.retryUpload(file.id)
                    if (result) controller.uppy.removeFiles(processUploadResult(result))
                }
            })()
                .catch(error => {
                    if (mounted.current) setError(describeError(error))
                })
                .finally(() => {
                    if (mounted.current) setRecoveryActionPending(false)
                })
            return
        }
        recoveryUploadPendingRef.current = true
        controller.uppy.emit('restore-confirmed')
    }
    const openSourcePicker = () => {
        if (mediaWriteDisabled) return
        setUrlImportError(null)
        setLibraryOpen(false)
        setSourcePickerOpen(true)
    }
    const handleSearchQueryChange = (query: string) => {
        setSearchPending(true)
        setSearchQuery(query)
    }
    const openDevicePicker = () => {
        if (mediaWriteDisabled) return
        fileButtonProps.onClick()
        setSourcePickerOpen(false)
    }
    const openUrlImportDialog = () => {
        if (mediaWriteDisabled) return
        setUrlImportError(null)
        setSourcePickerOpen(false)
        setUrlImportDialogOpen(true)
    }
    const openWebcamPicker = () => {
        if (mediaWriteDisabled) return
        setUrlImportError(null)
        setSourcePickerOpen(false)
        setWebcamOpen(true)
    }
    const captureWebcamFile = async (file: File) => {
        if (mediaWriteDisabled) return
        setError(null)
        try {
            controller.uppy.addFile({
                data: file,
                name: file.name,
                source: 'webcam',
                type: file.type,
            })
        } catch (caughtError) {
            setError(describeError(caughtError))
            throw caughtError
        }
    }
    const hasWebcamSource = mediaSources.some(source => source.id === 'webcam')
    const hasUrlSource = mediaSources.some(source => source.id === 'url')
    const hasDriveSource = mediaSources.some(source => source.id === 'google-drive')
    const header = renderHeader?.({
        disabled: mediaWriteDisabled,
        onCreateImage: openBlankImageEditor,
        onImport: manageOnly ? openDevicePicker : openSourcePicker,
        onImportFromUrl: hasUrlSource ? openUrlImportDialog : undefined,
        onImportFromGoogleDrive: hasDriveSource
            ? () => {
                  setSourcePickerOpen(true)
                  void startGoogleDriveImport()
              }
            : undefined,
        onTakePhoto: hasWebcamSource ? openWebcamPicker : undefined,
        view: mediaView,
        uploading,
    })

    const attachmentTrigger = renderTrigger ? (
        renderTrigger({
            disabled: interactionLocked,
            onOpenLibrary: openAttachmentLibrary,
        })
    ) : (
        <IconButton
            {...(attachmentShortcut ? { shortcut: `${getModifierKey()}⇧M` } : {})}
            type="button"
            variant="ghost"
            size="icon"
            data-media-picker-trigger="true"
            label={m.media_upload()}
            disabled={interactionLocked}
            onClick={openAttachmentLibrary}>
            <PaperclipIcon aria-hidden="true" />
        </IconButton>
    )

    return (
        <>
            {header}
            <div
                {...containerDropzoneProps}
                data-media-picker="true"
                data-media-picker-mode={manageOnly ? 'manage' : 'attach'}
                data-media-dropzone={!mediaWriteDisabled ? 'true' : undefined}
                data-media-import-zone={
                    canManageLibrary && !mediaWriteDisabled ? 'true' : undefined
                }
                data-media-drop-active={dragActive || undefined}
                className={`${
                    inline
                        ? 'px-3 pb-3 pt-1'
                        : compact
                          ? 'pt-1'
                          : manageOnly
                            ? 'flex min-h-[calc(100vh-12rem)] flex-col gap-4'
                            : 'rounded-lg bg-muted p-4 page-sm:p-5'
                }`}>
                {!readOnly && queuedFiles.length > 0 ? (
                    <div data-media-upload-queue="true" className="mb-4 space-y-2">
                        {queuedFiles.map(file => (
                            <div
                                key={file.id}
                                className="flex min-w-0 flex-wrap items-center gap-2 text-sm">
                                <span className="min-w-0 flex-1 break-words">{file.name}</span>
                                {file.error ? (
                                    <Button
                                        type="button"
                                        size="sm"
                                        variant="secondary"
                                        aria-label={m.media_upload_retry_file({
                                            filename: file.name ?? '',
                                        })}
                                        disabled={disabled || uploading !== null}
                                        onClick={() => retryUpload(file.id)}>
                                        {m.common_retry()}
                                    </Button>
                                ) : null}
                                <Button
                                    type="button"
                                    size="sm"
                                    variant="ghost"
                                    aria-label={m.media_upload_cancel_file({
                                        filename: file.name ?? '',
                                    })}
                                    onClick={() => {
                                        controller.uppy.removeFile(file.id)
                                        setError(null)
                                    }}>
                                    {m.common_cancel()}
                                </Button>
                            </div>
                        ))}
                    </div>
                ) : null}
                {!readOnly && hasRecoveredFiles ? (
                    <MediaUploadRecoveryNotice
                        files={recoveredFiles}
                        missingFileCount={ghostFiles.length}
                        onDismiss={dismissRecoveredFiles}
                        onReselectMissing={reselectMissingRecoveredFiles}
                        onResume={resumeRecoveredFiles}
                        pending={recoveryActionPending || disabled}
                    />
                ) : null}
                <input
                    {...fileInputProps}
                    onChange={event => {
                        const selected = Array.from(event.currentTarget.files ?? [])
                        if (selected.length === 0) return
                        const replaced = ghostFiles.filter(ghost =>
                            selected.some(
                                file =>
                                    file.name === ghost.name &&
                                    (ghost.size === null || file.size === ghost.size)
                            )
                        )
                        controller.uppy.removeFiles(replaced.map(file => file.id))
                        controller.uppy.addFiles(
                            selected.map(file => ({ name: file.name, type: file.type, data: file }))
                        )
                        event.currentTarget.value = ''
                    }}
                    className="sr-only"
                    disabled={interactionLocked}
                    tabIndex={-1}
                    aria-hidden="true"
                />
                {showDesigns ? (
                    <ImageDesignsLibrary projectId={projectId} onOpen={openImageDesign} />
                ) : manageOnly ? (
                    <MediaLibraryManagementSurface
                        allVisibleBulkSelected={allVisibleBulkSelected}
                        assets={usableAssets}
                        failedAssets={failedAssets}
                        removingFailedAssetIds={removingFailedAssetIds}
                        restorableAssetIds={restorableAssetIds}
                        bulkSelectedAssetIds={bulkSelectedAssetIds}
                        bulkSelectedCount={bulkSelectedCount}
                        bulkSelectionResolutionPending={bulkSelectionResolutionPending}
                        canManageLibrary={canManageLibrary}
                        emptyDescription={emptyDescription}
                        error={error}
                        interactionDisabled={interactionLocked}
                        libraryFeatures={libraryFeatures}
                        loadMoreSentinelRef={loadMoreSentinelRef}
                        loading={loading}
                        loadingMore={loadingMore}
                        mediaDateFilter={mediaDateFilter}
                        mediaFamilyFilter={mediaFamilyFilter}
                        mediaSort={mediaSort}
                        mediaViewMode={mediaViewMode}
                        view={mediaView}
                        trashCount={trashCount}
                        retentionMs={retentionMs}
                        statusMessage={statusMessage}
                        nextCursor={nextCursor}
                        onAccessibilityTextChange={updateAccessibilityText}
                        onClearBulkSelection={clearBulkSelection}
                        onDateChange={setMediaDateFilter}
                        onDownload={downloadAsset}
                        onEdit={canManageLibrary ? openEditor : undefined}
                        onFamilyChange={setMediaFamilyFilter}
                        onInfo={openInformation}
                        onLoadMore={loadMoreAssets}
                        {...errorActions}
                        onOpenAsset={asset => {
                            void openViewer(asset)
                        }}
                        onOpenBulkDeletion={() => {
                            void openBulkDeletion()
                        }}
                        onOpenSelected={() => {
                            void openSelectedViewer()
                        }}
                        onRemoveFailedAsset={
                            canManageLibrary
                                ? asset => {
                                      void removeFailedAsset(asset)
                                  }
                                : undefined
                        }
                        onRequestDelete={canManageLibrary ? openDeletion : undefined}
                        onPermanentlyDelete={canManageLibrary ? openPermanentDeletion : undefined}
                        onRestore={canManageLibrary ? restoreAsset : undefined}
                        onSearchQueryChange={handleSearchQueryChange}
                        onSortChange={setMediaSort}
                        onToggleAsset={toggleAsset}
                        onToggleBulkAsset={canManageLibrary ? toggleBulkAsset : undefined}
                        onToggleVisibleBulkSelection={
                            visibleReadyAssets.length > 0 ? toggleVisibleBulkSelection : undefined
                        }
                        onViewModeChange={setMediaViewMode}
                        onViewChange={changeMediaLibraryView}
                        projectId={projectId}
                        searchPending={searchPending}
                        searchQuery={searchQuery}
                        selectedAssetById={selectedAssetById}
                        totalAssets={usableTotalAssets}
                        visibleReadyAssetCount={visibleReadyAssets.length}
                    />
                ) : (
                    <>
                        {inline && !loading && selectedAssets.length > 0 ? (
                            <div
                                data-media-reorder-group="true"
                                className="mb-3 flex flex-wrap gap-3">
                                {selectedAssets.map(({ asset, selection }, index) => (
                                    <CompactMediaPreview
                                        key={selection.assetId}
                                        asset={asset}
                                        index={index}
                                        projectId={projectId}
                                        selection={selection}
                                        total={value.length}
                                        disabled={interactionLocked}
                                        dragging={draggedIndex === index}
                                        dragHandleProps={selectionDragHandleProps(index)}
                                        showAccessibilityText={
                                            showAccessibilityText ??
                                            (showSelectedAccessibilityText ||
                                                (!inline &&
                                                    asset !== undefined &&
                                                    readyRepresentation(asset)?.family === 'video'))
                                        }
                                        accessibilityBadge={inline}
                                        generateAltTextContext={generateAltTextContext}
                                        onAccessibilityTextChange={updateAccessibilityText}
                                        onMove={moveSelection}
                                        onRemove={removeSelection}
                                        onPreview={openViewer}
                                    />
                                ))}
                            </div>
                        ) : null}
                        {!readOnly ? (
                            <div
                                className={
                                    inline
                                        ? 'flex items-center justify-between gap-3'
                                        : compact
                                          ? 'flex items-center justify-between gap-3'
                                          : 'flex flex-col justify-between gap-3 page-sm:flex-row page-sm:items-center'
                                }>
                                {!inline ? (
                                    <div>
                                        <div className="flex items-center gap-2 text-sm font-medium">
                                            <GalleryAddIcon aria-hidden="true" />
                                            {m.media_attachments_title()}
                                        </div>
                                        {!compact ? (
                                            <p className="mt-1 text-xs leading-5 text-muted-foreground">
                                                {m.media_picker_description()}
                                            </p>
                                        ) : null}
                                    </div>
                                ) : null}
                                {inline ? (
                                    triggerContainer ? (
                                        createPortal(attachmentTrigger, triggerContainer)
                                    ) : selectedAssets.length === 0 ? (
                                        // P9: a message's media area is one target, not a box
                                        // whose only live spot is the paperclip in its corner.
                                        <button
                                            type="button"
                                            data-media-inline-dropzone="true"
                                            disabled={interactionLocked}
                                            onClick={openAttachmentLibrary}
                                            className="flex w-full items-center justify-center gap-2 rounded-md border border-dashed border-border bg-surface-raised/50 px-3 py-4 text-sm font-medium text-muted-foreground transition-colors hover:border-foreground/25 hover:bg-surface-hover hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none disabled:cursor-not-allowed disabled:opacity-60 motion-reduce:transition-none">
                                            <GalleryAddIcon aria-hidden="true" />
                                            {m.media_upload()}
                                        </button>
                                    ) : (
                                        attachmentTrigger
                                    )
                                ) : (
                                    <Button
                                        type="button"
                                        variant={compact ? 'ghost' : 'secondary'}
                                        size={compact ? 'sm' : 'default'}
                                        disabled={interactionLocked}
                                        onClick={() =>
                                            compact ? openAttachmentLibrary() : openSourcePicker()
                                        }>
                                        {compact ? (
                                            <GalleryAddIcon aria-hidden="true" />
                                        ) : (
                                            <UploadIcon aria-hidden="true" />
                                        )}
                                        {uploading === null
                                            ? m.media_upload()
                                            : m.media_uploading({ filename: uploading })}
                                    </Button>
                                )}
                            </div>
                        ) : null}

                        <MediaErrorAlert
                            error={error}
                            className="mt-4 rounded-md"
                            {...errorActions}
                            disabled={interactionLocked}
                        />

                        {loading && usableAssets.length === 0 && failedAssets.length === 0 ? (
                            <MediaLibrarySkeleton viewMode={compact ? 'compact' : 'list'} />
                        ) : compact ? (
                            inline ? null : selectedAssets.length === 0 ? (
                                <p className="mt-2 text-xs text-muted-foreground">
                                    {m.media_empty_publication_new()}
                                </p>
                            ) : (
                                <div
                                    data-media-reorder-group="true"
                                    className="mt-3 flex flex-wrap gap-3">
                                    {selectedAssets.map(({ asset, selection }, index) => (
                                        <CompactMediaPreview
                                            key={selection.assetId}
                                            asset={asset}
                                            index={index}
                                            projectId={projectId}
                                            selection={selection}
                                            total={value.length}
                                            disabled={interactionLocked}
                                            dragging={draggedIndex === index}
                                            dragHandleProps={selectionDragHandleProps(index)}
                                            showAccessibilityText={
                                                showAccessibilityText ??
                                                (showSelectedAccessibilityText ||
                                                    (!inline &&
                                                        asset !== undefined &&
                                                        readyRepresentation(asset)?.family ===
                                                            'video'))
                                            }
                                            accessibilityBadge={inline}
                                            generateAltTextContext={generateAltTextContext}
                                            onAccessibilityTextChange={updateAccessibilityText}
                                            onMove={moveSelection}
                                            onRemove={removeSelection}
                                            onPreview={openViewer}
                                        />
                                    ))}
                                </div>
                            )
                        ) : error === null && usableAssets.length === 0 && nextCursor === null ? (
                            normalizedSearchQuery !== '' ? (
                                <EmptyState
                                    className="mt-4"
                                    description={null}
                                    illustration="result"
                                    illustrationClassName="w-32"
                                    title={m.media_no_results()}
                                />
                            ) : (
                                <EmptyState
                                    className="mt-4 py-8"
                                    description={emptyDescription ?? null}
                                    illustration="image"
                                    illustrationClassName="w-28"
                                    title={m.media_empty_title()}
                                />
                            )
                        ) : usableAssets.length > 0 ? (
                            <MediaAssetCollection
                                assets={usableAssets}
                                className="mt-4 page-sm:grid-cols-2"
                                interactionDisabled={interactionLocked}
                                layout="list"
                                onAccessibilityTextChange={updateAccessibilityText}
                                onPreview={openViewer}
                                onToggle={toggleAsset}
                                projectId={projectId}
                                selectable
                                selectedAssetById={selectedAssetById}
                                showActions={false}
                            />
                        ) : null}

                        {!compact &&
                        !loading &&
                        (usableAssets.length > 0 || failedAssets.length > 0) &&
                        nextCursor !== null ? (
                            <div ref={loadMoreSentinelRef} className="mt-4 flex justify-center">
                                <Button
                                    type="button"
                                    className="shadow-none"
                                    variant="outline"
                                    disabled={interactionLocked || loadingMore}
                                    data-media-load-more="true"
                                    onClick={() => void loadMoreAssets()}>
                                    {loadingMore ? m.media_loading_more() : m.media_load_more()}
                                </Button>
                            </div>
                        ) : null}

                        {!hydratingSelection &&
                        value.some(
                            item => !assets.some(asset => asset.asset.id === item.assetId)
                        ) ? (
                            <div className="mt-3 flex items-start gap-2 rounded-md bg-state-attention/10 px-3 py-2 text-xs text-state-attention">
                                <CloseIcon aria-hidden="true" className="mt-0.5 shrink-0" />
                                <p>{m.media_missing_assets()}</p>
                            </div>
                        ) : null}
                    </>
                )}
            </div>

            {compact ? (
                <MediaAttachmentLibraryDialog
                    assets={usableAssets}
                    emptyDescription={emptyDescription}
                    error={error}
                    interactionDisabled={interactionLocked || readOnly}
                    loadMoreSentinelRef={loadMoreSentinelRef}
                    loading={loading}
                    loadingMore={loadingMore}
                    mediaDateFilter={mediaDateFilter}
                    mediaFamilyFilter={mediaFamilyFilter}
                    mediaSort={mediaSort}
                    mediaViewMode={mediaViewMode}
                    nextCursor={nextCursor}
                    onConfirm={confirmAttachmentSelection}
                    onDateChange={setMediaDateFilter}
                    onFamilyChange={setMediaFamilyFilter}
                    onLoadMore={loadMoreAssets}
                    {...errorActions}
                    onOpenChange={handleAttachmentLibraryOpenChange}
                    onSearchQueryChange={handleSearchQueryChange}
                    onSortChange={setMediaSort}
                    onToggle={toggleLibraryAsset}
                    onUpload={openSourcePicker}
                    onViewModeChange={setMediaViewMode}
                    open={libraryOpen}
                    projectId={projectId}
                    scrollRef={attachmentScrollRef}
                    selectedAssetById={attachmentSelectedAssetById}
                    searchPending={searchPending}
                    searchQuery={searchQuery}
                    libraryFeatures={libraryFeatures}
                    totalAssets={usableTotalAssets}
                    uploading={uploading}
                />
            ) : null}
            <MediaSourcePickerDialog
                disabled={mediaWriteDisabled}
                onDevice={openDevicePicker}
                onWebcam={openWebcamPicker}
                onImportUrl={importMediaFromUrl}
                onBlankMeme={openBlankImageEditor}
                onGoogleDrive={() => void startGoogleDriveImport()}
                googleDrivePending={drivePending}
                googleDriveWaiting={driveWaiting}
                googleDriveBlockedUrl={driveBlockedUrl}
                onGoogleDriveBlockedFollowed={() => setDriveBlockedUrl(null)}
                googleDriveError={driveError}
                googleDriveFiles={driveFiles}
                googleDriveSetup={
                    driveSetupOpen ? (
                        <ServiceProjectProvider
                            value={{ id: projectId, name: '', onRefused: () => undefined }}>
                            <Application onDone={() => setDriveSetupOpen(false)} />
                        </ServiceProjectProvider>
                    ) : undefined
                }
                onOpenChange={open => {
                    setSourcePickerOpen(open)
                    if (!open && !urlImportPending) setUrlImportError(null)
                }}
                open={sourcePickerOpen && !readOnly}
                sources={mediaSources}
                sourcesLoading={mediaSourcesLoading}
                urlImportError={urlImportError}
                urlImportPending={urlImportPending}
            />
            <MediaUrlImportDialog
                disabled={mediaWriteDisabled}
                onImportUrl={importMediaFromUrl}
                onOpenChange={open => {
                    setUrlImportDialogOpen(open)
                    if (!open && !urlImportPending) setUrlImportError(null)
                }}
                open={urlImportDialogOpen && !readOnly}
                urlImportError={urlImportError}
                urlImportPending={urlImportPending}
            />
            <MediaWebcamDialog
                disabled={mediaWriteDisabled}
                onCapture={captureWebcamFile}
                onOpenChange={setWebcamOpen}
                open={webcamOpen && !readOnly}
            />
            {manageOnly && canAcceptPageDrop && dragActive
                ? createPortal(
                      <div
                          aria-hidden="true"
                          data-media-drop-overlay="true"
                          className="pointer-events-none fixed inset-0 z-50 flex items-center justify-center bg-black/30 p-6 dark:bg-black/55">
                          <div className="rounded-lg border border-border bg-surface-raised px-5 py-3 text-center text-sm font-medium text-foreground shadow-overlay">
                              {m.media_drop_files_active()}
                          </div>
                      </div>,
                      document.body
                  )
                : null}
            <Suspense fallback={null}>
                {viewerAsset !== null ? (
                    <MediaViewer
                        assets={viewerAssets}
                        asset={viewerAsset}
                        allowDelete={canManageLibrary}
                        descriptionEditor={
                            compact && !readOnly && selectedAssetById.has(viewerAsset.asset.id)
                                ? {
                                      value:
                                          selectedAssetById.get(viewerAsset.asset.id)
                                              ?.accessibilityText ?? '',
                                      disabled: interactionLocked,
                                      onChange: text =>
                                          updateAccessibilityText(viewerAsset.asset.id, text),
                                  }
                                : undefined
                        }
                        open
                        onOpenChange={open => {
                            if (!open) {
                                closeViewer()
                                onInspectClose?.()
                            }
                        }}
                        onAssetChange={setViewerAsset}
                        getOriginRect={() => {
                            // The thumbnail the current asset lives on, if the
                            // grid still renders it: the viewer flies the image
                            // from here on open and back here on close.
                            const element = document.querySelector<HTMLElement>(
                                `[data-media-preview-asset="${CSS.escape(viewerAsset.asset.id)}"]`
                            )
                            if (element === null) return null
                            const rect = element.getBoundingClientRect()
                            return {
                                left: rect.left,
                                top: rect.top,
                                width: rect.width,
                                height: rect.height,
                            }
                        }}
                        onEdit={viewerAllowsFileActions ? openEditor : undefined}
                        onRequestDelete={canManageLibrary ? openDeletion : undefined}
                    />
                ) : null}
                {editorAsset !== null || editorBlank ? (
                    <ImageEditorDialog
                        key={editorAsset?.asset.id ?? editorStart?.designId ?? 'blank'}
                        asset={editorAsset}
                        start={editorStart}
                        forPost={!manageOnly}
                        onDesignCreated={() => {
                            designCreated.current = true
                        }}
                        projectId={projectId}
                        onClose={() => {
                            setEditorAsset(null)
                            setEditorBlank(false)
                            if (inspectDesignId !== undefined) onInspectClose?.()
                            if (designCreated.current) onDesignCreated?.()
                            designCreated.current = false
                        }}
                        onSave={saveEditorImage}
                        onUploadImage={uploadImageForEditor}
                    />
                ) : null}
            </Suspense>
            <MediaDeletionDialog
                asset={deletionAsset}
                error={deletionError}
                retentionMs={retentionMs}
                onConfirm={() => void confirmDeletion()}
                onOpenChange={open => {
                    if (!open && !deletionPending) {
                        setDeletionAsset(null)
                        setDeletionError(null)
                    }
                }}
                open={deletionAsset !== null}
                pending={deletionPending}
            />
            <MediaPermanentDeletionDialog
                asset={permanentDeletionAsset}
                error={permanentDeletionError}
                onConfirm={() => void confirmPermanentDeletion()}
                onOpenChange={open => {
                    if (!open && !permanentDeletionPending) {
                        setPermanentDeletionAsset(null)
                        setPermanentDeletionError(null)
                    }
                }}
                open={permanentDeletionAsset !== null}
                pending={permanentDeletionPending}
            />
            <MediaBulkDeletionDialog
                assets={bulkDeletionAssets}
                error={bulkDeletionError}
                retentionMs={retentionMs}
                onConfirm={() => void confirmBulkDeletion()}
                onOpenChange={open => {
                    if (!open && !bulkDeletionPending) {
                        setBulkDeletionAssets([])
                        setBulkDeletionError(null)
                    }
                }}
                open={bulkDeletionAssets.length > 0}
                pending={bulkDeletionPending}
            />
            <MediaInformationDialog
                asset={informationAsset}
                canEdit={canManageLibrary}
                onOpenChange={open => {
                    if (!open) {
                        setInformationAsset(null)
                        onInspectClose?.()
                    }
                }}
                open={informationAsset !== null}
            />
        </>
    )
}

function CompactMediaPreview({
    asset,
    disabled,
    dragging,
    dragHandleProps,
    generateAltTextContext,
    index,
    projectId,
    selection,
    showAccessibilityText,
    accessibilityBadge = false,
    total,
    onAccessibilityTextChange,
    onMove,
    onRemove,
    onPreview,
}: {
    readonly asset: MediaReference | undefined
    readonly disabled: boolean
    readonly dragging: boolean
    readonly dragHandleProps: {
        readonly onPointerDown: (event: ReactPointerEvent<HTMLButtonElement>) => void
        readonly onPointerMove: (event: ReactPointerEvent<HTMLButtonElement>) => void
        readonly onPointerUp: (event: ReactPointerEvent<HTMLButtonElement>) => void
        readonly onPointerCancel: (event: ReactPointerEvent<HTMLButtonElement>) => void
    }
    readonly generateAltTextContext?: string
    readonly index: number
    readonly projectId: string
    readonly selection: MediaSelection
    readonly showAccessibilityText: boolean
    /** Offer the text behind a small "ALT" badge on the thumbnail instead of a field. */
    readonly accessibilityBadge?: boolean
    readonly total: number
    readonly onAccessibilityTextChange: (assetId: string, text: string) => void
    readonly onMove: (index: number, offset: -1 | 1) => void
    readonly onRemove: (assetId: string) => void
    readonly onPreview: (asset: MediaReference) => void
}) {
    const accessibilityInputId = useId()
    const filename = asset?.asset.originalFilename ?? m.media_file_type()
    const representation = asset === undefined ? undefined : readyRepresentation(asset)
    const originalRepresentation = asset?.representations.find(item => item.kind === 'original')
    const mimeType =
        originalRepresentation?.detectedContentType ??
        originalRepresentation?.declaredContentType ??
        undefined

    return (
        <div
            data-media-selection-preview={asset !== undefined ? 'true' : undefined}
            data-dragging={dragging || undefined}
            className="relative flex min-w-0 max-w-full flex-col items-start gap-2 pt-1.5 pe-1.5 page-sm:flex-row">
            <div
                data-media-reorderable={asset !== undefined && total > 1 ? 'true' : undefined}
                className="group relative size-16 shrink-0 rounded-md bg-surface-field">
                {asset !== undefined && representation !== undefined ? (
                    <button
                        type="button"
                        data-media-preview="true"
                        data-media-preview-asset={asset.asset.id}
                        className="block size-16 cursor-zoom-in focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-primary"
                        aria-label={m.media_view_asset({ filename })}
                        onDragStart={event => {
                            event.preventDefault()
                            event.stopPropagation()
                        }}
                        onClick={() => onPreview(asset)}>
                        <MediaPreview
                            projectId={projectId}
                            asset={asset}
                            representation={representation}
                            className="size-16 rounded-md object-cover"
                        />
                    </button>
                ) : (
                    <span className="flex size-16 items-center justify-center text-xs text-muted-foreground">
                        {m.media_file_type()}
                    </span>
                )}
                {total > 1 ? (
                    <IconButton
                        type="button"
                        variant="ghost"
                        size="icon-xs"
                        data-media-drag-handle="true"
                        label={m.media_reorder_handle({ filename })}
                        aria-description={m.media_reorder_hint()}
                        shortcut="← →"
                        aria-keyshortcuts="ArrowLeft ArrowRight"
                        disabled={disabled}
                        className="absolute bottom-1 start-1 size-5 cursor-grab rounded-sm bg-surface-overlay/90 text-foreground shadow-field active:cursor-grabbing"
                        style={{ touchAction: 'none' }}
                        {...dragHandleProps}
                        onKeyDown={event => {
                            const rtl = isRtlDocument()
                            const prevKey = rtl ? 'ArrowRight' : 'ArrowLeft'
                            const nextKey = rtl ? 'ArrowLeft' : 'ArrowRight'
                            if (event.key === prevKey && index > 0) {
                                event.preventDefault()
                                onMove(index, -1)
                            } else if (event.key === nextKey && index < total - 1) {
                                event.preventDefault()
                                onMove(index, 1)
                            }
                        }}>
                        <span aria-hidden="true" className="grid grid-cols-2 gap-0.5">
                            {Array.from({ length: 6 }, (_, dot) => (
                                <span key={dot} className="size-0.5 rounded-full bg-current" />
                            ))}
                        </span>
                    </IconButton>
                ) : null}

                <IconButton
                    type="button"
                    variant="ghost"
                    size="icon-xs"
                    disabled={disabled}
                    className="absolute -top-1.5 -right-1.5 z-10 size-5 rounded-full bg-surface-overlay/95 text-foreground shadow-field hover:bg-surface-raised hover:text-destructive-foreground [&_svg]:size-3"
                    label={m.media_remove({ filename })}
                    onClick={() => onRemove(selection.assetId)}>
                    <CloseIcon aria-hidden="true" />
                </IconButton>

                {accessibilityBadge && !showAccessibilityText && asset !== undefined ? (
                    <AccessibilityTextBadge
                        disabled={disabled}
                        filename={filename}
                        value={selection.accessibilityText ?? ''}
                        generateAltText={
                            <GenerateAltTextButton
                                projectId={projectId}
                                assetId={asset.asset.id}
                                filename={asset.asset.originalFilename}
                                {...(mimeType ? { mimeType } : {})}
                                accessibilityText={selection.accessibilityText}
                                postText={generateAltTextContext}
                                disabled={disabled}
                                onGenerated={text =>
                                    onAccessibilityTextChange(asset.asset.id, text)
                                }
                            />
                        }
                        onChange={text => onAccessibilityTextChange(asset.asset.id, text)}
                    />
                ) : null}
            </div>
            {showAccessibilityText && asset !== undefined ? (
                <Field className="min-w-0 w-full max-w-full gap-1 page-sm:w-56">
                    <FieldLabel className="text-xs" htmlFor={accessibilityInputId}>
                        {m.media_accessibility_text()}
                    </FieldLabel>
                    <Input
                        id={accessibilityInputId}
                        value={selection.accessibilityText ?? ''}
                        disabled={disabled}
                        onChange={event =>
                            onAccessibilityTextChange(asset.asset.id, event.target.value)
                        }
                        placeholder={m.media_accessibility_placeholder()}
                        className="h-8 text-xs"
                    />
                    <GenerateAltTextButton
                        projectId={projectId}
                        assetId={asset.asset.id}
                        filename={asset.asset.originalFilename}
                        {...(mimeType ? { mimeType } : {})}
                        accessibilityText={selection.accessibilityText}
                        postText={generateAltTextContext}
                        disabled={disabled}
                        onGenerated={text => onAccessibilityTextChange(asset.asset.id, text)}
                    />
                </Field>
            ) : null}
        </div>
    )
}

/**
 * Optional description for screen readers, sent to the channels that carry one. It stays out
 * of the way: a small badge on the thumbnail, filled once a description exists.
 */
function AccessibilityTextBadge({
    disabled,
    filename,
    value,
    generateAltText,
    onChange,
}: {
    readonly disabled: boolean
    readonly filename: string
    readonly value: string
    /** The writing-help spark for this field, when writing help is available. */
    readonly generateAltText?: ReactNode
    readonly onChange: (text: string) => void
}) {
    const inputId = useId()
    const described = value.trim() !== ''
    return (
        <Popover>
            <PopoverTrigger
                disabled={disabled}
                data-media-accessibility-badge={described ? 'described' : 'empty'}
                aria-label={
                    described
                        ? m.media_accessibility_edit({ filename })
                        : m.media_accessibility_add({ filename })
                }
                className={
                    described
                        ? 'absolute end-1 bottom-1 rounded-sm bg-foreground px-1 text-[10px] leading-4 font-semibold text-background shadow-field focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary disabled:opacity-60'
                        : 'absolute end-1 bottom-1 rounded-sm bg-surface-overlay/90 px-1 text-[10px] leading-4 font-semibold text-muted-foreground shadow-field hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary disabled:opacity-60'
                }>
                {m.media_accessibility_badge()}
            </PopoverTrigger>
            <PopoverContent align="start" className="w-80 max-w-[calc(100vw-2rem)]">
                <Field className="gap-2">
                    <FieldLabel htmlFor={inputId}>{m.media_accessibility_text()}</FieldLabel>
                    <Textarea
                        id={inputId}
                        value={value}
                        disabled={disabled}
                        rows={3}
                        placeholder={m.media_accessibility_placeholder()}
                        onChange={event => onChange(event.target.value)}
                    />
                </Field>
                {generateAltText}
            </PopoverContent>
        </Popover>
    )
}

function upsertAssets(current: readonly MediaReference[], additions: readonly MediaReference[]) {
    const byId = new Map(current.map(asset => [asset.asset.id, asset]))
    for (const asset of additions) byId.set(asset.asset.id, asset)
    return [...byId.values()].sort(
        (left, right) =>
            right.asset.createdAt - left.asset.createdAt ||
            right.asset.id.localeCompare(left.asset.id)
    )
}

function mergeMediaAssets(
    current: readonly MediaReference[],
    additions: readonly MediaReference[]
): MediaReference[] {
    const byId = new Map(current.map(asset => [asset.asset.id, asset]))
    for (const asset of additions) byId.set(asset.asset.id, asset)
    return [...byId.values()]
}

function matchesMediaSearch(asset: MediaReference, search: string): boolean {
    return (
        search === '' ||
        asset.asset.originalFilename.toLocaleLowerCase().includes(search.toLocaleLowerCase())
    )
}

function mediaSelectionFor(asset: MediaReference): MediaSelection {
    return asset.asset.defaultAccessibilityText === null
        ? { assetId: asset.asset.id }
        : {
              assetId: asset.asset.id,
              accessibilityText: asset.asset.defaultAccessibilityText,
          }
}

function errorMessage(error: unknown) {
    if (error instanceof Error && error.message.startsWith('media_editor_')) {
        return m.media_editor_failed()
    }
    return mediaUploadErrorMessage(error)
}
