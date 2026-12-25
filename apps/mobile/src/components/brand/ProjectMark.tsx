import { Image } from 'expo-image'
import { useState } from 'react'
import { StyleSheet, Text, View } from 'react-native'
import Svg, { Defs, LinearGradient, Rect, Stop } from 'react-native-svg'

import { channelImageSource, channelImageUrl, type MobileCredentials } from '../../lib/api'
import { fontFor, RADIUS_SM } from '../../lib/theme'
import { channelMonogram } from './channel-monogram'
import { hueColors, identityColors } from './identity-color'

/** A project, a workspace or a client as Studio shows it: its picture, or its initials on a colour of its own. */
export function ProjectMark({
    project,
    hue = null,
    server,
    size = 32,
}: {
    readonly project: { readonly id: string; readonly name: string }
    /** A colour chosen for it, in place of its own. */
    readonly hue?: number | null
    /** Where its picture is read. Absent while signing in to nowhere yet. */
    readonly server: { readonly serverUrl: string; readonly credentials: MobileCredentials } | null
    readonly size?: number
}) {
    const [missing, setMissing] = useState<string | null>(null)
    const imageUrl = channelImageUrl(project)
    const box = {
        width: size,
        height: size,
        borderRadius: RADIUS_SM,
        overflow: 'hidden',
        alignItems: 'center',
        justifyContent: 'center',
    } as const
    if (imageUrl && server !== null && missing !== imageUrl) {
        return (
            <View style={{ ...box, backgroundColor: '#ffffff' }}>
                <Image
                    source={channelImageSource(imageUrl, server.serverUrl, server.credentials)}
                    cachePolicy="memory-disk"
                    contentFit="contain"
                    style={{ width: size, height: size }}
                    onError={() => setMissing(imageUrl)}
                />
            </View>
        )
    }
    const [from, to] = hue === null ? identityColors(project.id) : hueColors(hue)
    return (
        <View style={box}>
            <Svg style={StyleSheet.absoluteFill}>
                <Defs>
                    <LinearGradient id="mark" x1="0" y1="0" x2="1" y2="1">
                        <Stop offset="0" stopColor={from} />
                        <Stop offset="1" stopColor={to} />
                    </LinearGradient>
                </Defs>
                <Rect width="100%" height="100%" fill="url(#mark)" />
            </Svg>
            <Text
                style={{ color: '#ffffff', fontFamily: fontFor(600, 'en'), fontSize: size * 0.4 }}>
                {channelMonogram(project.name)}
            </Text>
        </View>
    )
}
