import { useEffect, useState } from 'react'

import { useApp } from '../lib/state'
import { ChannelTabs } from './ChannelTabs'
import { PostPreview, type PreviewChannel, type PreviewPicture } from './PostPreview'
import { BottomSheet } from './primitives/BottomSheet'

export interface PreviewedChannel extends PreviewChannel {
    readonly id: string
    readonly title: string
    readonly messages: readonly string[]
}

/** What is being written, as each chosen channel will show it. */
export function PreviewSheet({
    visible,
    channels,
    first,
    pictures,
    emojis,
    onClose,
}: {
    readonly visible: boolean
    readonly channels: readonly PreviewedChannel[]
    /** The channel whose text is on screen, shown first. */
    readonly first: string | null
    readonly pictures: readonly PreviewPicture[]
    /** Where the servers' own emojis are drawn from, by name. */
    readonly emojis?: ReadonlyMap<string, string>
    readonly onClose: () => void
}) {
    const { say } = useApp()
    const [chosen, setChosen] = useState<string | null>(null)
    useEffect(() => {
        if (visible) setChosen(first)
    }, [visible, first])
    const channel = channels.find(({ id }) => id === chosen) ?? channels[0]
    return (
        <BottomSheet visible={visible} onClose={onClose} title={say('publication_new_preview')}>
            {channels.length > 1 && channel !== undefined ? (
                <ChannelTabs
                    tabs={channels.map(({ id, name, profileId }) => ({
                        id,
                        label: name,
                        profileId,
                    }))}
                    selected={channel.id}
                    onSelect={setChosen}
                />
            ) : null}
            {channel === undefined ? null : (
                <PostPreview
                    key={channel.id}
                    channel={channel}
                    title={channel.title}
                    messages={channel.messages}
                    pictures={pictures}
                    emojis={emojis}
                />
            )}
        </BottomSheet>
    )
}
