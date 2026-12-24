import {
    basePhoto,
    createBlankDocument,
    createPhotoDocument,
    type ImageDocument,
    parseDocument,
    refitPhoto,
    visibleSize,
} from '@postdot/image-model'
import { Alert, AlertDescription } from '@postdot/ui/components/alert'
import { Dialog, DialogContent, DialogDescription } from '@postdot/ui/components/dialog'
import { useEffect, useRef, useState } from 'react'

import { api, type MediaReference } from '@/lib/api'
import { useLanguage } from '@/lib/i18n'
import { openImageDesign, type ImageDesign } from '@/lib/image-designs'
import * as m from '@/paraglide/messages.js'

import { LayerImages } from './canvas/layer-images'
import { EditorHeader } from './editor-header'
import { EditorWorkspace, type ImageEditorProps } from './editor-workspace'

import './model/fonts.css'

function savedDocument(asset: MediaReference): ImageDocument | null {
    if (!asset.asset.editorState) return null
    try {
        const saved = parseDocument(JSON.parse(asset.asset.editorState))
        // Version 1 pointed at its own flattened file this way.
        for (const layer of saved?.layers ?? [])
            if (layer.kind === 'image' && layer.assetId === 'editor:self')
                layer.assetId = asset.asset.id
        return saved
    } catch {
        return null
    }
}

/** A design keeps its pictures from being deleted, so they are all there to load. */
async function openDesign(projectId: string, designId: string, images: LayerImages) {
    const { design, document } = await openImageDesign(projectId, designId)
    const read = parseDocument(JSON.parse(document))
    if (read === null) throw new Error('The design could not be read')
    await images.loadAll(read)
    return { design, document: read }
}

async function openAsset(
    asset: MediaReference | null,
    images: LayerImages
): Promise<ImageDocument> {
    if (asset === null) return createBlankDocument()
    const saved = savedDocument(asset)
    if (saved !== null) {
        try {
            await images.loadAll(saved)
            const photo = basePhoto(saved)
            const image = photo && images.get(photo.assetId)
            return image ? refitPhoto(saved, visibleSize(photo, image)) : saved
        } catch {
            // One of its images is gone: the flattened result can still be edited.
        }
    }
    return createPhotoDocument(asset.asset.id, await images.load(asset.asset.id))
}

/** Edits an image, or composes one from scratch, and saves the result as new media. */
export function ImageEditorDialog(props: ImageEditorProps) {
    useLanguage()
    const { asset, start, projectId, onClose } = props
    const [images] = useState(
        () => new LayerImages(assetId => api.mediaContentUrl(projectId, assetId))
    )
    const [opened, setOpened] = useState<
        { document: ImageDocument; design: ImageDesign | null; name: string } | 'failed' | null
    >(null)
    const requestClose = useRef(onClose)

    useEffect(() => {
        let active = true
        const opening = start
            ? openDesign(projectId, start.designId, images).then(({ design, document }) => ({
                  document,
                  design: start.asCopy ? null : design,
                  name: design.name,
              }))
            : openAsset(asset, images).then(document => ({ document, design: null, name: '' }))
        opening.then(
            result => active && setOpened(result),
            () => active && setOpened('failed')
        )
        return () => {
            active = false
        }
        // What to open is settled when the editor opens.
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [asset, images])

    return (
        <Dialog
            open
            onOpenChange={(open, details) => {
                // Escape steps back inside the editor and never leaves it.
                if (open || details.reason === 'escape-key') return
                requestClose.current()
            }}>
            <DialogContent
                size="editor"
                padding="none"
                showCloseButton={false}
                data-image-editor="true"
                className="flex h-dvh max-h-none w-screen max-w-none flex-col gap-0 overflow-hidden rounded-none border-0 sm:max-w-none">
                <DialogDescription className="sr-only">
                    {m.image_editor_description()}
                </DialogDescription>
                {opened === null || opened === 'failed' ? (
                    <>
                        <EditorHeader asset={asset} onClose={onClose} />
                        <div className="flex flex-1 items-center justify-center bg-surface-canvas p-6 text-muted-foreground">
                            {opened === 'failed' ? (
                                <Alert variant="destructive" className="w-max max-w-full">
                                    <AlertDescription>
                                        {m.media_editor_unreadable()}
                                    </AlertDescription>
                                </Alert>
                            ) : (
                                m.common_loading()
                            )}
                        </div>
                    </>
                ) : (
                    <EditorWorkspace
                        {...props}
                        images={images}
                        opened={opened.document}
                        openedDesign={opened.design}
                        openedName={opened.name}
                        readDesign={design => openDesign(projectId, design.id, images)}
                        requestClose={requestClose}
                    />
                )}
            </DialogContent>
        </Dialog>
    )
}
