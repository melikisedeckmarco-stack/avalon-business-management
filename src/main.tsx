import {createRoot} from 'react-dom/client';
import App from './App.tsx';
import { ErrorBoundary } from './components/ErrorBoundary.tsx';
import { LanguageProvider } from './i18n.tsx';
import { attemptChunkAutoReload, clearSwCachesOnly } from './utils/lazyWithRetry.ts';
import './index.css';

const CSS_HEAL_FLAG = 'avalon_css_healed_v1';

async function clearServiceWorkersAndCaches(): Promise<void> {
  await clearSwCachesOnly();
}

function triggerOneTimeCssRecovery(): void {
  try {
    if (sessionStorage.getItem(CSS_HEAL_FLAG) === '1') return;
    sessionStorage.setItem(CSS_HEAL_FLAG, '1');
  } catch {
    return;
  }
  void clearServiceWorkersAndCaches().finally(() => {
    window.location.reload();
  });
}

if (typeof window !== 'undefined') {
  window.addEventListener('vite:preloadError', (event) => {
    event.preventDefault();
    attemptChunkAutoReload();
  });
}

if (import.meta.env.DEV) {
  void clearServiceWorkersAndCaches();
} else if (typeof window !== 'undefined') {
  window.addEventListener(
    'error',
    (event) => {
      const target = event.target;
      if (
        target instanceof HTMLLinkElement &&
        target.rel === 'stylesheet' &&
        target.href &&
        target.href.startsWith(window.location.origin)
      ) {
        triggerOneTimeCssRecovery();
      }
    },
    true
  );

  const verifyTailwindLoaded = () => {
    window.setTimeout(() => {
      if (!document.body) return;
      const probe = document.createElement('div');
      probe.className = 'hidden';
      probe.style.position = 'absolute';
      document.body.appendChild(probe);
      const isStyled = window.getComputedStyle(probe).display === 'none';
      probe.remove();
      if (isStyled) {
        try {
          sessionStorage.removeItem(CSS_HEAL_FLAG);
        } catch {
          // Ignore
        }
      } else {
        triggerOneTimeCssRecovery();
      }
    }, 600);
  };

  if (document.readyState === 'complete') {
    verifyTailwindLoaded();
  } else {
    window.addEventListener('load', verifyTailwindLoaded, { once: true });
  }
}

createRoot(document.getElementById('root')!).render(
  <ErrorBoundary>
    <LanguageProvider>
      <App />
    </LanguageProvider>
  </ErrorBoundary>
);
