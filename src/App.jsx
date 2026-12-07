import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import Sidebar from './components/Sidebar.jsx';
import RequestPanel from './components/RequestPanel.jsx';
import WorkspaceDashboard from './components/WorkspaceDashboard.jsx';
import DocsPage from './components/DocsPage.jsx';
import CommandPalette from './components/CommandPalette.jsx';
import ResponsePanel from './components/ResponsePanel.jsx';
import WebSocketPanel from './components/WebSocketPanel.jsx';
import MqttPanel from './components/MqttPanel.jsx';
import SocketIoPanel from './components/SocketIoPanel.jsx';
import GrpcPanel from './components/GrpcPanel.jsx';
import TabBar from './components/TabBar.jsx';
import SplitPane from './components/SplitPane.jsx';
import SaveRequestModal from './components/SaveRequestModal.jsx';
import EnvironmentModal from './components/EnvironmentModal.jsx';
import CollectionEditorModal from './components/CollectionEditorModal.jsx';
import ValidationRulesModal from './components/ValidationRulesModal.jsx';
import ConfluenceSyncModal from './components/ConfluenceSyncModal.jsx';
import CodeModal from './components/CodeModal.jsx';
import RunnerModal from './components/RunnerModal.jsx';
import ActivityRail from './components/ActivityRail.jsx';
import AppHeader from './components/AppHeader.jsx';
import SetVariableModal from './components/SetVariableModal.jsx';
import EditVariableModal from './components/EditVariableModal.jsx';
import VariablesInRequestModal from './components/VariablesInRequestModal.jsx';
import CookiesModal from './components/CookiesModal.jsx';
import MockServerModal from './components/MockServerModal.jsx';
import McpApprovalModal from './components/McpApprovalModal.jsx';
import SettingsModal from './components/SettingsModal.jsx';
import AppearanceModal from './components/AppearanceModal.jsx';
import DonationModal from './components/DonationModal.jsx';
import FeatureTour from './components/FeatureTour.jsx';
import FeatureWelcome from './components/FeatureWelcome.jsx';
import FeatureGuideModal from './components/FeatureGuideModal.jsx';
import WhatsNewModal from './components/WhatsNewModal.jsx';
import UpdateModal from './components/UpdateModal.jsx';
import UpdateCheckModal from './components/UpdateCheckModal.jsx';
import ConsolePanel, { StatusBar } from './components/ConsolePanel.jsx';
import { appendConsole, consoleEntriesForSend } from './lib/consoleLog.js';
import { markDonationPromptShown, shouldShowDonationPrompt } from './lib/donationPrompt.js';
import { readUpdateChannel, writeUpdateChannel } from './lib/updateChannel.js';
import RequestSettingsModal from './components/RequestSettingsModal.jsx';
import CloudAuthModal from './components/CloudAuthModal.jsx';
import CloudDevicesModal from './components/CloudDevicesModal.jsx';
import ConflictResolveModal from './components/ConflictResolveModal.jsx';
import CommentsModal from './components/CommentsModal.jsx';
import { VarContext } from './components/VarContext.jsx';
import { useDialogs } from './components/Dialogs.jsx';
import { useStore } from './lib/useStore.js';
import { useCloudSync } from './lib/useCloudSync.js';
import { useRealtimeSync } from './lib/useRealtimeSync.js';
import { useNetworkSettings } from './lib/useNetworkSettings.js';
import { useAppearance } from './lib/useAppearance.js';
import { useMcpBridge } from './lib/useMcpBridge.js';
import { useFeatureTour } from './lib/featureTours/useFeatureTour.js';
import { newCollection, newRequest, normalizeRequest, uid } from './lib/factory.js';
import { isWebSocket, isMqtt, isSocketIo, isGrpc, isGrpcTls } from './lib/protocol.js';
import { buildScopeVars, resolveRequest, varsToMap, maskSecrets } from '../packages/core/src/variables.js';
import { collectSecretValues } from './lib/secretVars.js';
import { hasSecretAuth, hasSecretRows, redactAuthForCode, safeVarsToMap } from './lib/codeSafety.js';
import { runTests, runPreRequest } from './lib/testRunner.js';
import { toCurl } from './lib/codegen.js';
import {
  withEffectiveAuth,
  combinedPreRequest,
  combinedTests,
  applyRequestPatch,
} from '../packages/core/src/inheritance.js';
import {
  addRequest,
  updateRequestNode,
  findRequestCollection,
  findNodePath,
  flattenRequests,
  findFolder,
  updateNodeValidations,
} from './lib/collectionTree.js';
import {
  SESSION_KEY,
  serializeSession,
  restoreSession,
} from './lib/session.js';
import { loadResponseHistory, saveResponseHistory } from './lib/responseHistoryStore.js';

const hasBridge = typeof window !== 'undefined' && !!window.api;

// Request ids correlate a send with http:abort. randomUUID needs a secure
// context (true for file:// and localhost); fall back defensively.
function newRequestId() {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return crypto.randomUUID();
  }
  return `req_${Date.now().toString(36)}_${Math.random().toString(36).slice(2)}`;
}

function maskLogEntry(entry, secrets) {
  if (!entry || typeof entry.text !== 'string') return entry;
  return { ...entry, text: maskSecrets(entry.text, secrets) };
}

// Mask secret values in the "sent" diagnostic view without dropping rows.
function maskSentView(sent, secrets) {
  if (!sent || typeof sent !== 'object') return sent;
  return {
    ...sent,
    url: maskSecrets(sent.url, secrets),
    headers: Array.isArray(sent.headers)
      ? sent.headers.map((header) =>
          header && typeof header === 'object'
            ? { ...header, value: maskSecrets(String(header.value ?? ''), secrets) }
            : header
        )
      : sent.headers,
    body: maskSecrets(sent.body, secrets),
  };
}

// Mask everything a Console entry can show: logs, URLs, and sent request views.
function maskConsoleInput(input, secrets) {
  const logs = (list) => (list || []).map((entry) => maskLogEntry(entry, secrets));
  const sent = (list) =>
    (list || []).map(({ request, result }) => ({
      request: { ...request, url: maskSecrets(request?.url || '', secrets) },
      result: { ...result, sent: maskSentView(result?.sent, secrets) },
    }));
  return {
    ...input,
    preLogs: logs(input.preLogs),
    testLogs: logs(input.testLogs),
    preSent: sent(input.preSent),
    testSent: sent(input.testSent),
    request: input.request && { ...input.request, url: maskSecrets(input.request.url || '', secrets) },
    result: input.result && { ...input.result, sent: maskSentView(input.result.sent, secrets) },
  };
}

function maskVisualizer(visualizer, secrets) {
  if (!visualizer) return visualizer;
  const maskValue = (value) => {
    if (typeof value === 'string') return maskSecrets(value, secrets);
    if (Array.isArray(value)) return value.map(maskValue);
    if (value && typeof value === 'object') {
      return Object.fromEntries(Object.entries(value).map(([key, entry]) => [key, maskValue(entry)]));
    }
    return value;
  };
  return {
    ...visualizer,
    template: maskSecrets(visualizer.template, secrets),
    data: maskValue(visualizer.data),
  };
}

const RESPONSE_HISTORY_LIMIT = 20;
const RESPONSE_HISTORY_BODY_LIMIT = 512 * 1024;

function responseSnapshot(response) {
  if (!response || !response.ok) return null;
  const body =
    typeof response.body === 'string' && response.body.length <= RESPONSE_HISTORY_BODY_LIMIT
      ? response.body
      : '';
  return {
    id: `res_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`,
    at: Date.now(),
    status: response.status,
    statusText: response.statusText,
    contentType: response.contentType,
    body,
    headers: Array.isArray(response.headers) ? response.headers : [],
    timeMs: response.timeMs,
    size: response.size,
  };
}

const WS_LOG_LIMIT = 500;

// The renderer keeps its own copy of the conversation (outgoing frames are
// only known here; incoming ones arrive through ws:event). Keep it capped at
// the same limit as the main-process history.
function appendWsLog(log, entry) {
  const next = Array.isArray(log) ? [...log, entry] : [entry];
  return next.length > WS_LOG_LIMIT ? next.slice(-WS_LOG_LIMIT) : next;
}

function wsFrameSize({ text, base64 }) {
  if (typeof base64 === 'string') {
    const clean = base64.replace(/\s+/g, '');
    const padding = clean.endsWith('==') ? 2 : clean.endsWith('=') ? 1 : 0;
    return Math.max(0, Math.floor((clean.length * 3) / 4) - padding);
  }
  return new TextEncoder().encode(String(text ?? '')).length;
}

// Size of a Socket.IO payload, used only for the renderer's log preview.
function jsonSize(value) {
  try {
    return new TextEncoder().encode(JSON.stringify(value)).length;
  } catch {
    return 0;
  }
}

// gRPC arguments shared by unary and streaming calls. The target keeps its
// grpc:///grpcs:// scheme; main strips it and uses `tls` for credentials.
function grpcPayloadFor(request) {
  const grpc = request?.grpc || {};
  return {
    target: request?.url || '',
    protoPath: grpc.protoPath || '',
    service: grpc.service || '',
    method: grpc.method || '',
    message: grpc.message ?? '{}',
    metadata: Array.isArray(grpc.metadata) ? grpc.metadata : [],
    tls: isGrpcTls(request?.url || ''),
    reflection: grpc.reflection === true,
  };
}

// gRPC selection is per request; the panel keeps the fields in sync through
// `onChange`, so a tab switch re-reads them from the request itself.
function grpcMissingField(request) {
  const grpc = request?.grpc || {};
  if (!grpc.protoPath && !grpc.reflection) return 'Choose a .proto file or enable reflection';
  if (!grpc.service || !grpc.method) return 'Choose a service and method';
  return null;
}

function wsProtocolsFor(request) {
  if (Array.isArray(request?.protocols)) {
    return request.protocols.map((p) => String(p).trim()).filter(Boolean);
  }
  if (typeof request?.protocols === 'string') {
    return request.protocols.split(',').map((p) => p.trim()).filter(Boolean);
  }
  return [];
}

// Mirror the HTTP engine's param handling for socket URLs, then hand the
// main process a single canonical URL.
function buildWebSocketUrl(resolved) {
  const url = new URL(String(resolved.url || '').trim());
  for (const param of resolved.params || []) {
    if (param.enabled !== false && param.key) {
      url.searchParams.append(param.key, param.value ?? '');
    }
  }
  return url.toString();
}

function newTab(request, { dashboard = false } = {}) {
  const req = request ? normalizeRequest(request) : newRequest();
  return {
    tabId: uid('tab'),
    request: req,
    response: null,
    responseHistory: [],
    testResults: null,
    sending: false,
    sendingId: null,
    wsSessionId: null,
    wsStatus: null,
    wsLog: [],
    wsError: null,
    wsAutoReconnect: req.settings?.wsAutoReconnect !== false,
    wsReconnectAttempts: 0,
    wsClosedByUser: false,
    wsHeartbeatMs: Number(req.settings?.wsHeartbeatMs) || 0,
    streamKind: null,
    streamSessionId: null,
    streamStatus: null,
    streamLog: [],
    streamError: null,
    streamUrl: null,
    grpcStreamId: null,
    grpcLog: [],
    grpcError: null,
    dirty: false,
    savedCollectionId: null,
    // Only the untouched launch tab opens on the workspace dashboard; every
    // other tab is something the user explicitly opened/created. Keying this
    // off tab identity (not request content) keeps an empty saved request
    // from being mistaken for the welcome screen.
    dashboardDismissed: !dashboard,
    // Transient UI intent, e.g. opening a saved example from the sidebar.
    view: null,
  };
}

// Persisted tab sessions live in localStorage (renderer-only UI state).
function readStoredSession() {
  try {
    if (typeof localStorage === 'undefined') return null;
    return localStorage.getItem(SESSION_KEY);
  } catch {
    return null;
  }
}

const PINNED_PREFIX = 'relay-pinned-requests:';

function readPinned(workspaceId) {
  try {
    if (typeof localStorage === 'undefined') return [];
    const raw = localStorage.getItem(`${PINNED_PREFIX}${workspaceId || 'default'}`);
    const parsed = raw ? JSON.parse(raw) : [];
    return Array.isArray(parsed) ? parsed.filter((id) => typeof id === 'string') : [];
  } catch {
    return [];
  }
}

function writePinned(workspaceId, ids) {
  try {
    if (typeof localStorage === 'undefined') return;
    localStorage.setItem(`${PINNED_PREFIX}${workspaceId || 'default'}`, JSON.stringify(ids));
  } catch {
    /* storage unavailable */
  }
}

// True while a tab is still the untouched blank the app boots with. Used to
// avoid restoring a session over edits made before collections finished loading.
function isPristineTab(tab) {
  return (
    !!tab &&
    !tab.dirty &&
    !tab.sending &&
    !tab.response &&
    !!tab.request &&
    tab.request.url === '' &&
    (tab.request.name || 'Untitled Request') === 'Untitled Request'
  );
}

export default function App() {
  const store = useStore();
  const cloud = useCloudSync(store);
  const network = useNetworkSettings();
  const appearance = useAppearance();
  // Answers MCP tool calls forwarded by the main process and queues approval
  // prompts for non-read actions.
  const mcp = useMcpBridge({ store, cloud, appearance });
  const dialogs = useDialogs();
  const [tabs, setTabs] = useState(() => [newTab(null, { dashboard: true })]);
  const [activeTabId, setActiveTabId] = useState(() => tabs[0].tabId);
  const [pinnedState, setPinnedState] = useState(() => ({
    workspaceId: store.activeWorkspaceId,
    ids: readPinned(store.activeWorkspaceId),
  }));
  const tabsRef = useRef(tabs);
  tabsRef.current = tabs;
  const openWebSocketRef = useRef(null);
  const wsReconnectTimers = useRef(new Map());
  const [saveModal, setSaveModal] = useState(null); // {request}
  const [collectionEditorId, setCollectionEditorId] = useState(null);
  const [validationEditor, setValidationEditor] = useState(null); // { collectionId, nodeId }
  const [envModalId, setEnvModalId] = useState(null);
  const [codeModal, setCodeModal] = useState(null); // {request}
  const [runner, setRunner] = useState(null); // {title, requests, collection}
  const [railView, setRailView] = useState('collections');
  const [docsTarget, setDocsTarget] = useState({ type: 'workspace' });
  const [globalSearch, setGlobalSearch] = useState('');
  const [setVarModal, setSetVarModal] = useState(null); // { value }
  const [editVarModal, setEditVarModal] = useState(null); // { name, scope, value }
  const [varsInRequestOpen, setVarsInRequestOpen] = useState(false);
  const [cookiesOpen, setCookiesOpen] = useState(false);
  const [mockOpen, setMockOpen] = useState(false);
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [appearanceOpen, setAppearanceOpen] = useState(false);
  const [commandOpen, setCommandOpen] = useState(false);
  const [consoleOpen, setConsoleOpen] = useState(false);
  const [consoleEntries, setConsoleEntries] = useState([]);
  const logConsole = useCallback((input, secrets) => {
    const entries = consoleEntriesForSend({ at: new Date().toISOString(), ...maskConsoleInput(input, secrets) });
    setConsoleEntries((prev) => appendConsole(prev, entries));
  }, []);
  const [donationOpen, setDonationOpen] = useState(false);
  const [appPlatform, setAppPlatform] = useState('');
  const [appVersion, setAppVersion] = useState('');
  const [appInfo, setAppInfo] = useState(null);
  const [macUpdate, setMacUpdate] = useState({ busy: false, progress: null, error: '' });
  const [updateStatus, setUpdateStatus] = useState(null);
  const [updatePromptOpen, setUpdatePromptOpen] = useState(false);
  const [updateModalOpen, setUpdateModalOpen] = useState(false);
  const [autoInstallUpdates, setAutoInstallUpdates] = useState(false);
  const [updateChannel, setUpdateChannel] = useState(() => readUpdateChannel(''));
  const updateChannelRef = useRef(updateChannel);
  const autoInstallRef = useRef(false);
  const checkedUpdateChannelRef = useRef('');
  const [cloudAuthOpen, setCloudAuthOpen] = useState(false);

  // Updater status comes from the main process. The preference is renderer
  // state (localStorage) and is pushed to electron-updater on startup.
  useEffect(() => {
    const api = typeof window !== 'undefined' ? window.api : null;
    if (!api?.onUpdaterStatus) return undefined;
    let alive = true;
    let pref = false;
    try {
      pref = localStorage.getItem('relay-auto-install-updates') === '1';
    } catch {
      /* storage disabled */
    }
    setAutoInstallUpdates(pref);
    autoInstallRef.current = pref;
    api.setAutoInstallUpdates?.(pref);
    const isMac = /Mac/i.test(navigator.userAgent || '');
    const applyStatus = (status) => {
      if (!alive || !status) return;
      if (status.channel && status.channel !== updateChannelRef.current) return;
      setUpdateStatus(status);
      const readyForPrompt =
        status.state === 'ready' || (isMac && status.state === 'available');
      if (readyForPrompt) {
        if (!autoInstallRef.current || isMac) setUpdatePromptOpen(true);
      } else if (status.state !== 'downloading') {
        setUpdatePromptOpen(false);
      }
    };
    api.getUpdateStatus?.().then(applyStatus).catch(() => {});
    const unsubscribe = api.onUpdaterStatus(applyStatus);
    return () => {
      alive = false;
      unsubscribe?.();
    };
  }, []);

  useEffect(() => {
    if (!appVersion) return;
    setUpdateChannel(readUpdateChannel(appVersion));
  }, [appVersion]);

  useEffect(() => {
    updateChannelRef.current = updateChannel;
    window.api?.setUpdateChannel?.(updateChannel);
  }, [updateChannel]);

  // Stable is checked by the main process at startup. Beta needs an explicit
  // check after the renderer knows its channel (and on macOS that check goes
  // through the custom installer path, not electron-updater).
  useEffect(() => {
    if (!appInfo?.isPackaged || !appVersion || !appPlatform || updateChannel !== 'beta') return;
    const key = `${appVersion}:${updateChannel}:${appPlatform}`;
    if (checkedUpdateChannelRef.current === key) return;
    checkedUpdateChannelRef.current = key;
    if (updateModalOpen) return;
    const api = typeof window !== 'undefined' ? window.api : null;
    const check =
      appPlatform === 'darwin' && api?.macCheckUpdate
        ? api.macCheckUpdate({ channel: 'beta' })
        : api?.checkForUpdates?.({ channel: 'beta' });
    Promise.resolve(check)
      .then((result) => {
        if (appPlatform === 'darwin' && result?.ok && result.data?.available) {
          setUpdateStatus({ state: 'available', version: result.data.version, channel: 'beta' });
          setUpdatePromptOpen(true);
        }
      })
      .catch(() => {});
  }, [appInfo?.isPackaged, appVersion, updateChannel, appPlatform, updateModalOpen]);

  const changeUpdateChannel = useCallback(
    (channel) => {
      const next = channel === 'beta' ? 'beta' : 'stable';
      setUpdateChannel(next);
      writeUpdateChannel(next);
      window.api?.setUpdateChannel?.(next);
      // Drop any status from the previous channel before re-checking. Without
      // this, a beta result can remain visible after selecting Stable.
      setUpdateStatus(null);
      setUpdatePromptOpen(false);
      if (!appInfo?.isPackaged) return;
      const api = typeof window !== 'undefined' ? window.api : null;
      if (appPlatform === 'darwin' && api?.macCheckUpdate) {
        api
          .macCheckUpdate({ channel: next })
          .then((result) => {
            if (!result?.ok) return;
            setUpdateStatus(
              result.data?.available
                ? { state: 'available', version: result.data.version, channel: next }
                : { state: 'none', channel: next }
            );
          })
          .catch(() => {});
      } else {
        api?.checkForUpdates?.({ channel: next }).catch(() => {});
      }
    },
    [appInfo?.isPackaged, appPlatform]
  );

  const toggleAutoInstallUpdates = useCallback((enabled) => {
    setAutoInstallUpdates(enabled);
    autoInstallRef.current = enabled;
    try {
      localStorage.setItem('relay-auto-install-updates', enabled ? '1' : '0');
    } catch {
      /* storage disabled */
    }
    window.api?.setAutoInstallUpdates?.(enabled);
  }, []);

  const installUpdate = useCallback(() => {
    window.api?.installUpdate?.({ silent: true });
  }, []);

  useEffect(() => {
    const api = typeof window !== 'undefined' ? window.api : null;
    if (!api?.onMacUpdateProgress) return undefined;
    return api.onMacUpdateProgress((progress) => {
      setMacUpdate((previous) => ({ ...previous, progress, error: '' }));
    });
  }, []);

  const installMacUpdate = useCallback(async () => {
    const api = typeof window !== 'undefined' ? window.api : null;
    if (!api?.macInstallUpdate) {
      setMacUpdate({ busy: false, progress: null, error: 'The installer requires the desktop app.' });
      return;
    }
    setMacUpdate({ busy: true, progress: null, error: '' });
    const result = await api.macInstallUpdate({ channel: updateChannel });
    if (!result?.ok) {
      setMacUpdate({
        busy: false,
        progress: null,
        error: result?.error || 'Could not install the update.',
      });
    }
  }, [updateChannel]);

  // Daily reminder. E2E launches set RELAY_DISABLE_DONATION_PROMPT=1 so only
  // the specs that opt in see it; the header button always opens the modal.
  useEffect(() => {
    const api = typeof window !== 'undefined' ? window.api : null;
    if (!api?.getAppInfo) return undefined;
    let alive = true;
    let timer = null;
    (async () => {
      try {
        const info = await api.getAppInfo();
        if (!alive) return;
        setAppInfo(info || null);
        setAppPlatform(info?.platform || '');
        setAppVersion(info?.version || '');
        if (!info?.donationPrompt) return;
        if (!shouldShowDonationPrompt()) return;
        timer = setTimeout(() => {
          if (!alive) return;
          markDonationPromptShown();
          setDonationOpen(true);
        }, 2000);
      } catch {
        /* best-effort: never block startup */
      }
    })();
    return () => {
      alive = false;
      clearTimeout(timer);
    };
  }, []);
  const [devicesOpen, setDevicesOpen] = useState(false);
  const [conflictModalOpen, setConflictModalOpen] = useState(false);
  const [requestSettingsOpen, setRequestSettingsOpen] = useState(false);
  const [commentsOpen, setCommentsOpen] = useState(false);
  const [confluenceSyncCollectionId, setConfluenceSyncCollectionId] = useState(null);

  // Session restore waits for the store: tab requests that live in a
  // collection must be rebuilt from the freshly loaded tree.
  const [rawSession] = useState(readStoredSession);
  const [sessionReady, setSessionReady] = useState(false);
  const restoreStarted = useRef(false);

  const activeTab = tabs.find((t) => t.tabId === activeTabId) || tabs[0];

  // Live sync for the attached workspace: SSE events trigger a throttled pull,
  // and presence is heartbeated for the request currently open.
  const remoteWorkspaceId = store.activeWorkspace?.cloud?.remoteId || null;
  useRealtimeSync({
    workspaceId: remoteWorkspaceId,
    entityId: remoteWorkspaceId ? activeTab?.request?.id ?? null : null,
    syncNow: () => cloud.syncNow(),
  });

  const activeEnv = useMemo(
    () => store.environments.find((e) => e.id === store.activeEnvId) || null,
    [store.environments, store.activeEnvId]
  );

  // Variable lookup for {{token}} tooltips, scoped to the active request's
  // collection. Precedence (highest first): environment > collection > globals.
  const varLookup = useMemo(() => {
    const owning = findRequestCollection(store.collections, activeTab?.request?.id);
    const scoped = [
      ['environment', activeEnv?.variables],
      ['collection', owning?.variables],
      ['globals', store.globals],
    ];
    return (name) => {
      for (const [scope, list] of scoped) {
        const hit = (list || []).find((v) => v.enabled !== false && v.key === name);
        if (hit) return { value: hit.value ?? '', scope };
      }
      return null;
    };
  }, [store.collections, store.globals, activeEnv, activeTab?.request?.id]);

  const updateTab = useCallback((tabId, patch) => {
    setTabs((prev) => prev.map((t) => (t.tabId === tabId ? { ...t, ...patch } : t)));
  }, []);

  const showDashboard = isPristineTab(activeTab) && !activeTab.dashboardDismissed;

  const tourSurface = useMemo(() => {
    if (railView === 'docs') return 'docs';
    if (railView === 'environments') return 'environments';
    if (railView === 'history') return 'history';
    if (railView === 'collections') {
      if (showDashboard) return 'collections';
      const url = activeTab?.request?.url || '';
      if (isWebSocket(url)) return 'websocket';
      if (isMqtt(url)) return 'mqtt';
      if (isSocketIo(url)) return 'socketio';
      if (isGrpc(url)) return 'grpc';
      return 'request';
    }
    return 'global';
  }, [railView, showDashboard, activeTab]);

  const hasUserData = useMemo(() => {
    const workspaces = store.workspaces || [];
    if (workspaces.length > 1) return true;
    return workspaces.some(
      (workspace) =>
        (workspace.collections || []).some((collection) => flattenRequests(collection).length > 0) ||
        (workspace.environments?.length || 0) > 0 ||
        (workspace.globals?.length || 0) > 0 ||
        (workspace.history?.length || 0) > 0
    );
  }, [store.workspaces]);

  const tours = useFeatureTour({
    enabled: appInfo?.featureTours !== false,
    ready: sessionReady && store.loaded && Boolean(appVersion),
    appVersion,
    hasUserData,
    surface: tourSurface,
    context: { cloudSignedIn: Boolean(cloud.signedIn), hasRequest: !showDashboard },
  });

  useEffect(() => {
    if (pinnedState.workspaceId === store.activeWorkspaceId) return;
    setPinnedState({
      workspaceId: store.activeWorkspaceId,
      ids: readPinned(store.activeWorkspaceId),
    });
  }, [pinnedState.workspaceId, store.activeWorkspaceId]);

  useEffect(() => {
    if (pinnedState.workspaceId !== store.activeWorkspaceId) return;
    writePinned(store.activeWorkspaceId, pinnedState.ids);
  }, [pinnedState, store.activeWorkspaceId]);

  const togglePin = useCallback(
    (requestId) => {
      setPinnedState((prev) => {
        if (prev.workspaceId !== store.activeWorkspaceId) return prev;
        const ids = prev.ids.includes(requestId)
          ? prev.ids.filter((id) => id !== requestId)
          : [...prev.ids, requestId];
        return { ...prev, ids };
      });
    },
    [store.activeWorkspaceId]
  );

  const pinnedRequests = useMemo(() => {
    const byId = new Map();
    for (const collection of store.collections) {
      for (const request of flattenRequests(collection)) byId.set(request.id, request);
    }
    return pinnedState.ids.map((id) => byId.get(id)).filter(Boolean);
  }, [pinnedState.ids, store.collections]);

  // Hydrate the per-tab diff history from localStorage when a tab is first
  // opened or restored. The current response is never persisted.
  useEffect(() => {
    const requestId = activeTab?.request?.id;
    if (!requestId || (activeTab.responseHistory || []).length) return;
    const stored = loadResponseHistory(store.activeWorkspaceId, requestId);
    if (stored.length) updateTab(activeTab.tabId, { responseHistory: stored });
  }, [
    activeTab?.tabId,
    activeTab?.request?.id,
    activeTab?.responseHistory,
    store.activeWorkspaceId,
    updateTab,
  ]);

  const startRequest = useCallback(() => {
    updateTab(activeTabId, { dashboardDismissed: true });
  }, [activeTabId, updateTab]);

  const setActiveRequest = useCallback(
    (request) => {
      updateTab(activeTabId, { request, dirty: true });
      // Live-sync: if this request already lives in a collection, reflect the
      // edit in the tree immediately so the sidebar never shows stale data.
      const owning = findRequestCollection(store.collections, request.id);
      if (owning) {
        store.setCollections(updateRequestNode(store.collections, owning.id, request));
      }
    },
    [activeTabId, updateTab, store]
  );

  // Persist mutated variable objects back into the store (env + collection + globals).
  const persistVarMutations = useCallback(
    (envObj, colObj, globObj, owningCollection) => {
      // Functional updates: `store.*` from this closure predates any state the
      // run itself changed (e.g. trusting a collection), and mapping over the
      // stale array would silently revert those changes.
      if (activeEnv) {
        store.setEnvironments((prev) =>
          prev.map((e) =>
            e.id === activeEnv.id ? { ...e, variables: objToVarList(envObj, e.variables) } : e
          )
        );
      } else {
        // No active environment: don't silently drop pm.environment.set /
        // pm.variables.set writes. Fold them into globals so they persist and
        // are visible in the Globals panel.
        for (const [k, v] of Object.entries(envObj)) globObj[k] = v;
      }
      if (owningCollection) {
        store.setCollections((prev) =>
          prev.map((c) =>
            c.id === owningCollection.id
              ? { ...c, variables: objToVarList(colObj, c.variables) }
              : c
          )
        );
      }
      store.setGlobals((prev) => objToVarList(globObj, prev));
    },
    [activeEnv, store]
  );

  // Shared transport (Electron bridge or browser fallback). The request id is
  // forwarded so the main process can abort this exact request; the browser
  // fallback cannot be aborted and ignores it.
  const transport = useCallback(
    (resolvedRequest, requestId) =>
      hasBridge
        ? window.api.sendRequest(resolvedRequest, requestId)
        : browserFallbackSend(resolvedRequest),
    []
  );

  // Open a socket for a ws/wss request. `sending` stays true while the socket
  // is open so RequestPanel's Send button becomes Stop; a close event (local
  // or remote) clears it.
  const openWebSocket = useCallback(
    async (tab, options = {}) => {
      if (!hasBridge || typeof window.api.wsConnect !== 'function') {
        updateTab(tab.tabId, {
          sending: false,
          sendingId: null,
          wsStatus: { state: 'closed', at: Date.now() },
          wsError: 'WebSocket transport is only available in the desktop app.',
        });
        return;
      }

      const sessionId = newRequestId();
      updateTab(tab.tabId, {
        sending: true,
        sendingId: sessionId,
        wsSessionId: sessionId,
        wsStatus: { state: 'connecting', at: Date.now() },
        wsLog: options.reconnect ? tab.wsLog : [],
        wsError: null,
        wsClosedByUser: false,
        wsReconnectAttempts: options.reconnect ? tab.wsReconnectAttempts || 0 : 0,
        response: null,
        testResults: null,
      });

      try {
        const owningCollection = findRequestCollection(store.collections, tab.request.id);
        const chain = findNodePath(store.collections, tab.request.id) || [];
        const vars = buildScopeVars({
          collection: varsToMap(owningCollection?.variables),
          environment: varsToMap(activeEnv),
          globals: varsToMap(store.globals),
        });
        const resolved = resolveRequest(withEffectiveAuth(tab.request, chain), vars);

        const headers = {};
        for (const header of resolved.headers || []) {
          if (header.enabled === false || !header.key) continue;
          headers[header.key] = header.value ?? '';
        }

        const result = await window.api.wsConnect({
          id: sessionId,
          url: buildWebSocketUrl(resolved),
          headers,
          protocols: wsProtocolsFor(tab.request),
          heartbeatMs: tab.wsHeartbeatMs || 0,
        });

        if (!result?.ok) {
          updateTab(tab.tabId, {
            sending: false,
            sendingId: null,
            wsSessionId: null,
            wsStatus: { state: 'closed', at: Date.now() },
            wsError: result?.error || 'WebSocket connection failed',
          });
        }
      } catch (err) {
        updateTab(tab.tabId, {
          sending: false,
          sendingId: null,
          wsSessionId: null,
          wsStatus: { state: 'closed', at: Date.now() },
          wsError: err?.message || String(err),
        });
      }
    },
    [activeEnv, store, updateTab]
  );
  openWebSocketRef.current = openWebSocket;

  const reconnectWebSocket = useCallback(() => {
    const tab = tabs.find((entry) => entry.tabId === activeTabId);
    if (!tab) return;
    openWebSocket(tab, { reconnect: true });
  }, [activeTabId, openWebSocket, tabs]);

  const setWsAutoReconnect = useCallback(
    (enabled) => {
      const tab = tabs.find((entry) => entry.tabId === activeTabId);
      const patch = { wsAutoReconnect: enabled };
      if (!enabled && tab?.wsStatus?.state === 'reconnecting') {
        const timer = wsReconnectTimers.current.get(tab.tabId);
        if (timer) {
          clearTimeout(timer);
          wsReconnectTimers.current.delete(tab.tabId);
        }
        patch.wsStatus = { ...tab.wsStatus, state: 'closed', retryIn: 0 };
      }
      if (tab) {
        setActiveRequest({
          ...tab.request,
          settings: { ...tab.request.settings, wsAutoReconnect: enabled },
        });
      }
      updateTab(activeTabId, patch);
    },
    [activeTabId, setActiveRequest, tabs, updateTab]
  );

  const setWsHeartbeat = useCallback(
    (ms) => {
      const tab = tabs.find((entry) => entry.tabId === activeTabId);
      const value = Number(ms) || 0;
      if (tab) {
        setActiveRequest({
          ...tab.request,
          settings: { ...tab.request.settings, wsHeartbeatMs: value },
        });
      }
      updateTab(activeTabId, { wsHeartbeatMs: value });
    },
    [activeTabId, setActiveRequest, tabs, updateTab]
  );

  // Close a session without waiting for the close event. Used for tab
  // switches/closes, where the tab stops being visible and its state no
  // longer matters.
  const disconnectTabWs = useCallback((tabId, sessionId, reason = '') => {
    if (!sessionId) return;
    if (hasBridge && typeof window.api.wsClose === 'function') {
      try {
        const pending = window.api.wsClose({ id: sessionId });
        if (pending && typeof pending.catch === 'function') pending.catch(() => {});
      } catch {
        /* socket already gone */
      }
    }
    setTabs((prev) =>
      prev.map((tab) =>
        tab.tabId === tabId && tab.wsSessionId === sessionId
          ? {
              ...tab,
              wsSessionId: null,
              sending: false,
              sendingId: null,
              wsClosedByUser: true,
              wsStatus: { state: 'closed', reason, at: Date.now() },
            }
          : tab
      )
    );
  }, []);

  const sendWsFrame = useCallback(
    async (payload) => {
      const tab = tabs.find((t) => t.tabId === activeTabId);
      if (!tab?.wsSessionId || !hasBridge) return false;
      try {
        const result = await window.api.wsSend({ id: tab.wsSessionId, ...payload });
        if (!result?.ok) {
          updateTab(tab.tabId, { wsError: result?.error || 'WebSocket send failed' });
          return false;
        }
        const entry = {
          direction: 'out',
          type: payload.text !== undefined ? 'text' : 'binary',
          ...(payload.text !== undefined
            ? { data: payload.text }
            : { base64: payload.base64 || '' }),
          size: wsFrameSize(payload),
          at: Date.now(),
        };
        setTabs((prev) =>
          prev.map((t) =>
            t.tabId === tab.tabId
              ? { ...t, wsError: null, wsLog: appendWsLog(t.wsLog, entry) }
              : t
          )
        );
        return true;
      } catch (err) {
        updateTab(tab.tabId, { wsError: err?.message || String(err) });
        return false;
      }
    },
    [tabs, activeTabId, updateTab]
  );

  const closeWsConnection = useCallback(async () => {
    const tab = tabs.find((t) => t.tabId === activeTabId);
    if (!tab?.wsSessionId) return;
    const sessionId = tab.wsSessionId;
    updateTab(tab.tabId, {
      wsSessionId: null,
      sending: false,
      sendingId: null,
      wsClosedByUser: true,
      wsStatus: { state: 'closed', reason: 'Closed by user', at: Date.now() },
    });
    if (!hasBridge || typeof window.api.wsClose !== 'function') return;
    try {
      await window.api.wsClose({ id: sessionId });
    } catch {
      /* closing an already-closed socket is a no-op in main */
    }
  }, [tabs, activeTabId, updateTab]);

  // Open an MQTT or Socket.IO session. Both share one tab lifecycle: `sending`
  // keeps Send as Stop while the session is open and the panel renders from
  // streamStatus / streamLog / streamError.
  const openStream = useCallback(
    async (tab, kind) => {
      const api = typeof window !== 'undefined' ? window.api : null;
      const connectFn = kind === 'mqtt' ? api?.mqttConnect : api?.socketIoConnect;
      if (!hasBridge || typeof connectFn !== 'function') {
        updateTab(tab.tabId, {
          sending: false,
          sendingId: null,
          streamStatus: { state: 'closed', at: Date.now() },
          streamError:
            kind === 'mqtt'
              ? 'MQTT transport is only available in the desktop app.'
              : 'Socket.IO transport is only available in the desktop app.',
        });
        return;
      }

      const sessionId = newRequestId();
      updateTab(tab.tabId, {
        sending: true,
        sendingId: sessionId,
        streamKind: kind,
        streamSessionId: sessionId,
        streamUrl: tab.request.url,
        streamStatus: { state: 'connecting', at: Date.now() },
        streamLog: [],
        streamError: null,
        response: null,
        testResults: null,
      });

      try {
        const owningCollection = findRequestCollection(store.collections, tab.request.id);
        const chain = findNodePath(store.collections, tab.request.id) || [];
        const vars = buildScopeVars({
          collection: varsToMap(owningCollection?.variables),
          environment: varsToMap(activeEnv),
          globals: varsToMap(store.globals),
        });
        const resolved = resolveRequest(withEffectiveAuth(tab.request, chain), vars);
        const target = buildWebSocketUrl(resolved);

        const headers = {};
        for (const header of resolved.headers || []) {
          if (header.enabled === false || !header.key) continue;
          headers[header.key] = header.value ?? '';
        }

        const auth = resolved.auth || {};
        let result;
        if (kind === 'mqtt') {
          const username = auth.type === 'basic' ? auth.basic?.username || '' : '';
          const password = auth.type === 'basic' ? auth.basic?.password || '' : '';
          result = await api.mqttConnect({
            id: sessionId,
            url: target,
            username: username || undefined,
            password: password || undefined,
          });
        } else {
          let authPayload;
          if (auth.type === 'bearer' && auth.bearer?.token) {
            authPayload = { token: auth.bearer.token };
          } else if (auth.type === 'basic' && auth.basic?.username) {
            authPayload = {
              username: auth.basic.username,
              password: auth.basic.password || '',
            };
          }
          result = await api.socketIoConnect({
            id: sessionId,
            url: target,
            auth: authPayload,
            headers,
          });
        }

        if (!result?.ok) {
          updateTab(tab.tabId, {
            sending: false,
            sendingId: null,
            streamSessionId: null,
            streamStatus: { state: 'closed', at: Date.now() },
            streamError:
              result?.error ||
              (kind === 'mqtt' ? 'MQTT connection failed' : 'Socket.IO connection failed'),
          });
        }
      } catch (err) {
        updateTab(tab.tabId, {
          sending: false,
          sendingId: null,
          streamSessionId: null,
          streamStatus: { state: 'closed', at: Date.now() },
          streamError: err?.message || String(err),
        });
      }
    },
    [activeEnv, store, updateTab]
  );

  // Close a stream session without waiting for a lifecycle event (tab switch,
  // tab close, URL change). State is cleared locally so a late event is
  // ignored instead of reopening a dead panel.
  const disconnectTabStream = useCallback((tabId, sessionId, kind, reason = '') => {
    if (!sessionId) return;
    const api = typeof window !== 'undefined' ? window.api : null;
    const closeFn = kind === 'mqtt' ? api?.mqttClose : api?.socketIoClose;
    if (typeof closeFn === 'function') {
      try {
        const pending = closeFn({ id: sessionId });
        if (pending && typeof pending.catch === 'function') pending.catch(() => {});
      } catch {
        /* session already gone */
      }
    }
    setTabs((prev) =>
      prev.map((tab) =>
        tab.tabId === tabId && tab.streamSessionId === sessionId
          ? {
              ...tab,
              streamSessionId: null,
              sending: false,
              sendingId: null,
              streamStatus: { state: 'closed', reason, at: Date.now() },
            }
          : tab
      )
    );
  }, []);

  const sendMqttPublish = useCallback(
    async (payload) => {
      const tab = tabs.find((t) => t.tabId === activeTabId);
      if (!tab?.streamSessionId || tab.streamKind !== 'mqtt' || !hasBridge) return false;
      try {
        const result = await window.api.mqttPublish({ id: tab.streamSessionId, ...payload });
        if (!result?.ok) {
          updateTab(tab.tabId, { streamError: result?.error || 'MQTT publish failed' });
          return false;
        }
        const entry = {
          direction: 'out',
          topic: payload.topic,
          ...(payload.base64 !== undefined
            ? { payload: payload.base64, binary: true }
            : { text: payload.payload ?? '' }),
          size: wsFrameSize({ text: payload.payload, base64: payload.base64 }),
          qos: Number(payload.qos) || 0,
          retain: Boolean(payload.retain),
          at: Date.now(),
        };
        setTabs((prev) =>
          prev.map((t) =>
            t.tabId === tab.tabId
              ? { ...t, streamError: null, streamLog: appendWsLog(t.streamLog, entry) }
              : t
          )
        );
        return true;
      } catch (err) {
        updateTab(tab.tabId, { streamError: err?.message || String(err) });
        return false;
      }
    },
    [tabs, activeTabId, updateTab]
  );

  const sendMqttSubscribe = useCallback(
    async (topic, qos) => {
      const tab = tabs.find((t) => t.tabId === activeTabId);
      if (!tab?.streamSessionId || tab.streamKind !== 'mqtt' || !hasBridge) return false;
      try {
        const result = await window.api.mqttSubscribe({ id: tab.streamSessionId, topic, qos });
        if (!result?.ok) {
          updateTab(tab.tabId, { streamError: result?.error || 'MQTT subscribe failed' });
          return false;
        }
        updateTab(tab.tabId, { streamError: null });
        return true;
      } catch (err) {
        updateTab(tab.tabId, { streamError: err?.message || String(err) });
        return false;
      }
    },
    [tabs, activeTabId, updateTab]
  );

  const sendMqttUnsubscribe = useCallback(
    async (topic) => {
      const tab = tabs.find((t) => t.tabId === activeTabId);
      if (!tab?.streamSessionId || tab.streamKind !== 'mqtt' || !hasBridge) return false;
      try {
        const result = await window.api.mqttUnsubscribe({ id: tab.streamSessionId, topic });
        if (!result?.ok) {
          updateTab(tab.tabId, { streamError: result?.error || 'MQTT unsubscribe failed' });
          return false;
        }
        updateTab(tab.tabId, { streamError: null });
        return true;
      } catch (err) {
        updateTab(tab.tabId, { streamError: err?.message || String(err) });
        return false;
      }
    },
    [tabs, activeTabId, updateTab]
  );

  const sendSocketIoEmit = useCallback(
    async (event, args) => {
      const tab = tabs.find((t) => t.tabId === activeTabId);
      if (!tab?.streamSessionId || tab.streamKind !== 'socketio' || !hasBridge) return false;
      try {
        const result = await window.api.socketIoEmit({
          id: tab.streamSessionId,
          event,
          args,
        });
        if (!result?.ok) {
          updateTab(tab.tabId, { streamError: result?.error || 'Socket.IO emit failed' });
          return false;
        }
        const entry = { direction: 'out', event, args, size: jsonSize(args), at: Date.now() };
        setTabs((prev) =>
          prev.map((t) =>
            t.tabId === tab.tabId
              ? { ...t, streamError: null, streamLog: appendWsLog(t.streamLog, entry) }
              : t
          )
        );
        return true;
      } catch (err) {
        updateTab(tab.tabId, { streamError: err?.message || String(err) });
        return false;
      }
    },
    [tabs, activeTabId, updateTab]
  );

  const closeStreamConnection = useCallback(async () => {
    const tab = tabs.find((t) => t.tabId === activeTabId);
    if (!tab?.streamSessionId) return;
    const sessionId = tab.streamSessionId;
    const kind = tab.streamKind;
    updateTab(tab.tabId, {
      streamSessionId: null,
      sending: false,
      sendingId: null,
      streamStatus: { state: 'closed', reason: 'Closed by user', at: Date.now() },
    });
    const api = typeof window !== 'undefined' ? window.api : null;
    const closeFn = kind === 'mqtt' ? api?.mqttClose : api?.socketIoClose;
    if (typeof closeFn !== 'function') return;
    try {
      await closeFn({ id: sessionId });
    } catch {
      /* closing an already-closed session is a no-op in main */
    }
  }, [tabs, activeTabId, updateTab]);

  // ---- gRPC ----
  // Send is a unary call. The result is mapped into the normal response shape
  // so diagnostics still work; no pre-request/test scripts run for gRPC.
  const sendGrpcUnary = useCallback(
    async (tab) => {
      const api = typeof window !== 'undefined' ? window.api : null;
      const missing = grpcMissingField(tab.request);
      if (missing) {
        updateTab(tab.tabId, {
          response: { ok: false, error: missing, timeMs: 0 },
          testResults: null,
          grpcError: missing,
        });
        return;
      }
      if (!api || typeof api.grpcInvoke !== 'function') {
        updateTab(tab.tabId, {
          response: {
            ok: false,
            error: 'gRPC is only available in the desktop app.',
            timeMs: 0,
          },
          testResults: null,
        });
        return;
      }

      const requestId = newRequestId();
      updateTab(tab.tabId, {
        sending: true,
        sendingId: requestId,
        response: null,
        testResults: null,
        grpcError: null,
      });

      try {
        const result = await api.grpcInvoke(grpcPayloadFor(tab.request));
        if (result?.ok) {
          const body = JSON.stringify(result.response ?? {});
          updateTab(tab.tabId, {
            response: {
              ok: true,
              status: 0,
              statusText: 'gRPC',
              headers: Array.isArray(result.metadata) ? result.metadata : [],
              body,
              contentType: 'application/json',
              timeMs: result.durationMs ?? 0,
              size: body.length,
              sent: {
                method: 'GRPC',
                url: tab.request.url,
                headers: [],
                body: tab.request.grpc?.message ?? '',
              },
            },
            testResults: null,
          });
        } else {
          updateTab(tab.tabId, {
            response: {
              ok: false,
              error: result?.error || 'gRPC call failed',
              timeMs: result?.durationMs ?? 0,
            },
            testResults: null,
          });
        }
      } catch (err) {
        updateTab(tab.tabId, {
          response: { ok: false, error: err?.message || String(err), timeMs: 0 },
          testResults: null,
        });
      } finally {
        updateTab(tab.tabId, { sending: false, sendingId: null });
      }
    },
    [updateTab]
  );

  const startGrpcStream = useCallback(
    async (tab) => {
      const api = typeof window !== 'undefined' ? window.api : null;
      const missing = grpcMissingField(tab.request);
      if (missing) {
        updateTab(tab.tabId, { grpcError: missing });
        return;
      }
      if (!api || typeof api.grpcStreamStart !== 'function') {
        updateTab(tab.tabId, {
          grpcError: 'gRPC streaming is only available in the desktop app.',
        });
        return;
      }

      const sessionId = newRequestId();
      updateTab(tab.tabId, {
        sending: true,
        sendingId: sessionId,
        grpcStreamId: sessionId,
        grpcLog: [],
        grpcError: null,
        response: null,
        testResults: null,
      });

      try {
        const result = await api.grpcStreamStart({
          id: sessionId,
          ...grpcPayloadFor(tab.request),
        });
        if (!result?.ok) {
          updateTab(tab.tabId, {
            sending: false,
            sendingId: null,
            grpcStreamId: null,
            grpcError: result?.error || 'Could not start the stream',
          });
        }
      } catch (err) {
        updateTab(tab.tabId, {
          sending: false,
          sendingId: null,
          grpcStreamId: null,
          grpcError: err?.message || String(err),
        });
      }
    },
    [updateTab]
  );

  const sendGrpcStreamMessage = useCallback(
    async (message) => {
      const tab = tabs.find((entry) => entry.tabId === activeTabId);
      if (!tab?.grpcStreamId) return false;
      const api = typeof window !== 'undefined' ? window.api : null;
      if (!api || typeof api.grpcStreamSend !== 'function') return false;
      try {
        const result = await api.grpcStreamSend({ id: tab.grpcStreamId, message });
        if (!result?.ok) {
          updateTab(tab.tabId, { grpcError: result?.error || 'Could not send message' });
          return false;
        }
        updateTab(tab.tabId, {
          grpcError: null,
          grpcLog: appendWsLog(tab.grpcLog, {
            type: 'sent',
            message: result.message,
            at: Date.now(),
          }),
        });
        return true;
      } catch (err) {
        updateTab(tab.tabId, { grpcError: err?.message || String(err) });
        return false;
      }
    },
    [tabs, activeTabId, updateTab]
  );

  const endGrpcStream = useCallback(async () => {
    const tab = tabs.find((entry) => entry.tabId === activeTabId);
    if (!tab?.grpcStreamId) return false;
    const api = typeof window !== 'undefined' ? window.api : null;
    if (!api || typeof api.grpcStreamEnd !== 'function') return false;
    try {
      const result = await api.grpcStreamEnd(tab.grpcStreamId);
      if (!result?.ok) {
        updateTab(tab.tabId, { grpcError: result?.error || 'Could not end the stream' });
        return false;
      }
      return true;
    } catch (err) {
      updateTab(tab.tabId, { grpcError: err?.message || String(err) });
      return false;
    }
  }, [tabs, activeTabId, updateTab]);

  // Stop an open stream locally *and* in main. `reason` lands in the log so a
  // cancelled stream never looks like a server-side end.
  const cancelGrpcStream = useCallback((tabId, sessionId, reason = 'Cancelled') => {
    if (!sessionId) return;
    const api = typeof window !== 'undefined' ? window.api : null;
    if (api && typeof api.grpcStreamCancel === 'function') {
      try {
        const pending = api.grpcStreamCancel(sessionId);
        pending?.catch?.(() => {});
      } catch {
        /* already gone in main */
      }
    }
    setTabs((prev) =>
      prev.map((tab) =>
        tab.tabId === tabId && tab.grpcStreamId === sessionId
          ? {
              ...tab,
              grpcStreamId: null,
              sending: false,
              sendingId: null,
              grpcLog: appendWsLog(tab.grpcLog, {
                type: 'end',
                status: { code: 1, details: reason },
                at: Date.now(),
              }),
            }
          : tab
      )
    );
  }, []);

  // Cancel whatever this tab is currently sending. A socket is closed; an
  // HTTP request is aborted by its request id.
  const abort = useCallback(async () => {
    const tab = tabs.find((t) => t.tabId === activeTabId);
    if (!tab) return;
    if (tab.wsSessionId) {
      await closeWsConnection();
      return;
    }
    if (tab.streamSessionId) {
      await closeStreamConnection();
      return;
    }
    if (tab.grpcStreamId) {
      cancelGrpcStream(tab.tabId, tab.grpcStreamId, 'Cancelled');
      return;
    }
    if (!tab.sendingId || !hasBridge) return;
    try {
      await window.api.abortRequest(tab.sendingId);
    } catch {
      /* a request that already finished cannot be aborted */
    }
  }, [tabs, activeTabId, closeWsConnection, closeStreamConnection, cancelGrpcStream]);

  // One subscription fans socket events out by session id, so each session
  // has exactly one listener regardless of how many tabs are open.
  useEffect(() => {
    const api = typeof window !== 'undefined' ? window.api : null;
    if (!api || typeof api.onWsEvent !== 'function') return undefined;

    let disposed = false;
    const unsubscribe = api.onWsEvent((payload) => {
      if (disposed) return;
      const { id, event } = payload || {};
      if (!id || !event) return;
      setTabs((prev) =>
        prev.map((tab) => {
          if (tab.wsSessionId !== id) return tab;
          if (event.type === 'open') {
            const timer = wsReconnectTimers.current.get(tab.tabId);
            if (timer) {
              clearTimeout(timer);
              wsReconnectTimers.current.delete(tab.tabId);
            }
            return {
              ...tab,
              wsStatus: { state: 'open', at: event.at },
              wsReconnectAttempts: 0,
              wsError: null,
            };
          }
          if (event.type === 'text' || event.type === 'binary') {
            return {
              ...tab,
              wsLog: appendWsLog(tab.wsLog, { direction: 'in', ...event }),
            };
          }
          if (event.type === 'ping' || event.type === 'pong') {
            return {
              ...tab,
              wsLog: appendWsLog(tab.wsLog, {
                direction: 'sys',
                type: 'system',
                data: event.type,
                size: 0,
                at: event.at,
              }),
            };
          }
          if (event.type === 'close') {
            const attempts = tab.wsReconnectAttempts || 0;
            const canRetry =
              tab.wsAutoReconnect !== false &&
              !tab.wsClosedByUser &&
              event.code !== 1000 &&
              attempts < 5;
            if (canRetry) {
              const attempt = attempts + 1;
              const delay = Math.min(30000, 1000 * 2 ** attempt);
              const timer = setTimeout(() => {
                wsReconnectTimers.current.delete(tab.tabId);
                const current = tabsRef.current.find((entry) => entry.tabId === tab.tabId);
                if (
                  !current ||
                  current.wsSessionId ||
                  current.wsClosedByUser ||
                  current.wsAutoReconnect === false
                ) {
                  return;
                }
                openWebSocketRef.current?.(current, { reconnect: true });
              }, delay);
              wsReconnectTimers.current.set(tab.tabId, timer);
              return {
                ...tab,
                wsSessionId: null,
                sending: false,
                sendingId: null,
                wsReconnectAttempts: attempt,
                wsStatus: {
                  state: 'reconnecting',
                  code: event.code,
                  reason: event.reason,
                  at: event.at,
                  retryIn: delay,
                },
              };
            }
            return {
              ...tab,
              wsSessionId: null,
              sending: false,
              sendingId: null,
              wsStatus: {
                state: 'closed',
                code: event.code,
                reason: event.reason,
                at: event.at,
              },
            };
          }
          if (event.type === 'error') {
            return { ...tab, wsError: event.message };
          }
          return tab;
        })
      );
    });

    return () => {
      disposed = true;
      if (typeof unsubscribe === 'function') unsubscribe();
    };
  }, []);

  useEffect(
    () => () => {
      for (const timer of wsReconnectTimers.current.values()) clearTimeout(timer);
      wsReconnectTimers.current.clear();
    },
    []
  );

  // MQTT session events. Same fan-out pattern as WebSocket; the stream fields
  // are separate so the WebSocket path stays untouched.
  useEffect(() => {
    const api = typeof window !== 'undefined' ? window.api : null;
    if (!api || typeof api.onMqttEvent !== 'function') return undefined;

    let disposed = false;
    const unsubscribe = api.onMqttEvent((payload) => {
      if (disposed) return;
      const { id, event } = payload || {};
      if (!id || !event) return;
      setTabs((prev) =>
        prev.map((tab) => {
          if (tab.streamSessionId !== id || tab.streamKind !== 'mqtt') return tab;
          if (event.type === 'connect') {
            return {
              ...tab,
              streamStatus: {
                state: 'open',
                clientId: event.clientId,
                at: event.at,
              },
            };
          }
          if (event.type === 'message') {
            return {
              ...tab,
              streamLog: appendWsLog(tab.streamLog, { direction: 'in', ...event }),
            };
          }
          if (event.type === 'error') {
            return { ...tab, streamError: event.message };
          }
          if (event.type === 'close') {
            return {
              ...tab,
              streamSessionId: null,
              sending: false,
              sendingId: null,
              streamStatus: { state: 'closed', reason: event.reason, at: event.at },
            };
          }
          return tab;
        })
      );
    });

    return () => {
      disposed = true;
      if (typeof unsubscribe === 'function') unsubscribe();
    };
  }, []);

  // Socket.IO session events.
  useEffect(() => {
    const api = typeof window !== 'undefined' ? window.api : null;
    if (!api || typeof api.onSocketIoEvent !== 'function') return undefined;

    let disposed = false;
    const unsubscribe = api.onSocketIoEvent((payload) => {
      if (disposed) return;
      const { id, event } = payload || {};
      if (!id || !event) return;
      setTabs((prev) =>
        prev.map((tab) => {
          if (tab.streamSessionId !== id || tab.streamKind !== 'socketio') return tab;
          if (event.type === 'connect') {
            return {
              ...tab,
              streamStatus: {
                state: 'open',
                socketId: event.socketId,
                transport: event.transport,
                at: event.at,
              },
            };
          }
          if (event.type === 'message') {
            return {
              ...tab,
              streamLog: appendWsLog(tab.streamLog, { direction: 'in', ...event }),
            };
          }
          if (event.type === 'error') {
            return { ...tab, streamError: event.message };
          }
          if (event.type === 'disconnect') {
            return {
              ...tab,
              streamSessionId: null,
              sending: false,
              sendingId: null,
              streamStatus: { state: 'closed', reason: event.reason, at: event.at },
            };
          }
          return tab;
        })
      );
    });

    return () => {
      disposed = true;
      if (typeof unsubscribe === 'function') unsubscribe();
    };
  }, []);

  // gRPC stream events, keyed by the renderer-generated stream id. A terminal
  // event clears the id so the Send button returns to its normal state.
  useEffect(() => {
    const api = typeof window !== 'undefined' ? window.api : null;
    if (!api || typeof api.onGrpcEvent !== 'function') return undefined;

    let disposed = false;
    const unsubscribe = api.onGrpcEvent((payload) => {
      if (disposed) return;
      const { id, event } = payload || {};
      if (!id || !event) return;
      setTabs((prev) =>
        prev.map((tab) => {
          if (tab.grpcStreamId !== id) return tab;
          if (
            event.type === 'data' ||
            event.type === 'sent' ||
            event.type === 'end' ||
            event.type === 'error'
          ) {
            return { ...tab, grpcLog: appendWsLog(tab.grpcLog, event) };
          }
          return tab;
        })
      );
      if (event.type === 'end' || event.type === 'error') {
        setTabs((prev) =>
          prev.map((tab) =>
            tab.grpcStreamId === id
              ? {
                  ...tab,
                  grpcStreamId: null,
                  sending: false,
                  sendingId: null,
                  grpcError: event.type === 'error' ? event.message : tab.grpcError,
                }
              : tab
          )
        );
      }
    });

    return () => {
      disposed = true;
      if (typeof unsubscribe === 'function') unsubscribe();
    };
  }, []);

  // Switching tabs disconnects the socket that tab owned: the conversation is
  // no longer on screen, and keeping it open would leak a session.
  const previousActiveTabRef = useRef(activeTabId);
  useEffect(() => {
    const previous = previousActiveTabRef.current;
    previousActiveTabRef.current = activeTabId;
    if (previous === activeTabId) return;
    const tab = tabs.find((t) => t.tabId === previous);
    if (tab?.wsSessionId) disconnectTabWs(previous, tab.wsSessionId, 'Tab switched');
    if (tab?.streamSessionId) {
      disconnectTabStream(previous, tab.streamSessionId, tab.streamKind, 'Tab switched');
    }
    if (tab?.grpcStreamId) {
      cancelGrpcStream(tab.tabId, tab.grpcStreamId, 'Tab switched');
    }
  }, [activeTabId, tabs, disconnectTabWs, disconnectTabStream, cancelGrpcStream]);

  // Editing a connected request's URL into an HTTP one ends the socket too.
  useEffect(() => {
    if (!activeTab?.wsSessionId) return;
    if (isWebSocket(activeTab.request.url)) return;
    disconnectTabWs(activeTab.tabId, activeTab.wsSessionId, 'URL changed');
  }, [activeTab?.tabId, activeTab?.request.url, activeTab?.wsSessionId, disconnectTabWs]);

  // Same rule for MQTT/Socket.IO: editing the connected URL (any edit, not
  // only a scheme change) ends the session so the panel never outlives it.
  useEffect(() => {
    if (!activeTab?.streamSessionId) return;
    if (activeTab.streamUrl === activeTab.request.url) return;
    disconnectTabStream(
      activeTab.tabId,
      activeTab.streamSessionId,
      activeTab.streamKind,
      'URL changed'
    );
  }, [
    activeTab?.tabId,
    activeTab?.request.url,
    activeTab?.streamSessionId,
    activeTab?.streamUrl,
    activeTab?.streamKind,
    disconnectTabStream,
  ]);

  const send = useCallback(async () => {
    const tab = tabs.find((t) => t.tabId === activeTabId);
    if (!tab || !tab.request.url.trim() || tab.sending) return;

    // gRPC uses Send for a unary call; server streaming is started from the
    // panel's Stream button.
    if (isGrpc(tab.request.url)) {
      await sendGrpcUnary(tab);
      return;
    }

    // WebSocket requests share the Send button but not the HTTP pipeline.
    if (isWebSocket(tab.request.url)) {
      await openWebSocket(tab);
      return;
    }

    // MQTT and Socket.IO use the same Send-as-connect lifecycle.
    if (isMqtt(tab.request.url)) {
      await openStream(tab, 'mqtt');
      return;
    }
    if (isSocketIo(tab.request.url)) {
      await openStream(tab, 'socketio');
      return;
    }

    const requestId = newRequestId();
    const previousSnapshot = responseSnapshot(tab.response);
    const responseHistory = previousSnapshot
      ? [...(tab.responseHistory || []), previousSnapshot].slice(-RESPONSE_HISTORY_LIMIT)
      : tab.responseHistory || [];
    if (tab.request?.id) {
      saveResponseHistory(store.activeWorkspaceId, tab.request.id, responseHistory);
    }
    updateTab(activeTabId, {
      sending: true,
      sendingId: requestId,
      response: null,
      responseHistory,
      testResults: null,
    });

    try {
      const owningCollection = findRequestCollection(store.collections, tab.request.id);
      const chain = findNodePath(store.collections, tab.request.id) || [];

      // React state is the plaintext source of truth (see useStore); disk is
      // the only place ciphertext lives. Collect known secret values for
      // masking before scripts can emit them.
      const secretPlaintexts = collectSecretValues(
        activeEnv?.variables,
        owningCollection?.variables,
        store.globals
      );

      // Mutable scope objects for scripts to read/write. `local` is per
      // execution only; single sends have no runner data row.
      const scriptContext = {
        local: {},
        iterationData: {},
        environment: varsToMap(activeEnv),
        collection: varsToMap(owningCollection?.variables),
        globals: varsToMap(store.globals),
      };

      // Ancestors' scripts run outside-in, then the request's own script.
      const preScript = combinedPreRequest(tab.request, chain);
      const testScript = combinedTests(tab.request, chain);

      // Trust gate: imported collections are untrusted until the user allows
      // their scripts to run. Ask once, then remember the choice.
      let trusted = owningCollection ? owningCollection.scriptsTrusted !== false : true;
      let scriptsSkipped = false;
      if (!trusted && (preScript || testScript)) {
        const allow = await dialogs.confirm(
          `Run scripts from “${owningCollection.name}”? Scripts can read and change variables and send requests.`,
          { title: 'Trust scripts', okLabel: 'Run scripts' }
        );
        if (allow) {
          trusted = true;
          store.setCollections(
            store.collections.map((c) =>
              c.id === owningCollection.id ? { ...c, scriptsTrusted: true } : c
            )
          );
        } else {
          scriptsSkipped = true;
        }
      }

      // 1. Pre-request script: collection, folders, then the request's.
      //    Scripts get pm.request and may mutate its body/headers/url/method.
      const pre = scriptsSkipped
        ? { ran: false, logs: [] }
        : await runPreRequest(preScript, scriptContext, tab.request, { trusted });
      if (pre.error) {
        logConsole(
          {
            preLogs: [...(pre.logs || []), { level: 'error', text: `Pre-request script error: ${pre.error}` }],
            preSent: pre.sentRequests,
          },
          secretPlaintexts
        );
        updateTab(activeTabId, {
          response: { ok: false, error: `Pre-request script error: ${pre.error}`, timeMs: 0 },
          testResults: null,
        });
        return;
      }

      // Apply any pm.request.* mutations the pre-request script made.
      const effectiveRequest = applyRequestPatch(tab.request, pre.requestPatch);

      // 2. Resolve inherited auth, then variables.
      //    Scopes: local > iteration data > environment > collection > globals.
      const vars = buildScopeVars(scriptContext);
      const withAuth = withEffectiveAuth(effectiveRequest, chain);
      // Unknown tokens are left verbatim (Postman behaviour) but surfaced in
      // the Console tab so a typo does not silently send "{{tokn}}".
      const unresolved = new Set();
      const resolved = resolveRequest(withAuth, vars, {
        onUnresolved: (name, meta) =>
          unresolved.add(meta?.dynamic ? `{{$${name}}}` : `{{${name}}}`),
      });

      // 3. Send. A rejected IPC call (bridge failure) becomes an error response
      //    so the panel can render it like any other failure.
      let result;
      try {
        result = await transport(resolved, requestId);
      } catch (err) {
        result = { ok: false, error: err?.message || String(err), timeMs: 0 };
      }

      // 4. Test script: collection tests run first, then the request's.
      //    Aborted/timed-out requests must not record a test failure.
      const cancelled =
        result &&
        !result.ok &&
        (result.code === 'ABORT_ERR' || result.code === 'ETIMEDOUT');
      const testResults = cancelled || scriptsSkipped
        ? { ran: false, results: [], logs: [] }
        : await runTests(testScript, result, scriptContext, resolved, { trusted });

      // 5. Persist any variable mutations from pre-request + tests. Local is
      //    intentionally not persisted.
      persistVarMutations(
        scriptContext.environment,
        scriptContext.collection,
        scriptContext.globals,
        owningCollection
      );

      // Console output from both script phases, with known secret values masked.
      const consoleLogs = [
        ...(scriptsSkipped
          ? [{ level: 'log', text: 'Scripts skipped: collection not trusted' }]
          : []),
        ...(pre.logs || []),
        ...(testResults.logs || []),
        ...[...unresolved].map((token) => ({
          level: 'warn',
          text: `Unresolved variable ${token}`,
        })),
      ].map((entry) => maskLogEntry(entry, secretPlaintexts));
      const maskedTestResults =
        testResults && Array.isArray(testResults.logs)
          ? {
              ...testResults,
              logs: testResults.logs.map((entry) => maskLogEntry(entry, secretPlaintexts)),
              visualizer: maskVisualizer(testResults.visualizer, secretPlaintexts),
            }
          : testResults;
      const maskedSent = maskSentView(result?.sent, secretPlaintexts);
      const responseWithDiag =
        result && typeof result === 'object'
          ? { ...result, sent: maskedSent, consoleLogs }
          : result;

      updateTab(activeTabId, { response: responseWithDiag, testResults: maskedTestResults });
      logConsole(
        {
          preLogs: [
            ...(scriptsSkipped ? [{ level: 'log', text: 'Scripts skipped: collection not trusted' }] : []),
            ...(pre.logs || []),
          ],
          preSent: pre.sentRequests,
          warnings: [...unresolved].map((token) => ({ level: 'warn', text: `Unresolved variable ${token}` })),
          request: { method: resolved.method, url: resolved.url },
          result: responseWithDiag,
          testSent: testResults?.sentRequests,
          testLogs: maskedTestResults?.logs || [],
        },
        secretPlaintexts
      );
      const currentSnapshot = responseSnapshot(responseWithDiag);
      if (tab.request?.id && currentSnapshot) {
        saveResponseHistory(
          store.activeWorkspaceId,
          tab.request.id,
          [...responseHistory, currentSnapshot].slice(-RESPONSE_HISTORY_LIMIT)
        );
      }

      store.addHistory({
        id: `h_${Date.now()}`,
        at: new Date().toISOString(),
        method: resolved.method,
        url: result.ok && result.sent ? maskedSent.url : resolved.url,
        status: result.ok ? result.status : null,
        ok: result.ok,
        snapshot: tab.request,
        sent: result.ok ? maskedSent : null,
      });
    } finally {
      updateTab(activeTabId, { sending: false, sendingId: null });
    }
  }, [tabs, activeTabId, activeEnv, store, updateTab, persistVarMutations, logConsole, transport, dialogs, openWebSocket, openStream, sendGrpcUnary]);

  const showCode = useCallback(() => {
    const tab = tabs.find((t) => t.tabId === activeTabId);
    if (!tab) return;
    const owningCollection = findRequestCollection(store.collections, tab.request.id);
    const chain = findNodePath(store.collections, tab.request.id) || [];
    const fullVars = buildScopeVars({
      collection: varsToMap(owningCollection?.variables),
      environment: varsToMap(activeEnv),
      globals: varsToMap(store.globals),
    });
    const safeVars = buildScopeVars({
      collection: safeVarsToMap(owningCollection?.variables),
      environment: safeVarsToMap(activeEnv?.variables),
      globals: safeVarsToMap(store.globals),
    });
    const base = withEffectiveAuth(tab.request, chain);
    const safeRequest = resolveRequest(
      { ...base, auth: redactAuthForCode(base.auth) },
      safeVars
    );
    const fullRequest = resolveRequest(base, fullVars);
    setCodeModal({
      request: safeRequest,
      fullRequest,
      hasSecrets:
        hasSecretRows(owningCollection?.variables, activeEnv?.variables, store.globals) ||
        hasSecretAuth(base.auth),
    });
  }, [tabs, activeTabId, activeEnv, store]);

  const openRunner = useCallback(
    (collectionId, folderId) => {
      const collection = store.collections.find((c) => c.id === collectionId);
      if (!collection) return;
      const container = folderId ? findFolder(collection, folderId) : collection;
      if (!container) return;
      const requests = flattenRequests(container);
      setRunner({
        title: folderId ? container.name : collection.name,
        requests,
        collection,
        // [collection, ...folders] so folder scripts/auth apply during a run.
        chain: folderId
          ? findNodePath(store.collections, folderId) || [collection]
          : [collection],
      });
    },
    [store.collections]
  );

  // Persist variable mutations produced by a completed run.
  const persistRunScopes = useCallback(
    (scopes, collection) => {
      if (activeEnv) {
        store.setEnvironments((prev) =>
          prev.map((e) =>
            e.id === activeEnv.id ? { ...e, variables: objToVarList(scopes.environment, e.variables) } : e
          )
        );
      } else {
        // No active environment: fold env-scope writes into globals so they persist.
        for (const [k, v] of Object.entries(scopes.environment || {})) scopes.globals[k] = v;
      }
      if (collection) {
        store.setCollections((prev) =>
          prev.map((c) =>
            c.id === collection.id ? { ...c, variables: objToVarList(scopes.collection, c.variables) } : c
          )
        );
      }
      if (scopes.globals) store.setGlobals((prev) => objToVarList(scopes.globals, prev));
    },
    [activeEnv, store]
  );

  // Save the current response as a named example on the active request.
  const saveExample = useCallback(
    async (response) => {
      if (!response || !response.ok) return;
      const tab = tabs.find((t) => t.tabId === activeTabId);
      if (!tab) return;
      const name = await dialogs.prompt('Example name', 'New Example', {
        title: 'Save Example',
        okLabel: 'Save',
      });
      if (name == null) return;
      const example = {
        id: uid('ex'),
        name: name || 'Example',
        savedAt: new Date().toISOString(),
        request: {
          method: tab.request.method,
          url: tab.request.url,
          headers: tab.request.headers,
          body: tab.request.body,
        },
        response: {
          status: response.status,
          statusText: response.statusText,
          headers: response.headers,
          body: response.body,
          contentType: response.contentType,
        },
      };
      const nextReq = { ...tab.request, examples: [...(tab.request.examples || []), example] };
      updateTab(activeTabId, { request: nextReq });
      const owning = findRequestCollection(store.collections, nextReq.id);
      if (owning) store.setCollections(updateRequestNode(store.collections, owning.id, nextReq));
    },
    [tabs, activeTabId, store, updateTab, dialogs]
  );

  const openEditVariable = useCallback(
    (name) => {
      const hit = varLookup(name);
      const owning = activeTab?.request?.id
        ? findRequestCollection(store.collections, activeTab.request.id)
        : null;
      const options = [
        {
          value: 'environment',
          label: activeEnv
            ? `Environment — ${activeEnv.name}`
            : 'Environment (none active)',
          disabled: !activeEnv,
        },
        {
          value: 'collection',
          label: owning
            ? `Collection — ${owning.name}`
            : 'Collection (save request first)',
          disabled: !owning,
        },
        { value: 'globals', label: 'Globals' },
      ];
      setEditVarModal({
        name,
        scope: hit?.scope || options.find((option) => !option.disabled)?.value || 'globals',
        value: hit?.value || '',
        scopeEditable: !hit,
        scopeOptions: options,
      });
    },
    [varLookup, activeEnv, activeTab?.request?.id, store.collections]
  );

  // Open the "Set as variable" dialog for a selected string. Selecting a
  // complete {{name}} token edits/creates that variable directly.
  const openSetVariable = useCallback(
    (value) => {
      const v = (value || '').trim();
      if (!v) return;
      const token = v.match(/^\{\{\s*([\w.-]+)\s*\}\}$/);
      if (token) {
        openEditVariable(token[1]);
        return;
      }
      setSetVarModal({ value: v });
    },
    [openEditVariable]
  );

  const doEditVariable = useCallback(
    ({ name, scope, value }) => {
      if (scope === 'environment' && activeEnv) {
        store.setEnvironments(
          store.environments.map((e) =>
            e.id === activeEnv.id
              ? { ...e, variables: upsertVar(e.variables, name, value) }
              : e
          )
        );
      } else if (scope === 'collection') {
        const tab = tabs.find((t) => t.tabId === activeTabId);
        const owning = tab && findRequestCollection(store.collections, tab.request.id);
        if (owning) {
          store.setCollections(
            store.collections.map((c) =>
              c.id === owning.id
                ? { ...c, variables: upsertVar(c.variables, name, value) }
                : c
            )
          );
        } else {
          store.setGlobals(upsertVar(store.globals, name, value));
        }
      } else {
        store.setGlobals(upsertVar(store.globals, name, value));
      }
      setEditVarModal(null);
    },
    [activeEnv, store, tabs, activeTabId]
  );

  // Persist a new variable into the chosen scope.
  const doSetVariable = useCallback(
    ({ key, value, scope }) => {
      if (scope === 'environment' && activeEnv) {
        store.setEnvironments(
          store.environments.map((e) =>
            e.id === activeEnv.id
              ? { ...e, variables: upsertVar(e.variables, key, value) }
              : e
          )
        );
      } else if (scope === 'collection') {
        const tab = tabs.find((t) => t.tabId === activeTabId);
        const owning = tab && findRequestCollection(store.collections, tab.request.id);
        if (owning) {
          store.setCollections(
            store.collections.map((c) =>
              c.id === owning.id
                ? { ...c, variables: upsertVar(c.variables, key, value) }
                : c
            )
          );
        } else {
          store.setGlobals(upsertVar(store.globals, key, value));
        }
      } else {
        store.setGlobals(upsertVar(store.globals, key, value));
      }
      setSetVarModal(null);
    },
    [activeEnv, store, tabs, activeTabId]
  );

  // Save: if the request already lives in a collection, update in place.
  // Otherwise open the Save dialog to pick a destination.
  const save = useCallback(() => {
    const tab = tabs.find((t) => t.tabId === activeTabId);
    if (!tab) return;
    const owning = findRequestCollection(store.collections, tab.request.id);
    if (owning) {
      store.setCollections(updateRequestNode(store.collections, owning.id, tab.request));
      updateTab(activeTabId, { dirty: false });
    } else {
      setSaveModal({ request: tab.request });
    }
  }, [tabs, activeTabId, store, updateTab]);

  const doSaveToDestination = useCallback(
    ({ name, collectionId, folderId }) => {
      const tab = tabs.find((t) => t.tabId === activeTabId);
      if (!tab) return;
      const req = { ...tab.request, name };
      const { collections: next, node } = addRequest(store.collections, collectionId, folderId, req);
      store.setCollections(next);
      // Rebind the tab to the saved node (so later saves update in place).
      // A saved request is real content, so the dashboard must let it show.
      updateTab(activeTabId, { request: node, dirty: false, dashboardDismissed: true });
      setSaveModal(null);
    },
    [tabs, activeTabId, store, updateTab]
  );
  const openRequest = useCallback(
    (req, view = null) => {
      const existing = tabs.find((t) => t.request.id === req.id);
      if (existing) {
        setActiveTabId(existing.tabId);
        // A fresh object per call makes the panel react even when the same
        // example is clicked again.
        if (view) updateTab(existing.tabId, { view: { ...view } });
        return;
      }
      const tab = newTab(req);
      if (view) tab.view = { ...view };
      setTabs((prev) => [...prev, tab]);
      setActiveTabId(tab.tabId);
    },
    [tabs, updateTab]
  );

  const addTab = useCallback(() => {
    // The dashboard sits on an untouched blank tab: use that tab for the new
    // request instead of leaving a second "Untitled Request" behind it.
    if (showDashboard) {
      updateTab(activeTabId, { dashboardDismissed: true });
      return;
    }
    const tab = newTab();
    setTabs((prev) => [...prev, tab]);
    setActiveTabId(tab.tabId);
  }, [showDashboard, activeTabId, updateTab]);

  const createCollection = useCallback(async () => {
    const name = await dialogs.prompt('Collection name', 'New Collection', {
      title: 'New Collection',
      okLabel: 'Create',
    });
    if (name == null) return;
    store.setCollections([
      ...store.collections,
      { ...newCollection(name || 'New Collection') },
    ]);
  }, [dialogs, store]);

  const commandItems = useMemo(() => {
    const items = [
      {
        id: 'action-new-request',
        group: 'Actions',
        label: 'New Request',
        detail: 'Open a blank request editor',
        icon: 'plus',
        hint: '+',
        run: addTab,
      },
      {
        id: 'action-new-collection',
        group: 'Actions',
        label: 'New Collection',
        detail: 'Create an empty collection',
        icon: 'collection',
        run: createCollection,
      },
      {
        id: 'action-environments',
        group: 'Actions',
        label: 'Open Environments',
        detail: 'Manage environments and variables',
        icon: 'globe',
        run: () => setRailView('environments'),
      },
      {
        id: 'action-send',
        group: 'Actions',
        label: 'Send Request',
        detail: 'Send the active request',
        icon: 'send',
        hint: '⌘/Ctrl ↵',
        run: send,
      },
      {
        id: 'action-save',
        group: 'Actions',
        label: 'Save Request',
        detail: 'Save the active request',
        icon: 'save',
        hint: '⌘/Ctrl S',
        run: save,
      },
      {
        id: 'action-copy-curl',
        group: 'Actions',
        label: 'Copy as cURL',
        detail: 'Copy the active request as a cURL command',
        icon: 'code',
        run: async () => {
          const tab = tabs.find((entry) => entry.tabId === activeTabId);
          if (!tab) return;
          try {
            await navigator.clipboard?.writeText(toCurl(tab.request));
          } catch {
            /* clipboard unavailable */
          }
        },
      },
      {
        id: 'action-feature-guide',
        group: 'Help',
        label: 'Feature guide',
        detail: 'Browse and replay feature tips',
        icon: 'file',
        run: tours.openGuide,
      },
      {
        id: 'action-settings',
        group: 'Actions',
        label: 'Open Settings',
        detail: 'Network, proxy, TLS, and app preferences',
        icon: 'gear',
        run: () => setSettingsOpen(true),
      },
      {
        id: 'action-appearance',
        group: 'Actions',
        label: 'Appearance',
        detail: 'Theme, accent color, and display options',
        icon: 'palette',
        run: () => setAppearanceOpen(true),
      },
      {
        id: 'action-cookies',
        group: 'Actions',
        label: 'Cookies',
        detail: 'Manage the cookie jar',
        icon: 'cookie',
        run: () => setCookiesOpen(true),
      },
      {
        id: 'action-mock',
        group: 'Actions',
        label: 'Mock Server',
        detail: 'Start or configure a mock server',
        icon: 'cloud',
        run: () => setMockOpen(true),
      },
    ];

    for (const collection of store.collections) {
      const requests = flattenRequests(collection);
      items.push({
        id: `collection:${collection.id}`,
        group: 'Collections',
        label: collection.name,
        detail: `${requests.length} request${requests.length === 1 ? '' : 's'}`,
        icon: 'collection',
        keywords: collection.name,
        run: () => setCollectionEditorId(collection.id),
      });
      for (const node of requests) {
        items.push({
          id: `request:${node.id}`,
          group: 'Requests',
          label: node.name || node.url || 'Untitled',
          detail: `${node.method || 'GET'} ${node.url || ''}`.trim(),
          icon: 'file',
          keywords: `${node.name || ''} ${node.url || ''} ${node.method || ''}`,
          run: () => openRequest(node),
        });
      }
    }

    for (const collection of store.collections) {
      const requests = flattenRequests(collection);
      items.push({
        id: `run:${collection.id}`,
        group: 'Workflows',
        label: `Run ${collection.name}`,
        detail: `${requests.length} request${requests.length === 1 ? '' : 's'}`,
        icon: 'play',
        keywords: collection.name,
        run: () => openRunner(collection.id, null),
      });
    }

    for (const environment of store.environments) {
      items.push({
        id: `environment:${environment.id}`,
        group: 'Environments',
        label: environment.name,
        detail: environment.id === store.activeEnvId ? 'Active environment' : 'Set active environment',
        icon: 'globe',
        keywords: environment.name,
        run: () => store.setActiveEnvId(environment.id),
      });
    }

    for (const tab of tabs) {
      const label =
        tab.request.name && tab.request.name !== 'Untitled Request'
          ? tab.request.name
          : tab.request.url || 'Untitled Request';
      items.push({
        id: `tab:${tab.tabId}`,
        group: 'Tabs',
        label,
        detail: tab.tabId === activeTabId ? 'Current tab' : 'Switch to tab',
        icon: 'file',
        keywords: label,
        run: () => setActiveTabId(tab.tabId),
      });
    }

    return items;
  }, [
    addTab,
    activeTabId,
    createCollection,
    openRequest,
    openRunner,
    save,
    send,
    store,
    tabs,
    tours.openGuide,
  ]);

  const closeTabs = useCallback(
    async (tabIds, { force = false } = {}) => {
      const ids = new Set(tabIds);
      const closing = tabs.filter((t) => ids.has(t.tabId));
      if (closing.length === 0) return;

      if (!force) {
        const dirty = closing.filter((t) => t.dirty);
        if (dirty.length > 0) {
          const ok = await dialogs.confirm(
            dirty.length === 1
              ? 'Close this tab and discard its unsaved changes?'
              : `Close ${dirty.length} tabs and discard their unsaved changes?`,
            { title: 'Unsaved changes', okLabel: 'Discard and close', danger: true }
          );
          if (!ok) return;
        }
      }

      for (const tab of closing) {
        if (tab.wsSessionId) disconnectTabWs(tab.tabId, tab.wsSessionId, 'Tab closed');
        if (tab.streamSessionId) {
          disconnectTabStream(tab.tabId, tab.streamSessionId, tab.streamKind, 'Tab closed');
        }
        if (tab.grpcStreamId) cancelGrpcStream(tab.tabId, tab.grpcStreamId, 'Tab closed');
      }

      setTabs((prev) => {
        const next = prev.filter((t) => !ids.has(t.tabId));
        if (next.length === 0) {
          // Closing the last tab returns to the workspace home, same as launch.
          const fresh = newTab(null, { dashboard: true });
          setActiveTabId(fresh.tabId);
          return [fresh];
        }
        if (ids.has(activeTabId)) {
          const idx = prev.findIndex((t) => t.tabId === activeTabId);
          const neighbor = next[Math.min(idx, next.length - 1)] || next[next.length - 1];
          setActiveTabId(neighbor.tabId);
        }
        return next;
      });
    },
    [activeTabId, tabs, dialogs, disconnectTabWs, disconnectTabStream, cancelGrpcStream]
  );

  const closeTab = useCallback(
    (tabId, options) => closeTabs([tabId], options),
    [closeTabs]
  );

  const closeOtherTabs = useCallback(
    (tabId, options) => closeTabs(tabs.filter((t) => t.tabId !== tabId).map((t) => t.tabId), options),
    [closeTabs, tabs]
  );

  const closeAllTabs = useCallback(
    (options) => closeTabs(tabs.map((t) => t.tabId), options),
    [closeTabs, tabs]
  );

  const duplicateTab = useCallback(
    (tabId) => {
      const tab = tabs.find((t) => t.tabId === tabId);
      if (!tab) return;
      const label =
        tab.request.name && tab.request.name !== 'Untitled Request'
          ? tab.request.name
          : tab.request.url || 'Untitled Request';
      const copy = {
        ...tab.request,
        id: uid('req'),
        name: `${label} copy`,
      };
      const next = newTab(copy);
      next.dirty = true;
      setTabs((prev) => [...prev, next]);
      setActiveTabId(next.tabId);
    },
    [tabs]
  );

  // Restore the persisted session once the collection tree has loaded. It only
  // applies while the untouched initial tab is still the only tab: anything the
  // user typed before the async load finished must never be overwritten.
  useEffect(() => {
    if (!store.loaded || restoreStarted.current) return;
    restoreStarted.current = true;

    const untouched = tabs.length === 1 && isPristineTab(tabs[0]);
    if (rawSession && untouched) {
      const restored = restoreSession(rawSession, {
        collections: store.collections,
        makeTab: (request, options) => newTab(request, options),
      });
      if (restored) {
        setTabs(restored.tabs);
        setActiveTabId(restored.activeTabId);
        setRailView(restored.railView);
      }
    }
    // Mark the session authoritative so persistence can start.
    setSessionReady(true);
  }, [store.loaded, store.collections, rawSession, tabs]);

  // Persist the tab layout (debounced). The serialized shape excludes
  // responses/test results, so they never reach storage.
  useEffect(() => {
    if (!sessionReady) return undefined;
    const timer = setTimeout(() => {
      try {
        localStorage.setItem(
          SESSION_KEY,
          JSON.stringify(serializeSession({ tabs, activeTabId, railView }))
        );
      } catch {
        /* storage disabled or over quota: sessions are best-effort */
      }
    }, 300);
    return () => clearTimeout(timer);
  }, [sessionReady, tabs, activeTabId, railView]);

  const hasDirtyTabs = tabs.some((t) => t.dirty);
  const closePromptOpen = useRef(false);

  // Electron asks before closing (main process intercepts window close). A
  // dirty tab gets an in-app confirmation; window.confirm does not work here.
  // The subscription includes `tabs` so the prompt sees current dirty state.
  useEffect(() => {
    const api = typeof window !== 'undefined' ? window.api : null;
    if (!api || typeof api.onCloseRequested !== 'function') return undefined;

    const unsubscribe = api.onCloseRequested(async () => {
      // A second close request must not stack dialogs.
      if (closePromptOpen.current) return;
      const dirtyCount = tabs.filter((t) => t.dirty).length;
      if (dirtyCount === 0) {
        try {
          await api.confirmClose?.();
        } catch {
          /* leave the window open; the next close request retries */
        }
        return;
      }

      closePromptOpen.current = true;
      try {
        const discard = await dialogs.confirm(
          `${dirtyCount} tab punya perubahan yang belum disimpan. Keluar tanpa menyimpan?`,
          { title: 'Unsaved changes', okLabel: 'Discard and quit', danger: true }
        );
        if (discard) await api.confirmClose?.();
      } catch {
        /* prompt or IPC failed: keep the window open */
      } finally {
        closePromptOpen.current = false;
      }
    });

    return () => {
      if (typeof unsubscribe === 'function') unsubscribe();
    };
  }, [tabs, dialogs]);

  // Browser dev has no close handshake; use the native leave prompt there.
  // Electron never registers this (the handshake above is authoritative).
  useEffect(() => {
    if (hasBridge || !hasDirtyTabs) return undefined;
    function onBeforeUnload(e) {
      e.preventDefault();
      e.returnValue = '';
    }
    window.addEventListener('beforeunload', onBeforeUnload);
    return () => window.removeEventListener('beforeunload', onBeforeUnload);
  }, [hasDirtyTabs]);

  // Global shortcuts. Capture phase so they run before panel-local handlers;
  // stopPropagation keeps Cmd/Ctrl+Enter from sending twice (RequestPanel has
  // its own bubble-phase handler that does not check defaultPrevented).
  useEffect(() => {
    function onKeyDown(e) {
      if (e.defaultPrevented || e.repeat) return;
      if (!(e.metaKey || e.ctrlKey) || e.altKey) return;
      const key = e.key.toLowerCase();

      if (key === 'enter') {
        const tab = tabs.find((t) => t.tabId === activeTabId);
        if (!tab || tab.sending) return;
        e.preventDefault();
        e.stopPropagation();
        send();
      } else if (key === 's') {
        e.preventDefault();
        save();
      } else if (key === 'w') {
        e.preventDefault();
        closeTab(activeTabId);
      } else if (key === 'k') {
        e.preventDefault();
        setCommandOpen(true);
      }
    }
    // Postman's Console shortcut is Cmd/Ctrl+Alt+C; the handler above rejects Alt.
    function onConsoleKey(e) {
      if ((e.metaKey || e.ctrlKey) && e.altKey && e.code === 'KeyC') {
        e.preventDefault();
        setConsoleOpen((v) => !v);
      }
    }
    window.addEventListener('keydown', onKeyDown, true);
    window.addEventListener('keydown', onConsoleKey, true);
    return () => {
      window.removeEventListener('keydown', onKeyDown, true);
      window.removeEventListener('keydown', onConsoleKey, true);
    };
  }, [tabs, activeTabId, send, save, closeTab]);

  const varsModalEnvironment = store.environments.find((e) => e.id === envModalId);
  const editorCollection = store.collections.find((c) => c.id === collectionEditorId);
  const validationNode = (() => {
    if (!validationEditor) return null;
    const collection = store.collections.find((c) => c.id === validationEditor.collectionId);
    return collection ? findFolder(collection, validationEditor.nodeId) : null;
  })();

  return (
    <VarContext.Provider
      value={{
        lookup: varLookup,
        onSetVariable: openSetVariable,
        onEditVariable: openEditVariable,
        onShowVariables: () => setVarsInRequestOpen(true),
      }}
    >
    <div className="app" data-session-ready={sessionReady ? 'true' : 'false'}>
      <AppHeader
        store={store}
        cloud={cloud}
        searchQuery={globalSearch}
        onSearch={setGlobalSearch}
        onOpenFeatureGuide={tours.openGuide}
        onStartTips={() => tours.startManualTour(tourSurface)}
        onOpenSettings={() => setSettingsOpen(true)}
      />

      {store.saveError && (
        <div className="persist-warning" role="alert" title="Persistence failed">
          Changes not saved: {store.saveError}
        </div>
      )}

      {cloud.conflicts.length > 0 && (
        <div className="cloud-conflict-banner" role="alert" data-testid="cloud-conflict-banner">
          <span className="cloud-conflict-text">
            {cloud.conflicts.length === 1
              ? '1 change conflicts with the cloud copy.'
              : `${cloud.conflicts.length} changes conflict with the cloud copy.`}{' '}
            Local edits were kept; per-field merge is not available yet.
            <span className="cloud-conflict-ids">
              {' '}
              {cloud.conflicts
                .slice(0, 5)
                .map((entry) => entry.id)
                .join(', ')}
              {cloud.conflicts.length > 5 ? ` +${cloud.conflicts.length - 5} more` : ''}
            </span>
          </span>
          <button
            type="button"
            className="mini-btn"
            onClick={() => setConflictModalOpen(true)}
            data-testid="cloud-conflict-review"
          >
            Review
          </button>
          <button type="button" className="mini-btn" onClick={() => cloud.syncNow()}>
            Retry sync
          </button>
          <button
            type="button"
            className="mini-btn"
            onClick={() => cloud.dismissConflicts()}
            title="Keep the local version and clear the conflict"
          >
            Dismiss (keep local)
          </button>
        </div>
      )}

      <div className="body">
        <ActivityRail
          active={railView}
          onSelect={setRailView}
          cloud={cloud}
          onOpenCloud={() => setCloudAuthOpen(true)}
          onOpenDevices={() => setDevicesOpen(true)}
          onOpenCookies={() => setCookiesOpen(true)}
          onOpenMock={() => setMockOpen(true)}
          onOpenDonation={() => setDonationOpen(true)}
          onOpenAppearance={() => setAppearanceOpen(true)}
          onOpenSettings={() => setSettingsOpen(true)}
          onOpenUpdate={() => setUpdateModalOpen(true)}
          updateStatus={updateStatus}
        />
        <Sidebar
          view={railView}
          docsTarget={docsTarget}
          onOpenDocs={(target) => {
            setDocsTarget(target || { type: 'workspace' });
            setRailView('docs');
          }}
          workspaceId={store.activeWorkspaceId}
          workspaceName={store.activeWorkspace?.name || ''}
          pinnedIds={pinnedState.ids}
          onTogglePin={togglePin}
          query={globalSearch}
          onQueryChange={setGlobalSearch}
          collections={store.collections}
          onChangeCollections={store.setCollections}
          environments={store.environments}
          onChangeEnvironments={store.setEnvironments}
          activeEnvId={store.activeEnvId}
          onSelectEnv={store.setActiveEnvId}
          globals={store.globals}
          onChangeGlobals={store.setGlobals}
          history={store.history}
          onClearHistory={() => store.setHistory([])}
          historyLimit={store.historyLimit}
          onChangeHistoryLimit={store.setHistoryLimit}
          onRemoveHistory={store.removeHistoryEntry}
          activeRequestId={activeTab.request.id}
          onOpenRequest={openRequest}
          onOpenCollection={setCollectionEditorId}
          onOpenValidation={setValidationEditor}
          onEditEnvironment={setEnvModalId}
          onRun={openRunner}
          onSyncConfluence={setConfluenceSyncCollectionId}
        />

        <main className="workspace">
          {railView === 'docs' ? (
            <DocsPage
              workspace={store.activeWorkspace}
              target={docsTarget}
              onOpenCollection={(collectionId) =>
                setDocsTarget({ type: 'collection', collectionId })
              }
              onOpenRequest={(request, view) => {
                setRailView('collections');
                openRequest(request, view);
              }}
            />
          ) : (
            <>
          <TabBar
            tabs={tabs}
            activeTabId={activeTabId}
            dashboardTabId={showDashboard ? activeTabId : null}
            onSelect={setActiveTabId}
            onClose={closeTab}
            onAdd={addTab}
            onDuplicate={duplicateTab}
            onCloseOthers={closeOtherTabs}
            onCloseAll={closeAllTabs}
          />
          {showDashboard ? (
            <WorkspaceDashboard
              collections={store.collections}
              environments={store.environments}
              history={store.history}
              activeEnv={activeEnv}
              pinnedRequests={pinnedRequests}
              onStartRequest={startRequest}
              onNewCollection={createCollection}
              onOpenEnvironments={() => setRailView('environments')}
              onOpenRequest={openRequest}
              onOpenCollection={setCollectionEditorId}
            />
          ) : (
            <SplitPane storageKey="req-res-split" minBottom={56}>
            <RequestPanel
              key={activeTab.tabId}
              request={activeTab.request}
              ancestors={findNodePath(store.collections, activeTab.request.id) || []}
              view={activeTab.view}
              onChange={setActiveRequest}
              onSend={send}
              onSave={save}
              onShowCode={showCode}
              onOpenSettings={() => setRequestSettingsOpen(true)}
              onOpenComments={() => setCommentsOpen(true)}
              commentsAvailable={Boolean(
                cloud.signedIn && remoteWorkspaceId && activeTab.request.id
              )}
              commentsHint={
                cloud.signedIn
                  ? 'Link this workspace to Relay Cloud to use comments'
                  : 'Sign in to Relay Cloud to use comments'
              }
              onAbort={abort}
              sending={activeTab.sending}
              dirty={activeTab.dirty}
            />
            {isGrpc(activeTab.request.url) ? (
              <GrpcPanel
                key={activeTab.tabId}
                request={activeTab.request}
                response={activeTab.response}
                sending={activeTab.sending}
                streamActive={!!activeTab.grpcStreamId}
                streamLog={activeTab.grpcLog}
                streamError={activeTab.grpcError}
                onChange={setActiveRequest}
                onInvoke={send}
                onStartStream={() => {
                  const tab = tabs.find((t) => t.tabId === activeTabId);
                  if (tab && !tab.sending) startGrpcStream(tab);
                }}
                onSendStream={sendGrpcStreamMessage}
                onEndStream={endGrpcStream}
                onCancelStream={() =>
                  cancelGrpcStream(activeTab.tabId, activeTab.grpcStreamId, 'Cancelled')
                }
                onClearLog={() => updateTab(activeTab.tabId, { grpcLog: [] })}
              />
            ) : isWebSocket(activeTab.request.url) ? (
              <WebSocketPanel
                status={activeTab.wsStatus}
                log={activeTab.wsLog}
                error={activeTab.wsError}
                onSend={sendWsFrame}
                onDisconnect={closeWsConnection}
                onReconnect={reconnectWebSocket}
                autoReconnect={activeTab.wsAutoReconnect !== false}
                onToggleAutoReconnect={setWsAutoReconnect}
                heartbeatMs={activeTab.wsHeartbeatMs || 0}
                onHeartbeatChange={setWsHeartbeat}
                onClear={() => updateTab(activeTab.tabId, { wsLog: [] })}
              />
            ) : isMqtt(activeTab.request.url) ? (
              <MqttPanel
                status={activeTab.streamStatus}
                log={activeTab.streamLog}
                error={activeTab.streamError}
                onSubscribe={sendMqttSubscribe}
                onUnsubscribe={sendMqttUnsubscribe}
                onPublish={sendMqttPublish}
                onDisconnect={closeStreamConnection}
                onClear={() => updateTab(activeTab.tabId, { streamLog: [] })}
              />
            ) : isSocketIo(activeTab.request.url) ? (
              <SocketIoPanel
                status={activeTab.streamStatus}
                log={activeTab.streamLog}
                error={activeTab.streamError}
                onEmit={sendSocketIoEmit}
                onDisconnect={closeStreamConnection}
                onClear={() => updateTab(activeTab.tabId, { streamLog: [] })}
              />
            ) : (
              <ResponsePanel
                response={activeTab.response}
                sending={activeTab.sending}
                testResults={activeTab.testResults}
                examples={activeTab.request.examples || []}
                history={activeTab.responseHistory || []}
                onSaveExample={saveExample}
                onSetVariable={openSetVariable}
              />
            )}
            </SplitPane>
          )}
            </>
          )}
          {/* Inside the workspace so the rail and sidebar keep their full height. */}
          {consoleOpen && (
            <ConsolePanel
              entries={consoleEntries}
              onClear={() => setConsoleEntries([])}
              onClose={() => setConsoleOpen(false)}
            />
          )}
        </main>
      </div>
      <StatusBar
        consoleOpen={consoleOpen}
        onToggleConsole={() => setConsoleOpen((v) => !v)}
        errorCount={consoleEntries.filter((e) => e.level === 'error').length}
      />

      {saveModal && (
        <SaveRequestModal
          request={saveModal.request}
          collections={store.collections}
          onCancel={() => setSaveModal(null)}
          onSave={doSaveToDestination}
        />
      )}

      {editorCollection && (
        <CollectionEditorModal
          collection={editorCollection}
          onClose={() => setCollectionEditorId(null)}
          onChange={(updated) =>
            store.setCollections(
              store.collections.map((c) => (c.id === updated.id ? updated : c))
            )
          }
        />
      )}

      {validationNode && validationEditor && (
        <ValidationRulesModal
          node={validationNode}
          onClose={() => setValidationEditor(null)}
          onChange={(patch) =>
            store.setCollections(
              updateNodeValidations(
                store.collections,
                validationEditor.collectionId,
                validationEditor.nodeId,
                patch
              )
            )
          }
        />
      )}

      {varsModalEnvironment && (
        <EnvironmentModal
          environment={varsModalEnvironment}
          environments={store.environments}
          onClose={() => setEnvModalId(null)}
          onChange={(variables) =>
            store.setEnvironments(
              store.environments.map((e) =>
                e.id === envModalId ? { ...e, variables } : e
              )
            )
          }
        />
      )}

      {setVarModal && (
        <SetVariableModal
          value={setVarModal.value}
          hasEnvironment={!!activeEnv}
          onCancel={() => setSetVarModal(null)}
          onSave={doSetVariable}
        />
      )}

      {varsInRequestOpen && (
        <VariablesInRequestModal
          request={activeTab.request}
          lookup={varLookup}
          onEdit={(name) => {
            setVarsInRequestOpen(false);
            openEditVariable(name);
          }}
          onClose={() => setVarsInRequestOpen(false)}
        />
      )}

      {editVarModal && (
        <EditVariableModal
          variable={editVarModal}
          scopeOptions={editVarModal.scopeOptions || []}
          scopeEditable={editVarModal.scopeEditable === true}
          onCancel={() => setEditVarModal(null)}
          onSave={doEditVariable}
        />
      )}

      <CommandPalette
        open={commandOpen}
        items={commandItems}
        onClose={() => setCommandOpen(false)}
      />

      {cookiesOpen && <CookiesModal onClose={() => setCookiesOpen(false)} />}

      {cloudAuthOpen && (
        <CloudAuthModal
          onClose={() => setCloudAuthOpen(false)}
          onSignIn={cloud.signIn}
          onSignUp={cloud.signUp}
        />
      )}

      {devicesOpen && <CloudDevicesModal onClose={() => setDevicesOpen(false)} />}

      {conflictModalOpen && (
        <ConflictResolveModal
          conflicts={cloud.conflicts}
          resolve={
            typeof cloud.resolveConflicts === 'function'
              ? (ids, choice) => cloud.resolveConflicts(undefined, ids, choice)
              : null
          }
          dismiss={cloud.dismissConflicts}
          onClose={() => setConflictModalOpen(false)}
        />
      )}

      {mockOpen && (
        <MockServerModal
          store={store}
          cloud={cloud}
          remoteWorkspaceId={remoteWorkspaceId}
          onOpenCloud={() => {
            setMockOpen(false);
            setCloudAuthOpen(true);
          }}
          onClose={() => setMockOpen(false)}
        />
      )}

      <McpApprovalModal pending={mcp.pendingApproval} onDecision={mcp.resolveApproval} />

      {confluenceSyncCollectionId &&
        (() => {
          const collection = store.collections.find(
            (c) => c.id === confluenceSyncCollectionId
          );
          if (!collection) return null;
          return (
            <ConfluenceSyncModal
              workspace={store.activeWorkspace}
              collection={collection}
              onChange={(updated) =>
                store.setCollections((prev) =>
                  prev.map((c) => (c.id === updated.id ? updated : c))
                )
              }
              onClose={() => setConfluenceSyncCollectionId(null)}
            />
          );
        })()}

      {requestSettingsOpen && (
        <RequestSettingsModal
          request={activeTab.request}
          networkSettings={network.settings}
          onChange={(settings) => {
            setActiveRequest({ ...activeTab.request, settings });
            updateTab(activeTabId, {
              wsAutoReconnect: settings.wsAutoReconnect !== false,
              wsHeartbeatMs: Number(settings.wsHeartbeatMs) || 0,
            });
          }}
          onClose={() => setRequestSettingsOpen(false)}
        />
      )}

      {commentsOpen && (
        <CommentsModal
          workspace={store.activeWorkspace}
          request={activeTab.request}
          currentUserId={cloud.user?.id || null}
          onClose={() => setCommentsOpen(false)}
        />
      )}

      {appearanceOpen && (
        <AppearanceModal
          appearance={appearance.appearance}
          onChange={appearance.update}
          onClose={() => setAppearanceOpen(false)}
        />
      )}

      {settingsOpen && (
        <SettingsModal
          settings={network.settings}
          onSave={network.save}
          onClose={() => setSettingsOpen(false)}
        />
      )}

      {donationOpen && <DonationModal onClose={() => setDonationOpen(false)} />}

      {updateModalOpen && (
        <UpdateCheckModal
          version={appVersion}
          status={updateStatus}
          platform={appPlatform}
          autoInstall={autoInstallUpdates}
          channel={updateChannel}
          onChangeChannel={changeUpdateChannel}
          onToggleAutoInstall={toggleAutoInstallUpdates}
          onInstall={installUpdate}
          onMacInstall={installMacUpdate}
          installing={macUpdate.busy}
          progress={macUpdate.progress}
          installError={macUpdate.error}
          onClose={() => setUpdateModalOpen(false)}
        />
      )}

      {updatePromptOpen &&
        (updateStatus?.state === 'ready' ||
          (appPlatform === 'darwin' && updateStatus?.state === 'available')) && (
        <UpdateModal
          status={updateStatus}
          autoInstall={autoInstallUpdates}
          onToggleAutoInstall={toggleAutoInstallUpdates}
          onInstall={installUpdate}
          manualDownload={appPlatform === 'darwin'}
          onCustomInstall={installMacUpdate}
          installing={macUpdate.busy}
          progress={macUpdate.progress}
          installError={macUpdate.error}
          onLater={() => setUpdatePromptOpen(false)}
        />
      )}

      {codeModal && (
        <CodeModal
          request={codeModal.request}
          fullRequest={codeModal.fullRequest}
          hasSecrets={codeModal.hasSecrets}
          onClose={() => setCodeModal(null)}
        />
      )}

      {runner && (
        <RunnerModal
          title={runner.title}
          requests={runner.requests}
          collection={runner.collection}
          chain={runner.chain}
          environment={activeEnv}
          globals={store.globals}
          send={transport}
          onConsole={(input) =>
            logConsole(input, collectSecretValues(activeEnv?.variables, runner.collection?.variables, store.globals))
          }
          onPersistScopes={(scopes) => persistRunScopes(scopes, runner.collection)}
          onClose={() => setRunner(null)}
        />
      )}

      {tours.welcomeOpen && (
        <FeatureWelcome onStart={tours.startWelcome} onSkip={tours.skipWelcome} />
      )}
      {tours.whatsNew && (
        <WhatsNewModal
          version={appVersion}
          features={tours.whatsNew}
          onShow={tours.showWhatsNewFeature}
          onDismiss={tours.dismissWhatsNew}
        />
      )}
      {tours.guideOpen && (
        <FeatureGuideModal
          features={tours.features}
          seen={tours.seen}
          enabled={tours.enabled}
          storageError={tours.storageError}
          onToggleEnabled={tours.setEnabled}
          onShow={tours.showFeature}
          onReset={tours.reset}
          onClose={tours.closeGuide}
        />
      )}
      {tours.current && (
        <FeatureTour
          step={tours.current}
          index={tours.index}
          total={tours.total}
          onNext={tours.next}
          onBack={tours.back}
          onSkipStep={tours.skipStep}
          onSkipTour={tours.skipTour}
        />
      )}
    </div>
    </VarContext.Provider>
  );
}

// Add or update a key in a variable list, preserving order/enabled flags.
function upsertVar(list, key, value) {
  const next = (list || []).map((v) => ({ ...v }));
  const existing = next.find((v) => v.key === key);
  if (existing) existing.value = value;
  else next.push({ key, value, enabled: true });
  return next;
}

function objToVarList(obj, existing) {
  const list = (existing || []).map((v) => ({ ...v }));
  const seen = new Set();
  for (const v of list) {
    if (v.key in obj) {
      v.value = obj[v.key];
      seen.add(v.key);
    }
  }
  for (const [key, value] of Object.entries(obj)) {
    if (!seen.has(key) && !list.some((v) => v.key === key)) {
      list.push({ key, value, enabled: true });
    }
  }
  return list;
}

async function browserFallbackSend(request) {
  const started = Date.now();
  try {
    const url = new URL(
      /^https?:\/\//i.test(request.url) ? request.url : 'https://' + request.url
    );
    for (const p of request.params || []) {
      if (p.enabled !== false && p.key) url.searchParams.append(p.key, p.value);
    }
    const headers = {};
    for (const h of request.headers || []) {
      if (h.enabled !== false && h.key) headers[h.key] = h.value;
    }
    const init = { method: request.method, headers };
    if (request.body && request.body.mode !== 'none' && request.method !== 'GET') {
      init.body = request.body.raw;
      if (request.body.mode === 'json' && !headers['Content-Type']) {
        headers['Content-Type'] = 'application/json';
      }
    }
    const res = await fetch(url.toString(), init);
    const text = await res.text();
    const outHeaders = [];
    res.headers.forEach((value, key) => outHeaders.push({ key, value }));
    return {
      ok: true,
      status: res.status,
      statusText: res.statusText,
      headers: outHeaders,
      cookies: [],
      body: text,
      size: new Blob([text]).size,
      contentType: res.headers.get('content-type') || '',
      timeMs: Date.now() - started,
    };
  } catch (err) {
    return { ok: false, error: err.message, timeMs: Date.now() - started };
  }
}
