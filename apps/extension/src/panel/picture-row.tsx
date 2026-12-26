import { IconButton } from '@postdot/ui/components/icon-button'
import { Input } from '@postdot/ui/components/input'
import { CloseIcon } from '@solar-icons/react/linear/close'
import { useEffect, useState } from 'react'

import type { DraftPicture } from '../draft'
import { keptPicture } from '../pictures'
import { say } from '../words'

/** The address that shows a picture: its own, or one made from the bytes kept here. */
function usePictureAddress({ id, remote }: DraftPicture): string | undefined {
    const [address, setAddress] = useState(remote)
    useEffect(() => {
        if (remote !== undefined) return
        let made: string | undefined
        let current = true
        void keptPicture(id).then(picture => {
            if (picture === null || !current) return
            made = URL.createObjectURL(picture)
            setAddress(made)
        })
        return () => {
            current = false
            if (made !== undefined) URL.revokeObjectURL(made)
        }
    }, [id, remote])
    return address
}

export function PictureRow({
    picture,
    disabled,
    onDescribe,
    onRemove,
}: {
    readonly picture: DraftPicture
    readonly disabled: boolean
    readonly onDescribe: (description: string) => void
    readonly onRemove: () => void
}) {
    const address = usePictureAddress(picture)
    return (
        <li className="flex items-center gap-2 rounded-md bg-surface-inset p-2">
            <span className="size-14 shrink-0 overflow-hidden rounded-md bg-surface-control">
                {address === undefined ? null : (
                    <img
                        src={address}
                        alt=""
                        referrerPolicy="no-referrer"
                        className="size-full object-cover"
                    />
                )}
            </span>
            <Input
                dir="auto"
                className="min-w-0 flex-1"
                aria-label={say('picture_description')}
                placeholder={say('picture_description')}
                value={picture.description}
                disabled={disabled}
                onChange={event => onDescribe(event.target.value)}
            />
            <IconButton
                type="button"
                variant="ghost"
                label={say('picture_remove')}
                disabled={disabled}
                onClick={onRemove}>
                <CloseIcon />
            </IconButton>
        </li>
    )
}
