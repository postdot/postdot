import { Button, buttonVariants } from '@postdot/ui/components/button'

import { useAssistantWorkspace } from '@/components/assistant-workspace-context'
import { EmptyState } from '@/components/empty-state'
import { assistantSettingsHref } from '@/lib/assistant-settings-location'
import * as m from '@/paraglide/messages.js'

export function AssistantAvailability({
    isAdmin,
    projectId,
    workspaceId,
}: {
    readonly isAdmin: boolean
    readonly projectId: string | null
    readonly workspaceId: string | null
}) {
    const { availability, refreshStatus, showStudio } = useAssistantWorkspace()
    if (availability === 'loading') {
        return (
            <p className="p-4 text-sm" role="status">
                {m.common_loading()}
            </p>
        )
    }

    const unreachable = availability === 'unreachable'
    const noModel = availability === 'no-model'
    const description = unreachable
        ? m.assistant_temporarily_unreachable()
        : noModel
          ? isAdmin
              ? m.assistant_no_model_admin()
              : m.assistant_no_model_member()
          : isAdmin
            ? m.assistant_unconfigured_admin()
            : m.assistant_unconfigured_member()
    const href = assistantSettingsHref(projectId, workspaceId)

    return (
        <div className="flex min-w-0 flex-1 items-center justify-center">
            <EmptyState
                title={m.assistant_title()}
                description={description}
                action={
                    unreachable ? (
                        <Button onClick={() => void refreshStatus()}>{m.common_retry()}</Button>
                    ) : isAdmin ? (
                        <a
                            className={buttonVariants()}
                            href={href}
                            onClick={event => {
                                if (
                                    event.button ||
                                    event.metaKey ||
                                    event.ctrlKey ||
                                    event.shiftKey ||
                                    event.altKey
                                )
                                    return
                                event.preventDefault()
                                void showStudio(href)
                            }}>
                            {m.assistant_open_settings()}
                        </a>
                    ) : undefined
                }
            />
        </div>
    )
}
