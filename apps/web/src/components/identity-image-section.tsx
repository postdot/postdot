import { Button } from '@postdot/ui/components/button'
import {
    Dialog,
    DialogContent,
    DialogFooter,
    DialogHeader,
    DialogTitle,
} from '@postdot/ui/components/dialog'
import {
    DropdownMenu,
    DropdownMenuContent,
    DropdownMenuItem,
    DropdownMenuSeparator,
    DropdownMenuTrigger,
} from '@postdot/ui/components/dropdown-menu'
import { Field, FieldLabel } from '@postdot/ui/components/field'
import { Input } from '@postdot/ui/components/input'
import { GlobalIcon } from '@solar-icons/react/linear/global'
import { PenIcon } from '@solar-icons/react/linear/pen'
import { useQueryClient } from '@tanstack/react-query'
import { useRouter } from '@tanstack/react-router'
import { useEffect, useId, useImperativeHandle, useRef, useState, type Ref } from 'react'

import { ChannelAvatar, ResourceAvatar } from '@/components/identity-visuals'
import { SettingsSection, SettingsCard, SettingsRow } from '@/components/settings-layout'
import { UnsavedChangesBar } from '@/components/unsaved-changes-bar'
import { ApiError, formatApiError } from '@/lib/api'
import {
    changeIdentityImage,
    renameIdentity,
    setIdentityWebsite,
    type IdentityImageChange,
    type IdentityTarget,
} from '@/lib/identity-image-api'
import { projectQueryKeys } from '@/lib/project-realtime'
import * as m from '@/paraglide/messages.js'

type IdentityResource = {
    readonly id: string
    readonly name: string
    readonly websiteUrl?: string | null
    readonly imageUrl?: string | null
    readonly revision?: number
    readonly profileId?: string
}
export interface IdentityImageEditorHandle {
    save(): Promise<IdentityResource>
}

/** Stages changes until the settings page or enclosing channel dialog saves once. */
export function IdentityImageSection({
    target,
    resource,
    disabled = false,
    embedded = false,
    editorRef,
    onRefusal,
}: {
    readonly target: IdentityTarget
    readonly resource: IdentityResource
    readonly disabled?: boolean
    readonly embedded?: boolean
    readonly editorRef?: Ref<IdentityImageEditorHandle>
    readonly onRefusal?: (error: unknown) => void
}) {
    const id = useId()
    const router = useRouter()
    const queryClient = useQueryClient()
    const fileInput = useRef<HTMLInputElement>(null)
    const [saved, setSaved] = useState(resource)
    const [name, setName] = useState(resource.name)
    const [website, setWebsite] = useState(resource.websiteUrl ?? '')
    const [change, setChange] = useState<IdentityImageChange | null>(null)
    const [filePreview, setFilePreview] = useState<string | null>(null)
    const [urlOpen, setUrlOpen] = useState(false)
    const [imageUrl, setImageUrl] = useState('')
    const [urlPreviewFailed, setUrlPreviewFailed] = useState(false)
    const [pending, setPending] = useState(false)
    const [error, setError] = useState<string | null>(null)
    const [warning, setWarning] = useState<string | null>(null)
    // A channel is renamed from its own menu; a project and a workspace are renamed here.
    const renamed = target.kind !== 'channel' && name.trim() !== saved.name
    const dirty = renamed || website.trim() !== (saved.websiteUrl ?? '') || change !== null

    useEffect(() => {
        if (
            !dirty &&
            !pending &&
            (resource.revision === undefined ||
                saved.revision === undefined ||
                resource.revision >= saved.revision) &&
            (resource.name !== saved.name ||
                resource.imageUrl !== saved.imageUrl ||
                resource.websiteUrl !== saved.websiteUrl ||
                resource.revision !== saved.revision)
        ) {
            setSaved(resource)
            setName(resource.name)
            setWebsite(resource.websiteUrl ?? '')
        }
    }, [resource, saved, dirty, pending])

    useEffect(() => {
        if (change?.kind !== 'upload') {
            setFilePreview(null)
            return
        }
        const url = URL.createObjectURL(change.file)
        setFilePreview(url)
        return () => URL.revokeObjectURL(url)
    }, [change])

    function report(error: unknown, kind?: IdentityImageChange['kind']) {
        onRefusal?.(error)
        setWarning(null)
        setError(identityError(error, kind))
    }
    async function save(): Promise<IdentityResource> {
        if (disabled || pending) throw new Error('Identity image editing is unavailable')
        if (!dirty) return saved
        if (renamed && !name.trim()) throw new Error('A name is required')
        setPending(true)
        setError(null)
        setWarning(null)
        let current = saved
        let failingChangeKind: IdentityImageChange['kind'] | undefined
        let websiteAppliedImage = false
        try {
            if (renamed) {
                current = await renameIdentity(target, name.trim())
                setSaved(current)
                setName(current.name)
            }
            if (website.trim() !== (current.websiteUrl ?? '')) {
                current = await setIdentityWebsite(target, website.trim() || null, current.revision)
                setSaved(current)
                setWebsite(current.websiteUrl ?? '')
                // The server applies the new site's icon only over an icon or no image.
                websiteAppliedImage =
                    Boolean(current.imageUrl) && current.imageUrl !== saved.imageUrl
                if (!change && website.trim() && !current.imageUrl)
                    setWarning(m.identity_icon_unavailable())
            }
            if (change) {
                if (change.kind !== 'favicon' || !websiteAppliedImage) {
                    failingChangeKind = change.kind
                    current = await changeIdentityImage(target, change, current.revision)
                }
                setSaved(current)
                setChange(null)
            }
            if (target.kind === 'channel')
                await queryClient.invalidateQueries({
                    queryKey: projectQueryKeys.channels(target.projectId),
                })
            await queryClient.invalidateQueries({
                queryKey:
                    target.kind === 'channel'
                        ? ['workspace-channels']
                        : ['resource-impact', target.kind, target.id],
            })
            await router.invalidate()
            return current
        } catch (error) {
            report(error, failingChangeKind)
            throw error
        } finally {
            setPending(false)
        }
    }
    useImperativeHandle(editorRef, () => ({ save }))
    const preview = change?.kind === 'remove' ? null : (filePreview ?? saved.imageUrl)
    const busy = disabled || pending
    let description: string | undefined
    if (change?.kind === 'upload') description = m.identity_upload_selected()
    if (change?.kind === 'url') description = m.identity_url_selected()
    if (change?.kind === 'remove') description = m.identity_remove_selected()
    if (change?.kind === 'favicon') {
        try {
            description = m.identity_icon_host_selected({ host: new URL(website.trim()).hostname })
        } catch {
            description = m.identity_icon_selected()
        }
    }
    return (
        // Settings pages link to the image by a stable anchor; dialogs keep a unique one.
        <SettingsSection
            id={embedded ? `${id}-title` : `${target.kind}-image-title`}
            title={m.identity_image()}>
            <SettingsCard embedded={embedded}>
                <SettingsRow
                    title={target.kind === 'channel' ? resource.name : name.trim() || saved.name}
                    description={description}
                    media={
                        <>
                            {target.kind === 'channel' ? (
                                <ChannelAvatar
                                    size="lg"
                                    channel={{
                                        id: resource.id,
                                        name: resource.name,
                                        profileId: resource.profileId ?? 'manual-message',
                                        imageUrl: preview,
                                    }}
                                />
                            ) : (
                                <ResourceAvatar
                                    kind={target.kind}
                                    name={resource.name}
                                    seed={resource.id}
                                    size="lg"
                                    imageUrl={preview}
                                />
                            )}
                        </>
                    }
                    control={
                        <div className="flex items-center gap-4">
                            <DropdownMenu>
                                <DropdownMenuTrigger
                                    render={
                                        <Button
                                            type="button"
                                            variant="outline"
                                            size="sm"
                                            disabled={busy}
                                        />
                                    }>
                                    {m.identity_change_image()}
                                </DropdownMenuTrigger>
                                <DropdownMenuContent align="start">
                                    <DropdownMenuItem onClick={() => fileInput.current?.click()}>
                                        {m.identity_upload()}
                                    </DropdownMenuItem>
                                    <DropdownMenuItem
                                        onClick={() => {
                                            setImageUrl('')
                                            setUrlPreviewFailed(false)
                                            setUrlOpen(true)
                                        }}>
                                        {m.identity_from_url()}
                                    </DropdownMenuItem>
                                    {website.trim() ? (
                                        <DropdownMenuItem
                                            onClick={() => {
                                                setChange({ kind: 'favicon' })
                                                setError(null)
                                                setWarning(null)
                                            }}>
                                            {m.identity_use_icon()}
                                        </DropdownMenuItem>
                                    ) : null}
                                    {preview ? (
                                        <>
                                            <DropdownMenuSeparator />
                                            <DropdownMenuItem
                                                onClick={() => {
                                                    setChange({ kind: 'remove' })
                                                    setError(null)
                                                    setWarning(null)
                                                }}>
                                                {m.identity_use_default()}
                                            </DropdownMenuItem>
                                        </>
                                    ) : null}
                                </DropdownMenuContent>
                            </DropdownMenu>
                            {change ? (
                                <Button
                                    type="button"
                                    variant="ghost"
                                    size="sm"
                                    disabled={busy}
                                    onClick={() => {
                                        setChange(null)
                                        setError(null)
                                        setWarning(null)
                                    }}>
                                    {m.identity_undo_change()}
                                </Button>
                            ) : null}
                            <input
                                ref={fileInput}
                                className="sr-only"
                                type="file"
                                accept="image/png,image/jpeg,image/webp,image/gif,image/x-icon,image/vnd.microsoft.icon"
                                tabIndex={-1}
                                aria-label={m.identity_upload()}
                                onChange={event => {
                                    const file = event.target.files?.[0]
                                    event.target.value = ''
                                    if (!file) return
                                    if (file.size > 2 * 1024 * 1024) {
                                        setError(m.identity_error_size())
                                        setWarning(null)
                                        return
                                    }
                                    setChange({ kind: 'upload', file })
                                    setError(null)
                                    setWarning(null)
                                }}
                            />
                        </div>
                    }
                />
                {target.kind === 'channel' ? null : (
                    <SettingsRow
                        title={
                            target.kind === 'project' ? m.nav_new_project() : m.nav_new_workspace()
                        }
                        htmlFor={`${id}-name`}
                        icon={<PenIcon />}
                        control={
                            <Input
                                id={`${id}-name`}
                                className="w-full page-sm:w-64"
                                maxLength={200}
                                required
                                aria-invalid={!name.trim()}
                                value={name}
                                disabled={busy}
                                onChange={event => setName(event.target.value)}
                            />
                        }
                    />
                )}
                <SettingsRow
                    title={m.identity_website()}
                    htmlFor={`${id}-website`}
                    icon={<GlobalIcon />}
                    control={
                        <Input
                            id={`${id}-website`}
                            type="url"
                            className="w-full page-sm:w-64"
                            placeholder="https://"
                            value={website}
                            disabled={busy}
                            onChange={event => setWebsite(event.target.value)}
                        />
                    }
                />
                {error ? (
                    <p role="alert" className="px-4 py-2.5 text-sm text-destructive-foreground">
                        {error}
                    </p>
                ) : null}
                {warning && !error ? (
                    <p role="status" className="px-4 py-2.5 text-sm text-muted-foreground">
                        {warning}
                    </p>
                ) : null}
                <Dialog open={urlOpen} onOpenChange={setUrlOpen}>
                    <DialogContent>
                        <DialogHeader>
                            <DialogTitle>{m.identity_from_url()}</DialogTitle>
                        </DialogHeader>
                        <Field>
                            <FieldLabel htmlFor={`${id}-url`}>{m.identity_image_url()}</FieldLabel>
                            <Input
                                id={`${id}-url`}
                                type="url"
                                value={imageUrl}
                                onChange={event => {
                                    setImageUrl(event.target.value)
                                    setUrlPreviewFailed(false)
                                }}
                            />
                        </Field>
                        {/^https?:\/\//i.test(imageUrl.trim()) ? (
                            urlPreviewFailed ? (
                                <p className="text-sm text-muted-foreground">
                                    {m.identity_url_no_preview()}
                                </p>
                            ) : (
                                <img
                                    key={imageUrl.trim()}
                                    src={imageUrl.trim()}
                                    alt=""
                                    className="size-12 rounded-md border border-border object-contain"
                                    onError={() => setUrlPreviewFailed(true)}
                                />
                            )
                        ) : null}
                        <DialogFooter>
                            <Button type="button" variant="ghost" onClick={() => setUrlOpen(false)}>
                                {m.common_cancel()}
                            </Button>
                            <Button
                                type="button"
                                disabled={!/^https?:\/\//i.test(imageUrl.trim())}
                                onClick={() => {
                                    setChange({ kind: 'url', url: imageUrl.trim() })
                                    setUrlOpen(false)
                                    setError(null)
                                    setWarning(null)
                                }}>
                                {m.identity_choose()}
                            </Button>
                        </DialogFooter>
                    </DialogContent>
                </Dialog>
            </SettingsCard>
            {!embedded && dirty ? (
                <UnsavedChangesBar
                    message={m.common_unsaved_changes()}
                    pending={busy}
                    canSave={!renamed || name.trim() !== ''}
                    onSave={() => void save().catch(() => {})}
                    onDiscard={() => {
                        setName(saved.name)
                        setWebsite(saved.websiteUrl ?? '')
                        setChange(null)
                        setError(null)
                        setWarning(null)
                    }}
                />
            ) : null}
        </SettingsSection>
    )
}

function identityError(error: unknown, kind?: IdentityImageChange['kind']) {
    if (!(error instanceof ApiError)) return m.identity_error_remote()
    if (
        kind === 'favicon' &&
        (error.code === 'identity_favicon_not_found' ||
            error.code === 'identity_image_size' ||
            error.code === 'identity_image_format' ||
            error.code === 'identity_image_empty' ||
            error.code.startsWith('identity_remote_'))
    )
        return m.identity_error_icon()
    if (error.code === 'identity_image_size') return m.identity_error_size()
    if (error.code === 'identity_image_format' || error.code === 'identity_image_empty')
        return m.identity_error_format()
    if (error.code === 'identity_network_policy_denied') return m.identity_error_network()
    if (error.code === 'identity_website_invalid' || error.code === 'identity_image_url_invalid')
        return m.identity_error_url()
    if (error.code.startsWith('identity_')) return m.identity_error_remote()
    return formatApiError(error)
}
