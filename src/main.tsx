import './semantic.css'
import { installCryptoCompat } from './crypto-compat'
installCryptoCompat()

import { createRoot } from 'react-dom/client'
import { Workspace } from './workspace'
import { HostedShell } from './hosted/shell'
import '@fontsource/inter/400.css'
import '@fontsource/inter/500.css'
import '@fontsource/inter/600.css'
import '@fontsource/inter/700.css'
import '@xyflow/react/dist/style.css'
import './style.css'

const path = location.pathname
const hosted = path === '/hosted' || path === '/account' || path === '/invite' || path.startsWith('/documents/')
createRoot(document.getElementById('root')!).render(hosted ? <HostedShell /> : <Workspace />)
