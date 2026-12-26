import { useRouter } from 'expo-router'
import { useState } from 'react'
import { Text, View } from 'react-native'
import { SafeAreaView } from 'react-native-safe-area-context'

import { ActionButton } from '../components/primitives/ActionButton'
import { ScreenHeader } from '../components/ScreenHeader'
import { serverHostLabel } from '../components/tabs/tabs-logic'
import { showToast } from '../components/Toast'
import { ErrorBanner, MutedText } from '../components/ui'
import { acceptInvitation, acceptRefusal, type Invitation, type JoinLink } from '../lib/join'
import { queryCache, queryKeys } from '../lib/query-cache'
import { useApp } from '../lib/state'
import { fontFor } from '../lib/theme'

/** An invitation opened by somebody who is signed in: they take it, or sign in as somebody else. */
export function InvitationScreen({
    link: { serverUrl, join },
    onClose,
}: {
    readonly link: JoinLink<Invitation>
    readonly onClose: () => void
}) {
    const { say, theme, locale, connection, disconnect, renewProjects, setProjectId } = useApp()
    const router = useRouter()
    const [busy, setBusy] = useState<'accept' | 'leave' | null>(null)
    const [error, setError] = useState<string | null>(null)
    // An invitation is taken by the person it was sent to: an API key is nobody.
    const cookie =
        connection?.serverUrl === serverUrl && connection.credentials.kind === 'cookie'
            ? connection.credentials.cookie
            : null
    const project = join.kind === 'workspace' ? join.projectId : null

    async function accept() {
        if (cookie === null || busy !== null) return
        setBusy('accept')
        setError(null)
        try {
            await acceptInvitation(serverUrl, cookie, join)
        } catch (caught) {
            setError(say(acceptRefusal(caught)))
            setBusy(null)
            return
        }
        queryCache.invalidate(queryKeys.workspaces())
        queryCache.invalidate(queryKeys.projectsHome())
        // Joined already: a list that could not be read again is read on the next page.
        const renewed = await renewProjects().then(
            () => true,
            () => false
        )
        showToast(
            join.kind === 'installation'
                ? say('access_invitation_accepted')
                : project === null
                  ? say('access_workspace_invitation_accepted')
                  : say('access_project_invitation_accepted')
        )
        if (project !== null && renewed) await setProjectId(project)
        if (project === null) router.replace('/projects')
        else router.dismissTo('/')
    }

    return (
        <SafeAreaView
            style={{ flex: 1, backgroundColor: theme.background }}
            edges={['top', 'left', 'right']}>
            <ScreenHeader
                title={
                    join.kind === 'installation'
                        ? say('access_accept_invitation_title')
                        : project === null
                          ? say('access_workspace_invitation_accept_title')
                          : say('access_project_invitation_accept_title')
                }
                onBack={onClose}
            />
            <View style={{ padding: 20, gap: 16 }}>
                <View style={{ gap: 4 }}>
                    <Text
                        style={{
                            color: theme.ink,
                            fontFamily: fontFor(600, locale),
                            fontSize: 17,
                        }}>
                        {serverHostLabel(serverUrl)}
                    </Text>
                    <MutedText>
                        {cookie === null
                            ? say('auth_invitation_account_description')
                            : join.kind === 'installation'
                              ? say('access_accept_invitation_description')
                              : project === null
                                ? say('access_workspace_invitation_accept_description')
                                : say('access_project_invitation_accept_description')}
                    </MutedText>
                    {connection === null ? null : <MutedText>{connection.userLabel}</MutedText>}
                </View>
                {error === null ? null : <ErrorBanner message={error} />}
                {cookie === null ? null : (
                    <ActionButton
                        label={
                            join.kind === 'installation'
                                ? say('access_accept_invitation_button')
                                : project === null
                                  ? say('access_workspace_invitation_accept_button')
                                  : say('access_project_invitation_accept_button')
                        }
                        loading={busy === 'accept'}
                        disabled={busy !== null}
                        onPress={() => void accept()}
                    />
                )}
                <ActionButton
                    variant={cookie === null ? 'primary' : 'secondary'}
                    label={say('app_sign_in_other_account_button')}
                    loading={busy === 'leave'}
                    disabled={busy !== null}
                    onPress={() => {
                        setBusy('leave')
                        // The route keeps the link for the page where somebody signs in.
                        void disconnect()
                    }}
                />
            </View>
        </SafeAreaView>
    )
}
