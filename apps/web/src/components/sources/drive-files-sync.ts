const CHANNEL_NAME = 'postdot:google-drive-files'

interface DriveFilesChangedMessage {
    readonly projectId: string
    readonly connectionId?: string | undefined
}

function isDriveFilesChangedMessage(value: unknown): value is DriveFilesChangedMessage {
    if (typeof value !== 'object' || value === null) return false
    const record = value as Record<string, unknown>
    return (
        typeof record.projectId === 'string' &&
        (record.connectionId === undefined || typeof record.connectionId === 'string')
    )
}

/** Tells other open Studio tabs that Google Drive files were chosen for this project. */
export function announceDriveFilesChanged(projectId: string, connectionId?: string): void {
    if (typeof BroadcastChannel === 'undefined') return
    try {
        const channel = new BroadcastChannel(CHANNEL_NAME)
        const payload: DriveFilesChangedMessage =
            connectionId === undefined ? { projectId } : { projectId, connectionId }
        channel.postMessage(payload)
        channel.close()
    } catch {
        // Private contexts or restricted environments may refuse BroadcastChannel.
    }
}

/**
 * Refreshes an open Google Drive card when files are chosen in another tab,
 * or when this tab becomes visible again.
 */
export function subscribeDriveFilesChanged(
    projectId: string,
    connectionId: string,
    onChanged: () => void
): () => void {
    let channel: BroadcastChannel | null = null
    if (typeof BroadcastChannel !== 'undefined') {
        try {
            channel = new BroadcastChannel(CHANNEL_NAME)
            channel.addEventListener('message', event => {
                if (!isDriveFilesChangedMessage(event.data)) return
                if (event.data.projectId !== projectId) return
                if (
                    event.data.connectionId !== undefined &&
                    event.data.connectionId !== connectionId
                )
                    return
                onChanged()
            })
        } catch {
            channel = null
        }
    }

    const onVisibilityChange = () => {
        if (typeof document !== 'undefined' && document.visibilityState === 'visible') onChanged()
    }
    if (typeof document !== 'undefined')
        document.addEventListener('visibilitychange', onVisibilityChange)

    return () => {
        channel?.close()
        if (typeof document !== 'undefined')
            document.removeEventListener('visibilitychange', onVisibilityChange)
    }
}
