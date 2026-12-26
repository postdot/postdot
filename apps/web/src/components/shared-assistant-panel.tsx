import {
    assistantPersonToken,
    displayAssistantReferences,
    type AssistantPersonReference,
    type AssistantApprovalSnapshot,
} from '@postdot/core'
import { Button } from '@postdot/ui/components/button'
import {
    Dialog,
    DialogClose,
    DialogContent,
    DialogDescription,
    DialogFooter,
    DialogHeader,
    DialogTitle,
} from '@postdot/ui/components/dialog'
import { Disclosure } from '@postdot/ui/components/disclosure'
import {
    DropdownMenu,
    DropdownMenuContent,
    DropdownMenuItem,
    DropdownMenuTrigger,
} from '@postdot/ui/components/dropdown-menu'
import { IconButton } from '@postdot/ui/components/icon-button'
import { Input } from '@postdot/ui/components/input'
import { useSidebar } from '@postdot/ui/components/sidebar'
import { Textarea } from '@postdot/ui/components/textarea'
import { ArrowUpIcon } from '@solar-icons/react/linear/arrow-up'
import { MentionCircleIcon } from '@solar-icons/react/linear/mention-circle'
import { MenuDotsIcon } from '@solar-icons/react/linear/menu-dots'
import { UsersGroupRoundedIcon } from '@solar-icons/react/linear/users-group-rounded'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import { useEffect, useRef, useState, type FormEvent, type ReactNode } from 'react'

import { ApprovalCard } from '@/components/assistant-approval-card'
import { AssistantDictation } from '@/components/assistant-dictation'
import { AssistantGesture } from '@/components/assistant-gesture'
import { AssistantModelPicker } from '@/components/assistant-model-picker'
import { useAssistantWorkspace } from '@/components/assistant-workspace-context'
import { ApplyToComposerButton } from '@/components/composer-assistant-actions'
import { EmptyState } from '@/components/empty-state'
import { UserAvatar } from '@/components/identity-visuals'
import { SharedScopeLabel, SharedScopePill, scopeReady } from '@/components/shared-assistant-scope'
import { ApiError, client, unwrap } from '@/lib/api-transport'
import { randomId } from '@/lib/random-id'
import {
    scopeBody,
    scopeProjects,
    sharedAssistant,
    sharedAssistantKey,
    sharedConversationRoute,
    type SharedScope,
} from '@/lib/shared-assistant'
import * as m from '@/paraglide/messages.js'

async function readConversation(id: string, signal: AbortSignal) {
    const route = sharedConversationRoute(id)
    const getHistory = async () => {
        const messages = []
        let after = 0
        while (true) {
            const page = unwrap(await route.messages.get({ query: { after }, fetch: { signal } }))
            messages.push(...page.messages)
            if (page.cursor <= after || page.messages.length === 0) return messages
            after = page.cursor
        }
    }
    const [detail, messages] = await Promise.all([
        route.get({ fetch: { signal } }).then(unwrap),
        getHistory(),
    ])
    return { ...detail, messages }
}

type SharedDetail = Awaited<ReturnType<typeof readConversation>>
type SharedAction = 'rename' | 'model' | 'archive' | 'delete'
type Approval = SharedDetail['status']['approvals'][number]

const actionLabels: Record<string, () => string> = {
    create_draft: m.assistant_action_create_draft,
    edit_draft: m.assistant_action_edit_draft_label,
    attach_media: m.assistant_action_attach_media,
    schedule_publications: m.assistant_action_schedule_publications,
    cancel_publications: m.assistant_action_cancel_publications,
    restore_publications: m.publication_restore,
    cancel_post: m.assistant_action_cancel_post,
    duplicate_post: m.assistant_action_duplicate_post,
    delete_post: m.assistant_action_delete_post,
    restore_post: m.assistant_action_restore_post,
    mark_published: m.assistant_action_mark_published,
    retry_failed: m.assistant_action_retry_failed,
    delete_draft: m.assistant_action_delete_draft,
    set_publication_recurrence: m.publication_recurrence_title,
    create_tag: m.assistant_action_create_tag_label,
    rename_tag: m.assistant_action_rename_tag_label,
    archive_tag: m.assistant_action_archive_tag_label,
    assign_tags: m.assistant_action_assign_tags_label,
    create_channel_set: m.assistant_action_create_channel_set_label,
    rename_channel_set: m.assistant_action_rename_channel_set_label,
    delete_channel_set: m.assistant_action_delete_channel_set_label,
    create_signature: m.assistant_action_create_signature_label,
    edit_signature: m.assistant_action_edit_signature_label,
    delete_signature: m.assistant_action_delete_signature_label,
    edit_design: m.assistant_action_edit_design_label,
    export_design: m.assistant_action_export_design_label,
    list_approval_requests: m.assistant_action_approval_requests_list,
    submit_for_approval: m.assistant_action_submit_for_approval,
    approve_publication_request: m.assistant_action_approve_publication_request,
    reject_publication_request: m.assistant_action_reject_publication_request,
    list_review_links: m.assistant_action_list_review_links,
    create_review_link: m.assistant_action_create_review_link,
    revoke_review_link: m.assistant_action_revoke_review_link,
    propose_guideline: m.guideline_action,
}

type ApprovalDetail = {
    readonly display?: AssistantApprovalSnapshot
    readonly arguments: Record<string, unknown>
}

/** The snapshot is server-pinned JSON; a truncated or hand-edited row must not break the panel. */
function readApprovalDetail(snapshot: string | null): ApprovalDetail | null {
    if (snapshot === null) return null
    try {
        const parsed = JSON.parse(snapshot) as unknown
        if (typeof parsed !== 'object' || parsed === null) return null
        const { display, arguments: values } = parsed as {
            display?: AssistantApprovalSnapshot
            arguments?: Record<string, unknown> | null
        }
        return { display, arguments: values ?? {} }
    } catch {
        return null
    }
}

function SharedApproval({
    approval,
    author,
    canApprove,
    busy,
    onDecide,
}: {
    readonly approval: Approval
    readonly author: string
    readonly canApprove: boolean
    readonly busy: boolean
    readonly onDecide: (decision: 'approve' | 'decline') => void
}) {
    const detail = readApprovalDetail(approval.snapshot)
    const notice = approval.keyAuthored
        ? m.shared_key_waiting({ name: author })
        : m.shared_approval_waiting({ name: author })
    if (!detail?.display) return <p className="px-3 text-sm text-muted-foreground">{notice}</p>
    const label = actionLabels[approval.tool]
    return (
        <ApprovalCard
            approval={{
                callId: approval.callId,
                name: approval.tool,
                arguments: detail.arguments,
                snapshot: detail.display,
            }}
            label={label?.() ?? m.assistant_approval_title()}
            notice={notice}
            busy={busy}
            onDecide={
                canApprove && label ? allow => onDecide(allow ? 'approve' : 'decline') : undefined
            }
        />
    )
}

export default function SharedAssistantPanel({
    projectId,
    controls,
    visible,
}: {
    readonly projectId: string | null
    readonly controls?: ReactNode
    readonly visible: boolean
}) {
    const workspace = useAssistantWorkspace()
    const { isMobile, setOpenMobile } = useSidebar()
    const queryClient = useQueryClient()
    const selection = workspace.sharedSelection
    const id = selection?.id
    const queryKey = [...sharedAssistantKey, 'conversation', workspace.userId, id]
    const query = useQuery({
        queryKey,
        enabled: visible && workspace.sharedEnabled && id !== undefined,
        queryFn: ({ signal }) => readConversation(id!, signal),
        retry: false,
        refetchInterval: 5_000,
        refetchIntervalInBackground: true,
        gcTime: 0,
    })
    // A refusal hides the transcript: a revoked or deleted conversation keeps nothing on screen.
    const refused = query.error instanceof ApiError && [401, 403, 404].includes(query.error.status)
    const data = workspace.sharedEnabled && !refused ? query.data : undefined
    const conversation = data?.conversation
    const scope = conversation?.scope ?? workspace.newScope
    const superseded = useRef<string | undefined>(id)
    // A sequence number belongs to one conversation: replaying it into another silently drops
    // that conversation's live turns, so the cursor resets whenever the selection changes.
    const cursor = useRef({ id, value: 0 })
    if (cursor.current.id !== id) cursor.current = { id, value: 0 }
    if (data !== undefined && data.status.cursor > cursor.current.value)
        cursor.current.value = data.status.cursor
    useEffect(() => {
        if (!workspace.sharedEnabled || !id || !visible) return
        const url = '/api/assistant/shared/conversations/' + encodeURIComponent(id) + '/events'
        const activeKey = [...sharedAssistantKey, 'conversation', workspace.userId, id]
        let source: EventSource | undefined
        let retry: ReturnType<typeof setTimeout> | undefined
        let established = false
        const refresh = () =>
            void queryClient.invalidateQueries(
                { queryKey: sharedAssistantKey },
                { cancelRefetch: false }
            )
        function connect() {
            const stream = new EventSource(url + '?cursor=' + cursor.current.value)
            source = stream
            stream.onopen = () => {
                if (established) refresh()
                established = true
            }
            stream.addEventListener('turn', event => {
                const state = JSON.parse((event as MessageEvent<string>).data) as {
                    sequence: number
                    status: string
                }
                if (cursor.current.id === id)
                    cursor.current.value = Math.max(cursor.current.value, state.sequence)
                if (state.status === 'running') {
                    void queryClient.invalidateQueries(
                        { queryKey: activeKey },
                        { cancelRefetch: false }
                    )
                } else refresh()
            })
            stream.onerror = () => {
                stream.close()
                // A dropped stream is usually a network blip. Keep the transcript and let the
                // refetch withdraw it, through its own 401, 403 or 404, only on a real refusal.
                refresh()
                retry = setTimeout(connect, 5_000)
            }
        }
        connect()
        return () => {
            source?.close()
            clearTimeout(retry)
        }
    }, [id, queryClient, visible, workspace.sharedEnabled, workspace.userId])
    superseded.current = id

    const composer = useRef<HTMLTextAreaElement>(null)
    const [drafts, setDrafts] = useState<Record<string, string>>({})
    const [mentions, setMentions] = useState<Record<string, AssistantPersonReference>>({})
    const [mentionPicker, setMentionPicker] = useState(false)
    const draftKey = id ?? ''
    const draft = drafts[draftKey] ?? workspace.draft
    const candidates = useQuery({
        queryKey: [...sharedAssistantKey, 'people', workspace.userId, id],
        enabled: mentionPicker && !!conversation?.permissions.write && scope.kind !== 'private',
        queryFn: ({ signal }) =>
            sharedAssistant['mention-candidates']
                .get({
                    query: { conversationId: id! },
                    fetch: { signal },
                })
                .then(unwrap),
        retry: false,
        gcTime: 0,
    })
    // Rules the Assistant saved from participants' messages, shown as a calm note under the
    // reply they came from. Any project editor can undo one; the guidelines editor edits it.
    const savedProjectIds = conversation ? scopeProjects(conversation.scope) : []
    // No polling: the filtered fetch runs once on load and once per conversation change
    // (a turn completing over the existing stream bumps revision and lastActivityAt), which
    // is exactly when a rule can have been saved or undone by another participant.
    const savedQuery = useQuery({
        queryKey: [
            ...sharedAssistantKey,
            'saved-rules',
            workspace.userId,
            id,
            conversation?.revision,
            conversation?.lastActivityAt,
            data?.messages.length,
        ],
        enabled:
            visible && workspace.sharedEnabled && id !== undefined && savedProjectIds.length > 0,
        retry: false,
        queryFn: async ({ signal }) =>
            Promise.all(
                savedProjectIds.map(async projectId => {
                    const body = unwrap(
                        await client.api
                            .projects({ projectId })
                            .guidelines.get({ query: { conversationId: id }, fetch: { signal } })
                    )
                    return { projectId, canManage: body.canManage, guidelines: body.guidelines }
                })
            ),
    })
    const savedByMessage = new Map<
        string,
        {
            readonly projectId: string
            readonly canManage: boolean
            readonly entry: {
                readonly id: string
                readonly revision: number
                readonly statement: string
                readonly basis: string | null
                readonly createdByName: string | null
            }
        }[]
    >()
    for (const perProject of savedQuery.data ?? [])
        for (const entry of perProject.guidelines) {
            const source = entry.conversationSource
            if (source === undefined || source.conversationId !== id) continue
            const list = savedByMessage.get(source.messageId) ?? []
            list.push({ projectId: perProject.projectId, canManage: perProject.canManage, entry })
            savedByMessage.set(source.messageId, list)
        }
    const identity = useRef<{ id: string | undefined; text: string; token: string } | undefined>(
        undefined
    )
    const [busy, setBusy] = useState(false)
    const [error, setError] = useState<string>()
    const [action, setAction] = useState<SharedAction>()
    const [title, setTitle] = useState('')
    const [draftModel, setDraftModel] = useState<{
        readonly connectionId: string
        readonly model: string
    }>()
    const [awaitingOwnAnswer, setAwaitingOwnAnswer] = useState<string>()
    const pending = useRef(false)
    const messageTarget = selection?.messageId
    const messagePresent = data?.messages.some(message => message.id === messageTarget) ?? false

    useEffect(() => {
        if (!visible || !messagePresent || !messageTarget) return
        document
            .getElementById('shared-message-' + messageTarget)
            ?.scrollIntoView({ block: 'center' })
    }, [messageTarget, messagePresent, visible])

    useEffect(() => {
        if (
            !awaitingOwnAnswer ||
            !visible ||
            !data?.messages.some(message => message.id === awaitingOwnAnswer)
        )
            return
        document
            .getElementById('shared-message-' + awaitingOwnAnswer)
            ?.scrollIntoView({ block: 'nearest' })
        setAwaitingOwnAnswer(undefined)
    }, [awaitingOwnAnswer, data, visible])

    function setDraft(value: string) {
        setDrafts(current => ({ ...current, [draftKey]: value }))
        if (id === undefined) workspace.setDraft(value)
    }

    async function change(operation: () => Promise<unknown>, close = false) {
        if (pending.current) return
        pending.current = true
        setBusy(true)
        setError(undefined)
        try {
            await operation()
            if (close) setAction(undefined)
            await workspace.refreshSharedHistory()
        } catch (cause) {
            setError(
                cause instanceof ApiError && cause.status === 429
                    ? m.assistant_busy()
                    : m.shared_action_failed()
            )
            if (cause instanceof ApiError && [403, 404, 409].includes(cause.status))
                await workspace.refreshSharedHistory()
        } finally {
            pending.current = false
            setBusy(false)
        }
    }

    async function undoRule(
        projectId: string,
        entry: { readonly id: string; readonly revision: number }
    ) {
        await change(async () => {
            unwrap(
                await client.api
                    .projects({ projectId })
                    .guidelines({ guidelineId: entry.id })
                    .delete(undefined, { query: { revision: entry.revision } })
            )
            await savedQuery.refetch()
        })
    }

    const connection = workspace.connections.find(item => item.id === conversation?.connectionId)
    const modelAvailable =
        connection?.models.some(model => model.id === conversation?.model) ?? false
    const defaultConnection = workspace.connections.find(
        item => item.id === workspace.defaultConnectionId
    )
    const defaultModel = defaultConnection?.models.find(
        model => model.id === workspace.defaultModel
    )
    const creationConnection = draftModel
        ? workspace.connections.find(connection => connection.id === draftModel.connectionId)
        : defaultConnection
    const creationModel = draftModel
        ? creationConnection?.models.find(model => model.id === draftModel.model)
        : defaultModel
    const maySend =
        id === undefined
            ? !!creationModel && scopeReady(scope)
            : !!conversation?.permissions.write && modelAvailable

    function send(event: FormEvent) {
        event.preventDefault()
        if (!maySend || !draft.trim()) return
        const labels = Object.keys(mentions).sort((left, right) => right.length - left.length)
        const pattern = labels.map(label => label.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')).join('|')
        const content = pattern
            ? draft
                  .trim()
                  .replace(new RegExp(pattern, 'g'), label =>
                      assistantPersonToken(mentions[label]!)
                  )
            : draft.trim()
        const attempt = identity.current
        const sendId =
            attempt && attempt.id === id && attempt.text === content ? attempt.token : randomId()
        identity.current = { id, text: content, token: sendId }
        void change(async () => {
            let conversationId = id
            if (conversationId === undefined && creationConnection && creationModel) {
                const created = unwrap(
                    await sharedAssistant.conversations.post({
                        ...scopeBody(scope),
                        connectionId: creationConnection.id,
                        model: creationModel.id,
                        title: displayAssistantReferences(draft.trim()).slice(0, 100),
                    })
                )
                conversationId = created.conversation.id
                if (superseded.current !== id) return
                workspace.rememberSharedScope(scope)
                setDrafts(current => ({ ...current, [conversationId!]: draft, '': '' }))
                workspace.setDraft('')
                workspace.selectSharedConversation(conversationId)
                identity.current = { id: conversationId, text: content, token: sendId }
            }
            if (conversationId === undefined) return
            const sent = unwrap(
                await sharedConversationRoute(conversationId).messages.post({ sendId, content })
            )
            if (superseded.current === id || superseded.current === conversationId) {
                setAwaitingOwnAnswer(sent.messageId)
                setDrafts(current => ({ ...current, [conversationId]: '' }))
                setMentions({})
                setMentionPicker(false)
            }
        })
    }

    const actions = {
        rename: m.assistant_rename,
        model: m.shared_change_model,
        archive: conversation?.state === 'archived' ? m.shared_restore : m.shared_archive,
        delete: m.assistant_delete_conversation,
    }
    const route = id ? sharedConversationRoute(id) : undefined
    const lost = id !== undefined && (!workspace.sharedEnabled || refused)
    const titleText = conversation?.title || m.assistant_new_conversation()
    const running = data?.status.running
    const canManage = conversation?.permissions.manage ?? false
    // The composer pill carries the scope while the composer is present. When no composer
    // is shown (archived, unavailable model, read-only or lost access), managers get the
    // same pill in the header and everyone else gets the quiet scope label there.
    const composerVisible =
        !lost &&
        conversation?.state !== 'archived' &&
        !(conversation && !modelAvailable) &&
        !(conversation && !conversation.permissions.write) &&
        (id === undefined || !!conversation)
    const applyScope = (nextScope: SharedScope) => {
        if (!conversation || scope.kind === 'private') {
            workspace.startConversation(nextScope)
            return
        }
        void change(async () => {
            unwrap(
                await route!.patch({
                    revision: conversation.revision,
                    ...scopeBody(nextScope),
                })
            )
            workspace.rememberSharedScope(nextScope)
        })
    }

    return (
        <section aria-label={m.assistant_title()} className="flex h-full min-h-0 min-w-0 flex-col">
            <header className="flex items-start justify-between gap-2 px-4 py-3">
                <div className="min-w-0 flex-1">
                    <h1 className="truncate text-sm font-semibold">
                        {lost ? m.assistant_title() : titleText}
                    </h1>
                    {conversation && !composerVisible ? (
                        canManage && !lost ? (
                            <div className="mt-1.5">
                                <SharedScopePill
                                    placement="header"
                                    mode={
                                        scope.kind === 'private'
                                            ? 'existing-private'
                                            : 'existing-shared'
                                    }
                                    scope={scope}
                                    projectId={projectId}
                                    busy={busy}
                                    onApply={applyScope}
                                />
                            </div>
                        ) : (
                            <div className="mt-1 text-xs text-muted-foreground">
                                <SharedScopeLabel scope={scope} />
                            </div>
                        )
                    ) : null}
                </div>
                {data ? (
                    <Disclosure
                        className="relative shrink-0"
                        summary={
                            <>
                                <UsersGroupRoundedIcon aria-hidden="true" className="size-4" />
                                {m.shared_participants()}
                            </>
                        }
                        summaryClassName="flex cursor-pointer items-center gap-1 rounded-md p-1.5 text-xs">
                        <div className="absolute end-0 z-20 mt-1 min-w-40 rounded-md bg-surface-raised p-3 shadow-md">
                            {data.participants.length ? (
                                <ul className="space-y-2 text-sm">
                                    {data.participants.map(person => (
                                        <li key={person.id} className="flex items-center gap-2">
                                            <UserAvatar
                                                name={person.name}
                                                seed={person.id}
                                                imageUrl={person.image}
                                            />
                                            <bdi>{person.name}</bdi>
                                        </li>
                                    ))}
                                </ul>
                            ) : (
                                <p className="text-sm text-muted-foreground">
                                    {m.shared_no_participants()}
                                </p>
                            )}
                        </div>
                    </Disclosure>
                ) : null}
                {conversation && canManage ? (
                    <DropdownMenu>
                        <DropdownMenuTrigger
                            render={
                                <IconButton
                                    label={m.assistant_history_actions({ title: titleText })}
                                    variant="ghost"
                                    size="icon-sm">
                                    <MenuDotsIcon aria-hidden="true" />
                                </IconButton>
                            }
                        />
                        <DropdownMenuContent align="end">
                            {(Object.keys(actions) as SharedAction[])
                                .filter(item =>
                                    item === 'delete'
                                        ? conversation.permissions.delete
                                        : item === 'archive'
                                          ? conversation.state === 'active' ||
                                            conversation.permissions.restore
                                          : true
                                )
                                .map(item => (
                                    <DropdownMenuItem
                                        key={item}
                                        variant={item === 'delete' ? 'destructive' : 'default'}
                                        onClick={() => {
                                            setTitle(conversation.title)
                                            setAction(item)
                                        }}>
                                        {actions[item]()}
                                    </DropdownMenuItem>
                                ))}
                        </DropdownMenuContent>
                    </DropdownMenu>
                ) : null}
                {controls}
            </header>
            <div className="min-h-0 flex-1 overflow-y-auto overscroll-contain [overflow-anchor:none]">
                <div className="mx-auto max-w-[46rem] space-y-4 px-4 py-5 sm:px-6">
                    {lost ? <p role="status">{m.shared_access_lost()}</p> : null}
                    {id && !data && !lost ? (
                        <p role="status">
                            {query.isError ? m.shared_action_failed() : m.common_loading()}
                        </p>
                    ) : null}
                    {!id && !lost ? (
                        <EmptyState layout="compact" title={m.assistant_empty()} />
                    ) : null}
                    {data ? (
                        <ol className="space-y-5">
                            {data.messages
                                .filter(message => message.role === 'user')
                                .map(message => {
                                    const reply = data.messages.find(
                                        answer => answer.replyToMessageId === message.id
                                    )
                                    const queue = data.status.queued.find(
                                        turn => turn.position === message.position
                                    )
                                    const active =
                                        running?.position === message.position ? running : undefined
                                    const canStop =
                                        data.canStopOthers ||
                                        (conversation?.permissions.write &&
                                            message.author?.userId === workspace.userId)
                                    const cards = data.status.approvals.filter(
                                        card => card.position === message.position
                                    )
                                    return (
                                        <li
                                            key={message.id}
                                            id={'shared-message-' + message.id}
                                            className="space-y-3">
                                            <div className="rounded-md bg-surface-raised p-3">
                                                <p className="mb-1 text-xs font-medium text-muted-foreground">
                                                    <bdi>
                                                        {message.author?.name ??
                                                            m.shared_former_participant()}
                                                    </bdi>
                                                </p>
                                                <p className="text-sm wrap-anywhere whitespace-pre-wrap">
                                                    {displayAssistantReferences(message.content)}
                                                </p>
                                            </div>
                                            {reply ? (
                                                <div
                                                    id={'shared-message-' + reply.id}
                                                    className="px-3">
                                                    <p className="mb-1 text-xs font-medium text-muted-foreground">
                                                        {m.assistant_title()}
                                                    </p>
                                                    <p className="text-sm wrap-anywhere whitespace-pre-wrap">
                                                        {reply.content}
                                                    </p>
                                                    <ApplyToComposerButton
                                                        text={reply.content}
                                                        projectId={projectId}
                                                    />
                                                    {(reply.incomplete && !active) ||
                                                    reply.needsReview ? (
                                                        <p className="text-xs text-muted-foreground">
                                                            {m.shared_incomplete()}
                                                        </p>
                                                    ) : null}
                                                </div>
                                            ) : null}
                                            {(savedByMessage.get(message.id) ?? []).map(
                                                ({ projectId, canManage, entry }) => (
                                                    <div key={entry.id} className="px-3">
                                                        <p className="flex flex-wrap items-center gap-x-2 gap-y-1 text-sm text-muted-foreground">
                                                            <span className="wrap-anywhere">
                                                                {m.shared_rule_saved({
                                                                    statement: entry.statement,
                                                                })}
                                                            </span>
                                                            {canManage ? (
                                                                <Button
                                                                    type="button"
                                                                    variant="ghost"
                                                                    size="sm"
                                                                    disabled={busy}
                                                                    onClick={() =>
                                                                        void undoRule(
                                                                            projectId,
                                                                            entry
                                                                        )
                                                                    }>
                                                                    {m.common_undo()}
                                                                </Button>
                                                            ) : null}
                                                        </p>
                                                        {entry.basis ? (
                                                            <p className="text-xs wrap-anywhere text-muted-foreground">
                                                                {m.shared_rule_from_basis({
                                                                    author:
                                                                        entry.createdByName ?? '',
                                                                    basis: entry.basis,
                                                                })}
                                                            </p>
                                                        ) : null}
                                                    </div>
                                                )
                                            )}
                                            {active || queue ? (
                                                <div className="flex items-center gap-2 px-3 text-sm text-muted-foreground">
                                                    {active && !cards.length ? (
                                                        <AssistantGesture gesture="thinking" />
                                                    ) : null}
                                                    <span
                                                        role={
                                                            message.author?.userId ===
                                                            workspace.userId
                                                                ? 'status'
                                                                : undefined
                                                        }>
                                                        {cards.length
                                                            ? m.shared_pending_approval()
                                                            : active
                                                              ? m.assistant_working()
                                                              : m.shared_waiting()}
                                                    </span>
                                                    {route && canStop ? (
                                                        <Button
                                                            type="button"
                                                            variant="ghost"
                                                            size="sm"
                                                            disabled={busy}
                                                            onClick={() =>
                                                                void change(() =>
                                                                    route.stop
                                                                        .post({
                                                                            position:
                                                                                message.position,
                                                                        })
                                                                        .then(unwrap)
                                                                )
                                                            }>
                                                            {m.assistant_stop()}
                                                        </Button>
                                                    ) : null}
                                                </div>
                                            ) : null}
                                            {route &&
                                                cards.map(card => (
                                                    <SharedApproval
                                                        key={card.callId}
                                                        approval={card}
                                                        author={
                                                            active?.authorName ??
                                                            message.author?.name ??
                                                            ''
                                                        }
                                                        canApprove={
                                                            !!conversation?.permissions.approve &&
                                                            active?.authorId === workspace.userId
                                                        }
                                                        busy={busy}
                                                        onDecide={decision =>
                                                            void change(() =>
                                                                route
                                                                    .approvals({
                                                                        callId: card.callId,
                                                                    })({ decision })
                                                                    .post({
                                                                        position: card.position,
                                                                    })
                                                                    .then(unwrap)
                                                            )
                                                        }
                                                    />
                                                ))}
                                        </li>
                                    )
                                })}
                        </ol>
                    ) : null}
                </div>
            </div>
            <div className="mx-auto w-full max-w-[46rem] px-4 pb-4 sm:px-6">
                {error ? (
                    <p role="alert" className="my-2 text-sm text-destructive-foreground">
                        {error}
                    </p>
                ) : null}
                {lost || conversation?.state === 'archived' || (conversation && !modelAvailable) ? (
                    <div className="space-y-2">
                        {conversation?.state === 'archived' ? (
                            <p className="text-sm text-muted-foreground">{m.shared_archived()}</p>
                        ) : null}
                        {conversation?.state === 'active' && !modelAvailable ? (
                            <p role="status" className="text-sm text-muted-foreground">
                                {m.shared_model_unavailable()}
                            </p>
                        ) : null}
                        <Button
                            type="button"
                            variant="secondary"
                            size="sm"
                            onClick={() => {
                                workspace.returnToConversations()
                                if (isMobile) setOpenMobile(true)
                            }}>
                            {m.shared_back()}
                        </Button>
                    </div>
                ) : conversation && !conversation.permissions.write ? (
                    <p className="text-sm text-muted-foreground">{m.shared_viewer()}</p>
                ) : id === undefined || conversation ? (
                    <form
                        data-assistant-composer-field="true"
                        className="@container/composer relative rounded-lg border border-border/90 bg-surface-raised shadow-surface transition-[border-color,box-shadow] focus-within:border-foreground/20 dark:focus-within:border-foreground/25"
                        onSubmit={send}>
                        <Textarea
                            ref={composer}
                            rows={2}
                            maxLength={100_000}
                            aria-label={m.shared_message()}
                            placeholder={m.assistant_placeholder()}
                            value={draft}
                            readOnly={busy}
                            className="min-h-10 border-0 bg-transparent px-3.5 pt-3 pb-1.5 shadow-none focus-visible:border-transparent focus-visible:ring-0 dark:focus-visible:ring-0"
                            onChange={event => {
                                setDraft(event.target.value)
                                if (
                                    conversation &&
                                    scope.kind !== 'private' &&
                                    /(?:^|\s)@[^\s@]*$/u.test(event.target.value)
                                )
                                    setMentionPicker(true)
                            }}
                            onKeyDown={event => {
                                if (event.key === 'Escape') setMentionPicker(false)
                            }}
                        />
                        {mentionPicker ? (
                            <ul
                                aria-label={m.shared_mention_people()}
                                className="absolute inset-x-2 bottom-full z-20 mb-2 max-h-40 overflow-y-auto overscroll-contain rounded-lg border border-border bg-popover p-1.5 shadow-overlay">
                                {!candidates.isPending && !candidates.data?.people.length ? (
                                    <li className="px-2.5 py-1.5 text-sm text-muted-foreground">
                                        {m.shared_no_people()}
                                    </li>
                                ) : null}
                                {candidates.data?.people.map(person => (
                                    <li key={person.id}>
                                        <button
                                            type="button"
                                            className="flex w-full items-center gap-2 rounded-[8px] px-2.5 py-1.5 text-start text-sm hover:bg-surface-hover"
                                            onClick={() => {
                                                const text = '@' + person.name
                                                setMentions(current => ({
                                                    ...current,
                                                    [text]: person,
                                                }))
                                                setDraft(
                                                    (draft.endsWith(' ') ||
                                                    /(?:^|\s)@[^\s@]*$/u.test(draft)
                                                        ? draft.replace(/@[^\s@]*$/u, '')
                                                        : draft + ' ') +
                                                        text +
                                                        ' '
                                                )
                                                setMentionPicker(false)
                                                composer.current?.focus()
                                            }}>
                                            <bdi>{person.name}</bdi>
                                        </button>
                                    </li>
                                ))}
                            </ul>
                        ) : null}
                        <div className="flex flex-nowrap items-center justify-between gap-1.5 px-2 pt-0.5 pb-2">
                            <div className="flex min-w-0 items-center gap-1">
                                <SharedScopePill
                                    mode={
                                        conversation
                                            ? scope.kind === 'private'
                                                ? 'existing-private'
                                                : 'existing-shared'
                                            : 'draft'
                                    }
                                    scope={scope}
                                    projectId={projectId}
                                    disabled={!!conversation && !canManage}
                                    busy={busy}
                                    onApply={applyScope}
                                />
                                {conversation && scope.kind !== 'private' ? (
                                    <IconButton
                                        type="button"
                                        variant="ghost"
                                        size="icon"
                                        label={m.shared_mention_people()}
                                        aria-expanded={mentionPicker}
                                        disabled={busy}
                                        className="rounded-md text-muted-foreground hover:bg-surface-hover hover:text-foreground"
                                        onClick={() => setMentionPicker(!mentionPicker)}>
                                        <MentionCircleIcon aria-hidden="true" className="size-4" />
                                    </IconButton>
                                ) : null}
                            </div>
                            <div className="flex min-w-0 items-center justify-end gap-1">
                                {workspace.connections.length > 0 ? (
                                    <AssistantModelPicker
                                        connections={workspace.connections}
                                        connectionId={
                                            conversation
                                                ? conversation.connectionId
                                                : (creationConnection?.id ??
                                                  draftModel?.connectionId ??
                                                  workspace.defaultConnectionId)
                                        }
                                        modelId={
                                            conversation
                                                ? conversation.model
                                                : (creationModel?.id ??
                                                  draftModel?.model ??
                                                  workspace.defaultModel)
                                        }
                                        reasoningLevel={null}
                                        disabled={busy}
                                        onSelectModel={selection => {
                                            if (!conversation) {
                                                setDraftModel(selection)
                                                return
                                            }
                                            void change(
                                                () =>
                                                    route!
                                                        .patch({
                                                            revision: conversation.revision,
                                                            ...selection,
                                                        })
                                                        .then(unwrap),
                                                true
                                            )
                                        }}
                                        onSelectReasoning={reasoningLevel => {
                                            if (!conversation) return
                                            void change(
                                                () =>
                                                    route!
                                                        .patch({
                                                            revision: conversation.revision,
                                                            connectionId: conversation.connectionId,
                                                            model: conversation.model,
                                                            reasoningLevel,
                                                        })
                                                        .then(unwrap),
                                                true
                                            )
                                        }}
                                    />
                                ) : null}
                                <AssistantDictation
                                    transcription={workspace.transcription}
                                    projectId={projectId}
                                    disabled={busy}
                                    onError={setError}
                                    onText={text => {
                                        const element = composer.current
                                        if (!element) {
                                            setDraft(draft + text)
                                            return
                                        }
                                        const start = element.selectionStart ?? draft.length
                                        const end = element.selectionEnd ?? start
                                        setDraft(draft.slice(0, start) + text + draft.slice(end))
                                        requestAnimationFrame(() => {
                                            element.focus()
                                            const position = start + text.length
                                            element.setSelectionRange(position, position)
                                        })
                                    }}
                                />
                                <IconButton
                                    type="submit"
                                    size="icon"
                                    label={m.assistant_send()}
                                    disabled={!maySend || !draft.trim() || busy}
                                    className="rounded-md bg-primary text-primary-foreground hover:bg-primary/90 hover:text-primary-foreground disabled:opacity-35">
                                    <ArrowUpIcon aria-hidden="true" className="size-4" />
                                </IconButton>
                            </div>
                        </div>
                    </form>
                ) : null}
            </div>
            <Dialog
                open={!!action && !!conversation}
                onOpenChange={open => {
                    if (!open && !busy) setAction(undefined)
                }}>
                {action && conversation && route ? (
                    <DialogContent>
                        <DialogHeader>
                            <DialogTitle>{actions[action]()}</DialogTitle>
                            {action === 'archive' && conversation.state === 'active' ? (
                                <DialogDescription>
                                    {m.shared_archive_description()}
                                </DialogDescription>
                            ) : null}
                            {action === 'delete' ? (
                                <DialogDescription>
                                    {m.shared_delete_description({ title: conversation.title })}
                                </DialogDescription>
                            ) : null}
                        </DialogHeader>
                        {action === 'rename' ? (
                            <Input
                                aria-label={m.assistant_conversation_title()}
                                maxLength={200}
                                value={title}
                                onChange={event => setTitle(event.target.value)}
                            />
                        ) : null}
                        {action === 'model' ? (
                            <AssistantModelPicker
                                connections={workspace.connections}
                                connectionId={conversation.connectionId}
                                modelId={conversation.model}
                                reasoningLevel={null}
                                disabled={busy}
                                onSelectModel={model =>
                                    void change(
                                        () =>
                                            route
                                                .patch({
                                                    revision: conversation.revision,
                                                    ...model,
                                                })
                                                .then(unwrap),
                                        true
                                    )
                                }
                                onSelectReasoning={reasoningLevel =>
                                    void change(
                                        () =>
                                            route
                                                .patch({
                                                    revision: conversation.revision,
                                                    connectionId: conversation.connectionId,
                                                    model: conversation.model,
                                                    reasoningLevel,
                                                })
                                                .then(unwrap),
                                        true
                                    )
                                }
                            />
                        ) : null}
                        {error ? (
                            <p role="alert" className="text-sm text-destructive-foreground">
                                {error}
                            </p>
                        ) : null}
                        <DialogFooter>
                            <DialogClose
                                render={
                                    <Button type="button" variant="ghost" disabled={busy}>
                                        {m.common_cancel()}
                                    </Button>
                                }
                            />
                            {action !== 'model' ? (
                                <Button
                                    type="button"
                                    variant={action === 'delete' ? 'destructive' : 'default'}
                                    disabled={busy || (action === 'rename' && !title.trim())}
                                    onClick={() =>
                                        void change(async () => {
                                            const revision = conversation.revision
                                            if (action === 'archive')
                                                unwrap(
                                                    await route.lifecycle.post({
                                                        revision,
                                                        state:
                                                            conversation.state === 'active'
                                                                ? 'archived'
                                                                : 'active',
                                                    })
                                                )
                                            if (action === 'delete') {
                                                unwrap(
                                                    await route.delete(
                                                        {},
                                                        {
                                                            query: {
                                                                revision,
                                                                confirm: conversation.id,
                                                            },
                                                        }
                                                    )
                                                )
                                                await queryClient.invalidateQueries({
                                                    queryKey: ['project-guidelines'],
                                                })
                                                workspace.returnToConversations()
                                            }
                                            if (action === 'rename')
                                                unwrap(
                                                    await route.patch({
                                                        revision,
                                                        title: title.trim(),
                                                    })
                                                )
                                        }, true)
                                    }>
                                    {action === 'rename' ? m.common_save() : actions[action]()}
                                </Button>
                            ) : null}
                        </DialogFooter>
                    </DialogContent>
                ) : null}
            </Dialog>
        </section>
    )
}
