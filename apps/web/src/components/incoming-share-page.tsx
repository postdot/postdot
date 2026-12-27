import { Alert, AlertDescription } from '@postdot/ui/components/alert'
import { Button, buttonVariants } from '@postdot/ui/components/button'
import { Field, FieldLabel } from '@postdot/ui/components/field'
import { IconButton } from '@postdot/ui/components/icon-button'
import {
    Select,
    SelectContent,
    SelectItem,
    SelectTrigger,
    SelectValue,
} from '@postdot/ui/components/select'
import { Skeleton, SkeletonRegion } from '@postdot/ui/components/skeleton'
import { Textarea } from '@postdot/ui/components/textarea'
import { CloseIcon } from '@solar-icons/react/linear/close'
import { LightbulbIcon } from '@solar-icons/react/linear/lightbulb'
import { PenIcon } from '@solar-icons/react/linear/pen'
import { useQuery } from '@tanstack/react-query'
import { getRouteApi, Link, useNavigate, useRouter } from '@tanstack/react-router'
import { useEffect, useRef, useState, type FormEvent } from 'react'

import { EmptyState } from '@/components/empty-state'
import { PageFrame } from '@/components/page-frame'
import { ProjectCreationDialog } from '@/components/project-creation-dialog'
import { api } from '@/lib/api'
import { ApiError, formatApiError } from '@/lib/api-error'
import { isAuthenticationRequiredError, loginPath } from '@/lib/auth-required'
import { useDashboardGlobal } from '@/lib/dashboard-context'
import { detectDefaultProjectTimeZone } from '@/lib/date-time'
import { useLanguage } from '@/lib/i18n'
import {
    discardIncomingShare,
    onIncomingShare,
    readIncomingShare,
    seedComposer,
    sharedFileProblem,
    sharePath,
    type IncomingShare,
} from '@/lib/incoming-share'
import { MediaVerificationError } from '@/lib/media-errors'
import { mediaRestrictionMessage, mediaUploadErrorMessage } from '@/lib/media-upload-messages'
import { defaultPostdotMediaUploadPolicy, uploadPostdotMediaFile } from '@/lib/postdot-media-upload'
import type { MediaSelection } from '@/lib/target-media'
import * as m from '@/paraglide/messages.js'

const dashboard = getRouteApi('/dashboard')

/** What another app shared with an installed Studio, waiting to become a post or an idea. */
export function IncomingSharePage({ missed }: { readonly missed: boolean }) {
    useLanguage()
    const [share, setShare] = useState<IncomingShare | null | undefined>(missed ? null : undefined)

    useEffect(() => {
        if (missed) return
        let live = true
        const read = () =>
            void readIncomingShare().then(found => {
                if (live) setShare(found)
            })
        read()
        const stop = onIncomingShare(read)
        return () => {
            live = false
            stop()
        }
    }, [missed])

    if (share === null)
        return (
            <PageFrame column="reading" title={m.capture_title()}>
                <EmptyState
                    action={
                        <Link className={buttonVariants({ variant: 'secondary' })} to="/dashboard">
                            {m.nav_overview()}
                        </Link>
                    }
                    description={m.capture_missing_description()}
                    illustration="data"
                    title={m.capture_missing_title()}
                />
            </PageFrame>
        )
    return (
        <PageFrame column="reading" title={m.capture_title()}>
            {share === undefined ? (
                <SkeletonRegion className="space-y-4" label={m.common_loading()}>
                    <Skeleton className="h-32 w-full" />
                    <Skeleton className="h-9 w-56" />
                </SkeletonRegion>
            ) : (
                <ShareForm key={share.sharedAt} share={share} />
            )}
        </PageFrame>
    )
}

function ShareForm({ share }: { readonly share: IncomingShare }) {
    const { locale } = useLanguage()
    const navigate = useNavigate()
    const router = useRouter()
    const { projects, workspaces } = useDashboardGlobal()
    const { scope } = dashboard.useLoaderData()
    const [text, setText] = useState(share.text)
    const [files, setFiles] = useState(share.files)
    const [chosenProjectId, setChosenProjectId] = useState(scope.projectId)
    const project = projects.find(({ id }) => id === chosenProjectId) ?? projects[0]
    const [sending, setSending] = useState<string | true | null>(null)
    const [failure, setFailure] = useState<{
        readonly message: string
        readonly signIn: boolean
    } | null>(null)
    const [creatingProject, setCreatingProject] = useState(false)
    const attempt = useRef<AbortController | null>(null)
    /** What already reached a project's library, so trying again sends only the rest. */
    const uploaded = useRef(new Map<string, WeakMap<File, MediaSelection>>())
    useEffect(() => () => attempt.current?.abort(), [])

    const policyQuery = useQuery({
        queryKey: ['share-upload-policy', project?.id],
        queryFn: () => api.getMediaUploadPolicy(project!.id),
        enabled: project !== undefined && files.length > 0,
    })
    const membershipQuery = useQuery({
        queryKey: ['share-membership', project?.id],
        queryFn: () => api.getProjectMembership(project!.id),
        enabled: project !== undefined,
    })
    const policy = policyQuery.data ?? defaultPostdotMediaUploadPolicy
    const refused = files.filter(file => sharedFileProblem(file, policy) !== null)
    const accepted = files.filter(file => !refused.includes(file))
    const readOnly = membershipQuery.data?.membership.role === 'viewer'
    const busy = sending !== null
    const empty = text.trim() === '' && accepted.length === 0
    const blocked =
        busy ||
        empty ||
        readOnly ||
        project === undefined ||
        // Until the limits are known, a file could be sent only to be refused.
        (files.length > 0 && policyQuery.isPending)

    async function upload(projectId: string, signal: AbortSignal): Promise<MediaSelection[]> {
        const done = uploaded.current.get(projectId) ?? new WeakMap<File, MediaSelection>()
        uploaded.current.set(projectId, done)
        const media: MediaSelection[] = []
        for (const file of accepted) {
            let selection = done.get(file)
            if (selection === undefined) {
                setSending(file.name)
                try {
                    const { asset } = await uploadPostdotMediaFile(
                        api,
                        projectId,
                        {
                            data: file,
                            filename: file.name,
                            expectedSize: file.size,
                            contentType: file.type,
                        },
                        undefined,
                        { signal }
                    )
                    selection = { assetId: asset.id }
                } catch (error) {
                    if (signal.aborted || isAuthenticationRequiredError(error)) throw error
                    // A lost connection has nothing to add to "try again"; a refusal has its reason.
                    const reason =
                        error instanceof ApiError || error instanceof MediaVerificationError
                            ? `${mediaUploadErrorMessage(error)} `
                            : ''
                    throw new Error(
                        `${reason}${m.capture_upload_failed({ filename: file.name })}`,
                        { cause: 'upload' }
                    )
                }
                done.set(file, selection)
            }
            media.push(selection)
        }
        return media
    }

    async function send(as: 'post' | 'idea') {
        if (blocked || project === undefined) return
        const { signal } = (attempt.current = new AbortController())
        setFailure(null)
        setSending(true)
        try {
            const media = await upload(project.id, signal)
            signal.throwIfAborted()
            if (as === 'post') {
                // The composer forgets the share once it holds it.
                seedComposer({ projectId: project.id, sharedAt: share.sharedAt, text, media })
                await navigate({
                    to: '/dashboard/projects/$projectId/publications/new',
                    params: { projectId: project.id },
                    replace: true,
                })
                return
            }
            // From here the idea may exist: stopping would not take it back.
            attempt.current = null
            setSending(true)
            await api.createIdea(project.id, {
                sourceContent: {
                    ...(text.trim() === ''
                        ? {}
                        : { body: { text: text.trim(), format: 'plain_text' as const } }),
                    media,
                },
            })
            await discardIncomingShare(share.sharedAt)
            await navigate({
                to: '/dashboard/projects/$projectId/ideas',
                params: { projectId: project.id },
                replace: true,
            })
        } catch (error) {
            setSending(null)
            if (signal.aborted) return
            setFailure({
                message:
                    error instanceof Error && error.cause === 'upload'
                        ? error.message
                        : formatApiError(error),
                signIn: isAuthenticationRequiredError(error),
            })
        }
    }

    async function discard() {
        await discardIncomingShare(share.sharedAt)
        await navigate({ to: '/dashboard', replace: true })
    }

    return (
        <form
            className="flex flex-col gap-6"
            onSubmit={event => {
                event.preventDefault()
                void send('post')
            }}>
            <Field className="gap-1.5">
                <FieldLabel htmlFor="share-text">{m.csv_import_column_text()}</FieldLabel>
                <Textarea
                    className="max-h-80 min-h-28"
                    dir="auto"
                    disabled={busy}
                    id="share-text"
                    onChange={event => setText(event.target.value)}
                    value={text}
                />
            </Field>

            {accepted.length > 0 ? (
                <ul className="flex flex-wrap gap-3">
                    {accepted.map((file, index) => (
                        <li className="relative" key={index}>
                            <SharedFilePreview file={file} />
                            <IconButton
                                className="absolute end-1 top-1 bg-surface-raised"
                                disabled={busy}
                                label={m.media_remove({ filename: file.name })}
                                onClick={() => {
                                    setFailure(null)
                                    setFiles(current => current.filter(other => other !== file))
                                }}
                                size="icon-sm"
                                type="button"
                                variant="secondary">
                                <CloseIcon aria-hidden="true" />
                            </IconButton>
                        </li>
                    ))}
                </ul>
            ) : null}

            {(refused.length > 0 && !policyQuery.isPending) || share.missed > 0 ? (
                <div className="space-y-1 text-sm" role="status">
                    <p className="font-medium">{m.capture_left_out_title()}</p>
                    <ul className="space-y-1 text-muted-foreground">
                        {refused.map((file, index) => (
                            <li className="break-words" key={index}>
                                {mediaRestrictionMessage(file, policy, locale)}
                            </li>
                        ))}
                        {share.missed > 0 ? <li>{m.capture_no_room_hint()}</li> : null}
                    </ul>
                </div>
            ) : null}

            {projects.length > 1 && project !== undefined ? (
                <Field className="gap-1.5">
                    <FieldLabel htmlFor="share-project">{m.nav_project()}</FieldLabel>
                    <Select
                        disabled={busy}
                        items={Object.fromEntries(projects.map(({ id, name }) => [id, name]))}
                        onValueChange={value => {
                            setFailure(null)
                            setChosenProjectId(value)
                        }}
                        value={project.id}>
                        <SelectTrigger className="w-full max-w-sm" id="share-project">
                            <SelectValue />
                        </SelectTrigger>
                        <SelectContent>
                            {projects.map(({ id, name, workspaceId }) => (
                                <SelectItem key={id} value={id}>
                                    <span className="truncate" dir="auto">
                                        {name}
                                    </span>
                                    {workspaces.length > 1 ? (
                                        <span
                                            className="truncate text-xs text-muted-foreground"
                                            dir="auto">
                                            {workspaces.find(each => each.id === workspaceId)?.name}
                                        </span>
                                    ) : null}
                                </SelectItem>
                            ))}
                        </SelectContent>
                    </Select>
                </Field>
            ) : null}

            {readOnly && project !== undefined ? (
                <p className="text-sm text-muted-foreground" role="status">
                    {m.capture_read_only({ project: project.name })}
                </p>
            ) : null}

            {failure === null ? null : (
                <Alert variant="destructive">
                    <AlertDescription className="break-words">{failure.message}</AlertDescription>
                    {failure.signIn ? (
                        <a
                            className={buttonVariants({
                                variant: 'secondary',
                                className: 'mt-2 w-fit',
                            })}
                            href={loginPath(sharePath)}>
                            {m.session_expired_sign_in()}
                        </a>
                    ) : null}
                </Alert>
            )}

            {project === undefined ? (
                <div className="space-y-3">
                    <p className="text-sm text-muted-foreground">
                        {m.overview_create_first_project_description()}
                    </p>
                    <Button onClick={() => setCreatingProject(true)} type="button">
                        {m.nav_create_project()}
                    </Button>
                    <FirstProjectDialog
                        onCreated={() => router.invalidate()}
                        onOpenChange={setCreatingProject}
                        open={creatingProject}
                    />
                </div>
            ) : (
                <div className="flex flex-wrap items-center gap-2">
                    <Button disabled={blocked} type="submit">
                        <PenIcon aria-hidden="true" />
                        {m.nav_new_publication()}
                    </Button>
                    <Button
                        disabled={blocked}
                        onClick={() => void send('idea')}
                        type="button"
                        variant="secondary">
                        <LightbulbIcon aria-hidden="true" />
                        {m.ideas_capture_label()}
                    </Button>
                    {typeof sending === 'string' ? (
                        <Button
                            onClick={() => attempt.current?.abort()}
                            type="button"
                            variant="ghost">
                            {m.common_cancel()}
                        </Button>
                    ) : (
                        <Button
                            disabled={busy}
                            onClick={() => void discard()}
                            type="button"
                            variant="ghost">
                            {m.publication_new_recovery_discard()}
                        </Button>
                    )}
                    <p
                        aria-live="polite"
                        className="min-w-0 basis-full break-words text-sm text-muted-foreground">
                        {typeof sending === 'string'
                            ? m.media_uploading({ filename: sending })
                            : null}
                    </p>
                </div>
            )}
        </form>
    )
}

function SharedFilePreview({ file }: { readonly file: File }) {
    const [url, setUrl] = useState<string>()
    useEffect(() => {
        const next = URL.createObjectURL(file)
        setUrl(next)
        return () => URL.revokeObjectURL(next)
    }, [file])
    const className = 'size-28 rounded-md bg-surface-inset object-cover'
    return file.type.startsWith('video/') ? (
        <video aria-label={file.name} className={className} muted preload="metadata" src={url} />
    ) : (
        <img alt={file.name} className={className} src={url} />
    )
}

/** Someone without a project makes one here, so the share stays in front of them. */
function FirstProjectDialog({
    onCreated,
    onOpenChange,
    open,
}: {
    readonly onCreated: () => Promise<void>
    readonly onOpenChange: (open: boolean) => void
    readonly open: boolean
}) {
    const { selectedWorkspaceId } = useDashboardGlobal()
    const [name, setName] = useState('')
    const [pending, setPending] = useState(false)
    const [error, setError] = useState<string | null>(null)
    const [timeZone, setTimeZone] = useState(detectDefaultProjectTimeZone)

    async function create(event: FormEvent<HTMLFormElement>) {
        event.preventDefault()
        if (name.trim() === '') return
        setPending(true)
        setError(null)
        try {
            await api.createProject(name, timeZone, selectedWorkspaceId ?? undefined)
            await onCreated()
        } catch (caught) {
            setError(formatApiError(caught))
        } finally {
            setPending(false)
            onOpenChange(false)
        }
    }

    return (
        <>
            {error === null ? null : (
                <p className="text-sm text-state-failed" role="alert">
                    {error}
                </p>
            )}
            <ProjectCreationDialog
                id="share-new-project"
                name={name}
                onNameChange={setName}
                onOpenChange={onOpenChange}
                onSubmit={event => void create(event)}
                onTimeZoneChange={setTimeZone}
                open={open}
                pending={pending}
                timeZone={timeZone}
            />
        </>
    )
}
