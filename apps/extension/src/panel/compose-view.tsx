import { Button } from '@postdot/ui/components/button'
import {
    DropdownMenu,
    DropdownMenuContent,
    DropdownMenuItem,
    DropdownMenuTrigger,
} from '@postdot/ui/components/dropdown-menu'
import { IconButton } from '@postdot/ui/components/icon-button'
import { PostdotLogo } from '@postdot/ui/components/postdot-logo'
import { Textarea } from '@postdot/ui/components/textarea'
import { AltArrowLeftIcon } from '@solar-icons/react/linear/alt-arrow-left'
import { AltArrowRightIcon } from '@solar-icons/react/linear/alt-arrow-right'
import { CheckCircleIcon } from '@solar-icons/react/linear/check-circle'
import { GalleryAddIcon } from '@solar-icons/react/linear/gallery-add'
import { MenuDotsIcon } from '@solar-icons/react/linear/menu-dots'
import { useCallback, useEffect, useState } from 'react'

import {
    listChannels,
    listDuePosts,
    listProjects,
    PictureError,
    savePost,
    ServerRefusal,
    type Channel,
    type DuePost,
    type Project,
    type Saved,
} from '../api'
import { ConnectionError, disconnect, type Connection } from '../connection'
import { isEmptyDraft } from '../draft'
import { projectForWindow, savedHandoff } from '../handoff'
import { networkOf } from '../networks'
import { largestPicture } from '../pictures'
import { say } from '../words'
import { ChannelChoice, ProjectChoice } from './destination-choices'
import { DueList } from './due-list'
import { HandoffView } from './handoff-view'
import { LendView, useOfferedTab } from './lend-view'
import { PictureRow } from './picture-row'
import { useDraft } from './use-draft'
import { useHandoff } from './use-handoff'

/** The project and channels last used, offered again. */
const choiceKey = 'choice'
interface Choice {
    readonly projectId: string
    readonly channels: Readonly<Record<string, readonly string[]>>
}

const savedWords = {
    draft: 'saved_draft',
    idea: 'saved_idea',
    published: 'handoff_recorded',
} as const

interface Problem {
    readonly text: string
    /** What the server said, in its own words. */
    readonly detail?: string
}

function problemOf(error: unknown): Problem {
    if (error instanceof PictureError)
        return { text: say('picture_failed'), detail: error.message || undefined }
    if (error instanceof ConnectionError) return { text: say('offline') }
    return {
        text: say('save_failed'),
        detail: (error instanceof ServerRefusal && error.message) || undefined,
    }
}

function ProblemNote({ problem }: { readonly problem: Problem }) {
    return (
        <div role="alert" className="px-4 text-sm">
            <p className="text-state-failed">{problem.text}</p>
            {problem.detail === undefined ? null : (
                <p className="mt-1 text-muted-foreground" dir="auto">
                    {problem.detail}
                </p>
            )}
        </div>
    )
}

export function ComposeView({
    connection,
    windowId,
    onEnded,
}: {
    readonly connection: Connection
    readonly windowId: number
    readonly onEnded: () => void
}) {
    const { draft, refusal, change, edit, addPicture, bringPicture, removePicture, clear } =
        useDraft(windowId)
    const [projects, setProjects] = useState<readonly Project[]>()
    const [channels, setChannels] = useState<readonly Channel[]>()
    const [choice, setChoice] = useState<Choice>({ projectId: '', channels: {} })
    const [saving, setSaving] = useState(false)
    const [saved, setSaved] = useState<Saved | null>(null)
    const [due, setDue] = useState<readonly DuePost[]>()
    const [showsDue, setShowsDue] = useState(false)
    const [handoff, changeHandoff] = useHandoff(windowId)
    const toLend = useOfferedTab(windowId, connection)
    const [lends, setLends] = useState(false)
    const [problem, setProblem] = useState<Problem | null>(null)

    const fail = useCallback(
        (error: unknown) => {
            if (error instanceof ConnectionError && error.problem === 'session_ended') onEnded()
            else setProblem(problemOf(error))
        },
        [onEnded]
    )

    const loadProjects = useCallback(async () => {
        setProblem(null)
        try {
            const [found, stored, active] = await Promise.all([
                listProjects(),
                chrome.storage.local.get<Record<string, Choice>>(choiceKey),
                savedHandoff(windowId),
            ])
            const last = stored[choiceKey]
            setChoice({
                projectId: projectForWindow(found, last?.projectId, active),
                channels: last?.channels ?? {},
            })
            setProjects(found)
        } catch (error) {
            fail(error)
        }
    }, [fail, windowId])

    useEffect(() => void loadProjects(), [loadProjects])

    const { projectId } = choice
    useEffect(() => {
        if (projectId === '') return
        let current = true
        setChannels(undefined)
        listChannels(projectId).then(
            found => current && setChannels(found),
            error => current && fail(error)
        )
        return () => {
            current = false
        }
    }, [projectId, fail])

    // Posts become due, or are published from elsewhere, while the panel is open.
    useEffect(() => {
        if (projectId === '') return
        let current = true
        setDue(undefined)
        let read = false
        const refresh = () =>
            listDuePosts(projectId).then(
                posts => {
                    if (!current) return
                    read = true
                    // The same posts stay the same, so the one on screen is not read again.
                    setDue(before =>
                        JSON.stringify(before) === JSON.stringify(posts) ? before : posts
                    )
                },
                // Once they are known, a failed refresh changes nothing on screen.
                error => current && !read && fail(error)
            )
        void refresh()
        window.addEventListener('focus', refresh)
        return () => {
            current = false
            window.removeEventListener('focus', refresh)
        }
    }, [projectId, fail])

    // Published from elsewhere meanwhile: the icon must bring pages in again.
    useEffect(() => {
        if (handoff === null || due === undefined) return
        const waits =
            handoff.projectId === projectId && due.some(({ id }) => id === handoff.publicationId)
        if (!waits) changeHandoff(null)
    }, [handoff, due, projectId, changeHandoff])

    // A page brought in after a save starts the next post.
    const written = draft !== null && !isEmptyDraft(draft)
    useEffect(() => {
        if (written) setSaved(null)
    }, [written])

    function choose(next: Choice) {
        setChoice(next)
        void chrome.storage.local.set({ [choiceKey]: next })
    }

    if (draft === null) return null
    // Closed in the middle of publishing: go back there, without showing the form first.
    if (handoff !== null && due === undefined && problem === null) return null

    const channelIds = (choice.channels[projectId] ?? []).filter(id =>
        channels?.some(channel => channel.id === id)
    )

    async function save() {
        if (draft === null) return
        setSaving(true)
        setProblem(null)
        try {
            const result = await savePost(draft, { projectId, channelIds }, (pictureId, assetId) =>
                change(current => ({
                    ...current,
                    pictures: current.pictures.map(picture =>
                        picture.id === pictureId
                            ? { ...picture, assets: { ...picture.assets, [projectId]: assetId } }
                            : picture
                    ),
                }))
            )
            clear()
            setSaved(result)
        } catch (error) {
            fail(error)
        } finally {
            setSaving(false)
        }
    }

    const publishing =
        handoff?.projectId === projectId
            ? due?.find(({ id }) => id === handoff.publicationId)
            : undefined
    const handing = showsDue || publishing !== undefined

    function openDue(post: DuePost) {
        const channel = channels?.find(({ id }) => id === post.channelId)
        setProblem(null)
        changeHandoff({
            projectId,
            publicationId: post.id,
            network: networkOf({
                name: post.channelName,
                contractId: channel?.execution?.contractId,
            }),
            started: false,
            address: '',
            elsewhere: false,
        })
    }

    function leaveDue() {
        setProblem(null)
        // Back from a post to the list, and from the list to the post being written.
        setShowsDue(publishing !== undefined && (due?.length ?? 0) > 1)
        changeHandoff(null)
    }

    function recorded(post: DuePost) {
        setDue(current => current?.filter(({ id }) => id !== post.id))
        setShowsDue(false)
        changeHandoff(null)
        setSaved({
            kind: 'published',
            path: `/dashboard/projects/${projectId}/posts/${post.postId}`,
        })
    }

    const openStudio = (path: string) =>
        void chrome.tabs.create({ url: `${connection.studio}${path}` })

    return (
        <>
            <header className="flex h-12 items-center gap-2 px-4">
                <h1 className="shrink-0">
                    <PostdotLogo className="size-5" aria-label="Postdot" />
                </h1>
                <ProjectChoice
                    projects={projects ?? []}
                    value={projectId}
                    disabled={saving || publishing !== undefined}
                    onChange={next => choose({ ...choice, projectId: next })}
                />
                <DropdownMenu>
                    <DropdownMenuTrigger
                        render={
                            <Button
                                className="ms-auto"
                                variant="ghost"
                                size="icon"
                                aria-label={say('menu')}
                            />
                        }>
                        <MenuDotsIcon />
                    </DropdownMenuTrigger>
                    <DropdownMenuContent align="end" className="w-max">
                        <DropdownMenuItem onClick={() => openStudio('/dashboard')}>
                            {say('open_in_postdot')}
                        </DropdownMenuItem>
                        <DropdownMenuItem disabled={!written || saving} onClick={clear}>
                            {say('clear')}
                        </DropdownMenuItem>
                        <DropdownMenuItem disabled={saving} onClick={() => void disconnect()}>
                            {say('disconnect')}
                        </DropdownMenuItem>
                    </DropdownMenuContent>
                </DropdownMenu>
            </header>

            {lends && toLend !== null ? (
                <LendView tab={toLend} onLeave={() => setLends(false)} />
            ) : handing ? (
                <>
                    <div className="flex items-center gap-1 px-2.5 pb-1">
                        <IconButton
                            type="button"
                            variant="ghost"
                            label={say('back')}
                            onClick={leaveDue}>
                            <AltArrowLeftIcon className="rtl:-scale-x-100" />
                        </IconButton>
                        <h2 className="min-w-0 truncate text-sm font-medium">
                            <bdi>{publishing?.channelName ?? say('due_title')}</bdi>
                        </h2>
                    </div>
                    {problem === null ? null : <ProblemNote problem={problem} />}
                    {publishing === undefined || handoff === null ? (
                        <DueList posts={due ?? []} channels={channels ?? []} onOpen={openDue} />
                    ) : (
                        <HandoffView
                            key={publishing.id}
                            due={publishing}
                            handoff={handoff}
                            onChange={changeHandoff}
                            onFail={fail}
                            onRecorded={() => recorded(publishing)}
                        />
                    )}
                </>
            ) : saved !== null ? (
                <section className="flex flex-1 flex-col items-center justify-center gap-5 px-6 pb-20 text-center">
                    <div role="status" className="flex flex-col items-center gap-3">
                        <CheckCircleIcon
                            aria-hidden="true"
                            className="size-10 text-state-published"
                        />
                        <h2 className="text-lg font-semibold">{say(savedWords[saved.kind])}</h2>
                    </div>
                    <div className="grid w-full max-w-56 gap-2">
                        <Button size="lg" onClick={() => openStudio(saved.path)}>
                            {say('open_in_postdot')}
                        </Button>
                        <Button size="lg" variant="ghost" onClick={() => setSaved(null)}>
                            {say('new_post')}
                        </Button>
                    </div>
                </section>
            ) : (
                <form
                    className="flex flex-1 flex-col"
                    onSubmit={event => {
                        event.preventDefault()
                        void save()
                    }}>
                    <div className="flex flex-1 flex-col gap-4 px-4 pt-1 pb-4">
                        {due === undefined || due.length === 0 ? null : (
                            <Button
                                type="button"
                                variant="secondary"
                                className="justify-between"
                                disabled={saving || channels === undefined}
                                onClick={() => setShowsDue(true)}>
                                {say('due_count', String(due.length))}
                                <AltArrowRightIcon className="rtl:-scale-x-100" />
                            </Button>
                        )}
                        {toLend === null ? null : (
                            <Button
                                type="button"
                                variant="secondary"
                                className="justify-between"
                                disabled={saving}
                                onClick={() => setLends(true)}>
                                {say('lend_tab')}
                                <AltArrowRightIcon className="rtl:-scale-x-100" />
                            </Button>
                        )}
                        <Textarea
                            dir="auto"
                            aria-label={say('post_text')}
                            className="min-h-40 max-h-[50svh]"
                            placeholder={say('post_placeholder')}
                            value={draft.text}
                            disabled={saving}
                            onChange={event => edit({ text: event.target.value })}
                            onPaste={event => {
                                const files = [...event.clipboardData.files].filter(
                                    ({ size, type }) =>
                                        type.startsWith('image/') && size <= largestPicture
                                )
                                if (files.length === 0) return
                                event.preventDefault()
                                for (const file of files) void addPicture(file)
                            }}
                        />

                        {draft.pictures.length === 0 ? null : (
                            <ul className="grid gap-2">
                                {draft.pictures.map(picture => (
                                    <PictureRow
                                        key={picture.id}
                                        picture={picture}
                                        disabled={saving}
                                        onDescribe={description =>
                                            edit({
                                                pictures: draft.pictures.map(item =>
                                                    item.id === picture.id
                                                        ? { ...item, description }
                                                        : item
                                                ),
                                            })
                                        }
                                        onRemove={() => removePicture(picture.id)}
                                    />
                                ))}
                            </ul>
                        )}

                        {draft.offered === null ? null : (
                            <Button
                                className="self-start"
                                variant="secondary"
                                disabled={saving}
                                onClick={() => {
                                    const offered = draft.offered!
                                    change(current => ({ ...current, offered: null }))
                                    void bringPicture({ ...offered, frameId: 0 })
                                }}>
                                <GalleryAddIcon />
                                {say('page_picture')}
                            </Button>
                        )}

                        {refusal === null ? null : (
                            <p role="alert" className="text-sm text-muted-foreground">
                                {say(refusal)}
                            </p>
                        )}

                        {projects?.length === 0 ? (
                            <p role="alert" className="text-sm">
                                {say('no_project')}
                            </p>
                        ) : (
                            <ChannelChoice
                                channels={channels}
                                chosen={channelIds}
                                disabled={saving}
                                onChange={ids =>
                                    choose({
                                        ...choice,
                                        channels: { ...choice.channels, [projectId]: ids },
                                    })
                                }
                            />
                        )}
                    </div>

                    <footer className="sticky bottom-0 grid gap-3 bg-background px-4 pt-2 pb-4">
                        {problem === null ? null : (
                            <div className="-mx-4">
                                <ProblemNote problem={problem} />
                            </div>
                        )}
                        {projects === undefined && problem !== null ? (
                            <Button size="lg" type="button" onClick={() => void loadProjects()}>
                                {say('try_again')}
                            </Button>
                        ) : (
                            <Button
                                size="lg"
                                type="submit"
                                disabled={!written || saving || channels === undefined}>
                                {say(channelIds.length > 0 ? 'save_draft' : 'save_idea')}
                            </Button>
                        )}
                    </footer>
                </form>
            )}
        </>
    )
}
