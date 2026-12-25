import { useEvent } from 'expo'
import { useVideoPlayer, VideoView } from 'expo-video'
import { View } from 'react-native'

import { useApp } from '../../lib/state'
import { RADIUS_SM } from '../../lib/theme'
import { ErrorBanner } from '../ui'

/** A video of the library, played with the phone's own controls. It waits to be started. */
export default function LibraryVideo({
    source,
    label,
    aspectRatio,
}: {
    readonly source: { readonly uri: string; readonly headers: Record<string, string> }
    readonly label: string
    readonly aspectRatio: number
}) {
    const { t } = useApp()
    const player = useVideoPlayer(source)
    const { status } = useEvent(player, 'statusChange', { status: player.status })
    return (
        <View style={{ gap: 12 }}>
            <VideoView
                player={player}
                nativeControls
                accessibilityLabel={label}
                contentFit="contain"
                // A sheet slides and scrolls: the default surface would stay behind it.
                surfaceType="textureView"
                allowsPictureInPicture={false}
                style={{
                    width: '100%',
                    maxHeight: 420,
                    aspectRatio,
                    alignSelf: 'center',
                    borderRadius: RADIUS_SM,
                    overflow: 'hidden',
                    backgroundColor: '#000000',
                }}
            />
            {status === 'error' ? (
                <ErrorBanner
                    message={t('media_load_failed')}
                    onRetry={() => void player.replaceAsync(source)}
                />
            ) : null}
        </View>
    )
}
