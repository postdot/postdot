import { Button } from '@postdot/ui/components/button'
import { cn } from '@postdot/ui/lib/utils'
import { CheckIcon } from '@solar-icons/react/linear/check'
import { CopyIcon } from '@solar-icons/react/linear/copy'
import { useEffect, useRef, useState, type ComponentProps, type ReactNode } from 'react'

import { useLanguage } from '@/lib/i18n'
import * as m from '@/paraglide/messages.js'

/**
 * The one mono/secret display box (settings): text always wraps inside the
 * available width and never clips or scrolls sideways, so a key, redirect
 * URL or invite link stays fully readable and manually copyable when the
 * clipboard is unavailable. Long tokens break anywhere.
 */
export function SecretBox({
    children,
    className,
    ...props
}: {
    readonly children: ReactNode
    readonly className?: string
} & Omit<ComponentProps<'code'>, 'children' | 'className'>) {
    return (
        <code
            {...props}
            className={cn(
                'block min-w-0 rounded-md bg-surface-field px-3 py-2 text-xs leading-5 font-medium break-words text-foreground shadow-field select-all [overflow-wrap:anywhere]',
                className
            )}>
            {children}
        </code>
    )
}

type ClipboardWriter = (text: string) => Promise<void>

function defaultClipboardWriter(): ClipboardWriter | null {
    if (typeof navigator === 'undefined') return null
    return navigator.clipboard?.writeText?.bind(navigator.clipboard) ?? null
}

/**
 * Copies text when the browser allows it. Returns false instead of throwing
 * when the clipboard is missing or refuses, so callers can show the honest
 * failure and keep the text on screen for manual copying.
 */
export async function copyToClipboard(
    text: string,
    writeText: ClipboardWriter | null = defaultClipboardWriter()
): Promise<boolean> {
    if (writeText === null) return false
    try {
        await writeText(text)
        return true
    } catch {
        return false
    }
}

const copiedResetMs = 2_000

/**
 * The one copy-feedback pattern: on success the button flips to a check and
 * "Copied" for two seconds; on failure an alert next to the button says
 * copying was unavailable and the text stays selectable where it is shown.
 */
export function CopyButton({
    text,
    label,
    copiedLabel,
    failedLabel,
    onCopied,
    onFailed,
    ...buttonProps
}: {
    readonly text: string
    readonly label?: string
    readonly copiedLabel?: string
    readonly failedLabel?: string
    readonly onCopied?: () => void
    readonly onFailed?: () => void
} & Omit<ComponentProps<typeof Button>, 'type' | 'onClick'>) {
    useLanguage()
    const [state, setState] = useState<'idle' | 'copied' | 'failed'>('idle')
    const timer = useRef<ReturnType<typeof setTimeout> | null>(null)

    useEffect(
        () => () => {
            if (timer.current !== null) clearTimeout(timer.current)
        },
        []
    )

    function scheduleReset() {
        if (timer.current !== null) clearTimeout(timer.current)
        timer.current = setTimeout(() => setState('idle'), copiedResetMs)
    }

    async function copy() {
        if (await copyToClipboard(text)) {
            setState('copied')
            scheduleReset()
            onCopied?.()
        } else {
            setState('failed')
            scheduleReset()
            onFailed?.()
        }
    }

    return (
        <>
            <Button type="button" {...buttonProps} onClick={() => void copy()}>
                {state === 'copied' ? (
                    <CheckIcon aria-hidden="true" />
                ) : (
                    <CopyIcon aria-hidden="true" />
                )}
                {state === 'copied'
                    ? (copiedLabel ?? m.two_factor_copied())
                    : (label ?? m.common_copy())}
            </Button>
            {state === 'failed' ? (
                <span role="alert" className="min-w-0 text-sm text-state-failed">
                    {failedLabel ?? m.common_copy_unavailable()}
                </span>
            ) : null}
            {state === 'copied' ? (
                <span role="status" className="sr-only">
                    {copiedLabel ?? m.two_factor_copied()}
                </span>
            ) : null}
        </>
    )
}

/**
 * The one secret display with its copy action: the box always takes the full
 * available width on its own row, and the copy button with its feedback sits
 * on the row below. The failure alert therefore never competes for the box's
 * width, so a refused copy can never squeeze the text to one character per
 * line. Grouped children (for example a key shown in groups of four) can
 * replace the plain text inside the box.
 */
export function CopyableSecretBox({
    text,
    children,
    label,
    copiedLabel,
    failedLabel,
    onCopied,
    onFailed,
    boxClassName,
    buttonClassName,
    buttonProps,
    ...boxProps
}: {
    readonly text: string
    readonly children?: ReactNode
    readonly label?: string
    readonly copiedLabel?: string
    readonly failedLabel?: string
    readonly onCopied?: () => void
    readonly onFailed?: () => void
    readonly boxClassName?: string
    readonly buttonClassName?: string
    readonly buttonProps?: Omit<
        ComponentProps<typeof Button>,
        'type' | 'onClick' | 'children' | 'className'
    >
} & Omit<ComponentProps<'code'>, 'children' | 'className'>) {
    return (
        <div className="grid min-w-0 gap-2">
            <SecretBox {...boxProps} className={boxClassName}>
                {children ?? text}
            </SecretBox>
            <div className="flex min-w-0 flex-wrap items-center gap-x-3 gap-y-1">
                <CopyButton
                    {...buttonProps}
                    className={buttonClassName}
                    copiedLabel={copiedLabel}
                    failedLabel={failedLabel}
                    label={label}
                    onCopied={onCopied}
                    onFailed={onFailed}
                    text={text}
                />
            </div>
        </div>
    )
}
