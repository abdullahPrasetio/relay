const { contextBridge, ipcRenderer } = require('electron');

// The renderer never touches Node or ipcRenderer directly. It only sees
// this narrow, explicit API surface -- the same containment pattern
// Postman uses in its preload bridge.
//
// This file is intentionally .cjs (CommonJS): Electron preload scripts must
// be CommonJS, and the package is otherwise "type": "module".
// Shared event-bridge helper: subscribe to a main->renderer channel and return
// an unsubscribe function.
function subscribe(channel, cb) {
  const handler = (_event, payload) => cb(payload);
  ipcRenderer.on(channel, handler);
  return () => ipcRenderer.removeListener(channel, handler);
}

contextBridge.exposeInMainWorld('api', {
  // Synchronous so the header can reserve space for window controls before first paint.
  platform: process.platform,
  setTitleBarColors: (colors) => ipcRenderer.invoke('window:titlebar-colors', colors),
  sendRequest: (request, requestId) => ipcRenderer.invoke('http:send', { request, requestId }),
  abortRequest: (requestId) => ipcRenderer.invoke('http:abort', requestId),
  wsConnect: (payload) => ipcRenderer.invoke('ws:connect', payload),
  wsSend: (payload) => ipcRenderer.invoke('ws:send', payload),
  wsClose: (payload) => ipcRenderer.invoke('ws:close', payload),
  onWsEvent: (cb) => {
    const handler = (_event, payload) => cb(payload);
    ipcRenderer.on('ws:event', handler);
    return () => ipcRenderer.removeListener('ws:event', handler);
  },
  mqttConnect: (payload) => ipcRenderer.invoke('mqtt:connect', payload),
  mqttPublish: (payload) => ipcRenderer.invoke('mqtt:publish', payload),
  mqttSubscribe: (payload) => ipcRenderer.invoke('mqtt:subscribe', payload),
  mqttUnsubscribe: (payload) => ipcRenderer.invoke('mqtt:unsubscribe', payload),
  mqttClose: (payload) => ipcRenderer.invoke('mqtt:close', payload),
  onMqttEvent: (cb) => {
    const handler = (_event, payload) => cb(payload);
    ipcRenderer.on('mqtt:event', handler);
    return () => ipcRenderer.removeListener('mqtt:event', handler);
  },
  socketIoConnect: (payload) => ipcRenderer.invoke('socketio:connect', payload),
  socketIoEmit: (payload) => ipcRenderer.invoke('socketio:emit', payload),
  socketIoClose: (payload) => ipcRenderer.invoke('socketio:close', payload),
  onSocketIoEvent: (cb) => {
    const handler = (_event, payload) => cb(payload);
    ipcRenderer.on('socketio:event', handler);
    return () => ipcRenderer.removeListener('socketio:event', handler);
  },
  grpcServices: (payload) => ipcRenderer.invoke('grpc:services', payload),
  grpcInvoke: (payload) => ipcRenderer.invoke('grpc:invoke', payload),
  grpcStreamStart: (payload) => ipcRenderer.invoke('grpc:stream', payload),
  grpcStreamSend: (payload) => ipcRenderer.invoke('grpc:stream-send', payload),
  grpcStreamEnd: (id) => ipcRenderer.invoke('grpc:stream-end', id),
  grpcStreamCancel: (id) => ipcRenderer.invoke('grpc:cancel', id),
  onGrpcEvent: (cb) => {
    const handler = (_event, payload) => cb(payload);
    ipcRenderer.on('grpc:event', handler);
    return () => ipcRenderer.removeListener('grpc:event', handler);
  },
  runScript: (payload) => ipcRenderer.invoke('script:run', payload),
  pickFile: () => ipcRenderer.invoke('file:pick'),
  exportWorkspace: (files, suggestedName) =>
    ipcRenderer.invoke('workspace:export', { files, suggestedName }),
  importWorkspaceFiles: () => ipcRenderer.invoke('workspace:import'),
  saveResponse: (payload) => ipcRenderer.invoke('response:save', payload),
  getOAuth2Token: (cfg) => ipcRenderer.invoke('oauth2:token', cfg),
  authorizeOAuth2: (cfg) => ipcRenderer.invoke('oauth2:authorize', cfg),
  getOAuth2Status: (cfg) => ipcRenderer.invoke('oauth2:status', cfg),
  getCookies: () => ipcRenderer.invoke('cookies:get'),
  setCookie: (cookie) => ipcRenderer.invoke('cookies:set', cookie),
  deleteCookie: (identity) => ipcRenderer.invoke('cookies:delete', identity),
  clearCookies: () => ipcRenderer.invoke('cookies:clear'),
  encryptSecret: (value) => ipcRenderer.invoke('secrets:encrypt', value),
  decryptSecret: (encoded) => ipcRenderer.invoke('secrets:decrypt', encoded),
  decryptSecrets: (encodedList) => ipcRenderer.invoke('secrets:decryptMany', encodedList),
  onFullScreenChange: (cb) => {
    const handler = (_event, value) => cb(value === true);
    ipcRenderer.on('window:full-screen', handler);
    return () => ipcRenderer.removeListener('window:full-screen', handler);
  },
  onCloseRequested: (cb) => {
    const handler = () => cb();
    ipcRenderer.on('app:close-requested', handler);
    return () => ipcRenderer.removeListener('app:close-requested', handler);
  },
  confirmClose: () => ipcRenderer.invoke('app:close-confirmed'),
  getAppInfo: () => ipcRenderer.invoke('app:info'),
  getUpdateStatus: () => ipcRenderer.invoke('updater:get-status'),
  exportDocsPdf: (payload) => ipcRenderer.invoke('docs:export-pdf', payload),
  checkForUpdates: (payload) => ipcRenderer.invoke('updater:check', payload),
  installUpdate: (payload) => ipcRenderer.invoke('updater:install', payload),
  setAutoInstallUpdates: (enabled) => ipcRenderer.invoke('updater:set-auto-install', enabled),
  onUpdaterStatus: (cb) => subscribe('updater:status', cb),
  macCheckUpdate: (payload) => ipcRenderer.invoke('updater:mac-check', payload),
  macInstallUpdate: (payload) => ipcRenderer.invoke('updater:mac-install', payload),
  onMacUpdateProgress: (cb) => subscribe('updater:mac-progress', cb),
  setUpdateChannel: (channel) => ipcRenderer.invoke('updater:set-channel', channel),
  getNetworkSettings: () => ipcRenderer.invoke('network:get'),
  setNetworkSettings: (settings) => ipcRenderer.invoke('network:set', settings),
  mockStart: (payload) => ipcRenderer.invoke('mock:start', payload),
  mockStop: () => ipcRenderer.invoke('mock:stop'),
  mockStatus: () => ipcRenderer.invoke('mock:status'),
  mockReload: (payload) => ipcRenderer.invoke('mock:reload', payload),
  mockSelect: (payload) => ipcRenderer.invoke('mock:select', payload),
  // Mock binding mode + one-time access token (never readable back).
  mockGetConfig: () => ipcRenderer.invoke('mock:get-config'),
  mockSetConfig: (payload) => ipcRenderer.invoke('mock:set-config', payload),
  mockRotateToken: () => ipcRenderer.invoke('mock:rotate-token'),
  // MCP endpoint settings + the renderer side of a forwarded tool call.
  // No token getter exists: a token is returned once by create/rotate only.
  mcp: {
    getConfig: () => ipcRenderer.invoke('mcp:get-config'),
    status: () => ipcRenderer.invoke('mcp:status'),
    setEnabled: (enabled) => ipcRenderer.invoke('mcp:set-enabled', enabled),
    setPort: (port) => ipcRenderer.invoke('mcp:set-port', port),
    createClient: (payload) => ipcRenderer.invoke('mcp:create-client', payload),
    updateClient: (payload) => ipcRenderer.invoke('mcp:update-client', payload),
    revokeClient: (id) => ipcRenderer.invoke('mcp:revoke-client', id),
    rotateToken: (id) => ipcRenderer.invoke('mcp:rotate-token', id),
    onInvoke: (cb) => subscribe('mcp:invoke', cb),
    respondInvoke: (payload) => ipcRenderer.send('mcp:invoke-result', payload),
    onApproval: (cb) => subscribe('mcp:approval', cb),
    respondApproval: (payload) => ipcRenderer.send('mcp:approval-result', payload),
  },
  confluenceGetConfig: (workspaceId) => ipcRenderer.invoke('confluence:get-config', workspaceId),
  confluenceSetConfig: (payload) => ipcRenderer.invoke('confluence:set-config', payload),
  confluenceTest: (workspaceId) => ipcRenderer.invoke('confluence:test', workspaceId),
  confluencePublish: (payload) => ipcRenderer.invoke('confluence:publish', payload),
  openExternal: (url) => ipcRenderer.invoke('app:open-external', url),
  loadData: () => ipcRenderer.invoke('store:get'),
  saveData: (data) => ipcRenderer.invoke('store:set', data),
  // Relay Cloud (relay-api). Credentials stay in the main process; these
  // calls only ever return user/workspace data.
  cloud: {
    status: () => ipcRenderer.invoke('cloud:status'),
    getConfig: () => ipcRenderer.invoke('cloud:get-config'),
    setBaseUrl: (payload) => ipcRenderer.invoke('cloud:set-base-url', payload),
    me: () => ipcRenderer.invoke('cloud:me'),
    login: (payload) => ipcRenderer.invoke('cloud:login', payload),
    register: (payload) => ipcRenderer.invoke('cloud:register', payload),
    logout: () => ipcRenderer.invoke('cloud:logout'),
    workspaces: () => ipcRenderer.invoke('cloud:workspaces'),
    createWorkspace: (payload) => ipcRenderer.invoke('cloud:create-workspace', payload),
    renameWorkspace: (payload) => ipcRenderer.invoke('cloud:rename-workspace', payload),
    deleteWorkspace: (payload) => ipcRenderer.invoke('cloud:delete-workspace', payload),
    push: (payload) => ipcRenderer.invoke('cloud:push', payload),
    pull: (payload) => ipcRenderer.invoke('cloud:pull', payload),
    devices: () => ipcRenderer.invoke('cloud:devices'),
    revokeDevice: (payload) => ipcRenderer.invoke('cloud:revoke-device', payload),
    members: (payload) => ipcRenderer.invoke('cloud:members', payload),
    updateMemberRole: (payload) => ipcRenderer.invoke('cloud:update-member-role', payload),
    removeMember: (payload) => ipcRenderer.invoke('cloud:remove-member', payload),
    createInvite: (payload) => ipcRenderer.invoke('cloud:create-invite', payload),
    listAudit: (payload) => ipcRenderer.invoke('cloud:list-audit', payload),
    monitors: (workspaceId) => ipcRenderer.invoke('cloud:monitors', { workspaceId }),
    createMonitor: (workspaceId, payload) =>
      ipcRenderer.invoke('cloud:create-monitor', { workspaceId, monitor: payload }),
    getMonitor: (id) => ipcRenderer.invoke('cloud:get-monitor', { id }),
    updateMonitor: (id, patch) => ipcRenderer.invoke('cloud:update-monitor', { id, patch }),
    deleteMonitor: (id) => ipcRenderer.invoke('cloud:delete-monitor', { id }),
    monitorRuns: (id, options = {}) =>
      ipcRenderer.invoke('cloud:monitor-runs', { id, limit: options?.limit }),
    runMonitor: (id) => ipcRenderer.invoke('cloud:run-monitor', { id }),
    comments: (workspaceId, options = {}) =>
      ipcRenderer.invoke('cloud:comments', {
        workspaceId,
        entityId: options?.entityId,
        before: options?.before,
        limit: options?.limit,
      }),
    createComment: (workspaceId, payload) =>
      ipcRenderer.invoke('cloud:create-comment', { workspaceId, comment: payload }),
    updateComment: (id, patch) => ipcRenderer.invoke('cloud:update-comment', { id, patch }),
    deleteComment: (id) => ipcRenderer.invoke('cloud:delete-comment', { id }),
    mentions: (workspaceId, options = {}) =>
      ipcRenderer.invoke('cloud:mentions', {
        workspaceId,
        before: options?.before,
        limit: options?.limit,
      }),
    // Server-side mocks. The workspace id is public capability data, but
    // management calls still go through the authenticated main-process client.
    mocks: (workspaceId) => ipcRenderer.invoke('cloud:mocks', { workspaceId }),
    createMock: (workspaceId, mock) =>
      ipcRenderer.invoke('cloud:create-mock', { workspaceId, mock }),
    updateMock: (id, patch) => ipcRenderer.invoke('cloud:update-mock', { id, patch }),
    deleteMock: (id) => ipcRenderer.invoke('cloud:delete-mock', { id }),
    mockLogs: (workspaceId, options = {}) =>
      ipcRenderer.invoke('cloud:mock-logs', { workspaceId, limit: options?.limit }),
    mockFromRequest: (workspaceId, requestId, override = {}) =>
      ipcRenderer.invoke('cloud:mock-from-request', { workspaceId, requestId, override }),
    mockFromCollection: (workspaceId, collectionId, override = {}) =>
      ipcRenderer.invoke('cloud:mock-from-collection', {
        workspaceId,
        collectionId,
        override,
      }),
    mockScenarios: (mockId) => ipcRenderer.invoke('cloud:mock-scenarios', { mockId }),
    createMockScenario: (mockId, scenario) =>
      ipcRenderer.invoke('cloud:create-mock-scenario', { mockId, scenario }),
    updateMockScenario: (scenarioId, patch) =>
      ipcRenderer.invoke('cloud:update-mock-scenario', { scenarioId, patch }),
    deleteMockScenario: (scenarioId) =>
      ipcRenderer.invoke('cloud:delete-mock-scenario', { scenarioId }),
    // End-to-end secrets: only envelope strings and decrypted values cross
    // this bridge. Keys never do. One payload object per call, matching the
    // renderer's call(method, payload) adapter.
    cryptoStatus: (payload) => ipcRenderer.invoke('cloud:crypto-status', payload),
    encryptSecrets: (payload) => ipcRenderer.invoke('cloud:encrypt-secrets', payload),
    decryptSecrets: (payload) => ipcRenderer.invoke('cloud:decrypt-secrets', payload),
    rotateWorkspaceKey: (payload) => ipcRenderer.invoke('cloud:rotate-workspace-key', payload),
    startStream: (workspaceId) => ipcRenderer.invoke('cloud:stream-start', { workspaceId }),
    stopStream: () => ipcRenderer.invoke('cloud:stream-stop'),
    setPresence: (payload) => ipcRenderer.invoke('cloud:presence', payload),
    onChange: (cb) => {
      const handler = (_event, payload) => cb(payload);
      ipcRenderer.on('cloud:change', handler);
      return () => ipcRenderer.removeListener('cloud:change', handler);
    },
    onStreamStatus: (cb) => {
      const handler = (_event, payload) => cb(payload);
      ipcRenderer.on('cloud:stream-status', handler);
      return () => ipcRenderer.removeListener('cloud:stream-status', handler);
    },
  },
});
