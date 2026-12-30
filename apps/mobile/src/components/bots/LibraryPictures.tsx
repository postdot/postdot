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
    return (
        <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 4 }}>
            {ids.map(id => (
                <Image
                    key={id}
                    accessibilityLabel={label ?? say('assistant_reference_media')}
                    source={mediaPreviewSource(
                        connection.serverUrl,
                        connection.credentials,
                        projectId,
                        id
                    )}
                    cachePolicy="memory-disk"
                    contentFit="cover"
                    transition={120}
                    {...(alone
                        ? {
                              onLoad: ({ source: { width, height } }) => {
                                  if (width > 0 && height > 0) setRatio(between(width / height))
                              },
                          }
                        : {})}
                    style={{
                        ...(alone
                            ? { width: '100%', aspectRatio: ratio }
                            : { flexGrow: 1, flexBasis: '31%', aspectRatio: 1 }),
                        borderRadius: RADIUS,
                        backgroundColor: theme.recessed,
                    }}
                />
            ))}
        </View>
    )
}
