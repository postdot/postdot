import { RouterProvider } from '@tanstack/react-router'
import { StrictMode } from 'react'
import ReactDOM from 'react-dom/client'

import { FirstPagePending } from './components/route-pending-line'
import { followExtensionPanel } from './lib/extension-panel'
import { watchInstallation } from './lib/install-app'
import { router } from './router'

import './styles.css'

const rootElement = document.getElementById('root')

if (!rootElement) {
    throw new Error('The application root element is missing.')
}

watchInstallation()
void followExtensionPanel()

ReactDOM.createRoot(rootElement).render(
    <StrictMode>
        <FirstPagePending router={router} />
        <RouterProvider router={router} />
    </StrictMode>
)
