import { Command, Option } from 'commander'

import manifest from '../../../integrations/cli/package.json'
import { registerAdminCommands } from './admin-commands'
import { registerAnalyticsCommands } from './analytics-commands'
import { registerAssistantConversationCommands } from './assistant-conversation-commands'
import { registerAssistantMemoryCommands } from './assistant-memory-commands'
import { registerAutomationCommands } from './automation-commands'
import { registerBackupCommands } from './backup-commands'
import { registerBotCommands } from './bot-commands'
import { registerBrowserCommands } from './browser-commands'
import { registerChannelOperations } from './channel-operations'
import { registerCompletionCommands } from './completion'
import { registerConfigurationCommands } from './configuration-commands'
import { positiveInteger } from './context'
import { registerDesignOperations } from './design-operations'
import { registerDiagnosticsCommands } from './diagnostics-commands'
import { registerDiscoveryCommands } from './discovery-commands'
import { registerDoctorCommands } from './doctor-commands'
import { registerExportCommands } from './export-commands'
import { registerFeedCommands } from './feed-commands'
import { registerInboxCommands } from './inbox-commands'
import { registerLinksPageCommands } from './links-page-commands'
import { registerMarketingCommands } from './marketing-commands'
import { registerMediaCommands } from './media-commands'
import { registerMediaOperations } from './media-operations'
import { refreshProfileCredentialIfExpired } from './oauth-login'
import { registerPastPostsCommands } from './past-posts-commands'
import { registerPersonalNotificationCommands } from './personal-notification-commands'
import { registerProjectChannelSetCommands } from './project-channel-set-commands'
import { registerProjectGuidelineCommands } from './project-guideline-commands'
import { registerProjectMethodCommands } from './project-method-commands'
import { registerProjectOperations } from './project-operations'
import { registerProjectSignatureCommands } from './project-signature-commands'
import { registerProviderSetupCommands } from './provider-setup-commands'
import { registerPublicationCommands } from './publication-commands'
import { registerPublicationOperations } from './publication-operations'
import { registerServiceCommands } from './service-commands'
import { registerSourceCommands } from './source-commands'
import { registerWebhookCommands } from './webhook-commands'
import { registerWebhookOperations } from './webhook-operations'
import { registerWorkspaceOperations } from './workspace-operations'

export function createProgram({
    jsonErrors = false,
    writeOut = (message: string) => {
        process.stdout.write(message)
    },
} = {}) {
    const program = new Command()
        .name('postdot')
        .description('Operate a remote Postdot installation.')
        .version(manifest.version)
        .option('--base-url <origin>', 'Postdot server origin (or POSTDOT_URL)')
        .option('--profile <name>', 'Saved connection profile (or POSTDOT_PROFILE)')
        .option('--config-dir <path>', 'Absolute configuration directory (or POSTDOT_CONFIG_DIR)')
        .option('--timeout-ms <milliseconds>', 'Per-request deadline', positiveInteger, 30_000)
        .option('--json', 'Print one JSON result without terminal decoration')
        .exitOverride()
        .showHelpAfterError()
        .configureOutput({
            writeOut,
            writeErr: message => {
                if (!jsonErrors) process.stderr.write(message)
            },
        })

    program.hook('preAction', async (_thisCommand, actionCommand) => {
        const parts: string[] = []
        let cursor: Command | null = actionCommand
        while (cursor !== null) {
            parts.unshift(cursor.name())
            cursor = cursor.parent
        }
        const root = parts[1] ?? parts[0]
        if (
            root === 'config' ||
            root === 'auth' ||
            root === 'login' ||
            root === 'logout' ||
            root === 'help' ||
            root === 'version' ||
            root === 'completion'
        ) {
            return
        }
        await refreshProfileCredentialIfExpired(actionCommand.optsWithGlobals())
    })

    registerAutomationCommands(program)
    registerAnalyticsCommands(program)
    registerExportCommands(program)
    registerFeedCommands(program)
    registerSourceCommands(program)
    registerServiceCommands(program)
    registerDiscoveryCommands(program)
    registerPublicationCommands(program)
    registerInboxCommands(program)
    registerMediaCommands(program)
    registerWebhookCommands(program)
    registerConfigurationCommands(program)
    registerAdminCommands(program)
    registerAssistantMemoryCommands(program)
    registerPersonalNotificationCommands(program)
    registerBrowserCommands(program)
    registerAssistantConversationCommands(program)
    registerDiagnosticsCommands(program)
    registerBackupCommands(program)
    registerBotCommands(program)
    registerProviderSetupCommands(program)
    registerDoctorCommands(program)
    registerProjectOperations(program)
    registerMarketingCommands(program)
    registerProjectGuidelineCommands(program)
    registerProjectMethodCommands(program)
    registerProjectChannelSetCommands(program)
    registerProjectSignatureCommands(program)
    registerLinksPageCommands(program)
    registerPastPostsCommands(program)
    registerWorkspaceOperations(program)
    registerChannelOperations(program)
    registerPublicationOperations(program)
    registerMediaOperations(program)
    registerDesignOperations(program)
    registerWebhookOperations(program)
    registerCompletionCommands(program, writeOut)
    acceptConfirmation(program)
    return program
}

/**
 * Commands with a lasting effect require --confirm. The others take it without a word: a caller
 * that always confirms should not have to know which ones ask.
 */
function acceptConfirmation(command: Command) {
    for (const child of command.commands) {
        acceptConfirmation(child)
        if (child.commands.length === 0 && !child.options.some(({ long }) => long === '--confirm'))
            child.addOption(new Option('--confirm').hideHelp())
    }
}
