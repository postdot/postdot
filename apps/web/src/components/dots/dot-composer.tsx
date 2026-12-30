import type { AssistantReference } from '@postdot/core'
import { IconButton } from '@postdot/ui/components/icon-button'
import { ArrowUpIcon } from '@solar-icons/react/linear/arrow-up'
import { StopIcon } from '@solar-icons/react/linear/stop'
import { useEffect, useRef, useState } from 'react'

import { AssistantAttachMenu } from '@/components/assistant-attach-menu'
import { AssistantDictation } from '@/components/assistant-dictation'
import {
    AssistantMentionComposer,
    type AssistantComposerHandle,
} from '@/components/assistant-mention-composer'
import { useAssistantWorkspace } from '@/components/assistant-workspace-context'
import { MediaAttachmentPicker, type MediaSelection } from '@/components/media-attachment-picker'
import { dotRequest, DotRequestError, type Dot } from '@/lib/dots'
import * as m from '@/paraglide/messages.js'

const nothingChosen: readonly MediaSelection[] = []
/** What was being written to each dot, while Studio stays open. */
const drafts = new Map<string, string>()

const sendClass =
    'rounded-md bg-primary text-primary-foreground hover:bg-primary/90 hover:text-primary-foreground disabled:opacity-35'

/** Writing to a dot: words, pictures and references, or a voice. It may be written to while it works. */
export function DotComposer({
    dot,
    projectId,
    running,
    onSent,
}: {
    readonly dot: Dot
    /** Where pictures are kept and references are looked for. */
    readonly projectId: string | null
    readonly running: boolean
    readonly onSent: () => Promise<unknown>
}) {
    const { transcription } = useAssistantWorkspace()
    const [draft, setDraftState] = useState(() => drafts.get(dot.id) ?? '')
    const setDraft = (text: string) => {
        drafts.set(dot.id, text)
        setDraftState(text)
    }
    const [sending, setSending] = useState(false)
    const [uploading, setUploading] = useState(false)
    const [error, setError] = useState<string>()
    const [toolbar, setToolbar] = useState<HTMLDivElement | null>(null)
    const composer = useRef<AssistantComposerHandle | null>(null)
    const device = useRef<HTMLInputElement>(null)
    const names = useRef(new Map<string, string>())
    const busy = useRef(false)

    useEffect(() => {
        // Ready to write, except where a keyboard would cover what it says.
        if (window.matchMedia('(pointer: fine)').matches) composer.current?.focus()
    }, [])

    async function send() {
        const text = draft.trim()
        if (text === '' || uploading || busy.current) return
        busy.current = true
        setSending(true)
        setError(undefined)
        try {
            await dotRequest(`/${encodeURIComponent(dot.id)}/messages`, {
                method: 'POST',
                body: { text },
            })
            setDraft('')
            await onSent()
        } catch (cause) {
            setError(
                cause instanceof DotRequestError && cause.status === 429
                    ? m.inbox_assist_budget_message()
                    : m.assistant_send_failed()
            )
        } finally {
            busy.current = false
            setSending(false)
        }
    }

    const stops = running && draft.trim() === ''
    return (
        <form
            data-assistant-composer
            aria-label={m.dot_write_label({ name: dot.name })}
            className="relative mx-auto w-full max-w-[46rem] px-3 pt-1 pb-3 sm:px-6 sm:pb-4"
            onSubmit={event => {
                event.preventDefault()
                void send()
            }}>
            {projectId === null ? null : (
                <>
                    <input
                        ref={device}
                        type="file"
                        multiple
                        tabIndex={-1}
                        aria-hidden="true"
                        className="sr-only"
                        onChange={event => {
                            const files = Array.from(event.currentTarget.files ?? [])
                            if (files.length > 0) composer.current?.uploadFiles(files)
                            event.currentTarget.value = ''
                        }}
                    />
                    <div data-assistant-attachments className="[&_[data-media-picker]]:p-0">
                        <MediaAttachmentPicker
                            variant="publication-new-inline"
                            scopeId={`dot:${dot.id}`}
                            triggerContainer={toolbar}
                            renderTrigger={({ disabled, onOpenLibrary }) => (
                                <AssistantAttachMenu
                                    disabled={disabled || sending || uploading}
                                    onOpenLibrary={onOpenLibrary}
                                    onUploadFromDevice={() => device.current?.click()}
                                    onInsertMention={() => composer.current?.insertMentionTrigger()}
                                />
                            )}
                            attachmentShortcut={false}
                            projectId={projectId}
                            value={nothingChosen}
                            onAssetsChange={assets => {
                                for (const { asset } of assets)
                                    names.current.set(asset.id, asset.originalFilename)
                            }}
                            onChange={chosen => {
                                if (chosen.length === 0) return
                                composer.current?.insertMedia(
                                    chosen.map(
                                        ({ assetId }): AssistantReference => ({
                                            kind: 'media',
                                            projectId,
                                            id: assetId,
                                            title:
                                                names.current.get(assetId) ??
                                                m.assistant_reference_media(),
                                        })
                                    )
                                )
                            }}
                            showAccessibilityText={false}
                        />
                    </div>
                </>
            )}
            <AssistantMentionComposer
                value={draft}
                projectId={projectId}
                scopeKey={dot.id}
                placeholder={m.dot_write_label({ name: dot.name })}
                onChange={next => {
                    setDraft(next)
                    setError(undefined)
                }}
                onSend={() => void send()}
                onMediaError={setError}
                onUploadingChange={setUploading}
                composerRef={composer}
                footer={
                    <div
                        data-assistant-toolbar="true"
                        className="flex items-center justify-between gap-1.5 px-2 pt-0.5 pb-2">
                        {projectId === null ? (
                            <AssistantAttachMenu
                                disabled={sending || uploading}
                                onInsertMention={() => composer.current?.insertMentionTrigger()}
                            />
                        ) : (
                            <div ref={setToolbar} className="flex items-center" />
                        )}
                        <div className="flex items-center gap-1">
                            <AssistantDictation
                                transcription={transcription}
                                projectId={projectId}
                                disabled={sending || uploading}
                                onError={setError}
                                onText={text => composer.current?.insertText(text)}
                            />
                            {stops ? (
                                <IconButton
                                    type="button"
                                    size="icon"
                                    label={m.assistant_stop()}
                                    className={sendClass}
                                    onClick={() =>
                                        void dotRequest(`/${encodeURIComponent(dot.id)}/stop`, {
                                            method: 'POST',
                                        }).catch(() => setError(m.dot_save_failed_label()))
                                    }>
                                    <StopIcon aria-hidden="true" className="size-4" />
                                </IconButton>
                            ) : (
                                <IconButton
                                    type="submit"
                                    size="icon"
                                    label={m.assistant_send()}
                                    disabled={sending || uploading || draft.trim() === ''}
                                    className={sendClass}>
                                    <ArrowUpIcon aria-hidden="true" className="size-4" />
                                </IconButton>
                            )}
                        </div>
                    </div>
                }
            />
            {error === undefined ? null : (
                <p role="alert" className="mt-2 px-1 text-sm text-destructive-foreground">
                    {error}
                </p>
            )}
        </form>
    )
}
