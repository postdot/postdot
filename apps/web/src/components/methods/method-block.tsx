import type { BlockPlace, ProjectMethod } from '@postdot/core'
import { Button, buttonVariants } from '@postdot/ui/components/button'
import { cn } from '@postdot/ui/lib/utils'
import { Link } from '@tanstack/react-router'
import { useId, useState } from 'react'

import {
    MethodEditor,
    MethodLines,
    MethodPair,
    MethodPortraitCard,
} from '@/components/methods/method-parts'
import { PostVersionsBlock, useRoom } from '@/components/post-versions'
import { useLanguage } from '@/lib/i18n'
import { methodOrigin, methodProblem, useMethod } from '@/lib/methods'
import { withFixedSpaces } from '@/lib/typography'
import * as m from '@/paraglide/messages.js'

const link = buttonVariants({
    variant: 'link',
    size: 'sm',
    className: 'h-auto p-0 px-0 pointer-coarse:min-h-10',
})

/** What became of a method, in one line. */
function Answered({
    method,
    pending,
    onRestore,
    onRemove,
}: {
    readonly method: ProjectMethod
    readonly pending: boolean
    readonly onRestore: () => void
    readonly onRemove: () => void
}) {
    const { name, projectName, projectId, state } = method
    if (state !== 'kept')
        return (
            <p role="status" className="text-[13px] text-muted-foreground">
                {withFixedSpaces(
                    state === 'refused'
                        ? m.method_refused_message({ name })
                        : m.method_removed_message({ name })
                )}
                {state === 'removed' && method.canDecide ? (
                    <Button variant="ghost" disabled={pending} onClick={onRestore}>
                        {m.common_undo()}
                    </Button>
                ) : null}
            </p>
        )
    return (
        <div className="flex max-w-[30rem] flex-col gap-1 rounded-md bg-surface-raised p-3.5">
            <p role="status" className="text-sm font-medium break-words">
                {withFixedSpaces(m.method_kept_message({ name }))}
            </p>
            <p className="text-[13px] text-muted-foreground">
                {m.method_scope_note({ project: projectName })}
            </p>
            <p className="flex flex-wrap gap-x-4">
                <Link
                    to="/dashboard/projects/$projectId/methods"
                    params={{ projectId }}
                    search={{ method: method.id }}
                    className={link}>
                    {m.common_view()}
                </Link>
                {method.canDecide ? (
                    <Button
                        type="button"
                        variant="link"
                        size="sm"
                        className="h-auto p-0 px-0 pointer-coarse:min-h-10"
                        disabled={pending}
                        onClick={onRemove}>
                        {m.common_undo()}
                    </Button>
                ) : null}
            </p>
        </div>
    )
}

interface Shown {
    readonly projectId: string
    readonly methodId: string
    readonly place: BlockPlace
}

/** A method in a conversation: the same post without and with it, or what it was drawn from. */
export function MethodBlock(shown: Shown) {
    const [ref, room] = useRoom()
    return (
        <div ref={ref}>
            <Method {...shown} room={room} />
        </div>
    )
}

function Method({ projectId, methodId, place, room }: Shown & { readonly room: boolean }) {
    const { locale } = useLanguage()
    const live = useMethod(projectId, methodId, locale, place.moved)
    const [reading, setReading] = useState(false)
    const [writing, setWriting] = useState(false)
    const id = useId()
    const method = live.value
    if (method === undefined) return null
    const { trial, name } = method
    const versions =
        trial?.versionsId == null ? null : (
            <PostVersionsBlock projectId={projectId} versionsId={trial.versionsId} place={place} />
        )
    if (method.state !== 'waiting')
        return (
            <div data-method={method.state} className="flex flex-col gap-2.5">
                <Answered
                    method={method}
                    pending={live.pending}
                    onRestore={() => void live.restore()}
                    onRemove={() => void live.remove()}
                />
                {versions}
            </div>
        )
    // Said again with other words, it is answered further down.
    if (place.again) return null
    const answers = (label: string, correct: boolean, no: string) =>
        method.canDecide ? (
            <div className="flex max-w-[30rem] flex-wrap gap-2">
                <Button
                    type="button"
                    size="lg"
                    className="flex-auto"
                    disabled={live.pending}
                    onClick={() => void live.answer(true)}>
                    {label}
                </Button>
                {correct ? (
                    <Button
                        type="button"
                        size="lg"
                        variant="secondary"
                        className="flex-auto"
                        disabled={live.pending}
                        onClick={() => setWriting(true)}>
                        {m.voice_correct_button()}
                    </Button>
                ) : null}
                <Button
                    type="button"
                    size="lg"
                    variant="secondary"
                    className="flex-auto"
                    disabled={live.pending}
                    onClick={() => void live.answer(false)}>
                    {no}
                </Button>
            </div>
        ) : (
            <p className="text-[13px] text-muted-foreground">{m.voice_ask_editor_message()}</p>
        )
    const words = (
        <section
            aria-labelledby={id}
            className="flex min-w-0 flex-col gap-2.5 rounded-md bg-surface-raised p-3.5">
            <div>
                <p id={id} className="font-medium break-words">
                    <bdi>{name}</bdi>
                </p>
                <p className="text-[13px] break-words text-muted-foreground">
                    {methodOrigin(method, locale)}
                </p>
            </div>
            <MethodLines lines={method.lines} />
        </section>
    )
    return (
        <section aria-label={name} data-method="waiting" className="flex flex-col gap-2.5">
            {trial !== null ? (
                <>
                    <MethodPair
                        without={trial.without}
                        using={trial.with}
                        name={name}
                        beside={room}
                    />
                    {answers(m.method_keep_button(), false, m.source_add_refuse_button())}
                </>
            ) : writing ? (
                <MethodEditor
                    method={method}
                    pending={live.pending}
                    saveLabel={m.voice_keep_button()}
                    onCancel={() => setWriting(false)}
                    onSave={text =>
                        void live.answer(true, text).then(done => {
                            if (done) setWriting(false)
                        })
                    }
                />
            ) : (
                <>
                    {/* Accounts stand beside each other; one alone stands beside its method. */}
                    <div
                        className={cn(
                            'grid items-start gap-2',
                            room && method.portraits.length > 0 && 'grid-cols-2'
                        )}>
                        {method.portraits.map(portrait => (
                            <MethodPortraitCard key={portrait.id} portrait={portrait} />
                        ))}
                        <div
                            className={cn(
                                'min-w-0',
                                method.portraits.length > 1 && 'col-span-full'
                            )}>
                            {words}
                        </div>
                    </div>
                    {answers(m.voice_keep_button(), true, m.voice_refuse_button())}
                </>
            )}
            {live.failed === null ? null : (
                <p role="alert" className="text-sm text-destructive-foreground">
                    {methodProblem(live.failed)}
                </p>
            )}
            {writing ? null : (
                <p className="text-[13px] text-muted-foreground">
                    {m.method_scope_note({ project: method.projectName })}
                </p>
            )}
            {trial === null ? null : (
                <>
                    {reading ? words : null}
                    <Button
                        type="button"
                        variant="link"
                        size="sm"
                        aria-expanded={reading}
                        className="h-auto self-start p-0 pointer-coarse:min-h-10"
                        onClick={() => setReading(!reading)}>
                        {reading ? m.common_close() : m.method_read_button()}
                    </Button>
                </>
            )}
        </section>
    )
}
