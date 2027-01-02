import { permissionLevels, type PermissionLevel } from '@postdot/core/assistant-permissions'
import { botFaces, botNameMax, botPurposeMax } from '@postdot/core/bots'
import * as Haptics from 'expo-haptics'
import { useState, type ReactNode } from 'react'
import { ActivityIndicator, Pressable, Text, TextInput, View } from 'react-native'

import { levelWords } from '../../lib/assistant-permissions'
import { formatLocaleNumber } from '../../lib/dates'
import { mediaPermissionDeniedKey } from '../../lib/media-attachments'
import { chooseFromPhone } from '../../lib/phone-media'
import { useApp } from '../../lib/state'
import { studioKey } from '../../lib/studio-messages'
import { contentTextStyle } from '../../lib/text-direction'
import { fontFor, RADIUS } from '../../lib/theme'
import { SolarIcon } from '../Icon'
import { showToast } from '../Toast'
import { BotPicture, DrawnFace } from './BotFace'

const tick = () => void Haptics.selectionAsync().catch(() => undefined)

export function Heading({ children }: { readonly children: string }) {
    const { theme, locale } = useApp()
    return (
        <Text
            accessibilityRole="header"
            style={{
                paddingHorizontal: 4,
                color: theme.muted,
                fontFamily: fontFor(500, locale),
                fontSize: 13,
                lineHeight: 18,
            }}>
            {children}
        </Text>
    )
}

export function Quiet({ children }: { readonly children: ReactNode }) {
    const { theme, locale } = useApp()
    return (
        <Text
            accessibilityLiveRegion="polite"
            style={{
                paddingHorizontal: 4,
                color: theme.muted,
                fontFamily: fontFor(400, locale),
                fontSize: 13,
                lineHeight: 18,
            }}>
            {children}
        </Text>
    )
}

/** A picture of the phone, small enough for the server; undefined when none was taken. */
export async function pickOwnPicture(t: ReturnType<typeof useApp>['t']) {
    const answer = await chooseFromPhone(true)
    if (answer.kind === 'refused') showToast(t(mediaPermissionDeniedKey(answer.canAskAgain)))
    if (answer.kind === 'failed') showToast(t('pub_action_failed'))
    if (answer.kind !== 'chosen') return undefined
    // Drawing needs Skia, which nothing else on these pages does.
    const { avatarFrom } = await import('../../lib/identity-picture')
    return avatarFrom(answer.assets[0]!.uri)
}

/** The faces, and the picture of one's own. */
export function FacePicker({
    face,
    picture = null,
    disabled = false,
    onFace,
    onPicture,
}: {
    readonly face: string
    /** The picture in use, which then is what is chosen. */
    readonly picture?: {
        readonly uri: string
        readonly headers?: Record<string, string>
    } | null
    readonly disabled?: boolean
    readonly onFace: (face: string) => void
    /** Absent where a picture cannot be sent yet. */
    readonly onPicture?: (base64: string) => void
}) {
    const { say, t, theme, locale } = useApp()
    const [taking, setTaking] = useState(false)
    const cell = (selected: boolean, pressed: boolean) =>
        ({
            width: 48,
            height: 48,
            alignItems: 'center',
            justifyContent: 'center',
            borderRadius: RADIUS,
            borderCurve: 'continuous',
            backgroundColor: selected ? theme.selected : 'transparent',
            opacity: pressed || disabled ? 0.6 : 1,
        }) as const
    async function take() {
        setTaking(true)
        try {
            const base64 = await pickOwnPicture(t)
            if (base64 !== undefined) onPicture?.(base64)
        } catch {
            showToast(say('dot_picture_failed_message'))
        } finally {
            setTaking(false)
        }
    }
    return (
        <View
            accessibilityRole="radiogroup"
            accessibilityLabel={say('dot_face_label')}
            style={{ flexDirection: 'row', flexWrap: 'wrap', justifyContent: 'center', gap: 2 }}>
            {botFaces.map((name, index) => {
                const selected = picture === null && name === face
                return (
                    <Pressable
                        key={name}
                        accessibilityRole="radio"
                        accessibilityLabel={say('dot_face_choice_label', {
                            number: formatLocaleNumber(locale, index + 1),
                        })}
                        accessibilityState={{ selected, disabled }}
                        disabled={disabled}
                        onPress={() => {
                            tick()
                            onFace(name)
                        }}
                        style={({ pressed }) => cell(selected, pressed)}>
                        <DrawnFace face={name} size={34} />
                    </Pressable>
                )
            })}
            {onPicture === undefined ? null : (
                <Pressable
                    accessibilityRole="radio"
                    accessibilityLabel={say('dot_face_own_label')}
                    accessibilityState={{ selected: picture !== null, disabled, busy: taking }}
                    disabled={disabled || taking}
                    onPress={() => void take()}
                    style={({ pressed }) => cell(picture !== null, pressed)}>
                    {taking ? (
                        <ActivityIndicator size="small" color={theme.muted} />
                    ) : picture === null ? (
                        <SolarIcon name="gallery" color={theme.ink} size={24} />
                    ) : (
                        <BotPicture source={picture} size={34} />
                    )}
                </Pressable>
            )}
        </View>
    )
}

/** Its name, and in one sentence what it takes care of. */
export function IdentityFields({
    name,
    purpose,
    onName,
    onPurpose,
}: {
    readonly name: string
    readonly purpose: string
    readonly onName: (name: string) => void
    readonly onPurpose: (purpose: string) => void
}) {
    const { say, theme, locale } = useApp()
    return (
        <>
            <TextInput
                accessibilityLabel={say('dot_name_label')}
                value={name}
                maxLength={botNameMax}
                autoCorrect={false}
                returnKeyType="done"
                selectTextOnFocus
                onChangeText={onName}
                style={{
                    minHeight: 48,
                    paddingHorizontal: 12,
                    borderRadius: RADIUS,
                    borderCurve: 'continuous',
                    backgroundColor: theme.surface,
                    color: theme.ink,
                    fontFamily: fontFor(600, locale),
                    fontSize: 18,
                    textAlign: 'center',
                }}
            />
            <View style={{ gap: 8 }}>
                <Heading>{say('dot_purpose_label')}</Heading>
                <TextInput
                    accessibilityLabel={say('dot_purpose_label')}
                    value={purpose}
                    maxLength={botPurposeMax}
                    placeholder={say('dot_purpose_hint')}
                    placeholderTextColor={theme.muted}
                    multiline
                    submitBehavior="blurAndSubmit"
                    returnKeyType="done"
                    onChangeText={text => onPurpose(text.replace(/\s*\n\s*/gu, ' '))}
                    style={{
                        minHeight: 48,
                        paddingHorizontal: 12,
                        paddingVertical: 12,
                        borderRadius: RADIUS,
                        borderCurve: 'continuous',
                        backgroundColor: theme.surface,
                        color: theme.ink,
                        fontFamily: fontFor(400, locale),
                        // No height of line: with large words, the hint would lose its last one.
                        fontSize: 15,
                        textAlignVertical: 'top',
                        ...contentTextStyle(purpose || say('dot_purpose_hint')),
                    }}
                />
            </View>
        </>
    )
}

/** The projects shown before the person asks for all of them. */
const PROJECTS_SHOWN = 6

/** All the projects, or some of them. The chosen ones are filled. */
export function ProjectPicker({
    value,
    first = null,
    among,
    all = true,
    disabled = false,
    onChange,
}: {
    readonly value: 'all' | readonly string[]
    /** The project to show before the others. */
    readonly first?: string | null
    /** The projects to choose from; every one of the person when left out. */
    readonly among?: readonly { readonly id: string; readonly name: string }[]
    /** Whether all of them, those to come included, may be chosen at once. */
    readonly all?: boolean
    readonly disabled?: boolean
    readonly onChange: (next: 'all' | readonly string[]) => void
}) {
    const { say, projects: own } = useApp()
    const projects = among ?? own
    const [every, setEvery] = useState(false)
    // The order holds while the person chooses: a chip never moves under the finger.
    const [begun] = useState(() => (value === 'all' ? [] : value))
    const chosen = value === 'all' ? [] : value
    const rank = ({ id }: { readonly id: string }) =>
        id === first ? 0 : begun.includes(id) ? 1 : 2
    const sorted = [...projects].sort((left, right) => rank(left) - rank(right))
    const shown = every ? sorted : sorted.slice(0, Math.max(PROJECTS_SHOWN, begun.length))
    return (
        <View
            accessibilityLabel={say('nav_projects')}
            style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8 }}>
            {shown.map(({ id, name }) => {
                const selected = chosen.includes(id)
                return (
                    <Chip
                        key={id}
                        label={name}
                        selected={selected}
                        disabled={disabled}
                        onPress={() => {
                            const next = selected
                                ? chosen.filter(item => item !== id)
                                : [...chosen, id]
                            // Taking the last one away says nothing: a bot always takes care of something.
                            if (next.length > 0) onChange(next)
                        }}
                    />
                )
            })}
            {shown.length === sorted.length ? null : (
                <Chip
                    label={say('assistant_approval_all', { count: sorted.length })}
                    quiet
                    onPress={() => setEvery(true)}
                />
            )}
            {all ? (
                <Chip
                    label={say('dot_projects_all_label')}
                    selected={value === 'all'}
                    disabled={disabled}
                    onPress={() => value !== 'all' && onChange('all')}
                />
            ) : null}
        </View>
    )
}

function Chip({
    label,
    selected = false,
    quiet = false,
    disabled = false,
    onPress,
}: {
    readonly label: string
    readonly selected?: boolean
    readonly quiet?: boolean
    readonly disabled?: boolean
    readonly onPress: () => void
}) {
    const { theme, locale } = useApp()
    return (
        <Pressable
            accessibilityRole={quiet ? 'button' : 'checkbox'}
            accessibilityState={quiet ? {} : { checked: selected, disabled }}
            disabled={disabled}
            onPress={() => {
                tick()
                onPress()
            }}
            style={({ pressed }) => ({
                maxWidth: '100%',
                minHeight: 44,
                justifyContent: 'center',
                paddingHorizontal: 14,
                paddingVertical: 8,
                borderRadius: RADIUS,
                borderCurve: 'continuous',
                backgroundColor: quiet ? 'transparent' : selected ? theme.action : theme.selected,
                opacity: disabled ? 0.45 : pressed ? 0.7 : 1,
            })}>
            <Text
                style={{
                    color: quiet ? theme.muted : selected ? theme.actionInk : theme.ink,
                    fontFamily: fontFor(500, locale),
                    fontSize: 15,
                    lineHeight: 21,
                    ...contentTextStyle(label),
                }}>
                {label}
            </Text>
        </Pressable>
    )
}

/** What a bot may do without asking, in three steps, with what the chosen one means under it. */
/** A few levels side by side, the chosen one filled, with what it means under them. */
export function Segments<Value extends string>({
    options,
    value: chosen,
    hint,
    label,
    disabled = false,
    onChange,
}: {
    readonly options: readonly { readonly value: Value; readonly label: string }[]
    readonly value: Value | null
    readonly hint: string
    readonly label: string
    readonly disabled?: boolean
    readonly onChange: (value: Value) => void
}) {
    const { theme, locale } = useApp()
    return (
        <View style={{ gap: 8 }}>
            <View
                accessibilityRole="radiogroup"
                accessibilityLabel={label}
                style={{
                    flexDirection: 'row',
                    padding: 3,
                    gap: 3,
                    borderRadius: RADIUS,
                    borderCurve: 'continuous',
                    backgroundColor: theme.recessed,
                }}>
                {options.map(({ value, label: name }) => {
                    const selected = value === chosen
                    return (
                        <Pressable
                            key={value}
                            accessibilityRole="radio"
                            accessibilityState={{ selected, disabled }}
                            disabled={disabled}
                            onPress={() => {
                                if (selected) return
                                tick()
                                onChange(value)
                            }}
                            style={({ pressed }) => ({
                                flex: 1,
                                minHeight: 44,
                                alignItems: 'center',
                                justifyContent: 'center',
                                paddingHorizontal: 6,
                                paddingVertical: 8,
                                borderRadius: RADIUS,
                                backgroundColor: selected ? theme.action : 'transparent',
                                opacity: disabled ? 0.6 : pressed && !selected ? 0.6 : 1,
                            })}>
                            {/* Two lines rather than a word cut: some languages are long. */}
                            <Text
                                style={{
                                    textAlign: 'center',
                                    color: selected ? theme.actionInk : theme.ink,
                                    fontFamily: fontFor(selected ? 600 : 500, locale),
                                    fontSize: 14,
                                    lineHeight: 19,
                                }}>
                                {name}
                            </Text>
                        </Pressable>
                    )
                })}
            </View>
            <Quiet>{hint}</Quiet>
        </View>
    )
}

const freedoms = [
    ['alone', studioKey('dot_freedom_alone_label'), studioKey('dot_freedom_alone_hint')],
    [
        'essential',
        studioKey('dot_freedom_essential_label'),
        studioKey('dot_freedom_essential_hint'),
    ],
] as const

/** Asked once, when a bot is created: nothing is chosen for the person. */
export function FreedomQuestion({
    level,
    onChange,
}: {
    readonly level: PermissionLevel | null
    readonly onChange: (level: PermissionLevel) => void
}) {
    const { say, theme, locale } = useApp()
    return (
        <View style={{ gap: 8 }}>
            <View
                accessibilityRole="radiogroup"
                accessibilityLabel={say('dot_freedom_label')}
                style={{ gap: 6 }}>
                {freedoms.map(([value, label, hint]) => {
                    const selected = value === level
                    return (
                        <Pressable
                            key={value}
                            accessibilityRole="radio"
                            accessibilityState={{ selected }}
                            onPress={() => {
                                if (selected) return
                                tick()
                                onChange(value)
                            }}
                            style={({ pressed }) => ({
                                gap: 2,
                                paddingHorizontal: 14,
                                paddingVertical: 12,
                                borderRadius: RADIUS,
                                backgroundColor: selected ? theme.action : theme.recessed,
                                opacity: pressed && !selected ? 0.6 : 1,
                            })}>
                            <Text
                                style={{
                                    color: selected ? theme.actionInk : theme.ink,
                                    fontFamily: fontFor(600, locale),
                                    fontSize: 15,
                                    lineHeight: 21,
                                }}>
                                {say(label)}
                            </Text>
                            <Text
                                style={{
                                    color: selected ? theme.actionInk : theme.muted,
                                    opacity: selected ? 0.8 : 1,
                                    fontFamily: fontFor(400, locale),
                                    fontSize: 14,
                                    lineHeight: 20,
                                }}>
                                {say(hint)}
                            </Text>
                        </Pressable>
                    )
                })}
            </View>
            <Quiet>{say('dot_freedom_later_hint')}</Quiet>
        </View>
    )
}

export function LevelPicker({
    level,
    most = 'alone',
    ...rest
}: {
    readonly level: PermissionLevel | null
    /** The highest level that may be chosen. */
    readonly most?: PermissionLevel
    readonly label: string
    readonly disabled?: boolean
    readonly onChange: (level: PermissionLevel) => void
}) {
    const { say } = useApp()
    return (
        <Segments
            {...rest}
            options={permissionLevels
                .slice(0, permissionLevels.indexOf(most) + 1)
                .map(value => ({ value, label: say(levelWords[value].label) }))}
            value={level}
            hint={level === null ? say('permission_level_mixed_hint') : say(levelWords[level].hint)}
        />
    )
}
