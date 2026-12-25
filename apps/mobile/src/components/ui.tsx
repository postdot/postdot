import DateTimePicker, { DateTimePickerAndroid } from '@react-native-community/datetimepicker'
import * as Haptics from 'expo-haptics'
import { useEffect, useRef, useState, type ReactNode } from 'react'
import {
    ActivityIndicator,
    Platform,
    Pressable,
    ScrollView,
    Text,
    TextInput,
    View,
    type StyleProp,
    type TextStyle,
    type ViewStyle,
} from 'react-native'
import { KeyboardAvoidingView } from 'react-native-keyboard-controller'
import { SafeAreaView } from 'react-native-safe-area-context'

import {
    civilFromPickerDate,
    civilFromWebInput,
    formatCivilDate,
    formatCivilTime,
    localeTag,
    pickerDateFromCivil,
    type CivilDateTime,
} from '../lib/dates'
import { useApp } from '../lib/state'
import { contentTextStyle } from '../lib/text-direction'
import { fontFor, RADIUS_SM } from '../lib/theme'
import { SolarIcon, type IconName } from './Icon'

export function Screen({ children }: { readonly children: ReactNode }) {
    const { theme } = useApp()
    // Tab screens sit below the shell top bar, which owns the top
    // inset; padding it here too would leave a blank band.
    return (
        <SafeAreaView
            style={{ flex: 1, backgroundColor: theme.background }}
            edges={['left', 'right']}>
            {children}
        </SafeAreaView>
    )
}

export function ScrollScreen({ children }: { readonly children: ReactNode }) {
    return (
        <Screen>
            <KeyboardAvoidingView style={{ flex: 1 }} behavior="padding">
                <ScrollView
                    contentContainerStyle={{ padding: 16, paddingBottom: 32, gap: 16 }}
                    keyboardShouldPersistTaps="handled">
                    {children}
                </ScrollView>
            </KeyboardAvoidingView>
        </Screen>
    )
}

export function TitleRow({
    title,
    subtitle,
    action,
}: {
    readonly title: string
    readonly subtitle?: string
    readonly action?: ReactNode
}) {
    const { locale, theme } = useApp()
    return (
        <View style={{ flexDirection: 'row', alignItems: 'flex-start', gap: 12 }}>
            <View style={{ flex: 1, minWidth: 0 }}>
                <Text
                    accessibilityRole="header"
                    style={{
                        fontFamily: fontFor(600, locale),
                        color: theme.ink,
                        fontSize: 22,
                    }}>
                    {title}
                </Text>
                {subtitle !== undefined ? (
                    <Text
                        style={{
                            color: theme.muted,
                            fontFamily: fontFor(400, locale),
                            fontSize: 13,
                            marginTop: 2,
                        }}>
                        {subtitle}
                    </Text>
                ) : null}
            </View>
            {action}
        </View>
    )
}

type ButtonVariant = 'primary' | 'secondary' | 'quiet' | 'destructive'

export function AppButton({
    label,
    onPress,
    variant = 'primary',
    disabled = false,
    icon,
    accessibilityLabel,
    expanded,
}: {
    readonly label: string
    readonly onPress: () => void
    readonly variant?: ButtonVariant
    readonly disabled?: boolean
    readonly icon?: IconName
    readonly accessibilityLabel?: string
    readonly expanded?: boolean
}) {
    const { locale, theme } = useApp()
    const background =
        variant === 'primary'
            ? theme.action
            : variant === 'secondary'
              ? theme.surface
              : 'transparent'
    const foreground =
        variant === 'primary'
            ? theme.actionInk
            : variant === 'destructive'
              ? theme.danger
              : theme.ink
    return (
        <Pressable
            accessibilityRole="button"
            accessibilityLabel={accessibilityLabel ?? label}
            accessibilityState={{
                disabled,
                ...(expanded === undefined ? {} : { expanded }),
            }}
            disabled={disabled}
            onPress={onPress}
            style={({ pressed }: { pressed: boolean }) => ({
                flexDirection: 'row',
                alignItems: 'center',
                justifyContent: 'center',
                gap: 8,
                minHeight: 44,
                paddingHorizontal: 16,
                borderRadius: RADIUS_SM,
                backgroundColor: background,
                borderWidth: variant === 'secondary' ? 1 : 0,
                borderColor: theme.border,
                opacity: disabled ? 0.45 : pressed ? 0.82 : 1,
            })}>
            {icon !== undefined ? <SolarIcon name={icon} color={foreground} size={18} /> : null}
            <Text style={{ color: foreground, fontFamily: fontFor(500, locale), fontSize: 15 }}>
                {label}
            </Text>
        </Pressable>
    )
}

export function IconButton({
    icon,
    label,
    onPress,
    disabled = false,
}: {
    readonly icon: IconName
    readonly label: string
    readonly onPress: () => void
    readonly disabled?: boolean
}) {
    const { theme } = useApp()
    return (
        <Pressable
            accessibilityRole="button"
            accessibilityLabel={label}
            accessibilityState={{ disabled }}
            disabled={disabled}
            onPress={onPress}
            hitSlop={4}
            style={({ pressed }: { pressed: boolean }) => ({
                width: 48,
                height: 48,
                alignItems: 'center',
                justifyContent: 'center',
                borderRadius: RADIUS_SM,
                backgroundColor: theme.surface,
                borderWidth: 1,
                borderColor: theme.border,
                opacity: disabled ? 0.45 : pressed ? 0.8 : 1,
            })}>
            <SolarIcon name={icon} color={theme.ink} size={20} />
        </Pressable>
    )
}

export function TextField({
    label,
    value,
    onChangeText,
    hint,
    error,
    placeholder,
    secureTextEntry = false,
    multiline = false,
    keyboardType,
    autoCapitalize = 'none',
    editable = true,
    testID,
}: {
    readonly label: string
    readonly value: string
    readonly onChangeText: (value: string) => void
    readonly hint?: string
    readonly error?: string
    readonly placeholder?: string
    readonly secureTextEntry?: boolean
    readonly multiline?: boolean
    readonly keyboardType?: 'default' | 'email-address' | 'url'
    readonly autoCapitalize?: 'none' | 'sentences'
    readonly editable?: boolean
    readonly testID?: string
}) {
    const { locale, theme } = useApp()
    return (
        <View style={{ gap: 6 }}>
            <Text style={{ color: theme.ink, fontFamily: fontFor(500, locale), fontSize: 14 }}>
                {label}
            </Text>
            <TextInput
                testID={testID}
                accessibilityLabel={label}
                value={value}
                onChangeText={onChangeText}
                placeholder={placeholder}
                placeholderTextColor={theme.muted}
                secureTextEntry={secureTextEntry}
                multiline={multiline}
                numberOfLines={multiline ? 5 : 1}
                keyboardType={keyboardType}
                autoCapitalize={autoCapitalize}
                autoCorrect={false}
                editable={editable}
                style={{
                    backgroundColor: theme.surface,
                    color: theme.ink,
                    borderWidth: 1,
                    borderColor: error !== undefined ? theme.danger : theme.border,
                    borderRadius: RADIUS_SM,
                    paddingHorizontal: 12,
                    paddingVertical: multiline ? 10 : 12,
                    minHeight: multiline ? 110 : 44,
                    fontFamily: fontFor(400, locale),
                    fontSize: 15,
                    textAlignVertical: multiline ? 'top' : 'center',
                    ...contentTextStyle(value.length > 0 ? value : placeholder),
                }}
            />
            {error !== undefined ? (
                <Text
                    accessibilityLiveRegion="polite"
                    style={{ color: theme.danger, fontFamily: fontFor(400, locale), fontSize: 13 }}>
                    {error}
                </Text>
            ) : hint !== undefined ? (
                <Text
                    style={{ color: theme.muted, fontFamily: fontFor(400, locale), fontSize: 13 }}>
                    {hint}
                </Text>
            ) : null}
        </View>
    )
}

export function Segmented<T extends string>({
    options,
    value,
    onChange,
    label,
}: {
    readonly options: readonly { readonly value: T; readonly label: string }[]
    readonly value: T
    readonly onChange: (value: T) => void
    readonly label: string
}) {
    const { locale, theme } = useApp()
    return (
        <View
            accessibilityLabel={label}
            style={{
                flexDirection: 'row',
                backgroundColor: theme.recessed,
                borderRadius: RADIUS_SM,
                padding: 3,
                gap: 3,
            }}>
            {options.map(option => {
                const selected = option.value === value
                return (
                    <Pressable
                        key={option.value}
                        accessibilityRole="button"
                        accessibilityLabel={option.label}
                        accessibilityState={{ selected }}
                        onPress={() => {
                            void Haptics.selectionAsync().catch(() => undefined)
                            onChange(option.value)
                        }}
                        hitSlop={{ top: 4, bottom: 4 }}
                        style={{
                            flex: 1,
                            minHeight: 40,
                            paddingHorizontal: 10,
                            alignItems: 'center',
                            justifyContent: 'center',
                            borderRadius: RADIUS_SM,
                            backgroundColor: selected ? theme.surface : 'transparent',
                        }}>
                        <Text
                            style={{
                                color: selected ? theme.ink : theme.muted,
                                fontFamily: fontFor(selected ? 600 : 500, locale),
                                fontSize: 14,
                            }}>
                            {option.label}
                        </Text>
                    </Pressable>
                )
            })}
        </View>
    )
}

export function StateChip({ label, color }: { readonly label: string; readonly color: string }) {
    const { locale, theme } = useApp()
    return (
        <View
            style={{
                flexDirection: 'row',
                alignItems: 'center',
                gap: 6,
                alignSelf: 'flex-start',
                backgroundColor: theme.recessed,
                borderRadius: RADIUS_SM,
                paddingHorizontal: 8,
                paddingVertical: 3,
            }}>
            <View style={{ width: 8, height: 8, borderRadius: 4, backgroundColor: color }} />
            <Text style={{ color: theme.ink, fontFamily: fontFor(500, locale), fontSize: 12 }}>
                {label}
            </Text>
        </View>
    )
}

export function EmptyState({
    icon,
    title,
    description,
}: {
    readonly icon: IconName
    readonly title: string
    readonly description?: string
}) {
    const { locale, theme } = useApp()
    return (
        <View style={{ alignItems: 'center', paddingVertical: 40, paddingHorizontal: 24, gap: 10 }}>
            <SolarIcon name={icon} color={theme.muted} size={32} />
            <Text
                style={{
                    color: theme.ink,
                    fontFamily: fontFor(600, locale),
                    fontSize: 17,
                    textAlign: 'center',
                }}>
                {title}
            </Text>
            {description !== undefined ? (
                <Text
                    style={{
                        color: theme.muted,
                        fontFamily: fontFor(400, locale),
                        fontSize: 14,
                        textAlign: 'center',
                    }}>
                    {description}
                </Text>
            ) : null}
        </View>
    )
}

export function LoadingRow({ label }: { readonly label: string }) {
    const { locale, theme } = useApp()
    return (
        <View style={{ flexDirection: 'row', alignItems: 'center', gap: 10, paddingVertical: 8 }}>
            <ActivityIndicator color={theme.action} />
            <Text
                accessibilityLiveRegion="polite"
                style={{ color: theme.muted, fontFamily: fontFor(400, locale), fontSize: 14 }}>
                {label}
            </Text>
        </View>
    )
}

export function ErrorBanner({
    message,
    onRetry,
    mark,
}: {
    /** Stands in for the warning sign. */
    readonly mark?: ReactNode
    readonly message: string
    readonly onRetry?: () => void
}) {
    const { locale, theme, t } = useApp()
    return (
        <View
            accessibilityLiveRegion="polite"
            style={{
                backgroundColor: theme.surface,
                borderWidth: 1,
                borderColor: theme.danger,
                borderRadius: RADIUS_SM,
                padding: 12,
                gap: 10,
            }}>
            <View
                style={{
                    flexDirection: 'row',
                    gap: mark === undefined ? 8 : 12,
                    alignItems: mark === undefined ? 'flex-start' : 'center',
                }}>
                {mark ?? <SolarIcon name="alert" color={theme.danger} size={18} />}
                <Text
                    style={{
                        flex: 1,
                        color: theme.ink,
                        fontFamily: fontFor(400, locale),
                        fontSize: 14,
                    }}>
                    {message}
                </Text>
            </View>
            {onRetry !== undefined ? (
                <AppButton
                    label={t('retry')}
                    variant="secondary"
                    onPress={onRetry}
                    icon="restart"
                />
            ) : null}
        </View>
    )
}

/**
 * What a confirmation acts on, stated before what happens to it: the channel
 * and, when it has one, the time the action concerns. A destructive action
 * names its object in the person's words (ADR-103, SPEC-010 COH-02), so
 * "Cancel publication" never asks about an unnamed publication.
 */
export function ConfirmSubject({
    title,
    detail,
}: {
    readonly title: string
    readonly detail?: string
}) {
    const { locale, theme } = useApp()
    return (
        <View style={{ gap: 2 }}>
            <Text
                accessibilityRole="header"
                numberOfLines={2}
                style={{
                    color: theme.ink,
                    fontFamily: fontFor(600, locale),
                    fontSize: 15,
                    ...contentTextStyle(title),
                }}>
                {title}
            </Text>
            {detail !== undefined ? (
                <Text
                    numberOfLines={2}
                    style={{
                        color: theme.muted,
                        fontFamily: fontFor(400, locale),
                        fontSize: 13,
                    }}>
                    {detail}
                </Text>
            ) : null}
        </View>
    )
}

export function Card({
    children,
    style,
}: {
    readonly children: ReactNode
    readonly style?: StyleProp<ViewStyle>
}) {
    const { theme } = useApp()
    return (
        <View
            style={[
                {
                    backgroundColor: theme.surface,
                    borderWidth: 1,
                    borderColor: theme.border,
                    borderRadius: RADIUS_SM,
                    padding: 14,
                    gap: 8,
                },
                style,
            ]}>
            {children}
        </View>
    )
}

/** Cadence conflict prompt shared by Compose and Approvals, matching the web confirm step. */
export function CadenceConfirm({
    warnings,
    busy,
    onConfirm,
    onCancel,
}: {
    readonly warnings: readonly {
        readonly rule: 'daily_max' | 'weekly_max'
        readonly maximum: number
        readonly count: number
    }[]
    readonly busy: boolean
    readonly onConfirm: () => void
    readonly onCancel: () => void
}) {
    const { locale, t, theme } = useApp()
    return (
        <Card>
            <Text
                accessibilityRole="header"
                style={{ color: theme.ink, fontFamily: fontFor(600, locale), fontSize: 15 }}>
                {t('cadence_title')}
            </Text>
            {warnings.map((warning, index) => (
                <MutedText key={`${warning.rule}-${warning.maximum}-${index}`}>
                    {`${warning.rule === 'daily_max' ? t('cadence_daily_max') : t('cadence_weekly_max')} (${warning.count}/${warning.maximum})`}
                </MutedText>
            ))}
            <AppButton label={t('cadence_confirm')} disabled={busy} onPress={onConfirm} />
            <AppButton
                label={t('common_cancel')}
                variant="quiet"
                disabled={busy}
                onPress={onCancel}
            />
        </Card>
    )
}

export function MutedText({
    children,
    style,
    numberOfLines,
}: {
    readonly children: ReactNode
    readonly style?: StyleProp<TextStyle>
    readonly numberOfLines?: number
}) {
    const { locale, theme } = useApp()
    return (
        <Text
            numberOfLines={numberOfLines}
            style={[{ color: theme.muted, fontFamily: fontFor(400, locale), fontSize: 13 }, style]}>
            {children}
        </Text>
    )
}

export function PickerRow({
    label,
    value,
    onPress,
    disabled = false,
}: {
    readonly label: string
    readonly value: string
    readonly onPress: () => void
    readonly disabled?: boolean
}) {
    const { locale, theme, rtl } = useApp()
    return (
        <Pressable
            accessibilityRole="button"
            accessibilityLabel={`${label}: ${value}`}
            accessibilityState={{ disabled }}
            disabled={disabled}
            onPress={onPress}
            style={({ pressed }: { pressed: boolean }) => ({
                flexDirection: 'row',
                alignItems: 'center',
                justifyContent: 'space-between',
                gap: 8,
                minHeight: 44,
                paddingHorizontal: 12,
                borderRadius: RADIUS_SM,
                borderWidth: 1,
                borderColor: theme.border,
                backgroundColor: theme.surface,
                opacity: disabled ? 0.45 : pressed ? 0.82 : 1,
            })}>
            <Text
                style={{
                    color: theme.ink,
                    fontFamily: fontFor(500, locale),
                    fontSize: 14,
                }}>
                {label}
            </Text>
            <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6 }}>
                <Text style={{ color: theme.ink, fontFamily: fontFor(400, locale), fontSize: 15 }}>
                    {value}
                </Text>
                <SolarIcon
                    name={rtl ? 'chevronLeft' : 'chevronRight'}
                    color={theme.muted}
                    size={18}
                />
            </View>
        </Pressable>
    )
}

function padPart(part: number): string {
    return String(part).padStart(2, '0')
}

/**
 * Labelled date and time controls for one wall-clock value in the project
 * zone, as in the publication sheet: native pickers on device, separate
 * date and time fields on web. The time value carries the project zone
 * label when its offset differs from the viewer zone.
 */
export function DateTimePickerFields({
    civil,
    onChange,
    disabled = false,
}: {
    readonly civil: CivilDateTime
    readonly onChange: (civil: CivilDateTime) => void
    readonly disabled?: boolean
}) {
    const { t, locale, projectTimeZone } = useApp()
    const [pickerMode, setPickerMode] = useState<'date' | 'time' | null>(null)
    const [webDate, setWebDate] = useState(
        () => `${civil.year}-${padPart(civil.month)}-${padPart(civil.day)}`
    )
    const [webTime, setWebTime] = useState(() => `${padPart(civil.hour)}:${padPart(civil.minute)}`)
    const lastEmitted = useRef(civil)

    useEffect(() => {
        if (civil === lastEmitted.current) return
        lastEmitted.current = civil
        setWebDate(`${civil.year}-${padPart(civil.month)}-${padPart(civil.day)}`)
        setWebTime(`${padPart(civil.hour)}:${padPart(civil.minute)}`)
    }, [civil])

    function emit(next: CivilDateTime) {
        lastEmitted.current = next
        onChange(next)
    }

    function handlePickerChange(
        mode: 'date' | 'time',
        event: { readonly type: string },
        selected?: Date
    ) {
        if (event.type === 'dismissed' || selected === undefined) return
        const picked = civilFromPickerDate(selected)
        if (mode === 'date') {
            emit({ ...civil, year: picked.year, month: picked.month, day: picked.day })
        } else {
            emit({ ...civil, hour: picked.hour, minute: picked.minute })
        }
    }

    function openPicker(mode: 'date' | 'time') {
        // Android opens its dialog imperatively: the inline component
        // drives the same dialog from mount effects, which the sheet
        // modal around these rows can swallow before it ever shows.
        if (Platform.OS === 'android') {
            DateTimePickerAndroid.open({
                value: pickerDateFromCivil(civil),
                mode,
                timeZoneName: 'UTC',
                onChange: (event, selected) => handlePickerChange(mode, event, selected),
            })
            return
        }
        setPickerMode(current => (current === mode ? null : mode))
    }

    function onWebChange(dateValue: string, timeValue: string) {
        setWebDate(dateValue)
        setWebTime(timeValue)
        emit(civilFromWebInput(dateValue, timeValue, civil))
    }

    if (Platform.OS === 'web') {
        return (
            <View style={{ gap: 8 }}>
                <TextField
                    label={t('pub_date_label')}
                    value={webDate}
                    onChangeText={value => onWebChange(value, webTime)}
                    editable={!disabled}
                    placeholder="YYYY-MM-DD"
                />
                <TextField
                    label={t('pub_time_label')}
                    value={webTime}
                    onChangeText={value => onWebChange(webDate, value)}
                    editable={!disabled}
                    placeholder="HH:mm"
                />
            </View>
        )
    }

    return (
        <View style={{ gap: 8 }}>
            <PickerRow
                label={t('pub_date_label')}
                value={formatCivilDate(locale, civil, projectTimeZone)}
                disabled={disabled}
                onPress={() => openPicker('date')}
            />
            <PickerRow
                label={t('pub_time_label')}
                value={formatCivilTime(locale, civil, projectTimeZone)}
                disabled={disabled}
                onPress={() => openPicker('time')}
            />
            {Platform.OS === 'ios' && pickerMode !== null ? (
                <View style={{ gap: 8 }}>
                    <DateTimePicker
                        value={pickerDateFromCivil(civil)}
                        mode={pickerMode}
                        locale={localeTag(locale)}
                        timeZoneName="UTC"
                        onChange={(event, selected) =>
                            handlePickerChange(pickerMode, event, selected)
                        }
                    />
                    <AppButton
                        label={t('picker_done')}
                        variant="secondary"
                        onPress={() => setPickerMode(null)}
                    />
                </View>
            ) : null}
        </View>
    )
}

/**
 * The channel mark before a channel name: the platform initial in a small
 * box, or a bare pen glyph when the channel follows no platform.
 * Decorative; the row label carries the platform name.
 */
export function ChannelMark({ initial }: { readonly initial: string | null }) {
    const { locale, theme } = useApp()
    if (initial === null) {
        // Manual channel fallback: a bare glyph, no bordered square
        // (DESIGN.md keeps Solar icons unwrapped).
        return (
            <View
                accessibilityElementsHidden
                importantForAccessibility="no-hide-descendants"
                style={{
                    width: 22,
                    height: 22,
                    alignItems: 'center',
                    justifyContent: 'center',
                }}>
                <SolarIcon name="pen" color={theme.muted} size={14} />
            </View>
        )
    }
    return (
        <View
            accessibilityElementsHidden
            importantForAccessibility="no-hide-descendants"
            style={{
                width: 22,
                height: 22,
                borderRadius: RADIUS_SM,
                borderWidth: 1,
                borderColor: theme.border,
                backgroundColor: theme.recessed,
                alignItems: 'center',
                justifyContent: 'center',
            }}>
            <Text
                style={{
                    color: theme.ink,
                    fontFamily: fontFor(600, locale),
                    fontSize: 11,
                }}>
                {initial}
            </Text>
        </View>
    )
}
