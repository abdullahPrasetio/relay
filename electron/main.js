import { app, BrowserWindow, ipcMain, dialog, shell, systemPreferences } from 'electron';
import { fileURLToPath } from 'node:url';
import { spawn } from 'node:child_process';
import path from 'node:path';
import fs from 'node:fs';
import {
  buildInstallerScript,
  checkMacUpdate,
  downloadToFile,
  cleanupStaleUpdateFiles,
  sha512Base64,
} from './macUpdate.js';
import { sendRequest, fetchOAuth2Token } from '../packages/core/src/request-engine.js';
import {
  authorizeOAuth2,
  getOAuth2Status,
  rememberOAuth2Token,
} from '../packages/core/src/auth/index.js';
import { createStore } from './store.js';
import { writeResponseFile } from './response-file.js';
import { deleteCookie, pruneExpired, upsertCookie } from '../packages/core/src/cookie-jar.js';
import { createSendContext } from '../packages/core/src/network-runtime.js';
import {
  openSession as openWsSession,
  sendFrame as sendWsFrame,
  closeSession as closeWsSession,
  closeAll as closeAllWsSessions,
} from './protocols/websocket.js';
import {
  openSession as openMqttSession,
  publish as publishMqtt,
  subscribe as subscribeMqtt,
  unsubscribe as unsubscribeMqtt,
  closeSession as closeMqttSession,
  closeAll as closeAllMqttSessions,
} from './protocols/mqtt.js';
import {
  openSession as openSocketIoSession,
  emit as emitSocketIo,
  closeSession as closeSocketIoSession,
  closeAll as closeAllSocketIoSessions,
} from './protocols/socketio.js';
import {
  loadServices as loadGrpcServices,
  invokeUnary as invokeGrpcUnary,
  startServerStream as startGrpcStream,
  sendStream as sendGrpcStream,
  endStream as endGrpcStream,
  cancelStream as cancelGrpcStream,
  closeAll as closeAllGrpcStreams,
} from './protocols/grpc.js';
import { normalizeNetworkSettings, sanitizeNetworkSettings } from '../shared/networkSettings.js';
import { SCHEMA_VERSION } from '../shared/schema.js';
import { encryptSecret, decryptSecret } from './secret-store.js';
import { initAutoUpdate } from './updater.js';
import { registerMockIpc, stopMockServer } from './mock-ipc.js';
import { createMcpRuntime } from './mcp/runtime.js';
import { registerMcpIpc } from './mcp/ipc.js';
import { registerConfluenceIpc } from './confluence-ipc.js';
import { createCloudClient } from './cloud/client.js';
import { createTokenStore } from './cloud/token-store.js';
import { registerCloudIpc } from './cloud/ipc.js';
import { createChangeStream } from './cloud/sse.js';
import { createDeviceKeyManager } from './cloud/device-keys.js';
import { createWorkspaceKeyManager } from './cloud/workspace-keys.js';
import * as cloudCrypto from '../packages/core/src/crypto/index.js';
// Script runner runs user scripts here in Node (renderer CSP forbids eval).
// Imported (not require'd from a copied .cjs) so Vite bundles it + its deps
// into main.js, eliminating stale-copy bugs.
import { runScript } from '../packages/core/src/script-runner.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));

// Friendly app name (menus, About). The data file keeps its original name so
// existing data is preserved across the rename to "Relay".
app.setName('Relay');

// Test-only: isolate persisted data for E2E runs. Set by the Playwright
// launcher; never set in production.
if (process.env.RELAY_TEST_USER_DATA) {
  fs.mkdirSync(process.env.RELAY_TEST_USER_DATA, { recursive: true });
  app.setPath('userData', process.env.RELAY_TEST_USER_DATA);
}

// Persistent store. We keep reading/writing the existing data file under
// whichever userData dir Electron resolves, so no data is lost on rename.
// Prefer the legacy "rest-tamer" folder if it already holds data.
function resolveDataFile() {
  const current = path.join(app.getPath('userData'), 'rest-tamer-data.json');
  const legacyDir = path.join(path.dirname(app.getPath('userData')), 'rest-tamer');
  const legacy = path.join(legacyDir, 'rest-tamer-data.json');
  try {
    // If the legacy file exists and the current one doesn't, use the legacy.
    if (fs.existsSync(legacy) && !fs.existsSync(current)) return legacy;
  } catch {
    /* ignore */
  }
  return current;
}
const store = createStore(resolveDataFile());

// One-time safety copy of the data file before the renderer migrates it to the
// current schema. Never overwrites an existing backup, and does nothing on a
// fresh install (no file yet).
const storedSchema = Number(store.getAll().schemaVersion) || 1;
if (storedSchema < SCHEMA_VERSION) store.backup(`v${storedSchema}`);

// Stored settings -> runtime settings: ciphertext secrets are decrypted here,
// in main, and never cross the IPC boundary back to the renderer.
function getRuntimeNetwork() {
  const stored = normalizeNetworkSettings(store.getNetworkSettings());
  return {
    ...stored,
    proxies: stored.proxies.map((p) => ({ ...p, password: decryptSecret(p.passwordEnc) })),
    clientCertPassphrase: decryptSecret(stored.clientCertPassphraseEnc || ''),
  };
}

let mainWindow = null;

// MCP endpoint runtime. Created in whenReady so it can outlive a window close
// and be re-armed when macOS reactivates the app.
let mcp = null;
let updater = null;
let lastUpdateStatus = null;
let updateChannel = 'stable';
let pendingAutoInstall = null;

// Set once the renderer confirmed it is fine to quit (no unsaved work, or the
// user chose to discard). Until then the close is vetoed so the renderer can
// show a real prompt instead of the window dying silently.
let allowWindowClose = false;

// In-flight sends, keyed by the renderer-generated request id, so the Stop
// button can abort exactly one request.
const inflight = new Map();

// Socket events go only to the focused window. Session ids are renderer
// generated, so a stale event for a closed tab is simply ignored there.
function forwardProtocolEvent(channel, id, event) {
  const win = BrowserWindow.getFocusedWindow() || mainWindow;
  if (!win || win.webContents.isDestroyed()) return;
  try {
    win.webContents.send(channel, { id, event });
  } catch {
    /* window went away mid-event */
  }
}

function forwardWsEvent(id, event) {
  forwardProtocolEvent('ws:event', id, event);
}

function forwardMqttEvent(id, event) {
  forwardProtocolEvent('mqtt:event', id, event);
}

function forwardSocketIoEvent(id, event) {
  forwardProtocolEvent('socketio:event', id, event);
}

function forwardGrpcEvent(id, event) {
  forwardProtocolEvent('grpc:event', id, event);
}

function createWindow() {
  const TITLEBAR_HEIGHT = 44;
  mainWindow = new BrowserWindow({
    width: 1280,
    height: 820,
    minWidth: 900,
    minHeight: 600,
    backgroundColor: '#0f1115',
    title: 'Relay',
    // Custom title bar: the app header doubles as the window chrome. macOS keeps
    // its traffic lights inset; Windows keeps native min/max/close drawn over the
    // header's right edge. Linux stays on the native frame (overlay support varies).
    ...(process.platform === 'darwin'
      ? { titleBarStyle: 'hiddenInset', trafficLightPosition: { x: 16, y: 15 } }
      : process.platform === 'win32'
        ? {
            titleBarStyle: 'hidden',
            titleBarOverlay: { color: '#161a21', symbolColor: '#e6e9ef', height: TITLEBAR_HEIGHT },
          }
        : {}),
    webPreferences: {
      // Lock the renderer down: no Node, isolated context, bridge only.
      preload: path.join(__dirname, 'preload.cjs'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: false,
    },
  });

  const devServerUrl = process.env.VITE_DEV_SERVER_URL;
  if (devServerUrl) {
    mainWindow.loadURL(devServerUrl);
    mainWindow.webContents.openDevTools({ mode: 'detach' });
  } else {
    mainWindow.loadFile(path.join(__dirname, '../dist/index.html'));
  }

  // Quit handshake: the renderer decides whether there is unsaved work. It
  // answers through `app:close-confirmed`; a second close request is harmless.
  // Full screen hides the macOS traffic lights; the header drops its inset then.
  mainWindow.on('enter-full-screen', () => mainWindow.webContents.send('window:full-screen', true));
  mainWindow.on('leave-full-screen', () => mainWindow.webContents.send('window:full-screen', false));
  mainWindow.on('close', (event) => {
    if (allowWindowClose || !mainWindow || mainWindow.webContents.isDestroyed()) return;
    event.preventDefault();
    mainWindow.webContents.send('app:close-requested');
  });

  mainWindow.on('closed', () => {
    mainWindow = null;
    allowWindowClose = false;
  });

  // The MCP endpoint forwards every tool call to this renderer, so it may only
  // listen once the page can answer. Starting here also covers the macOS
  // reactivation path, where a fresh window needs a fresh did-finish-load.
  mainWindow.webContents.once('did-finish-load', () => {
    if (mcp) mcp.startIfEnabled();
  });
}

app.whenReady().then(() => {
  // Cloud client: one instance for the app's lifetime. The refresh token is
  // persisted encrypted in userData; the access token never leaves memory.
  const tokenStore = createTokenStore();
  // RELAY_API_URL is a test/dev override; otherwise use the URL chosen in the
  // app (persisted main-side) or the local default.
  const envBaseUrl = process.env.RELAY_API_URL || '';
  const initialCloudBaseUrl =
    envBaseUrl || store.getCloudBaseUrl() || 'http://127.0.0.1:8080';
  const cloudClient = createCloudClient({
    baseUrl: initialCloudBaseUrl,
    tokenStore,
  });
  const changeStream = createChangeStream({
    baseUrl: initialCloudBaseUrl,
    tokenProvider: () => cloudClient.ensureAccessToken(),
  });
  // Device identity and workspace-key provisioning stay in the main process:
  // the private key and plaintext workspace keys never cross IPC.
  const deviceKeys = createDeviceKeyManager({ tokenStore, crypto: cloudCrypto });
  const workspaceKeys = createWorkspaceKeyManager({
    client: cloudClient,
    deviceKeys,
    crypto: cloudCrypto,
  });
  registerCloudIpc({
    ipcMain,
    client: cloudClient,
    stream: changeStream,
    workspaceKeys,
    store,
    envBaseUrl,
  });

  registerIpc();
  // MCP: opt-in local endpoint. The server is disabled by default and only
  // starts after the window finishes loading (see createWindow).
  mcp = createMcpRuntime({
    store,
    getWindow: () => mainWindow,
    appVersion: app.getVersion(),
  });
  registerMcpIpc({
    ipcMain,
    mcp,
    getWindow: () => mainWindow,
    bridgePath: path.join(__dirname, 'mcp-stdio.cjs'),
  });
  createWindow();

  // Remove only old leftovers; an installer from the previous run may still
  // be using the current zip.
  cleanupStaleUpdateFiles(app.getPath('temp'));

  // Best-effort; no-op in dev and when RELAY_DISABLE_UPDATER=1.
  initAutoUpdate({
    app,
    channel: updateChannel,
    onStatus: (status) => {
      lastUpdateStatus = status ? { ...status, channel: updateChannel } : status;
      if (mainWindow && !mainWindow.isDestroyed()) {
        mainWindow.webContents.send('updater:status', lastUpdateStatus);
      }
    },
  })
    .then((instance) => {
      updater = instance;
      if (instance && pendingAutoInstall != null) {
        instance.autoInstallOnAppQuit = pendingAutoInstall;
      }
    })
    .catch((err) => {
      console.error('[updater] initialization failed:', err?.message || err);
    });

  app.on('activate', () => {
    if (BrowserWindow.getAllWindows().length === 0) createWindow();
  });
});

app.on('window-all-closed', () => {
  // Sockets belong to the app, not to a single renderer; never leave them
  // running after the last window is gone.
  closeAllWsSessions();
  closeAllMqttSessions();
  closeAllSocketIoSessions();
  closeAllGrpcStreams();
  stopMockServer();
  // The MCP endpoint cannot work without a renderer: stop listening.
  if (mcp) mcp.stop();
  if (process.platform !== 'darwin') app.quit();
});

app.on('before-quit', () => {
  closeAllWsSessions();
  closeAllMqttSessions();
  closeAllSocketIoSessions();
  closeAllGrpcStreams();
  stopMockServer();
  if (mcp) mcp.dispose();
});

// ---- Git-friendly workspace export/import file helpers. ----
// The renderer owns the workspace format; main only validates paths and moves
// bytes. Paths are always relative to a user-chosen folder.
const WORKSPACE_EXPORT_MAX_FILES = 200;
const WORKSPACE_EXPORT_MAX_FILE_BYTES = 2 * 1024 * 1024;

function safeExportDirName(name) {
  const cleaned = String(name || 'relay-workspace')
    .replace(/[^\w.-]+/g, '-')
    .replace(/^[-.]+|[-.]+$/g, '');
  if (!cleaned || cleaned === '.' || cleaned === '..') return 'relay-workspace';
  return cleaned;
}

// Convert a renderer-supplied relative path to OS segments, rejecting
// traversal and absolute paths. Returns null when unsafe.
function workspaceRelativePath(relative) {
  if (typeof relative !== 'string' || !relative) return null;
  const normalized = relative.replace(/\\/g, '/');
  if (normalized.startsWith('/') || /^[a-zA-Z]:/.test(normalized)) return null;
  const parts = normalized.split('/');
  if (parts.some((part) => !part || part === '.' || part === '..')) return null;
  return parts.join(path.sep);
}

// ---- IPC surface: the renderer can only call these channels. ----
function applyUpdateChannel(channel) {
  updateChannel = channel === 'beta' ? 'beta' : 'stable';
  if (updater) {
    if ('allowPrerelease' in updater) updater.allowPrerelease = updateChannel === 'beta';
    if ('channel' in updater) updater.channel = updateChannel === 'beta' ? 'beta' : 'latest';
  }
  return updateChannel;
}

function registerIpc() {
  // Local mock server (collection + saved examples) — start/stop/status IPC.
  registerMockIpc({ ipcMain, store, BrowserWindow });

  // Confluence: credentials stay in the main process; the renderer only sends
  // page metadata and storage-format content.
  registerConfluenceIpc({ ipcMain, store, getNetworkSettings: getRuntimeNetwork });
  ipcMain.handle('app:open-external', (_event, rawUrl) => {
    const url = typeof rawUrl === 'string' ? rawUrl.trim() : '';
    if (!/^https?:\/\//i.test(url)) {
      return { ok: false, error: 'Only http(s) links can be opened.' };
    }
    shell.openExternal(url);
    return { ok: true };
  });

  // Fire an HTTP request from Node (no browser CORS, full network access).
  // Uses the persistent cookie jar: attaches matching cookies and stores any
  // Set-Cookie from the response.
  ipcMain.handle('http:send', async (_event, payload) => {
    const { request, requestId } = payload || {};
    let ctx;
    try {
      // Bad TLS paths throw here: report them as a failed response, never as
      // an IPC rejection (the UI treats a rejection as a transport crash).
      ctx = createSendContext({ network: getRuntimeNetwork(), request });
    } catch (err) {
      return { ok: false, error: err.message, timeMs: 0 };
    }
    if (requestId) inflight.set(requestId, ctx);
    try {
      const result = await sendRequest(request, {
        ...ctx.options,
        cookieJar: store.getCookieJar(),
      });
      if (result.cookieJar) store.setCookieJar(result.cookieJar);
      return result;
    } finally {
      ctx.cleanup();
      if (requestId) inflight.delete(requestId);
    }
  });

  // Cancel an in-flight request by the id the renderer generated. Unknown ids
  // are not an error: the request may have finished a moment ago.
  ipcMain.handle('http:abort', (_event, requestId) => {
    const ctx = inflight.get(requestId);
    if (!ctx) return false;
    ctx.abort(new Error('Request aborted'));
    return true;
  });

  // A script-side send that also shares the cookie jar.
  const scriptSend = (req) => {
    let ctx;
    try {
      ctx = createSendContext({ network: getRuntimeNetwork(), request: req });
    } catch (err) {
      return Promise.resolve({ ok: false, error: err.message, timeMs: 0 });
    }
    return sendRequest(req, { ...ctx.options, cookieJar: store.getCookieJar() })
      .then((res) => {
        if (res.cookieJar) store.setCookieJar(res.cookieJar);
        return res;
      })
      .finally(() => ctx.cleanup());
  };

  // Run a pre-request or test script in Node and return results + mutated scopes.
  // `send` lets scripts fire ad-hoc HTTP requests (pm.sendRequest).
  ipcMain.handle('script:run', async (_event, payload) =>
    runScript({ ...payload, send: scriptSend })
  );

  // Token requests use a fresh send context per call so the configured proxy,
  // TLS material and timeout apply without holding a timer across the whole
  // authorization flow.
  const tokenFetcher = async (cfg) => {
    let ctx;
    try {
      ctx = createSendContext({
        network: getRuntimeNetwork(),
        request: { url: cfg?.accessTokenUrl || cfg?.authUrl || '' },
      });
    } catch (err) {
      return { ok: false, error: err.message };
    }
    try {
      return await fetchOAuth2Token(cfg, ctx.options);
    } finally {
      ctx.cleanup();
    }
  };

  // OAuth 2.0 token fetch (client_credentials / password / refresh_token).
  ipcMain.handle('oauth2:token', async (_event, cfg) => {
    const result = await tokenFetcher(cfg);
    if (result.ok) rememberOAuth2Token(cfg, result);
    return result;
  });

  // Full authorization-code + PKCE flow. Opens the system browser and listens
  // on 127.0.0.1 for the redirect. Tokens stay in the main process cache; the
  // renderer only receives the token result to store what the user chose.
  ipcMain.handle('oauth2:authorize', async (_event, cfg) =>
    authorizeOAuth2(cfg, {
      openBrowser: (url) => shell.openExternal(url),
      fetcher: tokenFetcher,
    })
  );

  // Token status for the UI; never returns the token itself.
  ipcMain.handle('oauth2:status', async (_event, cfg) => getOAuth2Status(cfg));

  // Cookie jar management for the UI.
  ipcMain.handle('cookies:get', async () => store.getCookieJar());
  ipcMain.handle('cookies:clear', async () => {
    store.setCookieJar([]);
    return [];
  });
  // Insert or replace a manually entered cookie; expired cookies are pruned
  // first so the table never shows stale rows. Returns the new jar.
  ipcMain.handle('cookies:set', async (_event, cookie) => {
    const jar = upsertCookie(pruneExpired(store.getCookieJar()), cookie);
    store.setCookieJar(jar);
    return jar;
  });
  // Delete by name+domain+path. Returns the new jar.
  ipcMain.handle('cookies:delete', async (_event, identity) => {
    const jar = deleteCookie(pruneExpired(store.getCookieJar()), identity);
    store.setCookieJar(jar);
    return jar;
  });

  // Native file picker for form-data file uploads. Returns file metadata.
  ipcMain.handle('file:pick', async () => {
    const win = BrowserWindow.getFocusedWindow();
    const res = await dialog.showOpenDialog(win, { properties: ['openFile'] });
    if (res.canceled || !res.filePaths.length) return null;
    const filePath = res.filePaths[0];
    let size = 0;
    try {
      size = fs.statSync(filePath).size;
    } catch {
      /* ignore */
    }
    return { filePath, fileName: path.basename(filePath), size };
  });

  // ---- Network settings (main-process owned; secrets encrypted at rest) ----
  ipcMain.handle('network:get', () => sanitizeNetworkSettings(store.getNetworkSettings()));

  // Merge secrets from the incoming edit with the stored ciphertext:
  //  - a new non-empty `password` is encrypted and replaces the stored one
  //  - `clearPassword: true` erases it
  //  - otherwise the previous ciphertext is preserved (blank field = unchanged)
  ipcMain.handle('network:set', (_event, incoming) => {
    const input = incoming && typeof incoming === 'object' ? incoming : {};
    const current = normalizeNetworkSettings(store.getNetworkSettings());

    const nextProxies = (Array.isArray(input.proxies) ? input.proxies : []).map((p) => {
      const prev = current.proxies.find((x) => x.id === p?.id);
      let passwordEnc = prev?.passwordEnc || '';
      if (p?.clearPassword) passwordEnc = '';
      else if (typeof p?.password === 'string' && p.password.length > 0) {
        passwordEnc = encryptSecret(p.password);
      }
      return { ...p, passwordEnc };
    });

    let clientCertPassphraseEnc = current.clientCertPassphraseEnc || '';
    if (input.clearClientCertPassphrase) clientCertPassphraseEnc = '';
    else if (
      typeof input.clientCertPassphrase === 'string' &&
      input.clientCertPassphrase.length > 0
    ) {
      clientCertPassphraseEnc = encryptSecret(input.clientCertPassphrase);
    }

    const next = normalizeNetworkSettings({
      ...input,
      proxies: nextProxies,
      clientCertPassphraseEnc,
    });
    store.setNetworkSettings(next);
    return sanitizeNetworkSettings(next);
  });

  // ---- Secret variables (safeStorage-backed, values never logged) ----
  // Encrypt one plaintext value. Rejects when secure storage is unavailable so
  // the renderer can show the message and leave the store untouched.
  ipcMain.handle('secrets:encrypt', (_event, value) =>
    typeof value === 'string' ? encryptSecret(value) : ''
  );

  // Decrypt one ciphertext; failures degrade to '' (the secret is unavailable,
  // not an error the UI needs to act on).
  ipcMain.handle('secrets:decrypt', (_event, encoded) =>
    typeof encoded === 'string' ? decryptSecret(encoded) : ''
  );

  // Decrypt a whole environment in one round-trip, preserving order.
  ipcMain.handle('secrets:decryptMany', (_event, encodedList) =>
    (Array.isArray(encodedList) ? encodedList : []).map((encoded) =>
      typeof encoded === 'string' ? decryptSecret(encoded) : ''
    )
  );

  // ---- WebSocket sessions (main-process owned) ----
  // The renderer supplies the session id and receives every event through
  // 'ws:event'. Connect failures are returned as data, never as an IPC
  // rejection, so the panel can show a banner instead of crashing.
  ipcMain.handle('ws:connect', async (_event, payload) => {
    const { id, url, headers, protocols, heartbeatMs } = payload || {};
    try {
      await openWsSession({
        id,
        url,
        headers,
        protocols,
        heartbeatMs,
        onEvent: (event) => forwardWsEvent(id, event),
      });
      return { ok: true };
    } catch (err) {
      return { ok: false, error: err?.message || String(err) };
    }
  });

  ipcMain.handle('ws:send', async (_event, payload) => {
    const { id, text, base64 } = payload || {};
    try {
      if (base64 !== undefined && text === undefined) {
        await sendWsFrame(id, { base64 });
      } else {
        await sendWsFrame(id, { text });
      }
      return { ok: true };
    } catch (err) {
      return { ok: false, error: err?.message || String(err) };
    }
  });

  ipcMain.handle('ws:close', async (_event, payload) => {
    const { id, code, reason } = payload || {};
    return closeWsSession(id, code, reason);
  });

  // ---- MQTT sessions (main-process owned) ----
  // Same contract as WebSocket: session id from the renderer, events through
  // 'mqtt:event', failures returned as data instead of IPC rejections.
  ipcMain.handle('mqtt:connect', async (_event, payload) => {
    const { id, url, username, password, clientId, keepalive, clean } = payload || {};
    try {
      await openMqttSession({
        id,
        url,
        username,
        password,
        clientId,
        keepalive,
        clean,
        onEvent: (event) => forwardMqttEvent(id, event),
      });
      return { ok: true };
    } catch (err) {
      return { ok: false, error: err?.message || String(err) };
    }
  });

  ipcMain.handle('mqtt:publish', async (_event, payload) => {
    const { id, topic, payload: body, base64, qos, retain } = payload || {};
    try {
      const ok = await publishMqtt(id, { topic, payload: body, base64, qos, retain });
      return ok ? { ok: true } : { ok: false, error: 'MQTT session is not open' };
    } catch (err) {
      return { ok: false, error: err?.message || String(err) };
    }
  });

  ipcMain.handle('mqtt:subscribe', async (_event, payload) => {
    const { id, topic, qos } = payload || {};
    try {
      const ok = await subscribeMqtt(id, { topic, qos });
      return ok ? { ok: true } : { ok: false, error: 'MQTT session is not open' };
    } catch (err) {
      return { ok: false, error: err?.message || String(err) };
    }
  });

  ipcMain.handle('mqtt:unsubscribe', async (_event, payload) => {
    const { id, topic } = payload || {};
    try {
      const ok = await unsubscribeMqtt(id, topic);
      return ok ? { ok: true } : { ok: false, error: 'MQTT session is not open' };
    } catch (err) {
      return { ok: false, error: err?.message || String(err) };
    }
  });

  ipcMain.handle('mqtt:close', async (_event, payload) => {
    const { id } = payload || {};
    return closeMqttSession(id);
  });

  // ---- Socket.IO sessions (main-process owned) ----
  ipcMain.handle('socketio:connect', async (_event, payload) => {
    const { id, url, auth, headers } = payload || {};
    try {
      await openSocketIoSession({
        id,
        url,
        auth,
        headers,
        onEvent: (event) => forwardSocketIoEvent(id, event),
      });
      return { ok: true };
    } catch (err) {
      return { ok: false, error: err?.message || String(err) };
    }
  });

  ipcMain.handle('socketio:emit', async (_event, payload) => {
    const { id, event, args } = payload || {};
    try {
      const ok = await emitSocketIo(id, event, args);
      return ok ? { ok: true } : { ok: false, error: 'Socket.IO session is not open' };
    } catch (err) {
      return { ok: false, error: err?.message || String(err) };
    }
  });

  ipcMain.handle('socketio:close', async (_event, payload) => {
    const { id } = payload || {};
    return closeSocketIoSession(id);
  });

  // ---- gRPC calls (main-process owned) ----
  // Every handler returns a result object, including failures; nothing here
  // rejects. Stream events go only to the focused window as 'grpc:event'.
  ipcMain.handle('grpc:services', async (_event, payload) => {
    const { protoPath, reflection, useReflection, target, tls } = payload || {};
    return loadGrpcServices({ protoPath, reflection, useReflection, target, tls });
  });

  ipcMain.handle('grpc:invoke', async (_event, payload) => {
    const { target, protoPath, service, method, message, metadata, tls, reflection } =
      payload || {};
    return invokeGrpcUnary({
      target,
      protoPath,
      service,
      method,
      message,
      metadata,
      tls,
      reflection,
    });
  });

  ipcMain.handle('grpc:stream', async (_event, payload) => {
    const {
      id,
      target,
      protoPath,
      service,
      method,
      message,
      metadata,
      tls,
      reflection,
    } = payload || {};
    return startGrpcStream({
      id,
      target,
      protoPath,
      service,
      method,
      message,
      metadata,
      tls,
      reflection,
      onEvent: (event) => forwardGrpcEvent(id, event),
    });
  });

  ipcMain.handle('grpc:stream-send', async (_event, payload) => {
    const { id, message } = payload || {};
    return sendGrpcStream(id, message);
  });

  ipcMain.handle('grpc:stream-end', async (_event, id) => endGrpcStream(id));

  ipcMain.handle('grpc:cancel', async (_event, id) => cancelGrpcStream(id));

  // Save a response body to disk. Payload: { suggestedName, base64?, text? }.
  ipcMain.handle('response:save', async (_event, payload) => {
    const win = BrowserWindow.getFocusedWindow();
    const res = await dialog.showSaveDialog(win, {
      defaultPath: payload?.suggestedName || 'response.bin',
    });
    if (res.canceled || !res.filePath) return { saved: false };
    try {
      writeResponseFile(res.filePath, payload || {});
      return { saved: true, path: res.filePath };
    } catch (err) {
      return { saved: false, error: err.message };
    }
  });

  // Export a workspace as a Git-friendly folder (one file per collection).
  ipcMain.handle('workspace:export', async (_event, payload) => {
    const { files, suggestedName } = payload || {};
    if (!files || typeof files !== 'object') return { ok: false, error: 'No files to export' };
    const entries = Object.entries(files);
    if (entries.length > WORKSPACE_EXPORT_MAX_FILES) {
      return { ok: false, error: `Too many files (max ${WORKSPACE_EXPORT_MAX_FILES})` };
    }

    const win = BrowserWindow.getFocusedWindow();
    const res = await dialog.showOpenDialog(win, {
      properties: ['openDirectory', 'createDirectory'],
    });
    if (res.canceled || !res.filePaths?.length) return { ok: false, canceled: true };

    try {
      const root = path.join(res.filePaths[0], safeExportDirName(suggestedName));
      let count = 0;
      for (const [relative, content] of entries) {
        const safe = workspaceRelativePath(relative);
        if (!safe) continue; // never write outside the chosen folder
        const target = path.join(root, safe);
        if (!target.startsWith(`${root}${path.sep}`)) continue;
        fs.mkdirSync(path.dirname(target), { recursive: true });
        fs.writeFileSync(target, typeof content === 'string' ? content : String(content ?? ''));
        count += 1;
      }
      return { ok: true, dir: root, count };
    } catch (err) {
      return { ok: false, error: err.message };
    }
  });

  // Read an exported workspace folder: manifest plus the files it references.
  ipcMain.handle('workspace:import', async () => {
    const win = BrowserWindow.getFocusedWindow();
    const res = await dialog.showOpenDialog(win, { properties: ['openDirectory'] });
    if (res.canceled || !res.filePaths?.length) return { ok: false, canceled: true };

    const root = res.filePaths[0];
    try {
      let manifest;
      try {
        const raw = fs.readFileSync(path.join(root, 'relay-workspace.json'), 'utf8');
        manifest = JSON.parse(raw);
      } catch {
        return { ok: false, error: 'Not a Relay workspace export' };
      }
      if (!manifest || manifest.format !== 'relay-workspace') {
        return { ok: false, error: 'Not a Relay workspace export' };
      }

      const wanted = new Set(['relay-workspace.json', 'globals.json']);
      for (const entry of Array.isArray(manifest.collections) ? manifest.collections : []) {
        if (typeof entry?.file === 'string') wanted.add(entry.file);
      }
      for (const entry of Array.isArray(manifest.environments) ? manifest.environments : []) {
        if (typeof entry?.file === 'string') wanted.add(entry.file);
      }
      if (wanted.size > WORKSPACE_EXPORT_MAX_FILES) {
        return { ok: false, error: `Too many files (max ${WORKSPACE_EXPORT_MAX_FILES})` };
      }

      const files = {};
      for (const relative of wanted) {
        const safe = workspaceRelativePath(relative);
        if (!safe) continue; // ignore traversal entries, never read them
        const target = path.join(root, safe);
        if (!target.startsWith(`${root}${path.sep}`)) continue;
        let stat;
        try {
          stat = fs.statSync(target);
        } catch {
          continue; // the renderer reports missing files as warnings
        }
        if (!stat.isFile()) continue;
        if (stat.size > WORKSPACE_EXPORT_MAX_FILE_BYTES) {
          return { ok: false, error: `File too large (max 2 MB): ${relative}` };
        }
        files[relative.replace(/\\/g, '/')] = fs.readFileSync(target, 'utf8');
      }

      return { ok: true, files };
    } catch (err) {
      return { ok: false, error: err.message };
    }
  });

  ipcMain.handle('docs:export-pdf', async (_event, payload = {}) => {
    const html = typeof payload?.html === 'string' ? payload.html : '';
    if (!html) return { ok: false, error: 'The documentation HTML is empty.' };
    const suggestedName = String(payload?.suggestedName || 'documentation.pdf');
    const tempPath = path.join(
      app.getPath('temp'),
      `relay-docs-${Date.now()}-${process.pid}.html`
    );
    let win = null;
    try {
      fs.writeFileSync(tempPath, html, 'utf8');
      win = new BrowserWindow({
        show: false,
        webPreferences: {
          sandbox: true,
          contextIsolation: true,
          nodeIntegration: false,
          javascript: false,
        },
      });
      await win.loadFile(tempPath);
      const pdf = await win.webContents.printToPDF({
        printBackground: true,
        pageSize: 'A4',
      });
      const result = await dialog.showSaveDialog(mainWindow || undefined, {
        defaultPath: suggestedName,
        filters: [{ name: 'PDF', extensions: ['pdf'] }],
      });
      if (result.canceled) return { ok: true, saved: false };
      fs.writeFileSync(result.filePath, pdf);
      return { ok: true, saved: true, filePath: result.filePath };
    } catch (err) {
      return { ok: false, error: err?.message || String(err) };
    } finally {
      if (win && !win.isDestroyed()) win.destroy();
      fs.rmSync(tempPath, { force: true });
    }
  });

  ipcMain.handle('updater:get-status', () => lastUpdateStatus);
  ipcMain.handle('updater:mac-check', async (_event, payload = {}) => {
    if (process.platform !== 'darwin') {
      return { ok: false, error: 'The custom installer is macOS-only.' };
    }
    const channel = applyUpdateChannel(payload?.channel);
    try {
      const data = await checkMacUpdate({
        currentVersion: app.getVersion(),
        arch: process.arch,
        channel,
      });
      return { ok: true, data };
    } catch (err) {
      return { ok: false, error: err?.message || String(err) };
    }
  });
  ipcMain.handle('updater:mac-install', async (_event, payload = {}) => {
    if (process.platform !== 'darwin') {
      return { ok: false, error: 'The custom installer is macOS-only.' };
    }
    const channel = applyUpdateChannel(payload?.channel);
    const notify = (status) => {
      if (mainWindow && !mainWindow.isDestroyed()) {
        mainWindow.webContents.send('updater:mac-progress', status);
      }
    };
    let zipPath = null;
    let scriptPath = null;
    const cleanup = () => {
      if (zipPath) fs.rmSync(zipPath, { force: true });
      if (scriptPath) fs.rmSync(scriptPath, { force: true });
      zipPath = null;
      scriptPath = null;
    };
    const fail = (code, error) => {
      cleanup();
      return { ok: false, code, error };
    };
    try {
      const info = await checkMacUpdate({
        currentVersion: app.getVersion(),
        arch: process.arch,
        channel,
      });
      if (!info.available) {
        return { ok: false, code: 'no_update', error: 'No newer release was found.' };
      }
      await systemPreferences.promptTouchID(`Authorize Relay ${info.version} update`);
      notify({ phase: 'downloading', percent: 0, version: info.version });
      zipPath = path.join(
        app.getPath('temp'),
        `relay-update-${info.version}-${process.pid}.zip`
      );
      await downloadToFile(info.url, zipPath, {
        onProgress: (progress) => notify({ phase: 'downloading', ...progress, version: info.version }),
      });
      const checksum = await sha512Base64(zipPath);
      if (checksum !== info.sha512) {
        return fail('checksum', 'Update checksum mismatch.');
      }

      const appPath = path.resolve(app.getPath('exe'), '../../..');
      if (!appPath.endsWith('.app') || appPath.includes('/AppTranslocation/')) {
        return fail('install_path', 'Move Relay into /Applications before installing updates.');
      }
      try {
        fs.accessSync(path.dirname(appPath), fs.constants.W_OK);
      } catch {
        return fail(
          'permission',
          'Relay cannot write to its install folder. Reinstall it in /Applications.'
        );
      }

      scriptPath = path.join(
        app.getPath('temp'),
        `relay-install-${info.version}-${process.pid}.sh`
      );
      fs.writeFileSync(
        scriptPath,
        buildInstallerScript({ appPath, zipPath, pid: process.pid }),
        { mode: 0o755 }
      );
      notify({ phase: 'installing', percent: 100, version: info.version });
      spawn('/bin/bash', [scriptPath], { detached: true, stdio: 'ignore' }).unref();
      setTimeout(() => app.exit(0), 400);
      return { ok: true, version: info.version };
    } catch (err) {
      cleanup();
      return { ok: false, error: err?.message || String(err) };
    }
  });
  ipcMain.handle('updater:check', async (_event, payload = {}) => {
    applyUpdateChannel(payload?.channel);
    if (!updater) return { ok: false, error: 'Updater is unavailable.' };
    try {
      await updater.checkForUpdates();
      return { ok: true };
    } catch (err) {
      return { ok: false, error: err?.message || String(err) };
    }
  });
  ipcMain.handle('updater:set-channel', (_event, channel) => {
    const previous = updateChannel;
    const next = applyUpdateChannel(channel);
    if (previous !== next) lastUpdateStatus = null;
    return { ok: true, channel: next };
  });
  ipcMain.handle('updater:install', (_event, payload = {}) => {
    if (!updater) return { ok: false, error: 'Updater is unavailable.' };
    updater.quitAndInstall(payload.silent !== false, true);
    return { ok: true };
  });
  ipcMain.handle('updater:set-auto-install', (_event, enabled) => {
    pendingAutoInstall = enabled === true;
    if (!updater) return { ok: true, pending: true };
    updater.autoInstallOnAppQuit = pendingAutoInstall;
    return { ok: true, enabled: updater.autoInstallOnAppQuit };
  });

  // Read-only app metadata. The renderer uses `isPackaged` to avoid showing
  // release-only prompts (such as the daily donation reminder) in dev/tests.
  // Windows draws its caption buttons in the overlay; keep their colors in step
  // with the light/dark header. Only plain #rrggbb values are accepted.
  ipcMain.handle('window:titlebar-colors', (_event, colors) => {
    const hex = /^#[0-9a-f]{6}$/i;
    if (process.platform !== 'win32' || !mainWindow || mainWindow.isDestroyed()) return false;
    if (!hex.test(colors?.color || '') || !hex.test(colors?.symbolColor || '')) return false;
    mainWindow.setTitleBarOverlay({ color: colors.color, symbolColor: colors.symbolColor, height: 44 });
    return true;
  });
  ipcMain.handle('app:info', () => ({
    version: app.getVersion(),
    isPackaged: app.isPackaged,
    platform: process.platform,
    releaseUrl: 'https://github.com/abdullahPrasetio/relay/releases/latest',
    // Shown in dev too so the prompt can be checked locally; E2E sets the
    // env var to keep unrelated specs free of an unsolicited modal.
    donationPrompt: process.env.RELAY_DISABLE_DONATION_PROMPT !== '1',
    featureTours: process.env.RELAY_DISABLE_FEATURE_TOURS !== '1',
  }));

  // The renderer finished its unsaved-work prompt and allows the close.
  ipcMain.handle('app:close-confirmed', () => {
    allowWindowClose = true;
    // `mainWindow.close()` alone leaves the process alive on macOS (no
    // window-all-closed quit), which makes quit look hung. This is a
    // single-window app: an explicit close means quit.
    app.quit();
    return true;
  });

  // Data persistence channels. Main-owned Confluence ciphertext never crosses
  // the bridge; the renderer gets workspace data only.
  ipcMain.handle('store:get', async () => {
    const rendererData = { ...store.getAll() };
    // The renderer must never see main-owned Confluence ciphertext.
    delete rendererData.confluenceByWorkspace;
    // Cloud server config is exposed through cloud:get-config instead.
    delete rendererData.cloudBaseUrl;
    // MCP config (token hashes) is exposed through mcp:get-config instead.
    delete rendererData.mcp;
    delete rendererData.mcpAudit;
    // Mock server binding/token digest is exposed through mock:get-config.
    delete rendererData.mockServer;
    return rendererData;
  });
  ipcMain.handle('store:set', async (_event, data) => {
    store.setAll(data);
    return true;
  });
}
