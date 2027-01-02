import { IconButton } from '@postdot/ui/components/icon-button'
import { CheckIcon } from '@solar-icons/react/linear/check'
import { CopyIcon } from '@solar-icons/react/linear/copy'
import { useEffect, useState } from 'react'

import { copyToClipboard } from '@/lib/clipboard'
import * as m from '@/paraglide/messages.js'

/** Copies a message, and says for a moment that it did. */
export function CopyMessageButton({
    text,
    className,
}: {
    readonly text: string
    readonly className?: string
}) {
    const [copied, setCopied] = useState(false)
    useEffect(() => {
        if (!copied) return
        const timer = setTimeout(() => setCopied(false), 2_000)
        return () => clearTimeout(timer)
    }, [copied])
    return (
        <IconButton
            className={className}
            label={copied ? m.access_copied() : m.common_copy()}
            onClick={() => void copyToClipboard(text).then(setCopied)}
            size="icon-sm"
            variant="ghost">
            {copied ? <CheckIcon aria-hidden="true" /> : <CopyIcon aria-hidden="true" />}
        </IconButton>
    )
}
