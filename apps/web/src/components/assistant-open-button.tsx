import { Button } from '@postdot/ui/components/button'

import { useAssistantWorkspace } from '@/components/assistant-workspace-context'
import * as m from '@/paraglide/messages.js'

export function AssistantOpenButton({
    href,
    showAll,
}: {
    readonly href: string
    readonly showAll?: boolean
}) {
    const workspace = useAssistantWorkspace()
    return (
        <Button
            type="button"
            size="sm"
            variant="secondary"
            onClick={() => void workspace.openBeside(href)}>
            {showAll
                ? m.assistant_show_all_queue()
                : workspace.mobile
                  ? m.assistant_open_page()
                  : m.assistant_open_beside()}
        </Button>
    )
}
