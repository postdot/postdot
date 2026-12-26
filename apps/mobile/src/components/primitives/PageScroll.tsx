import { useLocalSearchParams } from 'expo-router'
import {
    createContext,
    use,
    useRef,
    type ComponentRef,
    type ReactNode,
    type RefObject,
} from 'react'
import { ScrollView, View, type ScrollViewProps } from 'react-native'

import { useApp } from '../../lib/state'
import type { StudioMessageKey } from '../../lib/studio-messages'

const Wanted = createContext<{
    readonly title: string
    readonly reach: (section: RefObject<ComponentRef<typeof View> | null>) => void
} | null>(null)

/** What stays visible above the section the page opens at. */
const ABOVE = 16

/**
 * The scroll of a page of settings. Opened from the search with `?section=`, the name of a group of
 * the page, it goes to it, until somebody scrolls.
 */
export function PageScroll(props: ScrollViewProps) {
    const { section } = useLocalSearchParams<{ section?: string }>()
    const { say } = useApp()
    const scroll = useRef<ComponentRef<typeof ScrollView>>(null)
    const frame = useRef<ComponentRef<typeof View>>(null)
    const offset = useRef(0)
    const taken = useRef(false)
    function reach(target: RefObject<ComponentRef<typeof View> | null>) {
        if (taken.current) return
        frame.current?.measureInWindow((_x, top) => {
            target.current?.measureInWindow((_left, y) => {
                scroll.current?.scrollTo({
                    y: Math.max(0, offset.current + y - top - ABOVE),
                    animated: false,
                })
            })
        })
    }
    return (
        <Wanted
            value={
                section === undefined ? null : { title: say(section as StudioMessageKey), reach }
            }>
            <View ref={frame} collapsable={false} style={{ flex: 1 }}>
                <ScrollView
                    {...props}
                    ref={scroll}
                    scrollEventThrottle={16}
                    onScroll={event => {
                        offset.current = event.nativeEvent.contentOffset.y
                    }}
                    onScrollBeginDrag={() => {
                        taken.current = true
                    }}
                />
            </View>
        </Wanted>
    )
}

/** Around a group the search can open. */
export function PageSection({
    title,
    children,
}: {
    readonly title?: string | undefined
    readonly children: ReactNode
}) {
    const wanted = use(Wanted)
    const place = useRef<ComponentRef<typeof View>>(null)
    const here = wanted !== null && title === wanted.title
    return (
        <View
            ref={place}
            collapsable={!here}
            style={{ gap: 8 }}
            {...(here ? { onLayout: () => wanted.reach(place) } : {})}>
            {children}
        </View>
    )
}
