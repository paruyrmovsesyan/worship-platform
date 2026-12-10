import React from 'react'
import ReactDOM from 'react-dom/client'
import { BrowserRouter } from 'react-router-dom'
import { AuthProvider } from './context/AuthContext.jsx'
import { LanguageProvider } from './context/LanguageContext.jsx'
import { PageLoadingProvider } from './context/PageLoadingContext.jsx'
import { CallProvider } from './context/CallContext.jsx'
import { MediaProvider } from './context/MediaContext.jsx'
import { SongAudioProvider } from './context/SongAudioContext.jsx'
import { Capacitor } from '@capacitor/core'
import { initNativeCrashReporter } from './utils/nativeCrashReporter.js'
import { initOfflineQueueAutoFlush } from './utils/offlineQueue.js'
import App from './App.jsx'
import ErrorBoundary from './components/ErrorBoundary.jsx'
import './index.css'
import './styles/LightTheme.css'
import './styles/NativeAppPolish.css'
import 'glisse/styles.css'
import './styles/GlisseLiquidGlass.css'
import './styles/UnslopDesignSystem.css'
import './styles/AppPagesRedesign.css'

initOfflineQueueAutoFlush();

const prepareNativeRuntime = Capacitor.isNativePlatform()
  ? Promise.all([
      import('./utils/nativeNetwork.js').then(({ setupNativeNetwork }) => setupNativeNetwork()),
      Promise.resolve(initNativeCrashReporter()),
    ])
  : Promise.resolve();

prepareNativeRuntime.finally(() => {
  const app = (
    <ErrorBoundary>
      <LanguageProvider>
        <AuthProvider>
          <BrowserRouter>
            <CallProvider>
              <MediaProvider>
                <SongAudioProvider>
                  <PageLoadingProvider>
                    <App />
                  </PageLoadingProvider>
                </SongAudioProvider>
              </MediaProvider>
            </CallProvider>
          </BrowserRouter>
        </AuthProvider>
      </LanguageProvider>
    </ErrorBoundary>
  );

  // React StrictMode intentionally mounts effects twice in development. In a
  // native WebView that duplicates Capacitor listeners and plugin setup.
  ReactDOM.createRoot(document.getElementById('root')).render(
    Capacitor.isNativePlatform() ? app : <React.StrictMode>{app}</React.StrictMode>,
  );
});
