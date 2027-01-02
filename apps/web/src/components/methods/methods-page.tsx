import type { LibraryMethod, ProjectMethod } from '@postdot/core'
import { Button } from '@postdot/ui/components/button'
import { toast } from '@postdot/ui/components/toast'
import { cn } from '@postdot/ui/lib/utils'
import { ArrowLeftIcon } from '@solar-icons/react/linear/arrow-left'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { Link, useNavigate } from '@tanstack/react-router'
import { useState } from 'react'

import {
    MethodEditor,
    MethodLines,
    MethodPair,
    MethodPortraitCard,
} from '@/components/methods/method-parts'
import { PageFrame } from '@/components/page-frame'
import { useRoom } from '@/components/post-versions'
import { SettingsErrorState, SettingsLoadingState } from '@/components/settings-layout'
import { useProjectDashboard } from '@/lib/dashboard-context'
import { useLanguage } from '@/lib/i18n'
import { methodChanges, methodOrigin, methodProblem, methodsQuery } from '@/lib/methods'
import { projectQueryKeys } from '@/lib/project-query-keys'
import { withFixedSpaces } from '@/lib/typography'
import * as m from '@/paraglide/messages.js'

/** The methods Postdot comes with, each shown by a post; or one method, whole. */
export function MethodsPage({
    shown,
    correct,
}: {
    /** The key of one of ours, or a method of the project. */
    readonly shown: string | undefined
    readonly correct: boolean
}) {
    const { locale } = useLanguage()
    const { project } = useProjectDashboard()
    const query = useQuery({ ...methodsQuery(project.id, locale), refetchOnMount: 'always' })
    const used = query.data?.methods.find(method => method.id === shown || method.key === shown)
    const ours = query.data?.library.find(
        method => method.key === shown || (used?.key != null && method.key === used.key)
    )
    const one = used ?? ours
    return (
        <PageFrame
            key={shown}
            column="reading"
            back={
                <Link
                    to={`/dashboard/projects/$projectId/${one === undefined || used !== undefined ? 'bots' : 'methods'}`}
                    params={{ projectId: project.id }}
                    aria-label={
                        one === undefined || used !== undefined
                            ? m.project_bots_tab()
                            : m.method_library_title()
                    }
                    className="-ms-2 grid size-9 shrink-0 place-items-center rounded-md outline-none hover:bg-surface-hover focus-visible:ring-2 focus-visible:ring-ring pointer-coarse:size-11">
                    <ArrowLeftIcon aria-hidden="true" className="size-5 rtl:-scale-x-100" />
                </Link>
            }
            title={one?.name ?? m.method_library_title()}
            {...(one === undefined ? { description: m.method_library_description() } : {})}>
            {query.isPending ? (
                <SettingsLoadingState label={m.common_loading()} />
            ) : query.isError ? (
                <SettingsErrorState
                    message={methodProblem(query.error)}
                    onRetry={() => void query.refetch()}
                    retryLabel={m.common_retry()}
                />
            ) : one === undefined ? (
                <Library library={query.data.library} />
            ) : (
                <OneMethod
                    ours={ours}
                    used={used}
                    canManage={query.data.canManage}
                    canTry={query.data.canTry}
                    correct={correct}
                />
            )}
        </PageFrame>
    )
}

function Library({ library }: { readonly library: readonly LibraryMethod[] }) {
    const { project } = useProjectDashboard()
    return (
        <ul className="grid gap-3 page-sm:grid-cols-2">
            {library.map(method => {
                const chosen = method.methodId !== null
                return (
                    <li key={method.key} className="flex">
                        <Link
                            to="/dashboard/projects/$projectId/methods"
                            params={{ projectId: project.id }}
                            search={{ method: method.key }}
                            data-chosen={chosen}
                            className={cn(
                                'flex w-full flex-col gap-1 rounded-md p-4 text-sm leading-6 outline-none focus-visible:ring-2 focus-visible:ring-ring',
                                chosen
                                    ? 'bg-foreground text-background'
                                    : 'bg-surface-raised hover:bg-surface-hover'
                            )}>
                            <span className="font-medium break-words">{method.name}</span>
                            <span className="break-words">{withFixedSpaces(method.example)}</span>
                            {chosen ? (
                                <span className="text-[13px] opacity-75">
                                    {m.method_in_project_label({ project: project.name })}
                                </span>
                            ) : null}
                        </Link>
                    </li>
                )
            })}
        </ul>
    )
}

/** What a method does to their latest post, and all it says, before and after it is added. */
function OneMethod({
    ours,
    used,
    canManage,
    canTry,
    correct,
}: {
    readonly ours: LibraryMethod | undefined
    readonly used: ProjectMethod | undefined
    readonly canManage: boolean
    readonly canTry: boolean
    readonly correct: boolean
}) {
    const { locale } = useLanguage()
    const { project, access } = useProjectDashboard()
    const client = useQueryClient()
    const navigate = useNavigate()
    const [ref, room] = useRoom()
    const [writing, setWriting] = useState(correct && used !== undefined)
    const changes = methodChanges(project.id, locale)
    const after = {
        onError: access.reportRefusal,
        onSettled: () =>
            client.invalidateQueries({ queryKey: projectQueryKeys.methods(project.id) }),
    }
    const add = useMutation({ mutationFn: changes.add, ...after })
    const save = useMutation({
        mutationFn: (words: Parameters<typeof changes.correct>[1]) => changes.correct(used!, words),
        ...after,
        onSuccess: () => setWriting(false),
    })
    const remove = useMutation({
        mutationFn: changes.remove,
        ...after,
        onSuccess: (_, removedId) => {
            toast.add({
                title: m.method_removed_message({ name: used!.name }),
                type: 'success',
                timeout: 10_000,
                actionProps: {
                    children: m.common_undo(),
                    onClick: () =>
                        void changes
                            .restore(removedId)
                            .then(after.onSettled)
                            .catch(error =>
                                toast.add({ title: methodProblem(error), type: 'error' })
                            ),
                },
            })
            void navigate({
                to: '/dashboard/projects/$projectId/bots',
                params: { projectId: project.id },
            })
        },
    })
    const preview = useMutation({ mutationFn: changes.preview })
    const id = used?.id ?? ours!.key
    const lines = used?.lines ?? ours!.lines
    const problem = add.error ?? save.error ?? remove.error ?? preview.error
    const manages = canManage && access.canWrite()
    return (
        <div ref={ref} className="flex flex-col gap-6">
            {used === undefined ? (
                manages ? (
                    <Button
                        size="lg"
                        className="self-start"
                        disabled={add.isPending}
                        onClick={() => add.mutate(ours!.key)}>
                        {m.method_add_to_button({ project: project.name })}
                    </Button>
                ) : null
            ) : (
                <div className="flex flex-wrap items-center gap-2">
                    <p className="me-auto text-sm text-muted-foreground">
                        {m.method_in_project_label({ project: project.name })}
                    </p>
                    {manages && !writing ? (
                        <>
                            <Button variant="secondary" onClick={() => setWriting(true)}>
                                {m.voice_correct_button()}
                            </Button>
                            <Button
                                variant="ghost"
                                disabled={remove.isPending}
                                onClick={() => remove.mutate(used.id)}>
                                {m.common_remove()}
                            </Button>
                        </>
                    ) : null}
                </div>
            )}
            {problem === null ? null : (
                <p role="alert" className="text-sm text-destructive-foreground">
                    {methodProblem(problem)}
                </p>
            )}
            {used === undefined || used.portraits.length === 0 ? null : (
                <div
                    className={cn(
                        'grid items-start gap-2',
                        room && used.portraits.length > 1 && 'grid-cols-2'
                    )}>
                    {used.portraits.map(portrait => (
                        <MethodPortraitCard key={portrait.id} portrait={portrait} />
                    ))}
                </div>
            )}
            {!manages || !canTry || writing ? null : preview.data !== undefined ? (
                <section aria-labelledby="method-effect" className="space-y-2">
                    <h2 id="method-effect" className="text-sm text-muted-foreground">
                        {m.method_last_post_title()}
                    </h2>
                    <MethodPair
                        without={preview.data.without}
                        using={preview.data.with}
                        beside={room}
                    />
                </section>
            ) : (
                <div className="flex flex-wrap items-center gap-3">
                    <Button
                        variant="secondary"
                        disabled={preview.isPending}
                        onClick={() => preview.mutate(id)}>
                        {m.method_try_button()}
                    </Button>
                    {preview.isPending ? (
                        <p role="status" className="text-[13px] text-muted-foreground">
                            {m.method_trying_message()}
                        </p>
                    ) : null}
                </div>
            )}
            {writing && used !== undefined ? (
                <MethodEditor
                    method={used}
                    pending={save.isPending}
                    saveLabel={m.common_save()}
                    onSave={words => save.mutate(words)}
                    onCancel={() => setWriting(false)}
                />
            ) : (
                <section aria-labelledby="method-lines" className="space-y-2">
                    <h2 id="method-lines" className="text-sm text-muted-foreground">
                        {m.method_lines_title()}
                    </h2>
                    <div className="rounded-md bg-surface-raised p-4">
                        <MethodLines lines={lines} />
                    </div>
                    <div className="text-[13px] text-muted-foreground">
                        <p>
                            {used === undefined
                                ? m.method_origin_postdot_label()
                                : methodOrigin(used, locale)}
                        </p>
                        <p>{m.method_wins_note()}</p>
                    </div>
                </section>
            )}
        </div>
    )
}
