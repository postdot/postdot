import { useNavigation, useRouter } from 'expo-router'
import { usePreventRemove, useRoute } from 'expo-router/react-navigation'
import { useEffect, useId, useLayoutEffect, useRef, useState, type ReactNode } from 'react'
import { ScrollView, View } from 'react-native'
import { KeyboardAvoidingView } from 'react-native-keyboard-controller'
import { SafeAreaView, useSafeAreaInsets } from 'react-native-safe-area-context'

import { useApp } from '../../lib/state'
import { ScreenHeader } from '../ScreenHeader'
import { leavePage } from './leave-page'
import { subPages, useSubPage, type SubPageContent } from './sub-page-store'

/**
 * What is read or filled in at length, on a page of its own over the one that opens it, with the
 * same shape as a bottom sheet: a sheet stays for a quick choice. The page underneath keeps its
 * place and its state, and the ways back of the phone work.
 */
export function SubPage({
    visible = true,
    title,
    onClose,
    canDismiss,
    onBack = null,
    action,
    footer,
    children,
}: Pick<SubPageContent, 'action' | 'footer'> & {
    readonly visible?: boolean
    readonly title: string
    readonly onClose: () => void
    /** False while something is being sent: the page stays. */
    readonly canDismiss?: () => boolean
    /** Where back leads first, inside the page. */
    readonly onBack?: (() => void) | null
    readonly children: ReactNode
}) {
    const id = useId()
    const router = useRouter()
    useLayoutEffect(() => {
        if (visible)
            subPages.show(id, {
                title,
                onClose,
                held: canDismiss?.() === false,
                onBack,
                action,
                footer,
                children,
            })
        else subPages.hide(id)
    })
    useEffect(() => {
        if (!visible) return
        router.push({ pathname: '/sub-page', params: { id } })
        return () => subPages.hide(id)
    }, [visible, id, router])
    return null
}

/** The route that shows them. */
export function SubPageScreen({ id }: { readonly id: string }) {
    const { theme } = useApp()
    const { bottom } = useSafeAreaInsets()
    const navigation = useNavigation()
    const { key } = useRoute()
    const page = useSubPage(id)
    // What was there stays to be seen while the page slides away.
    const [last, setLast] = useState(page)
    if (page !== undefined && page !== last) setLast(page)
    const shown = page ?? last
    const gone = page === undefined
    const close = useRef<(() => void) | null>(null)
    useEffect(() => {
        close.current = page?.onClose ?? null
    }, [page])
    useEffect(() => {
        const stack = navigation.getState()?.key
        if (gone && stack !== undefined) navigation.dispatch(leavePage(key, stack))
    }, [gone, navigation, key])
    // Left by the person: the one that opened it is told.
    useEffect(() => () => close.current?.(), [])
    // Something else takes the page away, such as signing out: the hold is lifted, then it goes.
    const [taken, setTaken] = useState<(() => void) | null>(null)
    useEffect(() => taken?.(), [taken])
    usePreventRemove(
        taken === null && page !== undefined && (page.held || page.onBack !== null),
        ({ data: { action } }) => {
            if (!['GO_BACK', 'POP'].includes(action.type))
                setTaken(() => () => navigation.dispatch(action))
            else if (page?.held !== true) page?.onBack?.()
        }
    )
    if (shown === undefined) return null
    return (
        <SafeAreaView
            style={{ flex: 1, backgroundColor: theme.background }}
            edges={shown.footer ? ['top', 'left', 'right'] : ['top', 'bottom', 'left', 'right']}>
            <ScreenHeader
                title={shown.title}
                onBack={() => navigation.goBack()}
                {...(shown.action === undefined ? {} : { action: shown.action })}
            />
            <KeyboardAvoidingView style={{ flex: 1 }} behavior="padding">
                <ScrollView
                    keyboardShouldPersistTaps="handled"
                    contentContainerStyle={{
                        paddingHorizontal: 20,
                        paddingTop: 8,
                        paddingBottom: 32,
                        gap: 16,
                    }}>
                    {shown.children}
                </ScrollView>
                {shown.footer ? (
                    <View style={{ paddingBottom: bottom, backgroundColor: theme.surface }}>
                        {shown.footer}
                    </View>
                ) : null}
            </KeyboardAvoidingView>
        </SafeAreaView>
    )
}
