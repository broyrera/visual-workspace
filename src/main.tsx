import './semantic.css'
import { installCryptoCompat } from './crypto-compat'
installCryptoCompat()

import { createRoot } from 'react-dom/client'
import { HostedShell } from './hosted/shell'
import '@fontsource/inter/400.css'
import '@fontsource/inter/500.css'
import '@fontsource/inter/600.css'
import '@fontsource/inter/700.css'
import '@xyflow/react/dist/style.css'
import './style.css'

if (location.pathname === '/hosted') history.replaceState(null, '', '/' + location.search + location.hash)
createRoot(document.getElementById('root')!).render(<HostedShell />)
