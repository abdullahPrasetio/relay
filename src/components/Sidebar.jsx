import React, { useEffect, useRef, useState } from 'react';
import { newCollection, newEnvironment } from '../lib/factory.js';
import '../styles/history.css';
import {
  renameNode,
  renameCollection,
  deleteNode,
  addFolder,
  addRequest,
  duplicateNode,
  flattenRequests,
  findNodePath,
  moveNode,
  moveNodeTo,
  moveNodeBefore,
} from '../lib/collectionTree.js';
import { toPostmanCollection } from '../lib/postmanFormat.js';
import { collectionToHtml, suggestDocsName } from '../lib/apiDocs.js';
import ExportDocsModal from './ExportDocsModal.jsx';
import { importAny } from '../lib/import/index.js';
import { toPostmanEnvironment, fromPostmanEnvironment } from '../lib/environmentFormat.js';
import { renameEnvironment, withDuplicate } from '../lib/environmentCopy.js';
import TreeNode from './TreeNode.jsx';
import ContextMenu from './ContextMenu.jsx';
import { CopyVariablesModal } from './CopyVariablesFrom.jsx';
import Icon from './Icon.jsx';
import EnvBar from './EnvBar.jsx';
import { useDialogs } from './Dialogs.jsx';

const TREE_STATE_PREFIX = 'relay-sidebar-tree:';

function treeStateKey(workspaceId) {
  return `${TREE_STATE_PREFIX}${workspaceId || 'default'}`;
}

function readTreeState(workspaceId) {
  try {
    if (typeof localStorage === 'undefined') return {};
    const raw = localStorage.getItem(treeStateKey(workspaceId));
    const parsed = raw ? JSON.parse(raw) : null;
    return parsed && typeof parsed === 'object' && !Array.isArray(parsed) ? parsed : {};
  } catch {
    return {};
  }
}

function writeTreeState(workspaceId, nodes) {
  try {
    if (typeof localStorage === 'undefined') return;
    localStorage.setItem(treeStateKey(workspaceId), JSON.stringify(nodes));
  } catch {
    /* storage unavailable: keep the in-memory state */
  }
}

function collectFolderIds(items, out) {
  for (const item of items || []) {
    if (item.type !== 'folder') continue;
    out.add(item.id);
    collectFolderIds(item.items, out);
  }
  return out;
}

export default function Sidebar({
  workspaceId = null,
  workspaceName = '',
  collections,
  onChangeCollections,
  environments,
  onChangeEnvironments,
  activeEnvId,
  onSelectEnv,
  globals,
  onChangeGlobals,
  history,
  onClearHistory,
  historyLimit = 100,
  onChangeHistoryLimit,
  onRemoveHistory,
  activeRequestId,
  onOpenRequest,
  pinnedIds = [],
  onTogglePin,
  onEditCollectionVars,
  onOpenCollection,
  onOpenValidation,
  onEditEnvironment,
  onRun,
  onSyncConfluence,
  docsTarget = null,
  onOpenDocs,
  view = 'collections',
  query: externalQuery,
  onQueryChange,
}) {
  const [treeState, setTreeState] = useState(() => ({
    workspaceId,
    nodes: readTreeState(workspaceId),
  }));
  const openNodes = treeState.workspaceId === workspaceId ? treeState.nodes : {};
  const [localQuery, setLocalQuery] = useState('');
  // The header's global search drives filtering when provided; otherwise the
  // sidebar keeps its own local search box.
  const query = externalQuery != null ? externalQuery : localQuery;
  const setQuery = onQueryChange || setLocalQuery;
  const dragRef = useRef(null); // { collectionId, nodeId }
  const fileInputRef = useRef(null);
  const dialogs = useDialogs();
  const [historyQuery, setHistoryQuery] = useState('');
  const [historyMethod, setHistoryMethod] = useState('all');
  const [historyStatus, setHistoryStatus] = useState('all');
  const [collectionMenu, setCollectionMenu] = useState(null); // { id, x, y }
  const [docsExportCollection, setDocsExportCollection] = useState(null);
  const [fileDragging, setFileDragging] = useState(false);

  const dnd = {
    onDragStart(collectionId, nodeId) {
      dragRef.current = { collectionId, nodeId };
    },
    onDragEnd() {
      dragRef.current = null;
    },
    onDrop(targetCollectionId, targetFolderId) {
      const src = dragRef.current;
      dragRef.current = null;
      if (!src || src.nodeId === targetFolderId) return;
      onChangeCollections(
        moveNodeTo(collections, src.nodeId, targetCollectionId, targetFolderId)
      );
    },
    // Drop onto a request row: reorder so the dragged node sits before it.
    onDropBefore(targetNodeId) {
      const src = dragRef.current;
      dragRef.current = null;
      if (!src || src.nodeId === targetNodeId) return;
      onChangeCollections(moveNodeBefore(collections, src.nodeId, targetNodeId));
    },
  };

  function toggleNode(id) {
    setTreeState((prev) => {
      if (prev.workspaceId !== workspaceId) return prev;
      return { ...prev, nodes: { ...prev.nodes, [id]: !prev.nodes[id] } };
    });
  }

  // Switching workspaces loads that workspace's expansion map. Persisting is
  // skipped until the state belongs to the current workspace, so a switch can
  // never copy one workspace's tree state onto another.
  useEffect(() => {
    if (treeState.workspaceId === workspaceId) return;
    setTreeState({ workspaceId, nodes: readTreeState(workspaceId) });
  }, [workspaceId, treeState.workspaceId]);

  useEffect(() => {
    if (treeState.workspaceId !== workspaceId) return;
    writeTreeState(workspaceId, treeState.nodes);
  }, [treeState, workspaceId]);

  function expandAll() {
    setTreeState((prev) => {
      if (prev.workspaceId !== workspaceId) return prev;
      const next = { ...prev.nodes };
      for (const collection of collections) {
        next[collection.id] = true;
        collectFolderIds(collection.items, new Set()).forEach((id) => {
          next[id] = true;
        });
      }
      return { ...prev, nodes: next };
    });
  }

  function collapseAll() {
    setTreeState((prev) =>
      prev.workspaceId === workspaceId ? { ...prev, nodes: {} } : prev
    );
  }

  async function addCollection() {
    const name = await dialogs.prompt('Collection name', 'New Collection', {
      title: 'New Collection',
      okLabel: 'Create',
    });
    if (name == null) return;
    onChangeCollections([
      ...collections,
      { ...newCollection(name || 'New Collection') },
    ]);
  }

  async function deleteCollection(collectionId, name) {
    const ok = await dialogs.confirm(
      `Delete collection "${name}"? This removes all its requests.`,
      { title: 'Delete Collection', okLabel: 'Delete', danger: true }
    );
    if (!ok) return;
    onChangeCollections(collections.filter((c) => c.id !== collectionId));
  }

  function exportCollection(collection) {
    const data = JSON.stringify(toPostmanCollection(collection), null, 2);
    const blob = new Blob([data], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `${collection.name.replace(/[^\w.-]+/g, '_')}.postman_collection.json`;
    a.click();
    URL.revokeObjectURL(url);
  }

  // Static HTML API docs. Uses the native save dialog when the Electron
  // bridge is available and a Blob download in the browser.
  async function exportDocs(collection, options = {}) {
    const environment = (environments || []).find((entry) => entry.id === activeEnvId) || null;
    const html = collectionToHtml(collection, {
      workspaceName,
      environment,
      globals,
      ...options,
    });
    const bridge = typeof window !== 'undefined' ? window.api : null;
    if (options.format === 'pdf') {
      if (!bridge?.exportDocsPdf) {
        return { ok: false, error: 'PDF export requires the desktop app.' };
      }
      try {
        return await bridge.exportDocsPdf({
          html,
          suggestedName: suggestDocsName(collection).replace(/\.html$/i, '.pdf'),
        });
      } catch (err) {
        return { ok: false, error: err?.message || String(err) };
      }
    }
    const suggestedName = suggestDocsName(collection);
    if (bridge?.saveResponse) {
      try {
        const result = await bridge.saveResponse({ suggestedName, text: html });
        if (result?.saved === false) {
          return result.error ? { ok: false, error: result.error } : { ok: false };
        }
        return { ok: true };
      } catch (err) {
        return { ok: false, error: err.message || String(err) };
      }
    }
    const blob = new Blob([html], { type: 'text/html' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = suggestedName;
    a.click();
    URL.revokeObjectURL(url);
    return { ok: true };
  }

  function onImportClick() {
    fileInputRef.current?.click();
  }

  // One button for every supported format: Postman, OpenAPI/Swagger, HAR,
  // cURL and Insomnia. Detection happens on the file text, so the picker does
  // not need a format selector.
  // Accumulates across files so a multi-file drop does not overwrite itself
  // with stale `collections`/`environments`.
  function importTexts(texts) {
    const newCollections = [];
    const newEnvs = [];
    const errors = [];
    for (const text of texts) {
      try {
        const json = (() => { try { return JSON.parse(text); } catch { return null; } })();
        // A Postman environment has no collection shape, so importAny cannot see it.
        if (json && json._postman_variable_scope === 'environment' && Array.isArray(json.values)) {
          newEnvs.push(fromPostmanEnvironment(json));
          continue;
        }
        const result = importAny(text);
        newCollections.push(...result.collections);
        newEnvs.push(...result.environments);
      } catch (err) {
        errors.push(err.message);
      }
    }
    if (newCollections.length) onChangeCollections([...collections, ...newCollections]);
    if (newEnvs.length) onChangeEnvironments([...environments, ...newEnvs]);
    if (errors.length) dialogs.alert('Failed to import: ' + errors.join('; '), { title: 'Import Error' });
  }
  function onFileChosen(e) {
    const file = e.target.files?.[0];
    if (!file) return;
    const reader = new FileReader();
    reader.onload = () => importTexts([String(reader.result || '')]);
    reader.readAsText(file);
    e.target.value = '';
  }
  // Capture phase: tree rows stop propagation of their own drops, so file
  // drops must be claimed before they reach a row.
  const hasFiles = (e) => Array.from(e.dataTransfer?.types || []).includes('Files');
  function onFileDragOver(e) {
    if (!hasFiles(e)) return;
    e.preventDefault();
    e.stopPropagation();
    setFileDragging(true);
  }
  function onFileDrop(e) {
    if (!hasFiles(e)) return;
    e.preventDefault();
    e.stopPropagation();
    setFileDragging(false);
    Promise.all(Array.from(e.dataTransfer.files).map((f) => f.text())).then(importTexts);
  }
  // Actions passed down to tree nodes.
  const actions = {
    async rename(collectionId, nodeId, currentName) {
      const name = await dialogs.prompt('New name', currentName || '', {
        title: 'Rename',
        okLabel: 'Rename',
      });
      if (name == null) return;
      onChangeCollections(renameNode(collections, collectionId, nodeId, name));
    },
    async remove(collectionId, nodeId, name) {
      const ok = await dialogs.confirm(`Delete "${name}"?`, {
        title: 'Delete',
        okLabel: 'Delete',
        danger: true,
      });
      if (!ok) return;
      onChangeCollections(deleteNode(collections, collectionId, nodeId));
    },
    async addFolder(collectionId, parentFolderId) {
      const name = await dialogs.prompt('Folder name', 'New Folder', {
        title: 'New Folder',
        okLabel: 'Create',
      });
      if (name == null) return;
      onChangeCollections(addFolder(collections, collectionId, parentFolderId, name || 'New Folder'));
    },
    addRequest(collectionId, parentFolderId) {
      const { collections: next, node } = addRequest(collections, collectionId, parentFolderId);
      onChangeCollections(next);
      // Reveal the new request: open the collection and every folder above it,
      // otherwise adding into a collapsed tree looks like nothing happened.
      const chain = parentFolderId ? findNodePath(next, parentFolderId) || [] : [];
      setTreeState((prev) => {
        if (prev.workspaceId !== workspaceId) return prev;
        const nodes = { ...prev.nodes };
        for (const item of [collectionId, ...chain.map((entry) => entry.id)]) nodes[item] = true;
        return { ...prev, nodes };
      });
      onOpenRequest(node);
    },
    duplicate(collectionId, nodeId) {
      onChangeCollections(duplicateNode(collections, collectionId, nodeId));
    },
    move(collectionId, nodeId, delta) {
      onChangeCollections(moveNode(collections, collectionId, nodeId, delta));
    },
    run(collectionId, folderId) {
      onRun(collectionId, folderId);
    },
    isPinned(nodeId) {
      return pinnedIds.includes(nodeId);
    },
    togglePin(nodeId) {
      onTogglePin?.(nodeId);
    },
    editValidation(collectionId, nodeId) {
      onOpenValidation?.({ collectionId, nodeId });
    },
  };

  // Shared by the kebab and right-click menus so both entry points stay in
  // sync.
  function collectionItems(collection) {
    return [
      { label: 'Run Collection', onClick: () => onRun(collection.id, null) },
      { label: 'Edit Collection', onClick: () => onOpenCollection(collection.id) },
      { label: 'Add Request', onClick: () => actions.addRequest(collection.id, null) },
      { label: 'Add Folder', onClick: () => actions.addFolder(collection.id, null) },
      {
        label: 'Rename',
        onClick: async () => {
          const name = await dialogs.prompt('Collection name', collection.name, {
            title: 'Rename Collection',
            okLabel: 'Rename',
          });
          if (name == null) return;
          onChangeCollections(renameCollection(collections, collection.id, name));
        },
      },
      { label: 'Export (Postman v2.1)', onClick: () => exportCollection(collection) },
      { label: 'Export docs…', onClick: () => setDocsExportCollection(collection) },
      { label: 'Sync to Confluence…', onClick: () => onSyncConfluence?.(collection.id) },
      { label: 'Delete', danger: true, onClick: () => deleteCollection(collection.id, collection.name) },
    ];
  }

  const historyMethods = [...new Set((history || []).map((h) => h.method).filter(Boolean))].sort();
  const filteredHistory = filterHistory(history || [], {
    query: historyQuery,
    method: historyMethod,
    status: historyStatus,
  });
  const historyGroups = groupHistoryByDay(filteredHistory);

  return (
    <aside className="sidebar">
      <div className="sidebar-header">
        <span className="sidebar-title">
          {view === 'collections' && 'Collections'}
          {view === 'environments' && 'Environments'}
          {view === 'history' && 'History'}
          {view === 'docs' && 'Documentation'}
        </span>
      </div>

      <div className="sidebar-env">
        <EnvBar
          environments={environments}
          activeEnvId={activeEnvId}
          onSelect={onSelectEnv}
          onChange={onChangeEnvironments}
          globals={globals}
          onChangeGlobals={onChangeGlobals}
        />
      </div>

      {view === 'environments' && (
        <EnvironmentsPanel
          environments={environments}
          activeEnvId={activeEnvId}
          onSelectEnv={onSelectEnv}
          onChangeEnvironments={onChangeEnvironments}
          onEditEnvironment={onEditEnvironment}
          dialogs={dialogs}
        />
      )}

      {view === 'collections' && (
        <div
          className={`sidebar-content ${fileDragging ? 'file-drop-active' : ''}`}
          data-tour="collections.dropImport"
          onDragOverCapture={onFileDragOver}
          onDragLeave={(e) => {
            if (!e.currentTarget.contains(e.relatedTarget)) setFileDragging(false);
          }}
          onDropCapture={onFileDrop}
        >
          <div className="sidebar-actions">
            <button className="mini-btn" data-tour="collections.new" onClick={addCollection}>
              + New
            </button>
            <button
              className="mini-btn"
              data-tour="collections.import"
              onClick={onImportClick}
              title="Import Postman, OpenAPI/Swagger, HAR, cURL or Insomnia"
            >
              Import
            </button>
            <input
              ref={fileInputRef}
              type="file"
              accept=".json,.har,.yaml,.yml,.sh,.txt,application/json"
              style={{ display: 'none' }}
              onChange={onFileChosen}
            />
          </div>

          <input
            className="tree-search"
            data-tour="collections.search"
            placeholder="Search requests…"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
          />

          <div className="tree-bulk-actions">
            <button
              className="mini-btn"
              data-tour="collections.expand"
              data-testid="collections-expand-all"
              onClick={expandAll}
              disabled={collections.length === 0}
            >
              <Icon name="chevronDown" size={12} />
              Expand all
            </button>
            <button
              className="mini-btn"
              data-testid="collections-collapse-all"
              onClick={collapseAll}
              disabled={collections.length === 0}
            >
              <Icon name="chevronRight" size={12} />
              Collapse all
            </button>
          </div>

          {collections.length === 0 && (
            <div className="sidebar-empty">No collections yet. Click “+ New”.</div>
          )}

          <div className="collection-tree" data-tour="collections.tree">
          {collections.map((c) => {
            const isOpen = query ? true : Boolean(openNodes[c.id]);
            const filteredItems = filterTree(c.items, query);
            if (query && filteredItems.length === 0) return null;
            return (
              <div key={c.id} className="collection">
                <div
                  className="tree-row collection-row"
                  onDragOver={(e) => e.preventDefault()}
                  onContextMenu={(e) => {
                    e.preventDefault();
                    e.stopPropagation();
                    setCollectionMenu({ id: c.id, x: e.clientX, y: e.clientY });
                  }}
                  onDrop={(e) => {
                    e.preventDefault();
                    dnd.onDrop(c.id, null);
                  }}>
                  <button className="twisty" onClick={() => toggleNode(c.id)}>
                    <Icon name={isOpen ? 'chevronDown' : 'chevronRight'} size={14} />
                  </button>
                  <span className="tree-icon"><Icon name="collection" size={15} /></span>
                  <span
                    className="tree-label collection-name"
                    title="Open collection settings"
                    onClick={() => onOpenCollection(c.id)}
                  >
                    {c.name}
                  </span>
                  <CollectionKebab items={collectionItems(c)} />
                </div>
                {isOpen && (
                  <div className="tree-children">
                    {filteredItems.length === 0 && (
                      <div className="tree-empty" style={{ paddingLeft: 22 }}>
                        {query ? 'No matches.' : 'Empty. Use the ⋯ menu to add a request or folder.'}
                      </div>
                    )}
                    {filteredItems.map((node) => (
                      <TreeNode
                        key={node.id}
                        node={node}
                        depth={1}
                        collectionId={c.id}
                        activeRequestId={activeRequestId}
                        onOpenRequest={onOpenRequest}
                        actions={actions}
                        dnd={dnd}
                        openNodes={openNodes}
                        onToggleNode={toggleNode}
                        forceOpen={Boolean(query)}
                      />
                    ))}
                  </div>
                )}
                {collectionMenu?.id === c.id && (
                  <ContextMenu
                    x={collectionMenu.x}
                    y={collectionMenu.y}
                    items={collectionItems(c)}
                    onClose={() => setCollectionMenu(null)}
                  />
                )}
              </div>
            );
          })}
          </div>
        </div>
      )}

      {view === 'docs' && (
        <div className="sidebar-content docs-nav">
          <button
            type="button"
            className={`docs-nav-item${
              !docsTarget || docsTarget.type === 'workspace' ? ' active' : ''
            }`}
            data-testid="docs-nav-workspace"
            onClick={() => onOpenDocs?.({ type: 'workspace' })}
          >
            <Icon name="workspace" size={15} />
            <span className="docs-nav-label">Workspace overview</span>
          </button>
          <div className="docs-nav-title">Collections</div>
          {collections.length === 0 && (
            <div className="sidebar-empty">No collections yet.</div>
          )}
          {collections.map((collection) => (
            <button
              type="button"
              key={collection.id}
              className={`docs-nav-item${
                docsTarget?.type === 'collection' &&
                docsTarget.collectionId === collection.id
                  ? ' active'
                  : ''
              }`}
              data-testid={`docs-nav-collection-${collection.id}`}
              onClick={() =>
                onOpenDocs?.({ type: 'collection', collectionId: collection.id })
              }
            >
              <Icon name="collection" size={15} />
              <span className="docs-nav-label">{collection.name}</span>
              <span className="docs-nav-count">
                {flattenRequests(collection).length}
              </span>
            </button>
          ))}
        </div>
      )}

      {view === 'history' && (
        <div className="sidebar-content history-view" data-tour="history.list">
          <div className="history-toolbar" data-tour="history.filters">
            <input
              className="tree-search"
              placeholder="Search history…"
              value={historyQuery}
              onChange={(e) => setHistoryQuery(e.target.value)}
            />
            <div className="history-filters">
              <select
                className="history-filter"
                aria-label="Filter by method"
                value={historyMethod}
                onChange={(e) => setHistoryMethod(e.target.value)}
              >
                <option value="all">All methods</option>
                {historyMethods.map((m) => (
                  <option key={m} value={m}>
                    {m}
                  </option>
                ))}
              </select>
              <select
                className="history-filter"
                aria-label="Filter by status"
                value={historyStatus}
                onChange={(e) => setHistoryStatus(e.target.value)}
              >
                <option value="all">All statuses</option>
                <option value="2xx">2xx</option>
                <option value="3xx">3xx</option>
                <option value="4xx">4xx</option>
                <option value="5xx">5xx</option>
                <option value="errors">Errors</option>
              </select>
            </div>
            <div className="history-retention">
              <label htmlFor="history-limit">Keep</label>
              <HistoryLimitInput value={historyLimit} onChange={onChangeHistoryLimit} />
              <span>entries</span>
              <button
                className="mini-btn history-clear"
                onClick={onClearHistory}
                disabled={history.length === 0}
              >
                Clear
              </button>
            </div>
          </div>

          {history.length === 0 && <div className="sidebar-empty">No history yet.</div>}
          {history.length > 0 && filteredHistory.length === 0 && (
            <div className="sidebar-empty">No history entries match these filters.</div>
          )}

          {historyGroups.map((group) => (
            <div key={group.label} className="history-group">
              <div className="history-date">{group.label}</div>
              {group.entries.map((h) => (
                <div
                  key={h.id}
                  className="history-item"
                  onClick={() => h.snapshot && onOpenRequest(h.snapshot)}
                >
                  <span className={`method-tag method-${h.method}`}>{h.method}</span>
                  <span className="history-url" title={h.url}>
                    {h.url}
                  </span>
                  {h.status != null ? (
                    <span className={`history-status s${Math.floor(h.status / 100)}`}>
                      {h.status}
                    </span>
                  ) : (
                    !h.ok && <span className="history-status s5">error</span>
                  )}
                  <button
                    className="icon-btn history-delete"
                    title="Delete from history"
                    aria-label="Delete history entry"
                    onClick={(e) => {
                      e.stopPropagation();
                      onRemoveHistory?.(h.id);
                    }}
                  >
                    <Icon name="trash" size={13} />
                  </button>
                </div>
              ))}
            </div>
          ))}
        </div>
      )}
      {docsExportCollection && (
        <ExportDocsModal
          collection={docsExportCollection}
          workspaceName={workspaceName}
          environment={(environments || []).find((entry) => entry.id === activeEnvId) || null}
          globals={globals}
          onExport={(options) => exportDocs(docsExportCollection, options)}
          onClose={() => setDocsExportCollection(null)}
        />
      )}
    </aside>
  );
}

function HistoryLimitInput({ value, onChange }) {
  const [draft, setDraft] = useState(String(value));
  useEffect(() => {
    setDraft(String(value));
  }, [value]);

  function commit() {
    const n = Number(draft);
    if (Number.isFinite(n) && n >= 10 && n <= 1000) {
      onChange?.(Math.trunc(n));
    } else {
      setDraft(String(value));
    }
  }

  return (
    <input
      id="history-limit"
      className="history-limit-input"
      type="number"
      min={10}
      max={1000}
      aria-label="History retention limit"
      value={draft}
      onChange={(e) => setDraft(e.target.value)}
      onBlur={commit}
      onKeyDown={(e) => {
        if (e.key === 'Enter') commit();
      }}
    />
  );
}

// Search (method/url), method and status-bucket filters for the history view.
function filterHistory(entries, { query, method, status }) {
  const q = String(query || '').trim().toLowerCase();
  return (entries || []).filter((h) => {
    if (method && method !== 'all' && h.method !== method) return false;
    if (status && status !== 'all') {
      if (status === 'errors') {
        if (h.ok) return false;
      } else {
        const bucket = h.status != null ? `${Math.floor(h.status / 100)}xx` : '';
        if (bucket !== status) return false;
      }
    }
    if (!q) return true;
    return `${h.method || ''} ${h.url || ''}`.toLowerCase().includes(q);
  });
}

function pad2(n) {
  return String(n).padStart(2, '0');
}

function dayKey(date) {
  return `${date.getFullYear()}-${pad2(date.getMonth() + 1)}-${pad2(date.getDate())}`;
}

function historyDayLabel(at) {
  const d = at ? new Date(at) : null;
  if (!d || Number.isNaN(d.getTime())) return 'Unknown';
  const now = new Date();
  const key = dayKey(d);
  if (key === dayKey(now)) return 'Today';
  const yesterday = new Date(now);
  yesterday.setDate(now.getDate() - 1);
  if (key === dayKey(yesterday)) return 'Yesterday';
  return key;
}

// Group newest-first entries by calendar day, preserving their order.
function groupHistoryByDay(entries) {
  const groups = new Map();
  for (const entry of entries || []) {
    const label = historyDayLabel(entry.at);
    if (!groups.has(label)) groups.set(label, []);
    groups.get(label).push(entry);
  }
  return [...groups].map(([label, groupEntries]) => ({ label, entries: groupEntries }));
}

// Filter a tree by a case-insensitive query against request name/url and
// folder name. Folders are kept if they contain any matching descendant.
function filterTree(items, query) {
  if (!query || !query.trim()) return items;
  const q = query.toLowerCase();
  const walk = (list) => {
    const out = [];
    for (const node of list) {
      if (node.type === 'folder') {
        const children = walk(node.items);
        const nameMatch = (node.name || '').toLowerCase().includes(q);
        if (children.length > 0 || nameMatch) {
          out.push({ ...node, items: children.length > 0 ? children : node.items });
        }
      } else {
        const hay = `${node.name || ''} ${node.url || ''} ${node.method || ''}`.toLowerCase();
        if (hay.includes(q)) out.push(node);
      }
    }
    return out;
  };
  return walk(items);
}

// Environments list panel (shown when the rail selects "Environments").
function EnvironmentsPanel({ environments, activeEnvId, onSelectEnv, onChangeEnvironments, onEditEnvironment, dialogs }) {
  const envFileRef = useRef(null);
  const [envMenu, setEnvMenu] = useState(null); // { id, x, y } for the right-click menu
  const [copyTargetId, setCopyTargetId] = useState(null);
  const copyTarget = environments.find((e) => e.id === copyTargetId) || null;
  // Same actions in the kebab and the right-click menu.
  const envItems = (env) => [
    {
      label: 'Edit variables',
      onClick: () => {
        onSelectEnv(env.id);
        onEditEnvironment(env.id);
      },
    },
    { label: 'Rename', onClick: () => renameEnv(env) },
    { label: 'Duplicate', onClick: () => onChangeEnvironments(withDuplicate(environments, env.id).environments) },
    ...(environments.length > 1 ? [{ label: 'Copy variables from…', onClick: () => setCopyTargetId(env.id) }] : []),
    { label: 'Export', onClick: () => exportEnv(env) },
    { label: 'Delete', danger: true, onClick: () => removeEnv(env.id, env.name) },
  ];

  async function addEnv() {
    const name = await dialogs.prompt('Environment name', 'New Environment', {
      title: 'New Environment',
      okLabel: 'Create',
    });
    if (name == null) return;
    const env = newEnvironment(name || 'New Environment');
    onChangeEnvironments([...environments, env]);
    onSelectEnv(env.id);
    onEditEnvironment(env.id);
  }

  function exportEnv(env) {
    const data = JSON.stringify(toPostmanEnvironment(env), null, 2);
    const blob = new Blob([data], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `${env.name.replace(/[^\w.-]+/g, '_')}.postman_environment.json`;
    a.click();
    URL.revokeObjectURL(url);
  }

  function onImportEnv(e) {
    const file = e.target.files?.[0];
    if (!file) return;
    const reader = new FileReader();
    reader.onload = () => {
      try {
        const json = JSON.parse(reader.result);
        const env = fromPostmanEnvironment(json);
        onChangeEnvironments([...environments, env]);
      } catch (err) {
        dialogs.alert('Failed to import environment: ' + err.message, { title: 'Import Error' });
      }
    };
    reader.readAsText(file);
    e.target.value = '';
  }

  async function renameEnv(env) {
    const name = await dialogs.prompt('Environment name', env.name, { title: 'Rename Environment', okLabel: 'Rename' });
    if (name == null) return;
    onChangeEnvironments(renameEnvironment(environments, env.id, name));
  }
  async function removeEnv(id, name) {
    const ok = await dialogs.confirm(`Delete environment "${name}"?`, {
      title: 'Delete Environment',
      okLabel: 'Delete',
      danger: true,
    });
    if (!ok) return;
    onChangeEnvironments(environments.filter((e) => e.id !== id));
    if (activeEnvId === id) onSelectEnv(null);
  }

  return (
    <div className="sidebar-content">
      <div className="sidebar-actions">
        <button className="mini-btn" onClick={addEnv}>
          + New
        </button>
        <button className="mini-btn" onClick={() => envFileRef.current?.click()} title="Import Postman environment">
          Import
        </button>
        <input
          ref={envFileRef}
          type="file"
          accept=".json,application/json"
          style={{ display: 'none' }}
          onChange={onImportEnv}
        />
      </div>
      {environments.length === 0 && (
        <div className="sidebar-empty">No environments yet. Click “+ New”.</div>
      )}
      {environments.map((e, i) => (
        <React.Fragment key={e.id}>
        <div
          className={`tree-row request-row ${e.id === activeEnvId ? 'active' : ''}`}
          onClick={() => onSelectEnv(e.id)}
          onContextMenu={(ev) => {
            ev.preventDefault();
            setEnvMenu({ id: e.id, x: ev.clientX, y: ev.clientY });
          }}
        >
          <span className="tree-icon"><Icon name="globe" size={15} /></span>
          <span className="tree-label" onDoubleClick={() => renameEnv(e)} title="Double-click to rename">{e.name}</span>
          {e.id === activeEnvId && <span className="env-active-dot" title="Active" />}
          <CollectionKebab
            items={envItems(e)}
            tour={i === 0 ? 'environments.menu' : undefined}
            title="Environment actions"
          />
        </div>
        {/* Outside the row so menu clicks do not also select the environment. */}
        {envMenu?.id === e.id && (
          <ContextMenu x={envMenu.x} y={envMenu.y} items={envItems(e)} onClose={() => setEnvMenu(null)} />
        )}
        </React.Fragment>
      ))}
      {copyTarget && (
        <CopyVariablesModal
          target={copyTarget}
          environments={environments}
          onApply={(variables) =>
            onChangeEnvironments(environments.map((env) => (env.id === copyTarget.id ? { ...env, variables } : env)))
          }
          onClose={() => setCopyTargetId(null)}
        />
      )}
    </div>
  );
}

function CollectionKebab({ items, tour = 'collections.menu', title = 'Collection actions' }) {
  const [open, setOpen] = useState(false);
  return (
    <span className="kebab-wrap" onClick={(e) => e.stopPropagation()}>
      <button className="kebab-btn" data-tour={tour} title={title} aria-label={title} onClick={() => setOpen((v) => !v)}>
        <Icon name="kebab" size={16} />
      </button>
      {open && (
        <>
          <div className="kebab-backdrop" onClick={() => setOpen(false)} />
          <div className="kebab-menu">
            {items.map((it, i) => (
              <button
                key={i}
                className={`kebab-item ${it.danger ? 'danger' : ''}`}
                onClick={() => {
                  setOpen(false);
                  it.onClick();
                }}
              >
                {it.label}
              </button>
            ))}
          </div>
        </>
      )}
    </span>
  );
}
