import {
    SidebarMenu,
    SidebarMenuButton,
    SidebarMenuItem,
    useSidebar,
} from '@postdot/ui/components/sidebar'
import { AddIcon } from '@solar-icons/react/linear/add'
import { BotIcon } from '@solar-icons/react/linear/bot'
import { Link, useLocation } from '@tanstack/react-router'

import { useAssistantWorkspace } from '@/components/assistant-workspace-context'
import { FaceOf } from '@/components/dot-face'
import { dotIdOfPath, newBotLabel, useDots, yourBotsLabel, type Dot } from '@/lib/dots'
import * as m from '@/paraglide/messages.js'

/** What a dot has to say, in a word beside its name. */
export function dotStateLabel(dot: Dot): string | null {
    if (dot.waitingCards > 0) return m.dot_state_card_label()
    if (dot.unread !== null) return m.dot_state_unread_label()
    if (dot.working !== null) return m.dot_state_working_label()
    return dot.state === 'paused' ? m.dot_state_paused_label() : null
}

/** The Assistant, then the dots of the person, then a new one. */
export function DotNavigation() {
    const workspace = useAssistantWorkspace()
    const { pathname } = useLocation()
    const { isMobile, setOpenMobile } = useSidebar()
    const list = useDots(workspace.enabled)
    if (!workspace.enabled) return null
    const { onDots } = workspace
    const current = workspace.dotId ?? dotIdOfPath(pathname)
    const close = () => {
        if (isMobile) setOpenMobile(false)
    }
    return (
        <nav aria-label={yourBotsLabel()} className="px-3 pb-2 group-data-[collapsible=icon]:px-2">
            <SidebarMenu>
                <SidebarMenuItem>
                    <SidebarMenuButton
                        isActive={!onDots}
                        aria-current={onDots ? undefined : 'page'}
                        tooltip={m.assistant_title()}
                        render={
                            // Its conversations have no address of their own: the click opens them.
                            <a
                                href="/dashboard"
                                onClick={event => {
                                    event.preventDefault()
                                    void workspace.showAssistant()
                                    close()
                                }}
                            />
                        }>
                        <BotIcon aria-hidden="true" />
                        <span className="group-data-[collapsible=icon]:hidden">
                            {m.assistant_title()}
                        </span>
                    </SidebarMenuButton>
                </SidebarMenuItem>
                {(list.data?.dots ?? []).map(dot => {
                    const active = dot.id === current
                    const state = dotStateLabel(dot)
                    // What it says is on screen.
                    const calls =
                        !workspace.showDot || !active
                            ? dot.waitingCards > 0 || dot.unread !== null
                            : false
                    return (
                        <SidebarMenuItem key={dot.id}>
                            <SidebarMenuButton
                                isActive={active}
                                tooltip={state === null ? dot.name : `${dot.name}. ${state}`}
                                render={
                                    <Link
                                        to="/dashboard/bots/$dotId"
                                        params={{ dotId: dot.id }}
                                        onClick={close}
                                    />
                                }>
                                <FaceOf dot={dot} />
                                <bdi
                                    className={
                                        'truncate group-data-[collapsible=icon]:hidden ' +
                                        (dot.state === 'paused' ? 'text-muted-foreground' : '')
                                    }>
                                    {dot.name}
                                </bdi>
                                {state === null ? null : <span className="sr-only">{state}</span>}
                                {calls ? (
                                    <span
                                        aria-hidden="true"
                                        data-dot-calls
                                        className="ms-auto me-0.5 size-2 shrink-0 rounded-full bg-highlight ring-[1.5px] ring-highlight-ring group-data-[collapsible=icon]:absolute group-data-[collapsible=icon]:end-0.5 group-data-[collapsible=icon]:top-0.5"
                                    />
                                ) : null}
                            </SidebarMenuButton>
                        </SidebarMenuItem>
                    )
                })}
                <SidebarMenuItem>
                    <SidebarMenuButton
                        isActive={pathname === '/dashboard/bots/new'}
                        tooltip={newBotLabel()}
                        className="text-muted-foreground data-active:text-foreground"
                        render={<Link to="/dashboard/bots/new" onClick={close} />}>
                        <AddIcon aria-hidden="true" />
                        <span className="group-data-[collapsible=icon]:hidden">
                            {newBotLabel()}
                        </span>
                    </SidebarMenuButton>
                </SidebarMenuItem>
            </SidebarMenu>
        </nav>
    )
}
