import React, { useEffect, useState } from 'react';
import KeyValueEditor from './KeyValueEditor.jsx';
import { useDialogs } from './Dialogs.jsx';
import BulkEditModal from './BulkEditModal.jsx';
import { bulkEditHint, bulkRowsToText, bulkTextToRows } from '../lib/bulkEdit.js';
import AuthPanel from './AuthPanel.jsx';
import VarInput from './VarInput.jsx';
import CodeEditor from './CodeEditor.jsx';
import ScriptTools from './ScriptTools.jsx';
import Icon from './Icon.jsx';
import MockScenariosPanel from './MockScenariosPanel.jsx';
import RequestDocsPanel from './RequestDocsPanel.jsx';
import { countValidatedFields } from '../lib/fieldValidations.js';
import { computeAutoHeaders } from '../../packages/core/src/autoHeaders.js';
import { generateJsonSchemaText } from '../lib/jsonSchema.js';
import { extractPathVars } from '../../packages/core/src/variables.js';
import { buildIntrospectionRequest, parseIntrospection } from '../lib/graphql.js';
import { fromCurl } from '../lib/import/curl.js';
import {
  mergeHeaderPreset,
  presetFromHeaders,
  readHeaderPresets,
  upsertHeaderPreset,
  writeHeaderPresets,
} from '../lib/headerPresets.js';

const METHODS = ['GET', 'POST', 'PUT', 'PATCH', 'DELETE', 'HEAD', 'OPTIONS'];
const TABS = [
  'Params',
  'Authorization',
  'Headers',
  'Body',
  'Pre-request',
  'Tests',
  'Examples',
  'Docs',
  'Mock',
];

// Methods that typically carry a body open on the Body tab by default; the
// rest open on Params. (The key prop in App remounts this per request/tab, so
// the initial tab reflects the request's method.)
const BODY_METHODS = ['POST', 'PUT', 'PATCH'];

export default function RequestPanel({
  request,
  ancestors = [],
  view = null,
  onChange,
  onSend,
  onSave,
  onShowCode,
  onSetVariable,
  onOpenSettings,
  onOpenComments,
  commentsAvailable = false,
  commentsHint = '',
  onAbort,
  sending,
  dirty,
}) {
  const [tab, setTab] = useState(() =>
    view?.tab ||
    (BODY_METHODS.includes((request.method || 'GET').toUpperCase()) ? 'Body' : 'Params')
  );
  // The sidebar can ask an already-open tab to reveal a specific example.
  useEffect(() => {
    if (view?.tab) setTab(view.tab);
  }, [view]);
  // GraphQL schema fetched by the Body tab. State only: it is never persisted
  // to the request or the store.
  const [schemaState, setSchemaState] = useState({
    schema: null,
    error: '',
    loading: false,
  });

  const patch = (p) => onChange({ ...request, ...p });

  async function fetchGraphqlSchema() {
    if (schemaState.loading) return;
    const api = typeof window !== 'undefined' ? window.api : null;
    if (!api || typeof api.sendRequest !== 'function') {
      setSchemaState({ schema: null, error: 'Fetching a schema requires the desktop app.', loading: false });
      return;
    }

    setSchemaState((state) => ({ ...state, loading: true, error: '' }));
    const headers = (request.headers || []).filter((h) => h && h.enabled !== false && h.key);
    const introspectionRequest = buildIntrospectionRequest({ url: request.url, headers });
    try {
      const result = await api.sendRequest(introspectionRequest, newGraphqlRequestId());
      if (!result?.ok) throw new Error(result?.error || 'Schema request failed');
      const parsed = parseIntrospection(result.body);
      if (parsed.error) throw new Error(parsed.error);
      setSchemaState({ schema: parsed, error: '', loading: false });
    } catch (err) {
      setSchemaState({ schema: null, error: err?.message || String(err), loading: false });
    }
  }

  // Pasting a cURL command into the URL field imports it in place: method,
  // URL, headers, params, body and auth are filled without creating a new tab.
  function onUrlChange(value) {
    const text = String(value ?? '');
    if (/^\s*(?:\$\s*)?curl(?:\.exe)?\s/i.test(text)) {
      try {
        const imported = fromCurl(text);
        const next = {
          method: imported.method,
          url: imported.url,
          params: imported.params,
          headers: imported.headers,
        };
        if (imported.body) next.body = imported.body;
        if (imported.auth) next.auth = imported.auth;
        if (!request.name || request.name === 'Untitled Request') next.name = imported.name;
        patch(next);
        return;
      } catch {
        /* not a valid cURL command: keep the pasted text as the URL */
      }
    }
    patch({ url: text });
  }

  function onKeyDown(e) {
    if ((e.metaKey || e.ctrlKey) && e.key === 'Enter') {
      e.preventDefault();
      // While a request is in flight the shortcut must not queue another one.
      if (!sending) onSend();
    }
  }

  const authActive =
    request.auth && request.auth.type !== 'none' && request.auth.type !== 'inherit';
  const documentedFields = countValidatedFields(request.fieldValidations);
  // (oauth2 counts as active too — covered by the type !== none/inherit check)

  return (
    <section className="request-panel" onKeyDown={onKeyDown}>
      <RequestNameBar request={request} onRename={(name) => patch({ name })} />
      <div className="url-bar" data-tour="request.url">
        <select
          className={`method method-${request.method}`}
          value={request.method}
          onChange={(e) => patch({ method: e.target.value })}
        >
          {METHODS.map((m) => (
            <option key={m} value={m}>
              {m}
            </option>
          ))}
        </select>
        <VarInput
          className="url-input"
          multiline
          placeholder="Enter URL, e.g. https://api.github.com/users/postmanlabs"
          value={request.url}
          onChange={onUrlChange}
        />
        {sending ? (
          <button className="send-btn stop-btn" data-testid="stop-button" onClick={onAbort}>
            Stop
          </button>
        ) : (
          <button className="send-btn" data-tour="request.send" onClick={onSend}>
            Send
          </button>
        )}
        <button className="save-btn" data-tour="request.save" onClick={onSave} title={dirty ? 'Unsaved changes — Save (Cmd/Ctrl+S)' : 'Saved'}>
          Save
          {dirty && <span className="dirty-dot" aria-label="unsaved changes" />}
        </button>
        <button
          className="save-btn icon-only"
          data-tour="request.settings"
          onClick={onOpenSettings}
          title="Request settings"
          data-testid="request-settings-open"
        >
          <Icon name="gear" size={16} />
        </button>
        <button className="save-btn icon-only" data-tour="request.code" onClick={onShowCode} title="Generate code">
          <Icon name="code" size={16} />
        </button>
        <button
          className="save-btn icon-only comments-btn"
          data-tour="request.comments"
          onClick={onOpenComments}
          title={
            commentsAvailable
              ? 'Comments on this request'
              : commentsHint || 'Link this workspace to Relay Cloud to use comments'
          }
          aria-label="Comments"
          data-testid="comments-open"
          disabled={!commentsAvailable}
        >
          <Icon name="comment" size={16} />
        </button>
      </div>

      <div className="tabs" data-tour="request.tabs">
        {TABS.map((t) => (
          <button
            key={t}
            className={`tab ${tab === t ? 'active' : ''}`}
            onClick={() => setTab(t)}
          >
            {t}
            {t === 'Params' && countEnabled(request.params) > 0 && (
              <span className="badge">{countEnabled(request.params)}</span>
            )}
            {t === 'Headers' && countEnabled(request.headers) > 0 && (
              <span className="badge">{countEnabled(request.headers)}</span>
            )}
            {t === 'Authorization' && authActive && <span className="dot" />}
            {t === 'Body' && request.body?.mode !== 'none' && <span className="dot" />}
            {t === 'Pre-request' && request.preRequest?.trim() && <span className="dot" />}
            {t === 'Tests' && request.tests?.trim() && <span className="dot" />}
            {t === 'Examples' && (request.examples?.length || 0) > 0 && (
              <span className="badge">{request.examples.length}</span>
            )}
            {t === 'Docs' && documentedFields > 0 && (
              <span className="badge">{documentedFields}</span>
            )}
            {t === 'Mock' && (request.mock?.scenarios?.length || 0) > 0 && (
              <span className="badge">{request.mock.scenarios.length}</span>
            )}
          </button>
        ))}
      </div>

      <div
        className={`tab-content${
          tab === 'Pre-request' || tab === 'Tests' ? ' script-tab-content' : ''
        }${tab === 'Body' ? ' body-tab-content' : ''}`}
      >
        {tab === 'Params' && (
          <ParamsTab request={request} patch={patch} />
        )}
        {tab === 'Authorization' && (
          <AuthPanel auth={request.auth} onChange={(auth) => patch({ auth })} allowInherit />
        )}
        {tab === 'Headers' && (
          <HeadersEditor request={request} onChange={(headers) => patch({ headers })} />
        )}
        {tab === 'Body' && (
          <BodyEditor
            body={request.body}
            onChange={(body) => patch({ body })}
            schemaState={schemaState}
            onFetchSchema={fetchGraphqlSchema}
          />
        )}
        {tab === 'Pre-request' && (
          <PreRequestEditor
            value={request.preRequest || ''}
            onChange={(preRequest) => patch({ preRequest })}
          />
        )}
        {tab === 'Tests' && (
          <TestsEditor value={request.tests || ''} onChange={(tests) => patch({ tests })} />
        )}
        {tab === 'Examples' && (
          <ExamplesList
            examples={request.examples || []}
            focus={view}
            onDelete={(id) => patch({ examples: request.examples.filter((e) => e.id !== id) })}
          />
        )}
        {tab === 'Docs' && (
          <RequestDocsPanel request={request} ancestors={ancestors} patch={patch} />
        )}
        {tab === 'Mock' && <MockScenariosPanel request={request} patch={patch} />}
      </div>
    </section>
  );
}

function ExamplesList({ examples, focus = null, onDelete }) {
  const [openId, setOpenId] = useState(focus?.exampleId || null);
  useEffect(() => {
    if (focus?.exampleId) setOpenId(focus.exampleId);
  }, [focus]);
  if (examples.length === 0) {
    return (
      <p className="auth-hint">
        No examples yet. Send a request, then click “Save as Example” in the response.
      </p>
    );
  }
  const open = examples.find((e) => e.id === openId);
  return (
    <div className="examples-list">
      {examples.map((ex) => (
        <div key={ex.id} className="example-row">
          <button
            className="example-name"
            onClick={() => setOpenId(openId === ex.id ? null : ex.id)}
          >
<Icon name={openId === ex.id ? 'chevronDown' : 'chevronRight'} size={13} /> {ex.name}
            <span className={`status-pill ${ex.response.status < 400 ? 'ok' : 'error'}`}>
              {ex.response.status}
            </span>
          </button>
          <button className="icon-btn" title="Delete example" onClick={() => onDelete(ex.id)}>
            <Icon name="close" size={14} />
          </button>
        </div>
      ))}
      {open && (
        <pre className="response-body" style={{ marginTop: 10 }}>
          {formatExampleBody(open.response)}
        </pre>
      )}
    </div>
  );
}

function formatExampleBody(response) {
  const ct = (response.contentType || '').toLowerCase();
  if (ct.includes('json')) {
    try {
      return JSON.stringify(JSON.parse(response.body), null, 2);
    } catch {
      return response.body;
    }
  }
  return response.body;
}

// Breadcrumb-style editable request name, like Postman's title above the URL.
function RequestNameBar({ request, onRename }) {
  const [editing, setEditing] = useState(false);
  const [draft, setDraft] = useState('');

  const name = request.name && request.name.trim() ? request.name : 'Untitled Request';

  function begin() {
    setDraft(name === 'Untitled Request' ? '' : name);
    setEditing(true);
  }
  function commit() {
    onRename(draft.trim() || 'Untitled Request');
    setEditing(false);
  }

  return (
    <div className="req-namebar">
      <span className={`method-tag method-${request.method}`}>{request.method}</span>
      {editing ? (
        <input
          className="req-name-input"
          autoFocus
          value={draft}
          placeholder="Request name"
          onChange={(e) => setDraft(e.target.value)}
          onBlur={commit}
          onKeyDown={(e) => {
            if (e.key === 'Enter') commit();
            if (e.key === 'Escape') setEditing(false);
          }}
        />
      ) : (
        <span className="req-name" title="Click to rename" onClick={begin}>
          {name}
          <span className="req-name-edit"><Icon name="edit" size={13} /></span>
        </span>
      )}
    </div>
  );
}

function HeadersEditor({ request, onChange }) {
  const [showAuto, setShowAuto] = useState(true);
  const auto = computeAutoHeaders(request);
  const dialogs = useDialogs();
  const [presets, setPresets] = useState(() => readHeaderPresets());

  function persistPresets(next) {
    setPresets(next);
    writeHeaderPresets(next);
  }

  function applyPreset(preset) {
    if (preset) onChange(mergeHeaderPreset(request.headers || [], preset.headers));
  }

  async function savePreset() {
    const name = await dialogs.prompt('Preset name', '', {
      title: 'Save header preset',
      okLabel: 'Save',
    });
    if (name == null) return;
    const preset = presetFromHeaders(name, request.headers || []);
    if (!preset) {
      await dialogs.alert('Add at least one header before saving a preset.', {
        title: 'Header preset',
      });
      return;
    }
    persistPresets(upsertHeaderPreset(presets, preset));
  }

  async function deletePreset(preset) {
    if (!preset) return;
    const ok = await dialogs.confirm(`Delete preset "${preset.name}"?`, {
      title: 'Delete header preset',
      okLabel: 'Delete',
      danger: true,
    });
    if (!ok) return;
    persistPresets(presets.filter((entry) => entry.id !== preset.id));
  }

  return (
    <div>
      <KeyValueEditor
        rows={request.headers || []}
        onChange={onChange}
        keyPlaceholder="Key"
        showDescription
        bulkEdit
        bulkFormat="header"
        bulkTitle="Bulk edit headers"
        headerActions={
          <HeaderPresetsMenu
            presets={presets}
            onApply={applyPreset}
            onSave={savePreset}
            onDelete={deletePreset}
          />
        }
      />
      <div className="auto-headers">
        <button className="auto-headers-toggle" onClick={() => setShowAuto((v) => !v)}>
<Icon name={showAuto ? 'chevronDown' : 'chevronRight'} size={12} /> {auto.length} auto-generated header{auto.length === 1 ? '' : 's'}
        </button>
        {showAuto && (
          <table className="kv readonly auto">
            <tbody>
              {auto.map((h, i) => (
                <tr key={i}>
                  <td className="h-key">{h.key}</td>
                  <td className="h-val">{h.value}</td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </div>
    </div>
  );
}

function closePresetMenu(event) {
  event.currentTarget.closest('details')?.removeAttribute('open');
}

function HeaderPresetsMenu({ presets, onApply, onSave, onDelete }) {
  return (
    <details className="header-presets-menu">
      <summary className="mini-btn">
        Presets <Icon name="chevronDown" size={12} />
      </summary>
      <div className="header-presets-popover">
        {presets.length === 0 ? (
          <div className="header-presets-empty">No saved presets</div>
        ) : (
          presets.map((preset) => (
            <div className="header-preset-row" key={preset.id}>
              <button
                type="button"
                className="header-preset-apply"
                onClick={(event) => {
                  closePresetMenu(event);
                  onApply(preset);
                }}
              >
                {preset.name}
              </button>
              <button
                type="button"
                className="icon-btn"
                title={`Delete preset ${preset.name}`}
                onClick={(event) => {
                  closePresetMenu(event);
                  onDelete(preset);
                }}
              >
                <Icon name="close" size={12} />
              </button>
            </div>
          ))
        )}
        <div className="header-presets-separator" />
        <button
          type="button"
          className="header-preset-save"
          onClick={(event) => {
            closePresetMenu(event);
            onSave();
          }}
        >
          Save current
        </button>
      </div>
    </details>
  );
}

const BODY_MODES = [
  { id: 'none', label: 'None' },
  { id: 'raw', label: 'Raw' },
  { id: 'json', label: 'JSON' },
  { id: 'form-urlencoded', label: 'x-www-form-urlencoded' },
  { id: 'form-data', label: 'Form Data' },
  { id: 'graphql', label: 'GraphQL' },
];

// crypto.randomUUID is available in the Electron renderer, but keep a fallback
// for the plain-browser dev path.
function newGraphqlRequestId() {
  const webCrypto = typeof globalThis !== 'undefined' ? globalThis.crypto : null;
  if (webCrypto && typeof webCrypto.randomUUID === 'function') {
    try {
      return webCrypto.randomUUID();
    } catch {
      /* fall through */
    }
  }
  return `gql_${Date.now().toString(36)}_${Math.random().toString(36).slice(2)}`;
}

function BodyEditor({ body, onChange, schemaState, onFetchSchema }) {
  const b = body || { mode: 'none', raw: '', form: [] };
  const dialogs = useDialogs();
  const isForm = b.mode === 'form-urlencoded' || b.mode === 'form-data';
  const isRaw = b.mode === 'raw' || b.mode === 'json';
  const rawFormat = b.mode === 'json' ? 'json' : b.rawFormat || 'text';
  const rawLanguage =
    rawFormat === 'json'
      ? 'json'
      : rawFormat === 'javascript'
        ? 'javascript'
        : rawFormat === 'html'
          ? 'html'
          : rawFormat === 'xml'
            ? 'xml'
            : 'plaintext';
  const [schemaOpen, setSchemaOpen] = useState(Boolean(b.schema));

  async function generateFromBody() {
    let next;
    try {
      next = generateJsonSchemaText(b.raw || '');
    } catch {
      await dialogs.alert('Body is not valid JSON. Fix it before generating a schema.', {
        title: 'Generate schema',
      });
      return;
    }
    if ((b.schema || '').trim()) {
      const ok = await dialogs.confirm(
        'You have content in the schema section. Generating from body will replace it.',
        { title: 'Replace content?', okLabel: 'Continue' }
      );
      if (!ok) return;
    }
    onChange({ ...b, schema: next });
    setSchemaOpen(true);
  }

  return (
    <div className={`body-editor${b.mode === 'raw' || b.mode === 'json' ? ' body-editor-json' : ''}`}>
      <div className="body-modes">
        {BODY_MODES.map((mode) => (
          <label key={mode.id} className="radio">
            <input
              type="radio"
              name="bodymode"
              checked={b.mode === mode.id}
              onChange={() => onChange({ ...b, mode: mode.id })}
            />
            {mode.label}
          </label>
        ))}
        {isRaw && (
          <div className="raw-body-actions">
            <select
              value={rawFormat}
              aria-label="Raw body format"
              data-testid="raw-format"
              onChange={(event) => {
                const format = event.target.value;
                onChange({
                  ...b,
                  mode: format === 'json' ? 'json' : 'raw',
                  rawFormat: format,
                });
              }}
            >
              <option value="text">Text</option>
              <option value="json">JSON</option>
              <option value="javascript">JavaScript</option>
              <option value="html">HTML</option>
              <option value="xml">XML</option>
            </select>
            {rawFormat === 'json' && (
              <button
                type="button"
                className={`mini-btn${schemaOpen ? ' active' : ''}`}
                data-testid="body-schema-toggle"
                aria-pressed={schemaOpen}
                title="Core schema meta-schema: define and validate the JSON body shape"
                onClick={() => setSchemaOpen((value) => !value)}
              >
                Schema
                {b.schema?.trim() ? <span className="schema-dot" /> : null}
              </button>
            )}
            {rawFormat === 'json' && (
              <button
                type="button"
                className="mini-btn"
                title="Format JSON"
                onClick={() => {
                  try {
                    onChange({ ...b, raw: JSON.stringify(JSON.parse(b.raw || ''), null, 2) });
                  } catch {
                    /* leave invalid JSON as-is */
                  }
                }}
              >
                Beautify
              </button>
            )}
          </div>
        )}
      </div>
      {isRaw && (
        <div className={`raw-body-layout${schemaOpen && rawFormat === 'json' ? ' with-schema' : ''}`}>
          <div className="editor-box body-raw-editor">
            <CodeEditor
              language={rawLanguage}
              value={b.raw || ''}
              onChange={(v) => onChange({ ...b, raw: v })}
            />
          </div>
          {schemaOpen && rawFormat === 'json' && (
            <div className="body-schema-pane" data-testid="body-schema-pane">
              <div className="editor-box body-schema-editor">
                <CodeEditor
                  language="json"
                  value={b.schema || ''}
                  onChange={(value) => onChange({ ...b, schema: value })}
                />
              </div>
              <div className="body-schema-tools">
                <button
                  type="button"
                  className="mini-btn"
                  data-testid="body-schema-generate"
                  title="Generate schema from body"
                  onClick={generateFromBody}
                >
                  Generate
                </button>
              </div>
            </div>
          )}
        </div>
      )}
      {b.mode === 'form-urlencoded' && (
        <KeyValueEditor
          rows={b.form || []}
          onChange={(form) => onChange({ ...b, form })}
          keyPlaceholder="Field"
          bulkEdit
          bulkFormat="form"
          bulkTitle="Bulk edit form fields"
        />
      )}
      {b.mode === 'form-data' && (
        <FormDataEditor rows={b.form || []} onChange={(form) => onChange({ ...b, form })} />
      )}
      {b.mode === 'graphql' && (
        <GraphQLEditor
          graphql={b.graphql || { query: '', variables: '' }}
          onChange={(graphql) => onChange({ ...b, graphql })}
          schemaState={schemaState}
          onFetchSchema={onFetchSchema}
        />
      )}
    </div>
  );
}

function ScriptEditor({ value, onChange, phase, hint }) {
  const [editor, setEditor] = useState(null);
  return (
    <div className="tests-editor">
      <div className="editor-box script-editor-box">
        <div className="script-editor-canvas">
          <CodeEditor
            language="javascript"
            value={value}
            onChange={onChange}
            onEditorReady={setEditor}
          />
        </div>
        <div className="script-editor-tools">
          <ScriptTools editor={editor} phase={phase} />
        </div>
      </div>
      <p className="auth-hint">{hint}</p>
    </div>
  );
}

function PreRequestEditor({ value, onChange }) {
  return (
    <ScriptEditor
      value={value}
      onChange={onChange}
      phase="pre"
      hint={
        <>
          Runs before sending. Use <code>pm.environment.set</code>,{' '}
          <code>pm.collectionVariables.set</code>, <code>pm.variables.get</code>, or a
          bundled package from <strong>Packages</strong>.
        </>
      }
    />
  );
}

function TestsEditor({ value, onChange }) {
  return (
    <ScriptEditor
      value={value}
      onChange={onChange}
      phase="test"
      hint={
        <>
          Supports a subset of <code>pm.test</code>, <code>pm.expect</code>, and{' '}
          <code>pm.response</code>. Runs after each response.
        </>
      }
    />
  );
}

// Params tab: query params plus a Path Variables table that auto-syncs with
// the :segments present in the URL (like Postman).
function ParamsTab({ request, patch }) {
  const names = extractPathVars(request.url);
  // Keep existing values; add rows for new names; drop rows no longer in URL.
  const existing = request.pathVars || [];
  const pathRows = names.map(
    (name) => existing.find((p) => p.key === name) || { key: name, value: '' }
  );

  function updatePathVar(name, value) {
    const next = names.map((n) => {
      const cur = existing.find((p) => p.key === n) || { key: n, value: '' };
      return n === name ? { ...cur, value } : cur;
    });
    patch({ pathVars: next });
  }

  return (
    <div>
      {names.length > 0 && (
        <div className="path-vars">
          <div className="sent-section-title">Path Variables</div>
          <table className="kv">
            <thead>
              <tr>
                <th>Variable</th>
                <th>Value</th>
              </tr>
            </thead>
            <tbody>
              {pathRows.map((row) => (
                <tr key={row.key}>
                  <td className="h-key">:{row.key}</td>
                  <td>
                    <VarInput
                      value={row.value}
                      placeholder={`Value for :${row.key}`}
                      onChange={(v) => updatePathVar(row.key, v)}
                    />
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      <div className="sent-section-title" style={{ marginTop: names.length ? 14 : 0 }}>
        Query Params
      </div>
      <KeyValueEditor
        rows={request.params || []}
        onChange={(params) => patch({ params })}
        keyPlaceholder="Parameter"
      />
    </div>
  );
}

// GraphQL body: a Query editor + a JSON Variables editor. Sent as JSON
// { query, variables }. A fetched schema (state only) powers autocomplete in
// the query editor; it is never written into the request.
function GraphQLEditor({ graphql, onChange, schemaState, onFetchSchema }) {
  const g = graphql || { query: '', variables: '' };
  const state = schemaState || { schema: null, error: '', loading: false };
  const schema = state.schema;
  return (
    <div className="graphql-editor">
      <div className="body-toolbar">
        <button
          className="mini-btn"
          data-testid="graphql-fetch-schema"
          onClick={onFetchSchema}
          disabled={state.loading}
          title="Fetch the GraphQL schema from the request URL"
        >
          {state.loading ? 'Fetching…' : 'Fetch schema'}
        </button>
      </div>
      <div className="editor-box" style={{ height: 200 }}>
        {/* Monaco's bundled basic-languages entry registers the `graphql`
            language id, so syntax highlighting and the completion provider
            both work here (no fallback to plaintext needed). */}
        <CodeEditor
          language="graphql"
          graphqlSchema={schema}
          value={g.query || ''}
          onChange={(v) => onChange({ ...g, query: v })}
        />
      </div>
      {state.error ? (
        <p className="auth-hint error-text" style={{ marginTop: 6 }}>
          {state.error}
        </p>
      ) : schema ? (
        <p className="auth-hint" style={{ marginTop: 6 }}>
          {schema.types.length} type{schema.types.length === 1 ? '' : 's'} ·{' '}
          {schema.rootFields.query.length} query field
          {schema.rootFields.query.length === 1 ? '' : 's'}
        </p>
      ) : null}
      <div className="sent-section-title" style={{ marginTop: 10 }}>
        GraphQL Variables (JSON)
      </div>
      <div className="editor-box" style={{ height: 120 }}>
        <CodeEditor
          language="json"
          value={g.variables || ''}
          onChange={(v) => onChange({ ...g, variables: v })}
        />
      </div>
      <p className="auth-hint">
        Sent as <code>{'{ "query": ..., "variables": ... }'}</code> with Content-Type
        application/json.
      </p>
    </div>
  );
}

// Form-data editor: each row is a text field or a file upload.
function FormDataEditor({ rows, onChange }) {
  const display = [...rows, { key: '', value: '', type: 'text', enabled: true }];
  const hasBridge = typeof window !== 'undefined' && !!window.api?.pickFile;
  const [bulkOpen, setBulkOpen] = useState(false);
  const [bulkText, setBulkText] = useState('');

  function update(index, patch) {
    const next = [...rows];
    if (index === rows.length) next.push({ key: '', value: '', type: 'text', enabled: true, ...patch });
    else next[index] = { ...next[index], ...patch };
    onChange(next);
  }
  function remove(index) {
    onChange(rows.filter((_, i) => i !== index));
  }
  async function chooseFile(index) {
    if (!hasBridge) return;
    const picked = await window.api.pickFile();
    if (picked) update(index, { type: 'file', filePath: picked.filePath, fileName: picked.fileName, size: picked.size });
  }

  function openBulk() {
    setBulkText(bulkRowsToText(rows, { format: 'form' }));
    setBulkOpen(true);
  }

  function applyBulk(text) {
    const fileRows = rows.filter((row) => row?.type === 'file');
    onChange(bulkTextToRows(text, { format: 'form', keepRows: fileRows }));
    setBulkOpen(false);
  }

  return (
    <>
    <div className="kv-bulk-bar">
      <button
        type="button"
        className="mini-btn"
        data-testid="formdata-bulk-edit"
        onClick={openBulk}
      >
        Bulk Edit
      </button>
    </div>
    <table className="kv">
      <thead>
        <tr>
          <th className="kv-check"></th>
          <th>Key</th>
          <th>Type</th>
          <th>Value</th>
          <th className="kv-actions"></th>
        </tr>
      </thead>
      <tbody>
        {display.map((row, i) => {
          const isPhantom = i === rows.length;
          return (
            <tr key={i} className={isPhantom ? 'phantom' : ''}>
              <td className="kv-check">
                <input
                  type="checkbox"
                  checked={row.enabled !== false}
                  disabled={isPhantom}
                  onChange={(e) => update(i, { enabled: e.target.checked })}
                />
              </td>
              <td>
                <VarInput value={row.key} placeholder="Field" onChange={(v) => update(i, { key: v })} />
              </td>
              <td className="fd-type">
                <select
                  value={row.type || 'text'}
                  onChange={(e) => update(i, { type: e.target.value, ...(e.target.value === 'text' ? { filePath: undefined, fileName: undefined } : {}) })}
                >
                  <option value="text">Text</option>
                  <option value="file">File</option>
                </select>
              </td>
              <td>
                {row.type === 'file' ? (
                  <div className="fd-file">
                    <button className="mini-btn" onClick={() => chooseFile(i)} disabled={isPhantom && !hasBridge}>
                      {row.fileName ? row.fileName : 'Choose file…'}
                    </button>
                    {row.size != null && row.fileName && (
                      <span className="meta">{formatBytes(row.size)}</span>
                    )}
                  </div>
                ) : (
                  <VarInput value={row.value} placeholder="Value" onChange={(v) => update(i, { value: v })} />
                )}
              </td>
              <td className="kv-actions">
                {!isPhantom && (
                  <button className="icon-btn" title="Remove" onClick={() => remove(i)}>
                    <Icon name="close" size={14} />
                  </button>
                )}
              </td>
            </tr>
          );
        })}
      </tbody>
    </table>
    {bulkOpen && (
      <BulkEditModal
        title="Bulk edit form fields"
        initialText={bulkText}
        hint={`${bulkEditHint('form')} File fields are kept unchanged.`}
        onClose={() => setBulkOpen(false)}
        onApply={applyBulk}
        testId="formdata-bulk-edit"
      />
    )}
    </>
  );
}

function formatBytes(n) {
  if (n == null) return '';
  if (n < 1024) return `${n} B`;
  if (n < 1024 * 1024) return `${(n / 1024).toFixed(1)} KB`;
  return `${(n / 1024 / 1024).toFixed(2)} MB`;
}

function countEnabled(rows) {
  return (rows || []).filter((r) => r.enabled !== false && r.key).length;
}
