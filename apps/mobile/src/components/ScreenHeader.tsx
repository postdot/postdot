import { Pressable, Text, View } from 'react-native'

import { useApp } from '../lib/state'
import { fontFor, RADIUS_SM } from '../lib/theme'
import { SolarIcon } from './Icon'

/** The title of a page opened from another one, with the way back. */
export function ScreenHeader({
    title,
    onBack,
}: {
    readonly title: string
    readonly onBack: () => void
}) {
    const { t, theme, locale, rtl } = useApp()
    return (
        <View
            style={{
                flexDirection: 'row',
                alignItems: 'center',
                gap: 8,
                paddingHorizontal: 12,
                paddingVertical: 6,
            }}>
            <Pressable
                accessibilityRole="button"
                accessibilityLabel={t('common_close')}
                onPress={onBack}
                hitSlop={6}
                style={({ pressed }) => ({
                    width: 48,
                    height: 48,
                    alignItems: 'center',
                    justifyContent: 'center',
                    borderRadius: RADIUS_SM,
                    opacity: pressed ? 0.6 : 1,
                })}>
                <SolarIcon
                    name={rtl ? 'chevronRight' : 'chevronLeft'}
                    color={theme.ink}
                    size={24}
                />
            </Pressable>
            <Text
                accessibilityRole="header"
                numberOfLines={1}
                style={{
                    flex: 1,
                    color: theme.ink,
                    fontFamily: fontFor(600, locale),
                    fontSize: 20,
                }}>
                {title}
            </Text>
        </View>
    )
}
