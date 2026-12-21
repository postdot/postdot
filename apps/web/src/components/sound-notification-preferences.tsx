import { Field, FieldContent, FieldDescription, FieldTitle } from '@postdot/ui/components/field'
import { Switch } from '@postdot/ui/components/switch'
import { BellIcon } from '@solar-icons/react/linear/bell'
import { VolumeLoudIcon } from '@solar-icons/react/linear/volume-loud'
import { useState } from 'react'

import { SettingsRow } from '@/components/settings-layout'
import {
    isBrowserNotificationsEnabled,
    isSoundCuesEnabled,
    playSoundCue,
    setBrowserNotificationsEnabled,
    setSoundCuesEnabled,
} from '@/lib/sound-cues'
import * as m from '@/paraglide/messages.js'

function permissionDenied(): boolean {
    try {
        return typeof Notification !== 'undefined' && Notification.permission === 'denied'
    } catch {
        return false
    }
}

/**
 * The two choices that live only in this browser: soft sound cues and browser
 * alerts while the tab is hidden. Shared by the notifications popover and the
 * notification preferences page so both places turn the same switches.
 */
function useSoundNotificationPreferences() {
    const [soundEnabled, setSoundEnabled] = useState(isSoundCuesEnabled)
    const [browserEnabled, setBrowserEnabled] = useState(isBrowserNotificationsEnabled)
    const [denied, setDenied] = useState(permissionDenied)
    const [working, setWorking] = useState(false)

    const toggleSound = (enabled: boolean) => {
        setSoundCuesEnabled(enabled)
        setSoundEnabled(enabled)
        if (enabled) playSoundCue('notification')
    }

    const toggleBrowser = async (enabled: boolean) => {
        setWorking(true)
        try {
            const granted = await setBrowserNotificationsEnabled(enabled)
            setBrowserEnabled(granted)
            setDenied(permissionDenied())
        } finally {
            setWorking(false)
        }
    }

    const browserDescription = denied
        ? `${m.notification_browser_preference_description()} ${m.notification_browser_denied_hint()}`
        : m.notification_browser_preference_description()

    return {
        soundEnabled,
        browserEnabled,
        denied,
        working,
        browserDescription,
        toggleSound,
        toggleBrowser: (enabled: boolean) => void toggleBrowser(enabled),
    }
}

function switchStateLabel(enabled: boolean): string {
    return enabled ? m.notification_enabled() : m.notification_disabled()
}

/** Two settings rows for a settings page card. */
export function SoundNotificationSettingsRows() {
    const prefs = useSoundNotificationPreferences()
    return (
        <>
            <SettingsRow
                control={
                    <Switch
                        aria-label={`${m.notification_sound_cues_preference()}: ${switchStateLabel(prefs.soundEnabled)}`}
                        checked={prefs.soundEnabled}
                        onCheckedChange={prefs.toggleSound}
                    />
                }
                description={m.notification_sound_cues_preference_description()}
                icon={<VolumeLoudIcon />}
                title={m.notification_sound_cues_preference()}
            />
            <SettingsRow
                control={
                    <Switch
                        aria-label={`${m.notification_browser_preference()}: ${switchStateLabel(prefs.browserEnabled)}`}
                        checked={prefs.browserEnabled}
                        disabled={prefs.working}
                        onCheckedChange={prefs.toggleBrowser}
                    />
                }
                description={prefs.browserDescription}
                icon={<BellIcon />}
                title={m.notification_browser_preference()}
            />
        </>
    )
}

/** The same two switches as fields, for the notifications popover panel. */
export function SoundNotificationPreferenceFields() {
    const prefs = useSoundNotificationPreferences()
    return (
        <div className="grid gap-2 px-3 pb-3" data-sound-notification-preferences="true">
            <Field
                className="rounded-md bg-surface-raised px-3.5 py-3 shadow-field"
                orientation="horizontal">
                <FieldContent>
                    <FieldTitle>{m.notification_sound_cues_preference()}</FieldTitle>
                    <FieldDescription>
                        {m.notification_sound_cues_preference_description()}
                    </FieldDescription>
                </FieldContent>
                <Switch
                    aria-label={`${m.notification_sound_cues_preference()}: ${switchStateLabel(prefs.soundEnabled)}`}
                    checked={prefs.soundEnabled}
                    onCheckedChange={prefs.toggleSound}
                />
            </Field>
            <Field
                className="rounded-md bg-surface-raised px-3.5 py-3 shadow-field"
                orientation="horizontal">
                <FieldContent>
                    <FieldTitle>{m.notification_browser_preference()}</FieldTitle>
                    <FieldDescription>{prefs.browserDescription}</FieldDescription>
                </FieldContent>
                <Switch
                    aria-label={`${m.notification_browser_preference()}: ${switchStateLabel(prefs.browserEnabled)}`}
                    checked={prefs.browserEnabled}
                    disabled={prefs.working}
                    onCheckedChange={prefs.toggleBrowser}
                />
            </Field>
        </div>
    )
}
