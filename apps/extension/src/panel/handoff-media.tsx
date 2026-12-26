import { IconButton } from '@postdot/ui/components/icon-button'
import { CopyIcon } from '@solar-icons/react/linear/copy'
import { DownloadMinimalisticIcon } from '@solar-icons/react/linear/download-minimalistic'
import { useEffect, useState } from 'react'

import { readMedia } from '../api'
import { copyPicture, copyText, isCopyable } from '../clipboard'
import type { HandoffMedia } from '../networks'
import { say } from '../words'

export interface LoadedMedia extends HandoffMedia {
    readonly type: string
    /** Absent for a video or a very large file, read only when it is downloaded. */
    readonly bytes: Blob | null
}

function download(bytes: Blob, name: string) {
    const link = document.createElement('a')
    link.href = URL.createObjectURL(bytes)
    link.download = name
    link.click()
    setTimeout(() => URL.revokeObjectURL(link.href), 60_000)
}

const fileName = (type: string, position: number) =>
    `${type.split('/')[0] || 'file'}-${position}.${/\/([a-z0-9]+)/.exec(type)?.[1]?.replace('jpeg', 'jpg') ?? 'bin'}`

/** One file to carry to the network: what it is, and the way to take it. */
export function HandoffMediaRow({
    projectId,
    media,
    position,
    onCopy,
    onFail,
}: {
    readonly projectId: string
    readonly media: LoadedMedia
    readonly position: number
    /** Runs a copy and tells the person how it went. */
    readonly onCopy: (copy: Promise<void>) => void
    readonly onFail: (error: unknown) => void
}) {
    const { assetId, bytes, description, type } = media
    const [address, setAddress] = useState<string>()
    useEffect(() => {
        if (bytes === null) return
        const made = URL.createObjectURL(bytes)
        setAddress(made)
        return () => URL.revokeObjectURL(made)
    }, [bytes])

    async function take() {
        const file = bytes ?? (await readMedia(projectId, assetId, 'everything')).bytes
        if (file !== null) download(file, fileName(type, position))
    }

    return (
        <li className="flex items-center gap-2 rounded-md bg-surface-inset p-2">
            <span className="size-14 shrink-0 overflow-hidden rounded-md bg-surface-control">
                {address === undefined ? null : (
                    <img src={address} alt="" className="size-full object-cover" />
                )}
            </span>
            {description === '' ? (
                <span className="flex-1" />
            ) : (
                <button
                    type="button"
                    className="min-w-0 flex-1 rounded-sm px-1 text-start text-xs text-muted-foreground outline-none hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring/50"
                    aria-label={`${say('handoff_copy_description')}: ${description}`}
                    title={say('handoff_copy_description')}
                    onClick={() => onCopy(copyText(description))}>
                    <span dir="auto" className="line-clamp-3">
                        {description}
                    </span>
                </button>
            )}
            {bytes !== null && isCopyable(bytes) ? (
                <IconButton
                    type="button"
                    variant="ghost"
                    label={say('handoff_copy_picture')}
                    onClick={() => onCopy(copyPicture(bytes))}>
                    <CopyIcon />
                </IconButton>
            ) : null}
            <IconButton
                type="button"
                variant="ghost"
                label={say('handoff_download')}
                onClick={() => void take().catch(onFail)}>
                <DownloadMinimalisticIcon />
            </IconButton>
        </li>
    )
}
