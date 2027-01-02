import githubIcon from '@iconify-icons/simple-icons/github'
import gitlabIcon from '@iconify-icons/simple-icons/gitlab'
import slackIcon from '@iconify-icons/simple-icons/slack'
import { Icon } from '@iconify/react'
import type { ProjectSourceKind } from '@postdot/core'
import { cn } from '@postdot/ui/lib/utils'
import { DocumentTextIcon } from '@solar-icons/react/linear/document-text'
import { FileTextIcon } from '@solar-icons/react/linear/file-text'
import { GlobalIcon } from '@solar-icons/react/linear/global'
import { NotesMinimalisticIcon } from '@solar-icons/react/linear/notes-minimalistic'

const icons = {
    site: GlobalIcon,
    page: DocumentTextIcon,
    file: FileTextIcon,
    note: NotesMinimalisticIcon,
} as const

/** What a source is: the mark of the service for a repository, a line icon for the rest. */
export function SourceIcon({
    kind,
    address,
    className,
}: {
    readonly kind: ProjectSourceKind
    readonly address: string | null
    readonly className?: string
}) {
    const size = cn('size-[18px] shrink-0', className)
    if (kind === 'repository')
        return (
            <Icon
                icon={address?.startsWith('https://gitlab.com/') ? gitlabIcon : githubIcon}
                aria-hidden="true"
                className={size}
            />
        )
    if (address?.startsWith('https://app.slack.com/client/') === true)
        return <Icon icon={slackIcon} aria-hidden="true" className={size} />
    const Drawn = icons[kind]
    return <Drawn aria-hidden="true" className={size} />
}
