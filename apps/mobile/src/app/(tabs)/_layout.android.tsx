import { JsTabsLayout } from '../../components/tabs/JsTabsLayout'

/*
 * Android uses the polished JS bottom bar instead of NativeTabs.
 *
 * On the installed expo-router 6.0.24 (SDK 54), NativeTabs Android
 * icons resolve from `drawable` resource names or `androidSrc` PNG
 * images. This is a managed Expo project with no android/ directory,
 * so no drawable resources ship with the app, and PNG tab icons
 * cannot be tinted per selection state without a native build to
 * verify them. The JS bar below keeps the same Solar glyphs, the
 * live pending-approvals badge, a selection haptic, and safe-area
 * insets. iOS uses the real NativeTabs (see _layout.ios.tsx).
 */
export default function TabsLayout() {
    return <JsTabsLayout />
}
