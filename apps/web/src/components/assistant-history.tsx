import { displayAssistantReferences } from '@postdot/core'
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
import {
    DropdownMenu,
    DropdownMenuContent,
    DropdownMenuItem,
    DropdownMenuTrigger,
} from '@postdot/ui/components/dropdown-menu'
import { IconButton } from '@postdot/ui/components/icon-button'
import { Input } from '@postdot/ui/components/input'
import { SidebarGroup, SidebarGroupLabel, useSidebar } from '@postdot/ui/components/sidebar'
import { AddIcon } from '@solar-icons/react/linear/add'
import { MagnifierIcon } from '@solar-icons/react/linear/magnifier'
import { MenuDotsIcon } from '@solar-icons/react/linear/menu-dots'
import { useMemo, useRef, useState } from 'react'

import { useAssistantWorkspace } from '@/components/assistant-workspace-context'
import { SharedScopeLabel } from '@/components/shared-assistant-scope'
import type { AssistantHistoryRow } from '@/lib/assistant-history'
import { useDashboardGlobal } from '@/lib/dashboard-context'
import * as m from '@/paraglide/messages.js'

export function AssistantHistory({ projectId }: { readonly projectId: string | null }) {
    const { projects } = useDashboardGlobal()
    const workspace = useAssistantWorkspace()
    const { isMobile, setOpenMobile } = useSidebar()
    const [action, setAction] = useState<{ kind: 'rename' | 'delete'; row: AssistantHistoryRow }>()
    const [title, setTitle] = useState('')
    const [failed, setFailed] = useState(false)
    const [pending, setPending] = useState(false)
    const [searchOpen, setSearchOpen] = useState(() => workspace.historySearch.trim() !== '')
    const searchInputRef = useRef<HTMLInputElement>(null)

    async function change(run: () => Promise<unknown>, dismiss = false) {
        setFailed(false)
        setPending(true)
        try {
            await run()
            if (dismiss) setAction(undefined)
        } catch {
            setFailed(true)
        } finally {
            setPending(false)
        }
    }

    function historyActions(row: AssistantHistoryRow, name: string) {
        return (
            <DropdownMenu>
                <DropdownMenuTrigger
                    render={
                        <IconButton
                            label={m.assistant_history_actions({
                                title: name,
                            })}
                            className="opacity-100 transition-opacity [@media(hover:hover)]:opacity-0 group-hover/row:opacity-100 group-focus-within/row:opacity-100 data-[popup-open]:opacity-100"
                            variant="ghost"
                            size="icon-xs">
                            <MenuDotsIcon aria-hidden="true" />
                        </IconButton>
                    }
                />
                <DropdownMenuContent align="end">
                    <DropdownMenuItem
                        onClick={() => {
                            setFailed(false)
                            setTitle(row.title)
                            setAction({ kind: 'rename', row })
                        }}>
                        {m.assistant_rename()}
                    </DropdownMenuItem>
                    <DropdownMenuItem
                        onClick={() =>
                            void change(() =>
                                workspace.updateConversation(row.id, {
                                    pinned: !row.pinned,
                                })
                            )
                        }>
                        {row.pinned ? m.assistant_unpin() : m.assistant_pin()}
                    </DropdownMenuItem>
                    <DropdownMenuItem
                        variant="destructive"
                        onClick={() => {
                            setFailed(false)
                            setAction({ kind: 'delete', row })
                        }}>
                        {m.common_delete()}
                    </DropdownMenuItem>
                </DropdownMenuContent>
            </DropdownMenu>
        )
    }

    function selectConversation(id: string, messageId?: string) {
        workspace.selectConversation(id, messageId)
        if (isMobile) setOpenMobile(false)
    }

    const searching = workspace.historySearch.trim() !== ''
    const historyById = useMemo(
        () => (searching ? new Map(workspace.history.map(row => [row.id, row])) : undefined),
        [searching, workspace.history]
    )
    const today = new Date()
    today.setHours(0, 0, 0, 0)
    const week = new Date(today)
    week.setDate(week.getDate() - ((week.getDay() + 6) % 7))
    const groups = searching
        ? []
        : [
              {
                  title: m.assistant_history_pinned(),
                  rows: workspace.history.filter(row => row.pinned),
              },
              {
                  title: m.assistant_history_today(),
                  rows: workspace.history.filter(row => !row.pinned && row.updatedAt >= +today),
              },
              {
                  title: m.assistant_history_week(),
                  rows: workspace.history.filter(
                      row => !row.pinned && row.updatedAt < +today && row.updatedAt >= +week
                  ),
              },
              {
                  title: m.assistant_history_older(),
                  rows: workspace.history.filter(row => !row.pinned && row.updatedAt < +week),
              },
          ]

    const pendingApproval = (
        <span
            className="me-0.5 size-2 shrink-0 rounded-full bg-highlight ring-[1.5px] ring-highlight-ring"
            role="img"
            aria-label={m.assistant_approval_title()}
        />
    )

    return (
        <div className="min-h-0 flex-1 overflow-y-auto px-3 pb-3 group-data-[collapsible=icon]:hidden">
            <div className="sticky top-0 z-10 grid gap-2 bg-surface-raised pb-3 md:bg-surface-canvas">
                <div className="flex items-center gap-1.5">
                    <Button
                        variant="default"
                        size="default"
                        className="flex-1 justify-start"
                        disabled={pending}
                        // Nothing is stored before the first message: a press that leads
                        // nowhere leaves no "Untitled" row behind.
                        onClick={() => {
                            workspace.startConversation()
                            if (isMobile) setOpenMobile(false)
                        }}>
                        <AddIcon aria-hidden="true" /> {m.assistant_new_conversation()}
                    </Button>
                    <IconButton
                        label={m.assistant_search_conversations()}
                        variant={searchOpen || searching ? 'secondary' : 'ghost'}
                        size="icon"
                        aria-expanded={searchOpen || searching}
                        onClick={() => {
                            if (searchOpen && !searching) {
                                setSearchOpen(false)
                            } else {
                                setSearchOpen(true)
                                requestAnimationFrame(() => searchInputRef.current?.focus())
                            }
                        }}>
                        <MagnifierIcon aria-hidden="true" />
                    </IconButton>
                </div>
                {searchOpen || searching ? (
                    <Input
                        ref={searchInputRef}
                        type="search"
                        maxLength={200}
                        aria-label={m.assistant_search_conversations()}
                        placeholder={m.assistant_search_conversations_short()}
                        value={workspace.historySearch}
                        onChange={event => workspace.setHistorySearch(event.target.value)}
                        onKeyDown={event => {
                            if (event.key === 'Escape' && workspace.historySearch === '') {
                                setSearchOpen(false)
                            }
                        }}
                    />
                ) : null}
            </div>
            {workspace.historyError || workspace.sharedHistoryError || (failed && !action) ? (
                <p role="alert" className="px-2 text-xs text-destructive-foreground">
                    {m.assistant_history_error()}
                </p>
            ) : null}
            {searching &&
            !workspace.searchPending &&
            !workspace.sharedSearchPending &&
            workspace.sharedSearchResults.length === 0 &&
            workspace.searchResults.length === 0 &&
            !workspace.historyError ? (
                <p className="px-2 text-xs text-muted-foreground">
                    {m.assistant_history_no_results()}
                </p>
            ) : null}
            {searching ? (
                <ul aria-busy={workspace.searchPending} className="grid gap-1">
                    {workspace.searchResults.map(hit => {
                        const row = historyById?.get(hit.id)
                        const name = hit.title || m.assistant_untitled_conversation()
                        const active = workspace.conversationId === hit.id
                        return (
                            <li
                                key={hit.id}
                                className={`group/row flex min-w-0 items-center rounded-md
                                    hover:bg-surface-hover ${active ? 'bg-sidebar-accent' : ''}`}>
                                <button
                                    type="button"
                                    aria-current={active ? 'page' : undefined}
                                    className="grid min-w-0 flex-1 gap-0.5 rounded-md px-2 py-2
                                        text-start text-sm outline-offset-[-2px]"
                                    onClick={() =>
                                        selectConversation(hit.id, hit.messageId ?? undefined)
                                    }>
                                    <span className="flex min-w-0 items-center gap-2">
                                        <span className="truncate">{name}</span>
                                        {row?.pending ? pendingApproval : null}
                                    </span>
                                    {hit.snippet && (
                                        <span
                                            className="line-clamp-2 text-xs
                                            text-muted-foreground">
                                            {hit.snippet}
                                        </span>
                                    )}
                                </button>
                                {row && historyActions(row, name)}
                            </li>
                        )
                    })}
                </ul>
            ) : null}
            {(searching ? workspace.sharedSearchResults : workspace.sharedHistory).length ? (
                <SidebarGroup className="px-0 py-1">
                    {!searching ? (
                        <SidebarGroupLabel>{m.shared_history()}</SidebarGroupLabel>
                    ) : null}
                    <ul className="grid grid-cols-1 gap-1">
                        {(searching ? workspace.sharedSearchResults : workspace.sharedHistory).map(
                            hit => {
                                const active = workspace.sharedSelection?.id === hit.id
                                return (
                                    <li key={hit.id}>
                                        <button
                                            type="button"
                                            aria-current={active ? 'page' : undefined}
                                            className={`grid w-full min-w-0 gap-0.5 rounded-md px-2 py-2 text-start text-sm hover:bg-surface-hover ${active ? 'bg-sidebar-accent' : ''}`}
                                            onClick={() => {
                                                workspace.selectSharedConversation(
                                                    hit.id,
                                                    'messageId' in hit
                                                        ? (hit.messageId ?? undefined)
                                                        : undefined
                                                )
                                                if (isMobile) setOpenMobile(false)
                                            }}>
                                            <span className="truncate">{hit.title}</span>
                                            {'snippet' in hit && hit.snippet ? (
                                                <span className="line-clamp-2 text-xs text-muted-foreground">
                                                    {displayAssistantReferences(hit.snippet)}
                                                </span>
                                            ) : null}
                                        </button>
                                        <div className="flex min-w-0 px-2 pb-1 text-xs text-muted-foreground">
                                            <SharedScopeLabel scope={hit.scope} />
                                            {'state' in hit && hit.state === 'archived' ? (
                                                <span className="shrink-0">
                                                    , {m.shared_archived_label()}
                                                </span>
                                            ) : null}
                                        </div>
                                    </li>
                                )
                            }
                        )}
                    </ul>
                </SidebarGroup>
            ) : null}
            {groups.map(group =>
                group.rows.length ? (
                    <SidebarGroup key={group.title} className="px-0 pt-2 pb-1 first:pt-0">
                        <SidebarGroupLabel className="h-7 px-2 text-[11px] font-semibold tracking-wider text-muted-foreground/75 uppercase">
                            {group.title}
                        </SidebarGroupLabel>
                        {group.rows.map(row => {
                            const name = row.title || m.assistant_untitled_conversation()
                            const active = workspace.conversationId === row.id
                            // Only a conversation about another project needs to say which one.
                            const elsewhere =
                                row.projectId == null || row.projectId === projectId
                                    ? undefined
                                    : projects.find(({ id }) => id === row.projectId)?.name
                            return (
                                <div
                                    key={row.id}
                                    className={`group/row flex min-w-0 items-center rounded-md hover:bg-surface-hover ${active ? 'bg-sidebar-accent' : ''}`}>
                                    <button
                                        type="button"
                                        aria-current={active ? 'page' : undefined}
                                        className="flex min-h-9 min-w-0 flex-1 items-center gap-2 rounded-md px-2 py-1.5 text-start text-sm outline-offset-[-2px]"
                                        onClick={() => {
                                            workspace.selectConversation(row.id)
                                            if (isMobile) setOpenMobile(false)
                                        }}>
                                        <span className="grid min-w-0">
                                            <span className="truncate">{name}</span>
                                            {elsewhere === undefined ? null : (
                                                <span className="truncate text-xs text-muted-foreground">
                                                    {elsewhere}
                                                </span>
                                            )}
                                        </span>
                                        {row.pending ? pendingApproval : null}
                                    </button>
                                    {historyActions(row, name)}
                                </div>
                            )
                        })}
                    </SidebarGroup>
                ) : null
            )}
            <Dialog
                open={action !== undefined}
                onOpenChange={open => {
                    if (!open && !pending) setAction(undefined)
                }}>
                <DialogContent>
                    {action ? (
                        <form
                            onSubmit={event => {
                                event.preventDefault()
                                void change(
                                    () =>
                                        action.kind === 'rename'
                                            ? workspace.updateConversation(action.row.id, {
                                                  title: title.trim(),
                                              })
                                            : workspace.deleteConversation(action.row.id),
                                    true
                                )
                            }}>
                            <DialogHeader>
                                <DialogTitle>
                                    {action.kind === 'rename'
                                        ? m.assistant_rename()
                                        : m.assistant_delete_conversation()}
                                </DialogTitle>
                                {action.kind === 'delete' ? (
                                    <DialogDescription>
                                        {action.row.title || m.assistant_untitled_conversation()}
                                    </DialogDescription>
                                ) : null}
                            </DialogHeader>
                            {action.kind === 'rename' ? (
                                <Input
                                    className="my-4"
                                    aria-label={m.assistant_conversation_title()}
                                    value={title}
                                    onChange={event => setTitle(event.target.value)}
                                    maxLength={120}
                                    required
                                />
                            ) : null}
                            {failed ? (
                                <p
                                    role="alert"
                                    className="my-2 text-sm text-destructive-foreground">
                                    {m.assistant_history_error()}
                                </p>
                            ) : null}
                            <DialogFooter>
                                <DialogClose
                                    render={
                                        <Button variant="outline" type="button" disabled={pending}>
                                            {m.common_cancel()}
                                        </Button>
                                    }
                                />
                                <Button
                                    type="submit"
                                    variant={action.kind === 'delete' ? 'destructive' : 'default'}
                                    disabled={
                                        pending || (action.kind === 'rename' && !title.trim())
                                    }>
                                    {action.kind === 'rename' ? m.common_save() : m.common_delete()}
                                </Button>
                            </DialogFooter>
                        </form>
                    ) : null}
                </DialogContent>
            </Dialog>
        </div>
    )
}
