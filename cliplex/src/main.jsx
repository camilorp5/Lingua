import { createRoot } from 'react-dom/client'
import './index.css'
import App from './App.jsx'
import PwaUpdatePrompt from './components/pwa/PwaUpdatePrompt.jsx'
import SplashScreen from './components/SplashScreen.jsx'
import { requestPersistentStorage } from './utils/backup.js'

// La bóveda y el SRS viven en localStorage: se pide que el navegador no los borre.
requestPersistentStorage()

createRoot(document.getElementById('root')).render(
  <>
    <App />
    <PwaUpdatePrompt />
    <SplashScreen />
  </>
)
