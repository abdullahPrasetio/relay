import React, { useEffect } from 'react';
import WorkspaceSwitcher from './WorkspaceSwitcher.jsx';
import Icon from './Icon.jsx';

const isMac = typeof document !== 'undefined' && document.documentElement.dataset.platform === 'darwin';

function initials(user) {
  const source = String(user?.name || user?.email || '').trim();
  if (!source) return '?';
  const words = source.split(/[\s@._-]+/).filter(Boolean);
  return ((words[0]?.[0] || '') + (words[1]?.[0] || '')).toUpperCase() || '?';
}

// Keep the Windows caption buttons (drawn by the OS over the header) in the
// header's colors when the theme changes. No-op on other platforms.
function useTitleBarColors() {
  useEffect(() => {
    const api = window.api;
    if (api?.platform !== 'win32' || !api.setTitleBarColors) return undefined;
    const sync = () => {
      const style = getComputedStyle(document.documentElement);
      const color = style.getPropertyValue('--titlebar-bg').trim();
      const symbolColor = style.getPropertyValue('--text').trim();
      api.setTitleBarColors({ color, symbolColor }).catch(() => {});
    };
    sync();
    const observer = new MutationObserver(sync);
    observer.observe(document.documentElement, { attributes: true, attributeFilter: ['data-theme', 'data-accent'] });
    return () => observer.disconnect();
  }, []);
}

// Mirror the window's full-screen state onto <html data-fullscreen>, so CSS can
// drop the space reserved for the macOS traffic lights.
function useFullScreenFlag() {
  useEffect(() => {
    const unsubscribe = window.api?.onFullScreenChange?.((on) => {
      if (on) document.documentElement.dataset.fullscreen = 'true';
      else delete document.documentElement.dataset.fullscreen;
    });
    return () => unsubscribe?.();
  }, []);
}

// Top application bar, also used as the window title bar (drag region).
// Brand, workspace switcher, a centered search field, and account actions.
export default function AppHeader({ store, cloud, searchQuery, onSearch, onOpenFeatureGuide, onStartTips, onOpenSettings }) {
  useTitleBarColors();
  useFullScreenFlag();
  return (
    <header className="topbar">
      <div className="topbar-left">
        <span className="brand">
          <span className="brand-mark" aria-hidden="true">R</span>
          Relay
        </span>
        <span className="topbar-divider" aria-hidden="true" />
        <WorkspaceSwitcher store={store} cloud={cloud} />
      </div>
      <div className="topbar-center">
        <label className="global-search-wrap">
          <Icon name="search" size={14} className="global-search-icon" />
          <input
            className="global-search"
            data-tour="app.search"
            placeholder="Search"
            aria-label="Search requests and collections"
            value={searchQuery}
            onChange={(e) => onSearch(e.target.value)}
          />
          <kbd className="global-search-kbd" title="Command palette">{isMac ? '⌘K' : 'Ctrl K'}</kbd>
        </label>
      </div>
      <div className="topbar-right">
        <button
          type="button"
          className="topbar-tips"
          title="Show feature tips for this screen"
          data-testid="feature-tour-start"
          onClick={onStartTips}
        >
          Tips
        </button>
        <button
          type="button"
          className="topbar-help"
          data-tour="app.help"
          title="Feature guide"
          aria-label="Feature guide"
          data-testid="feature-guide-open"
          onClick={onOpenFeatureGuide}
        >
          ?
        </button>
        {onOpenSettings && (
          <button type="button" className="topbar-icon" title="Settings" aria-label="Settings" onClick={onOpenSettings}>
            <Icon name="gear" size={15} />
          </button>
        )}
        {cloud?.signedIn && (
          <span
            className="topbar-avatar"
            title={cloud.user?.email || 'Relay Cloud'}
            data-testid="cloud-account"
          >
            <span aria-hidden="true">{initials(cloud.user)}</span>
            <span className="sr-only">{cloud.user?.email || cloud.user?.name || 'Relay Cloud'}</span>
          </span>
        )}
      </div>
    </header>
  );
}
