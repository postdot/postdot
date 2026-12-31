import { projectGuidelineMaxLength } from '@postdot/core'
import { Button, buttonVariants } from '@postdot/ui/components/button'
import { Textarea } from '@postdot/ui/components/textarea'
import { cn } from '@postdot/ui/lib/utils'
import { AltArrowDownIcon } from '@solar-icons/react/linear/alt-arrow-down'
import { Link } from '@tanstack/react-router'
import { useId, useState } from 'react'

import type { BlockPlace } from '@/components/post-versions'
import { assistantProjectPath } from '@/lib/assistant-block-navigation'
import { formatDate } from '@/lib/format'
import { useLanguage } from '@/lib/i18n'
import { useVoiceNote } from '@/lib/post-versions'
import { withFixedSpaces } from '@/lib/typography'
import * as m from '@/paraglide/messages.js'

const guidelinesPath = (projectId: string) =>
    `${assistantProjectPath(projectId, 'settings')}#project-guidelines`

/** One sentence about how a project speaks: kept, corrected or refused, with its posts. */
export function VoiceNoteBlock({
    projectId,
    noteId,
    place,
}: {
    readonly projectId: string
    readonly noteId: string
    readonly place: BlockPlace
}) {
    const live = useVoiceNote(projectId, noteId, place.moved)
    const { locale } = useLanguage()
    const id = useId()
    const [writing, setWriting] = useState<string | null>(null)
    const [open, setOpen] = useState(false)
    const note = live.value
    // Said again with other words, it is answered further down.
    if (note === undefined || (place.again && note.state === 'waiting')) return null
    const failure =
        live.failed === null ? null : (
            <p role="alert" className="text-sm text-destructive-foreground">
                {live.failed === 'guidelines_full' ? m.guideline_full() : m.dot_save_failed_label()}
            </p>
        )
    if (note.kind === 'language')
        return (
            <div className="flex max-w-[30rem] flex-col items-start gap-1 text-[13px] text-muted-foreground">
                <p role="status">
                    {note.state === 'kept'
                        ? withFixedSpaces(m.voice_language_message({ statement: note.statement }))
                        : m.voice_language_once_message()}
                </p>
                {note.state === 'kept' && note.canDecide ? (
                    <Button
                        type="button"
                        variant="link"
                        size="sm"
                        className="h-auto p-0 pointer-coarse:min-h-10"
                        disabled={live.pending}
                        onClick={() => void live.answer(false)}>
                        {m.voice_language_once_button()}
                    </Button>
                ) : null}
                {failure}
            </div>
        )
    const waits = note.state === 'waiting'
    const keep = (statement?: string) =>
        void live.answer(true, statement).then(done => {
            if (done) setWriting(null)
        })
    return (
        <section
            aria-label={m.voice_keep_title({ project: note.projectName })}
            data-voice-note={note.state}
            className="flex max-w-[30rem] flex-col gap-2">
            <div className="flex flex-col gap-1.5 rounded-md bg-surface-raised p-3.5">
                {waits ? (
                    <p id={id} className="text-[13px] text-muted-foreground">
                        {withFixedSpaces(m.voice_keep_title({ project: note.projectName }))}
                    </p>
                ) : null}
                {writing === null ? (
                    <p
                        dir="auto"
                        className={cn(
                            'break-words text-base',
                            waits
                                ? 'font-medium'
                                : note.state === 'refused' && 'text-muted-foreground'
                        )}>
                        {withFixedSpaces(note.statement)}
                    </p>
                ) : (
                    <Textarea
                        autoFocus
                        dir="auto"
                        aria-labelledby={id}
                        maxLength={projectGuidelineMaxLength}
                        disabled={live.pending}
                        value={writing}
                        onChange={event => setWriting(event.target.value)}
                    />
                )}
                {note.state === 'kept' ? (
                    <p
                        role="status"
                        className="flex flex-wrap items-center gap-x-3 text-[13px] text-muted-foreground">
                        {m.voice_kept_message({ project: note.projectName })}
                        <Link
                            to={guidelinesPath(projectId)}
                            className={buttonVariants({
                                variant: 'link',
                                size: 'sm',
                                className: 'h-auto p-0 pointer-coarse:min-h-10',
                            })}>
                            {m.common_view()}
                        </Link>
                    </p>
                ) : note.state === 'refused' ? (
                    <p role="status" className="text-[13px] text-muted-foreground">
                        {m.voice_refused_message()}
                    </p>
                ) : null}
            </div>
            {!waits ? null : !note.canDecide ? (
                <p className="text-[13px] text-muted-foreground">{m.voice_ask_editor_message()}</p>
            ) : writing === null ? (
                <div className="flex flex-wrap gap-2">
                    <Button
                        type="button"
                        size="lg"
                        className="flex-auto"
                        disabled={live.pending}
                        onClick={() => keep()}>
                        {m.voice_keep_button()}
                    </Button>
                    <Button
                        type="button"
                        size="lg"
                        variant="secondary"
                        className="flex-auto"
                        disabled={live.pending}
                        onClick={() => setWriting(note.statement)}>
                        {m.voice_correct_button()}
                    </Button>
                    <Button
                        type="button"
                        size="lg"
                        variant="secondary"
                        className="flex-auto"
                        disabled={live.pending}
                        onClick={() => void live.answer(false)}>
                        {m.voice_refuse_button()}
                    </Button>
                </div>
            ) : (
                <div className="flex flex-wrap gap-2">
                    <Button
                        type="button"
                        size="lg"
                        disabled={live.pending || writing.trim() === ''}
                        onClick={() => keep(writing.trim())}>
                        {m.voice_keep_button()}
                    </Button>
                    <Button
                        type="button"
                        size="lg"
                        variant="ghost"
                        disabled={live.pending}
                        onClick={() => setWriting(null)}>
                        {m.common_cancel()}
                    </Button>
                </div>
            )}
            {failure}
            {waits && writing === null ? (
                <p className="text-[13px] text-muted-foreground">{m.voice_scope_note()}</p>
            ) : null}
            {waits && note.origins.length > 0 ? (
                <>
                    <button
                        type="button"
                        aria-expanded={open}
                        aria-controls={`${id}-posts`}
                        className="flex items-center gap-1.5 self-start rounded-sm text-[13px] outline-none focus-visible:ring-2 focus-visible:ring-ring pointer-coarse:min-h-10"
                        onClick={() => setOpen(!open)}>
                        {m.voice_posts_label({ count: note.origins.length })}
                        <AltArrowDownIcon
                            aria-hidden="true"
                            className={cn('size-3.5', open && 'rotate-180')}
                        />
                    </button>
                    {open ? (
                        <ul
                            id={`${id}-posts`}
                            className="flex flex-col gap-3 rounded-md bg-surface-raised p-3.5 text-sm">
                            {note.origins.map(origin => (
                                <li key={origin.at} className="flex gap-3">
                                    <span className="min-w-0 flex-1">
                                        <bdi className="block break-words font-medium">
                                            {origin.title}
                                        </bdi>
                                        <bdi className="text-[13px] text-muted-foreground">
                                            {origin.way}
                                        </bdi>
                                    </span>
                                    <span className="text-[13px] text-muted-foreground">
                                        {formatDate(
                                            origin.at,
                                            Intl.DateTimeFormat().resolvedOptions().timeZone,
                                            locale
                                        )}
                                    </span>
                                </li>
                            ))}
                        </ul>
                    ) : null}
                </>
            ) : null}
        </section>
    )
}
