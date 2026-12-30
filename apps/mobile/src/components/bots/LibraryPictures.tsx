import { Image } from 'expo-image'
import { useState } from 'react'
import { View } from 'react-native'

import { mediaPreviewSource } from '../../lib/api'
import { useApp } from '../../lib/state'
import { RADIUS } from '../../lib/theme'

/** Neither a banner nor a column: what is beyond is cut, as the networks do. */
const between = (ratio: number) => Math.min(2, Math.max(0.8, ratio))

/** Pictures of the library: one in its own shape, several as squares. */
export function LibraryPictures({
    projectId,
    ids,
    label,
}: {
    readonly projectId: string
    readonly ids: readonly string[]
    /** What the picture shows, when somebody wrote it. */
    readonly label?: string
}) {
    const { say, theme, connection } = useApp()
    const [ratio, setRatio] = useState(4 / 3)
    if (ids.length === 0 || connection === null) return null
    const alone = ids.length === 1
    // Two or three in a line. A line that wraps would give its pictures no height.
    const across = ids.length === 2 || ids.length === 4 ? 2 : 3
    const lines = Array.from({ length: Math.ceil(ids.length / across) }, (_, line) =>
        ids.slice(line * across, (line + 1) * across)
    )
    const picture = (id: string) => (
        <Image
            key={id}
            accessibilityLabel={label ?? say('assistant_reference_media')}
            source={mediaPreviewSource(connection.serverUrl, connection.credentials, projectId, id)}
            cachePolicy="memory-disk"
            contentFit="cover"
            transition={120}
            onLoad={({ source: { width, height } }) => {
                if (alone && width > 0 && height > 0) setRatio(between(width / height))
            }}
            style={{
                ...(alone ? { width: '100%', aspectRatio: ratio } : { flex: 1, aspectRatio: 1 }),
                borderRadius: RADIUS,
                backgroundColor: theme.recessed,
            }}
        />
    )
    if (alone) return picture(ids[0]!)
    return (
        <View style={{ gap: 4 }}>
            {lines.map(line => (
                <View key={line[0]} style={{ flexDirection: 'row', gap: 4 }}>
                    {line.map(picture)}
                </View>
            ))}
        </View>
    )
}
