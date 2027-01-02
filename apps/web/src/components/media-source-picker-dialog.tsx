import type { MediaImportSource } from '@postdot/client'
import { Alert, AlertDescription } from '@postdot/ui/components/alert'
import { Button, buttonVariants } from '@postdot/ui/components/button'
import {
    Dialog,
    DialogContent,
    DialogDescription,
    DialogFooter,
    DialogHeader,
    DialogTitle,
} from '@postdot/ui/components/dialog'
import { Input } from '@postdot/ui/components/input'
import { CameraIcon } from '@solar-icons/react/linear/camera'
import { FolderOpenIcon } from '@solar-icons/react/linear/folder-open'
import { GalleryAddIcon } from '@solar-icons/react/linear/gallery-add'
import { LinkIcon } from '@solar-icons/react/linear/link'
import { UploadIcon } from '@solar-icons/react/linear/upload'
import { useEffect, useState, type ReactNode } from 'react'

import { GoogleDriveIcon } from '@/components/sources/google-drive-panel'
import * as m from '@/paraglide/messages.js'

export interface MediaDriveImportFileView {
    readonly id: string
    readonly title: string | null
    readonly state: 'waiting' | 'copying' | 'ready' | 'failed'
    /** A finished sentence for a refused file, resolved by the caller. */
    readonly problem: string | null
}

export interface MediaSourcePickerDialogProps {
    readonly open: boolean
    readonly onOpenChange: (open: boolean) => void
    readonly sources: readonly MediaImportSource[]
    readonly sourcesLoading: boolean
    readonly disabled: boolean
    readonly urlImportPending: boolean
    readonly urlImportError: string | null
    readonly onDevice: () => void
    readonly onWebcam: () => void
    readonly onImportUrl: (url: string) => Promise<void>
    readonly onBlankMeme?: () => void
    readonly onGoogleDrive?: () => void
    readonly googleDrivePending?: boolean
    readonly googleDriveWaiting?: boolean
    readonly googleDriveBlockedUrl?: string | null
    readonly onGoogleDriveBlockedFollowed?: () => void
    readonly googleDriveError?: string | null
    readonly googleDriveFiles?: readonly MediaDriveImportFileView[]
    readonly googleDriveSetup?: ReactNode
}

export function MediaSourcePickerDialog({
    open,
    onOpenChange,
    sources,
    sourcesLoading,
    disabled,
    urlImportPending,
    urlImportError,
    onDevice,
    onWebcam,
    onImportUrl,
    onBlankMeme,
    onGoogleDrive,
    googleDrivePending = false,
    googleDriveWaiting = false,
    googleDriveBlockedUrl = null,
    onGoogleDriveBlockedFollowed,
    googleDriveError = null,
    googleDriveFiles = [],
    googleDriveSetup,
}: MediaSourcePickerDialogProps) {
    const [selectedSource, setSelectedSource] = useState<MediaImportSource['id'] | null>(null)
    const [url, setUrl] = useState('')

    useEffect(() => {
        if (!open) {
            setSelectedSource(null)
            setUrl('')
        }
    }, [open])

    const hasDeviceSource = sources.some(source => source.id === 'device')
    const hasWebcamSource = sources.some(source => source.id === 'webcam')
    const hasUrlSource = sources.some(source => source.id === 'url')
    const hasDriveSource =
        onGoogleDrive !== undefined && sources.some(source => source.id === 'google-drive')
    const driveBusy = googleDrivePending || googleDriveWaiting
    const driveFilesList = (
        <ul className="grid gap-1" aria-label={m.media_source_google_drive_label()}>
            {googleDriveFiles.map(file => (
                <li
                    key={file.id}
                    className="flex min-h-9 items-center gap-3 px-1 py-1"
                    data-drive-import-file={file.id}>
                    <span className="min-w-0 truncate text-sm">
                        <bdi>{file.title ?? m.drive_file_gone_label()}</bdi>
                    </span>
                    <span className="ms-auto shrink-0 text-xs text-muted-foreground">
                        {file.state === 'copying' ? m.media_drive_copying_label() : file.problem}
                    </span>
                </li>
            ))}
        </ul>
    )
    const driveRefused = googleDriveFiles.some(file => file.state === 'failed')

    return (
        <Dialog open={open} onOpenChange={onOpenChange}>
            <DialogContent
                className="max-h-[calc(100dvh-2rem)] overflow-x-hidden overflow-y-auto"
                data-media-source-picker="true">
                <DialogHeader>
                    <DialogTitle>{m.media_source_picker_title()}</DialogTitle>
                    <DialogDescription>{m.media_source_picker_description()}</DialogDescription>
                </DialogHeader>

                {/* While a Drive import runs, its waiting sentence and files take
                    the place of the source rows; they come back once it settles. */}
                {!driveBusy ? (
                    <div
                        className="grid gap-1"
                        role="list"
                        aria-busy={sourcesLoading}
                        aria-label={m.media_sources_label()}>
                        {hasDeviceSource ? (
                            <Button
                                type="button"
                                variant="ghost"
                                disabled={disabled}
                                data-media-source="device"
                                className="h-auto min-w-0 w-full justify-start gap-3 px-3 py-3 text-start"
                                onClick={onDevice}>
                                <span className="flex size-9 shrink-0 items-center justify-center rounded-md bg-muted text-foreground">
                                    <FolderOpenIcon aria-hidden="true" />
                                </span>
                                <span className="min-w-0 whitespace-normal break-words">
                                    <span className="block text-sm font-medium">
                                        {m.media_source_device()}
                                    </span>
                                    <span className="block text-xs text-muted-foreground">
                                        {m.media_source_device_description()}
                                    </span>
                                </span>
                            </Button>
                        ) : null}
                        {hasWebcamSource ? (
                            <Button
                                type="button"
                                variant="ghost"
                                disabled={disabled}
                                data-media-source="webcam"
                                className="h-auto min-w-0 w-full justify-start gap-3 px-3 py-3 text-start"
                                onClick={onWebcam}>
                                <span className="flex size-9 shrink-0 items-center justify-center rounded-md bg-muted text-foreground">
                                    <CameraIcon aria-hidden="true" />
                                </span>
                                <span className="min-w-0 whitespace-normal break-words">
                                    <span className="block text-sm font-medium">
                                        {m.media_source_webcam()}
                                    </span>
                                    <span className="block text-xs text-muted-foreground">
                                        {m.media_source_webcam_description()}
                                    </span>
                                </span>
                            </Button>
                        ) : null}
                        {hasUrlSource ? (
                            <Button
                                type="button"
                                variant="ghost"
                                disabled={disabled || urlImportPending}
                                data-media-source="url"
                                aria-pressed={selectedSource === 'url'}
                                className="h-auto min-w-0 w-full justify-start gap-3 px-3 py-3 text-start"
                                onClick={() => setSelectedSource('url')}>
                                <span className="flex size-9 shrink-0 items-center justify-center rounded-md bg-muted text-foreground">
                                    <LinkIcon aria-hidden="true" />
                                </span>
                                <span className="min-w-0 whitespace-normal break-words">
                                    <span className="block text-sm font-medium">
                                        {m.media_source_url()}
                                    </span>
                                    <span className="block text-xs text-muted-foreground">
                                        {m.media_source_url_description()}
                                    </span>
                                </span>
                            </Button>
                        ) : null}
                        {hasDriveSource ? (
                            <Button
                                type="button"
                                variant="ghost"
                                disabled={disabled || driveBusy}
                                data-media-source="google-drive"
                                aria-pressed={googleDriveWaiting}
                                className="h-auto min-w-0 w-full justify-start gap-3 px-3 py-3 text-start"
                                onClick={onGoogleDrive}>
                                <span className="flex size-9 shrink-0 items-center justify-center rounded-md bg-muted text-foreground">
                                    <GoogleDriveIcon />
                                </span>
                                <span className="min-w-0 whitespace-normal break-words">
                                    <span className="block text-sm font-medium">
                                        {m.media_source_google_drive_label()}
                                    </span>
                                    <span className="block text-xs text-muted-foreground">
                                        {m.media_source_google_drive_description()}
                                    </span>
                                </span>
                            </Button>
                        ) : null}
                        {onBlankMeme !== undefined ? (
                            <Button
                                type="button"
                                variant="ghost"
                                disabled={disabled}
                                data-media-source="blank-image"
                                className="h-auto min-w-0 w-full justify-start gap-3 px-3 py-3 text-start"
                                onClick={onBlankMeme}>
                                <span className="flex size-9 shrink-0 items-center justify-center rounded-md bg-muted text-foreground">
                                    <GalleryAddIcon aria-hidden="true" />
                                </span>
                                <span className="min-w-0 whitespace-normal break-words">
                                    <span className="block text-sm font-medium">
                                        {m.media_source_blank_image_label()}
                                    </span>
                                    <span className="block text-xs text-muted-foreground">
                                        {m.media_source_blank_image_description()}
                                    </span>
                                </span>
                            </Button>
                        ) : null}
                    </div>
                ) : null}

                {selectedSource === 'url' ? (
                    <MediaUrlImportForm
                        disabled={disabled}
                        onImportUrl={onImportUrl}
                        setUrl={setUrl}
                        url={url}
                        urlImportError={urlImportError}
                        urlImportPending={urlImportPending}
                    />
                ) : null}

                {googleDriveSetup !== undefined ? googleDriveSetup : null}
                {googleDriveSetup === undefined && driveBusy ? (
                    <div className="grid gap-3">
                        {googleDriveFiles.length === 0 ? (
                            <p role="status" className="text-sm text-muted-foreground">
                                {m.media_drive_waiting_message()}
                            </p>
                        ) : null}
                        {googleDriveBlockedUrl !== null ? (
                            <div>
                                <a
                                    href={googleDriveBlockedUrl}
                                    target="_blank"
                                    rel="noopener noreferrer"
                                    className={buttonVariants({ size: 'lg' })}
                                    onClick={() =>
                                        setTimeout(() => onGoogleDriveBlockedFollowed?.())
                                    }>
                                    {m.service_open_keys_button({ service: 'Google' })}
                                </a>
                            </div>
                        ) : null}
                        {googleDriveFiles.length > 0 ? driveFilesList : null}
                    </div>
                ) : null}
                {/* Settled: the rows are back so another import can start, and a
                    refused file stays readable until the next one does. */}
                {googleDriveSetup === undefined && !driveBusy && driveRefused
                    ? driveFilesList
                    : null}
                {googleDriveSetup === undefined && googleDriveError !== null ? (
                    <Alert variant="destructive">
                        <AlertDescription>{googleDriveError}</AlertDescription>
                    </Alert>
                ) : null}
            </DialogContent>
        </Dialog>
    )
}

export interface MediaUrlImportDialogProps {
    readonly open: boolean
    readonly onOpenChange: (open: boolean) => void
    readonly disabled: boolean
    readonly urlImportPending: boolean
    readonly urlImportError: string | null
    readonly onImportUrl: (url: string) => Promise<void>
}

export function MediaUrlImportDialog({
    open,
    onOpenChange,
    disabled,
    urlImportPending,
    urlImportError,
    onImportUrl,
}: MediaUrlImportDialogProps) {
    const [url, setUrl] = useState('')

    useEffect(() => {
        if (!open) setUrl('')
    }, [open])

    return (
        <Dialog
            open={open}
            onOpenChange={nextOpen => {
                if (!nextOpen && urlImportPending) return
                onOpenChange(nextOpen)
            }}>
            <DialogContent
                className="max-h-[calc(100dvh-2rem)] overflow-x-hidden overflow-y-auto"
                data-media-url-import-dialog="true">
                <DialogHeader>
                    <DialogTitle>{m.media_url_import_title()}</DialogTitle>
                </DialogHeader>
                <MediaUrlImportForm
                    disabled={disabled}
                    onCancel={() => {
                        if (!urlImportPending) onOpenChange(false)
                    }}
                    onImportUrl={onImportUrl}
                    setUrl={setUrl}
                    url={url}
                    urlImportError={urlImportError}
                    urlImportPending={urlImportPending}
                />
            </DialogContent>
        </Dialog>
    )
}

function MediaUrlImportForm({
    url,
    setUrl,
    disabled,
    urlImportPending,
    urlImportError,
    onCancel,
    onImportUrl,
}: {
    readonly url: string
    readonly setUrl: (value: string) => void
    readonly disabled: boolean
    readonly urlImportPending: boolean
    readonly urlImportError: string | null
    readonly onCancel?: () => void
    readonly onImportUrl: (url: string) => Promise<void>
}) {
    return (
        <form
            className="grid gap-3"
            onSubmit={event => {
                event.preventDefault()
                if (url.trim() === '' || urlImportPending) return
                void onImportUrl(url)
            }}>
            <div className="grid gap-1.5">
                <label className="text-sm font-medium" htmlFor="media-source-url">
                    {m.media_source_url_label()}
                </label>
                <Input
                    id="media-source-url"
                    type="url"
                    value={url}
                    autoFocus
                    disabled={disabled || urlImportPending}
                    placeholder={m.media_source_url_placeholder()}
                    onChange={event => setUrl(event.target.value)}
                />
                <p className="text-xs text-muted-foreground">{m.media_source_url_hint()}</p>
            </div>
            {urlImportError !== null ? (
                <Alert variant="destructive">
                    <AlertDescription>{urlImportError}</AlertDescription>
                </Alert>
            ) : null}
            <DialogFooter className="-mx-0 -mb-0 rounded-none border-0 bg-transparent p-0 sm:justify-end">
                {onCancel ? (
                    <Button
                        type="button"
                        variant="ghost"
                        disabled={urlImportPending}
                        onClick={onCancel}>
                        {m.common_cancel()}
                    </Button>
                ) : null}
                <Button type="submit" disabled={disabled || url.trim() === '' || urlImportPending}>
                    <UploadIcon aria-hidden="true" />
                    {urlImportPending
                        ? m.media_source_url_importing()
                        : m.media_source_url_import()}
                </Button>
            </DialogFooter>
        </form>
    )
}
