import { expect, test } from 'bun:test'

import { Dialog } from '@postdot/ui/components/dialog'
import type { ReactNode } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'

import { LanguageProvider } from '@/lib/i18n'

import {
    ProjectArchiveImportDialogBody,
    ProjectArchivesSectionView,
} from './project-archives-section'

function markup(element: ReactNode) {
    return renderToStaticMarkup(<LanguageProvider>{element}</LanguageProvider>)
}

/** Dialog parts need their root; server rendering shows the open panel content. */
function dialogMarkup(element: ReactNode) {
    return renderToStaticMarkup(
        <LanguageProvider>
            <Dialog open={true}>{element}</Dialog>
        </LanguageProvider>
    )
}

const baseView = {
    downloading: false,
    onDownload: () => {},
    onImport: () => {},
    preparing: false,
    statusMessage: null,
}

test('an editor sees the download row and, without workspace management, no import row', () => {
    const html = markup(
        <ProjectArchivesSectionView {...baseView} canExport={true} canImport={false} />
    )

    expect(html).toContain('Download project archive')
    expect(html).toContain('Download archive')
    expect(html).not.toContain('Import project archive')
})

test('a workspace manager who cannot edit this project sees only the import row', () => {
    const html = markup(
        <ProjectArchivesSectionView {...baseView} canExport={false} canImport={true} />
    )

    expect(html).toContain('Import project archive')
    expect(html).not.toContain('Download project archive')
})

test('both rows appear for an editor who also manages the workspace', () => {
    const html = markup(
        <ProjectArchivesSectionView {...baseView} canExport={true} canImport={true} />
    )

    expect(html).toContain('Download project archive')
    expect(html).toContain('Import project archive')
})

test('while the archive is prepared the button keeps its label and reports busy', () => {
    const html = markup(
        <ProjectArchivesSectionView
            {...baseView}
            canExport={true}
            canImport={false}
            preparing={true}
            statusMessage={{
                tone: 'status',
                text: 'Preparing your archive. This can take a minute.',
            }}
        />
    )

    expect(html).toContain('aria-busy="true"')
    expect(html).toContain('Download archive')
    expect(html).toContain('disabled')
    expect(html).toContain('Preparing your archive. This can take a minute.')
})

test('a failed preparation is shown as an alert line, not a renamed button', () => {
    const html = markup(
        <ProjectArchivesSectionView
            {...baseView}
            canExport={true}
            canImport={false}
            statusMessage={{ tone: 'alert', text: 'The archive could not be prepared. Try again.' }}
        />
    )

    expect(html).toContain('The archive could not be prepared. Try again.')
    expect(html).toContain('aria-busy="false"')
})

const dialogBase = {
    busy: false,
    errorMessage: null,
    onConfirmImport: () => {},
    onOpenChange: () => {},
    onOpenProject: () => {},
    result: null,
}

test('import confirms only after a file is chosen', () => {
    const html = dialogMarkup(<ProjectArchiveImportDialogBody {...dialogBase} />)

    expect(html).toContain('Choose archive file')
    expect(html).toContain('Use a Postdot archive up to 128 MB.')
    expect(html).toContain('Import project')
    expect(html).toContain('disabled')
})

test('an import result names what was recreated and what was not', () => {
    const html = dialogMarkup(
        <ProjectArchiveImportDialogBody
            {...dialogBase}
            result={{
                projectId: 'project-2',
                counts: { posts: 3, tags: 2, signatures: 1 },
                skipped: ['channels', 'publications', 'mediaAssets', 'feeds'],
            }}
        />
    )

    expect(html).toContain('3 posts imported')
    expect(html).toContain('2 tags imported')
    expect(html).toContain('1 signature imported')
    expect(html).toContain('Channels and their publications were not imported.')
    expect(html).toContain('Feeds were not imported.')
    expect(html).toContain('Open project')
})

test('an import refusal is shown beside the file choice as an alert', () => {
    const html = dialogMarkup(
        <ProjectArchiveImportDialogBody
            {...dialogBase}
            errorMessage="This file is not a Postdot project archive."
        />
    )

    expect(html).toContain('role="alert"')
    expect(html).toContain('This file is not a Postdot project archive.')
})
