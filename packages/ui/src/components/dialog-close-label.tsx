import * as React from 'react'

/**
 * The translated name of a dialog's close button. Kept apart from the dialog itself so the app's
 * language provider can set it without loading Base UI's dialog on every page.
 */
export const DialogCloseLabel = React.createContext('Close')
