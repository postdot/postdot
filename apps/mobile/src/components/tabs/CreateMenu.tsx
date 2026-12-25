import { useRouter } from 'expo-router'
import { useState, type ReactNode } from 'react'
import type { StyleProp, ViewStyle } from 'react-native'

import { editImage } from '../../lib/image-editing'
import { useApp } from '../../lib/state'
import { IdeaCaptureSheet } from '../idea-capture-sheet'
import { Menu } from '../primitives/Menu'

/** What the middle of the tab bar makes: a post, a picture to start from, a design, or an idea. */
export function CreateMenu({
    style,
    children,
}: {
    readonly style?: StyleProp<ViewStyle>
    readonly children: ReactNode
}) {
    const { say } = useApp()
    const router = useRouter()
    const [ideaOpen, setIdeaOpen] = useState(false)
    return (
        <>
            <Menu
                label={say('common_create')}
                style={style}
                groups={[
                    [
                        {
                            id: 'post',
                            icon: 'pen',
                            label: say('nav_new_publication'),
                            onPress: () => router.push('/compose'),
                        },
                        {
                            id: 'idea',
                            icon: 'lightbulb',
                            label: say('ideas_capture_label'),
                            onPress: () => setIdeaOpen(true),
                        },
                    ],
                    [
                        {
                            id: 'camera',
                            icon: 'camera',
                            label: say('media_webcam_title'),
                            onPress: () =>
                                router.push({ pathname: '/compose', params: { start: 'camera' } }),
                        },
                        {
                            id: 'image',
                            icon: 'gallery',
                            label: say('media_source_blank_image_label'),
                            onPress: () => void editImage({ kind: 'blank' }),
                        },
                    ],
                ]}>
                {children}
            </Menu>
            <IdeaCaptureSheet visible={ideaOpen} onClose={() => setIdeaOpen(false)} />
        </>
    )
}
