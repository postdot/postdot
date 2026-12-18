import { Button } from '@postdot/ui/components/button'
import { Checkbox } from '@postdot/ui/components/checkbox'
import { Textarea } from '@postdot/ui/components/textarea'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { useId, useState } from 'react'

import { ApiError, client, unwrap } from '@/lib/api-transport'
import { useProjectDashboard } from '@/lib/dashboard-context'
import { useLanguage } from '@/lib/i18n'
import * as m from '@/paraglide/messages.js'

export const projectSignaturesKey = (projectId: string) =>
    ['project-signatures', projectId] as const

function signaturesRoute(projectId: string) {
    return client.api.projects({ projectId }).signatures
}

async function listSignatures(projectId: string) {
    return unwrap(await signaturesRoute(projectId).get())
}

type SignatureEntry = Awaited<ReturnType<typeof listSignatures>>['signatures'][number]

/**
 * Reusable signatures, managed next to the channel sets on the project channels page. The
 * default one starts a new post in the composer; the toolbar there inserts any of them at the
 * caret. Nothing is appended at publish time.
 */
export function ProjectSignaturesSection() {
    const { project, access } = useProjectDashboard()
    useLanguage()
    const queryClient = useQueryClient()
    const queryKey = projectSignaturesKey(project.id)
    const query = useQuery({
        queryKey,
        queryFn: () => listSignatures(project.id),
        refetchOnMount: 'always',
    })
    const [editing, setEditing] = useState<SignatureEntry | 'new' | null>(null)
    const [deleting, setDeleting] = useState<SignatureEntry | null>(null)

    const mutation = useMutation({
        mutationFn: async (
            change:
                | { input: { text: string; isDefault: boolean }; entry?: SignatureEntry }
                | { remove: SignatureEntry }
        ) => {
            const route = signaturesRoute(project.id)
            if ('remove' in change) {
                unwrap(
                    await route({ signatureId: change.remove.id }).delete(undefined, {
                        query: { revision: change.remove.revision },
                    })
                )
            } else if (change.entry) {
                unwrap(
                    await route({ signatureId: change.entry.id }).patch({
                        ...change.input,
                        revision: change.entry.revision,
                    })
                )
            } else {
                unwrap(await route.post(change.input))
            }
        },
        onSuccess: async () => {
            setEditing(null)
            setDeleting(null)
            await queryClient.invalidateQueries({ queryKey })
        },
        onError: error => {
            access.reportRefusal(error)
            void queryClient.invalidateQueries({ queryKey })
        },
    })
    const canManage = query.data?.canManage === true && access.status === 'confirmed'
    const signatures = query.data?.signatures ?? []
    const cancel = () => {
        setEditing(null)
        setDeleting(null)
        mutation.reset()
    }
    const error = mutation.error instanceof ApiError ? mutation.error : null

    return (
        <section id="signatures" className="mt-8 scroll-mt-20">
            <div className="flex flex-wrap items-start justify-between gap-2">
                <div className="min-w-0">
                    <h2 className="text-sm font-medium">{m.signatures_title()}</h2>
                    <p className="mt-0.5 text-xs text-muted-foreground">
                        {m.signatures_description()}
                    </p>
                </div>
                {canManage && editing === null && deleting === null ? (
                    <Button
                        size="sm"
                        variant="ghost"
                        disabled={mutation.isPending}
                        onClick={() => {
                            mutation.reset()
                            setEditing('new')
                        }}>
                        {m.signatures_add()}
                    </Button>
                ) : null}
            </div>
            {query.isPending ? (
                <p className="mt-2 text-sm text-muted-foreground">{m.common_loading()}</p>
            ) : null}
            {query.isError ? (
                <p className="mt-2 text-sm text-state-failed">{m.signatures_load_error()}</p>
            ) : null}
            {query.isSuccess && signatures.length === 0 && editing !== 'new' ? (
                <p className="mt-2 text-sm text-muted-foreground">{m.signatures_empty()}</p>
            ) : null}
            {editing === 'new' && canManage ? (
                <SignatureForm
                    pending={mutation.isPending}
                    onSave={input => mutation.mutate({ input })}
                    onCancel={cancel}
                />
            ) : null}
            <ul className="mt-1 divide-y divide-border/50">
                {signatures.map(signature => (
                    <li key={signature.id} className="py-2">
                        {editing !== null &&
                        typeof editing === 'object' &&
                        editing.id === signature.id &&
                        canManage ? (
                            <SignatureForm
                                entry={signature}
                                pending={mutation.isPending}
                                onSave={input => mutation.mutate({ input, entry: signature })}
                                onCancel={cancel}
                            />
                        ) : (
                            <div className="flex flex-wrap items-center justify-between gap-2">
                                <div className="min-w-0">
                                    <p className="text-sm whitespace-pre-wrap break-words">
                                        <bdi>{signature.text}</bdi>
                                    </p>
                                    {signature.isDefault ? (
                                        <p className="text-xs text-muted-foreground">
                                            {m.signatures_default_badge()}
                                        </p>
                                    ) : null}
                                </div>
                                {canManage && editing === null ? (
                                    <div className="flex flex-wrap gap-1">
                                        {deleting?.id === signature.id ? (
                                            <>
                                                <Button
                                                    size="sm"
                                                    variant="destructive"
                                                    disabled={mutation.isPending}
                                                    onClick={() =>
                                                        mutation.mutate({ remove: signature })
                                                    }>
                                                    {m.signatures_delete_confirm()}
                                                </Button>
                                                <Button
                                                    size="sm"
                                                    variant="ghost"
                                                    disabled={mutation.isPending}
                                                    onClick={cancel}>
                                                    {m.common_cancel()}
                                                </Button>
                                            </>
                                        ) : deleting === null ? (
                                            <>
                                                <Button
                                                    size="sm"
                                                    variant="ghost"
                                                    onClick={() => {
                                                        mutation.reset()
                                                        setEditing(signature)
                                                    }}>
                                                    {m.common_edit()}
                                                </Button>
                                                <Button
                                                    size="sm"
                                                    variant="ghost"
                                                    onClick={() => {
                                                        mutation.reset()
                                                        setDeleting(signature)
                                                    }}>
                                                    {m.common_delete()}
                                                </Button>
                                            </>
                                        ) : null}
                                    </div>
                                ) : null}
                            </div>
                        )}
                    </li>
                ))}
            </ul>
            {mutation.isError ? (
                <p className="mt-2 text-sm text-state-failed">
                    {error?.code === 'signatures_full'
                        ? m.signatures_full()
                        : error?.code === 'signature_changed'
                          ? m.signatures_changed()
                          : m.signatures_save_error()}
                </p>
            ) : null}
        </section>
    )
}

function SignatureForm({
    entry,
    onSave,
    onCancel,
    pending,
}: {
    entry?: SignatureEntry
    onSave: (value: { text: string; isDefault: boolean }) => void
    onCancel: () => void
    pending: boolean
}) {
    const id = useId()
    const [text, setText] = useState(entry?.text ?? '')
    const [isDefault, setIsDefault] = useState(entry?.isDefault ?? false)
    return (
        <form
            className="mt-2 space-y-3 rounded-md border border-border/60 p-3"
            onSubmit={event => {
                event.preventDefault()
                onSave({ text, isDefault })
            }}>
            <div className="space-y-1">
                <label htmlFor={id} className="block text-sm font-medium">
                    {m.signatures_text_label()}
                </label>
                <Textarea
                    id={id}
                    required
                    disabled={pending}
                    value={text}
                    maxLength={280}
                    rows={3}
                    placeholder={m.signatures_text_placeholder()}
                    onChange={event => setText(event.target.value)}
                />
            </div>
            <label className="flex items-center gap-2 text-sm">
                <Checkbox
                    checked={isDefault}
                    disabled={pending}
                    onCheckedChange={() => setIsDefault(current => !current)}
                />
                {m.signatures_default_label()}
            </label>
            <div className="flex flex-wrap gap-2">
                <Button type="submit" size="sm" disabled={pending || !text.trim()}>
                    {m.common_save()}
                </Button>
                <Button
                    type="button"
                    size="sm"
                    variant="ghost"
                    disabled={pending}
                    onClick={onCancel}>
                    {m.common_cancel()}
                </Button>
            </div>
        </form>
    )
}
