import { IconButton } from '@postdot/ui/components/icon-button'
import { Popover, PopoverContent, PopoverTrigger } from '@postdot/ui/components/popover'
import { Textarea } from '@postdot/ui/components/textarea'
import { cn } from '@postdot/ui/lib/utils'
import { PenIcon } from '@solar-icons/react/linear/pen'
import { SmileCircleIcon } from '@solar-icons/react/linear/smile-circle'
import { lazy, Suspense, useRef, useState, type ComponentProps } from 'react'

import { insertSignatureAtSelection, insertTextAtSelection } from '@/lib/text-insertion'
import * as m from '@/paraglide/messages.js'

import { PublicationEmojiPickerSkeleton } from './publication-emoji-picker-skeleton'

const loadEmojiPicker = () => import('./publication-emoji-picker')
const EmojiPicker = lazy(loadEmojiPicker)

type Props = Omit<ComponentProps<typeof Textarea>, 'value' | 'onChange' | 'ref'> & {
    readonly appearance?: 'field' | 'composer'
    readonly value: string
    readonly onValueChange: (value: string) => void
    readonly onToolbarMount?: (node: HTMLDivElement | null) => void
    /** Reusable text blocks offered in the toolbar, inserted at the caret. */
    readonly signatures?: readonly string[]
    /** The default signature prefill, so picking another one replaces it. */
    readonly defaultSignature?: string
}

/** Text commands remain separate from the publication payload and preview. */
export function PublicationTextEditor({
    appearance = 'field',
    value,
    onValueChange,
    className,
    disabled,
    onToolbarMount,
    signatures,
    defaultSignature,
    ...props
}: Props) {
    const textarea = useRef<HTMLTextAreaElement>(null)
    const selection = useRef({ start: 0, end: 0 })
    const [open, setOpen] = useState(false)
    const [signaturesOpen, setSignaturesOpen] = useState(false)

    function rememberSelection() {
        if (textarea.current)
            selection.current = {
                start: textarea.current.selectionStart,
                end: textarea.current.selectionEnd,
            }
    }

    function insert(inserted: string, close: () => void) {
        const { start, end } = selection.current
        const next = insertTextAtSelection(value, inserted, { start, end }, props.maxLength)
        if (next === null) return
        close()
        requestAnimationFrame(() => {
            const input = textarea.current
            if (!input) return
            input.focus()
            input.setSelectionRange(start, end)
            // Native insertion keeps the textarea undo history when supported.
            if (!document.execCommand('insertText', false, inserted)) onValueChange(next)
            input.setSelectionRange(start + inserted.length, start + inserted.length)
        })
    }

    function insertSignature(signature: string, close: () => void) {
        const { start, end } = selection.current
        const next = insertSignatureAtSelection(
            value,
            signature,
            { start, end },
            defaultSignature,
            props.maxLength
        )
        if (next === null) return
        close()
        // The inserted text may differ from the raw signature (line break
        // prefix, prefill replacement), so always go through onValueChange.
        onValueChange(next)
        requestAnimationFrame(() => {
            const input = textarea.current
            if (!input) return
            input.focus()
            const caret = next.length - (value.length - end)
            input.setSelectionRange(caret, caret)
        })
    }

    function insertEmoji(emoji: string) {
        insert(emoji, () => setOpen(false))
    }
    return (
        <div className="relative min-w-0">
            <div data-editor-toolbar="true" className="flex flex-wrap items-center gap-1 p-2">
                <div ref={onToolbarMount} className="contents" />
                <Popover
                    open={open}
                    onOpenChange={next => {
                        if (next) rememberSelection()
                        setOpen(next)
                    }}>
                    <PopoverTrigger
                        render={
                            <IconButton
                                type="button"
                                size="icon"
                                variant="ghost"
                                disabled={disabled}
                                label={m.publication_emoji_insert()}
                                onPointerEnter={() => {
                                    void loadEmojiPicker()
                                }}
                                onFocus={() => {
                                    void loadEmojiPicker()
                                }}
                            />
                        }>
                        <SmileCircleIcon aria-hidden="true" />
                    </PopoverTrigger>

                    <PopoverContent
                        padded={false}
                        align="end"
                        side="top"
                        finalFocus={textarea}
                        aria-label={m.publication_emoji_insert()}
                        className="w-80 max-w-[calc(100vw-2rem)]">
                        <Suspense fallback={<PublicationEmojiPickerSkeleton />}>
                            {open ? (
                                <EmojiPicker
                                    onSelect={insertEmoji}
                                    remainingCharacters={
                                        props.maxLength === undefined
                                            ? undefined
                                            : props.maxLength -
                                              (value.length -
                                                  (selection.current.end - selection.current.start))
                                    }
                                />
                            ) : null}
                        </Suspense>
                    </PopoverContent>
                </Popover>
                {signatures !== undefined && signatures.length > 0 ? (
                    <Popover
                        open={signaturesOpen}
                        onOpenChange={next => {
                            if (next) rememberSelection()
                            setSignaturesOpen(next)
                        }}>
                        <PopoverTrigger
                            render={
                                <IconButton
                                    type="button"
                                    size="icon"
                                    variant="ghost"
                                    disabled={disabled}
                                    label={m.signatures_insert()}
                                />
                            }>
                            <PenIcon aria-hidden="true" />
                        </PopoverTrigger>
                        <PopoverContent
                            padded={false}
                            align="end"
                            side="top"
                            finalFocus={textarea}
                            aria-label={m.signatures_insert()}
                            className="w-72 max-w-[calc(100vw-2rem)]">
                            <ul className="max-h-64 overflow-y-auto p-1">
                                {signatures.map((signature, index) => (
                                    <li key={index}>
                                        <button
                                            type="button"
                                            className="w-full rounded-sm px-2 py-1.5 text-left text-sm whitespace-pre-wrap wrap-anywhere hover:bg-surface-control-hover"
                                            onClick={() =>
                                                insertSignature(signature, () =>
                                                    setSignaturesOpen(false)
                                                )
                                            }>
                                            {signature}
                                        </button>
                                    </li>
                                ))}
                            </ul>
                        </PopoverContent>
                    </Popover>
                ) : null}
            </div>
            <Textarea
                {...props}
                ref={textarea}
                dir="auto"
                disabled={disabled}
                value={value}
                onChange={event => onValueChange(event.target.value)}
                className={cn(
                    appearance === 'composer' &&
                        'min-h-56 resize-none rounded-none border-0 bg-transparent p-4 text-base leading-7 shadow-none focus-visible:ring-0 dark:bg-transparent',
                    className,
                    'focus-visible:ring-0 focus-visible:border-transparent'
                )}
            />
        </div>
    )
}
