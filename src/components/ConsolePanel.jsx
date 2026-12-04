import React, { useEffect, useMemo, useRef, useState } from 'react';
import Icon from './Icon.jsx';
import { filterConsole } from '../lib/consoleLog.js';

const FILTERS = [
  ['all', 'All Logs'],
  ['log', 'Log'],
  ['info', 'Info'],
  ['warn', 'Warning'],
  ['error', 'Error'],
  ['network', 'Network'],
];
const HEIGHT_KEY = 'relay-console-height';

// Bottom status bar with the Console toggle (Postman layout).
export function StatusBar({ consoleOpen, onToggleConsole, errorCount }) {
  return (
    <div className="statusbar">
      <button
        type="button"
        className={`statusbar-btn ${consoleOpen ? 'active' : ''}`}
        data-tour="app.console"
        data-testid="console-toggle"
        onClick={onToggleConsole}
        title="Console (Cmd/Ctrl+Alt+C)"
      >
        <Icon name="code" size={13} /> Console
        {errorCount > 0 && <span className="badge fail-badge">{errorCount}</span>}
      </button>
    </div>
  );
}

export default function ConsolePanel({ entries, onClear, onClose }) {
  const [filter, setFilter] = useState('all');
  const [query, setQuery] = useState('');
  const [height, setHeight] = useState(() => Number(localStorage.getItem(HEIGHT_KEY)) || 260);
  const listRef = useRef(null);
  const visible = useMemo(() => filterConsole(entries, filter, query), [entries, filter, query]);

  // Follow new output like Postman, unless the user scrolled up to read.
  const stickRef = useRef(true);
  useEffect(() => {
    const el = listRef.current;
    if (el && stickRef.current) el.scrollTop = el.scrollHeight;
  }, [visible.length]);

  function startResize(e) {
    e.preventDefault();
    const startY = e.clientY;
    const startH = height;
    let latest = startH;
    const move = (ev) => {
      latest = Math.max(120, Math.min(window.innerHeight - 160, startH + startY - ev.clientY));
      setHeight(latest);
    };
    const up = () => {
      window.removeEventListener('mousemove', move);
      window.removeEventListener('mouseup', up);
      localStorage.setItem(HEIGHT_KEY, String(Math.round(latest)));
    };
    window.addEventListener('mousemove', move);
    window.addEventListener('mouseup', up);
  }

  return (
    <section className="console-panel" style={{ height }} data-testid="console-panel" aria-label="Console">
      <div className="console-resize" onMouseDown={startResize} />
      <div className="console-toolbar">
        <span className="console-title">Console</span>
        <input
          className="console-search"
          placeholder="Search messages"
          value={query}
          onChange={(e) => setQuery(e.target.value)}
        />
        <select
          className="console-filter"
          aria-label="Log level"
          value={filter}
          onChange={(e) => setFilter(e.target.value)}
        >
          {FILTERS.map(([value, label]) => (
            <option key={value} value={value}>{label}</option>
          ))}
        </select>
        <button type="button" className="mini-btn" onClick={onClear} disabled={!entries.length}>
          Clear
        </button>
        <button type="button" className="icon-btn" onClick={onClose} title="Close console" aria-label="Close console">
          <Icon name="close" size={14} />
        </button>
      </div>
      <div
        className="console-list"
        ref={listRef}
        onScroll={(e) => {
          const el = e.currentTarget;
          stickRef.current = el.scrollHeight - el.scrollTop - el.clientHeight < 24;
        }}
      >
        {visible.length === 0 ? (
          <div className="console-empty">
            <strong>{entries.length ? 'No matching logs' : 'No logs yet'}</strong>
            <span>Send a request to view its details in the console.</span>
          </div>
        ) : (
          visible.map((e) => (e.kind === 'network' ? <NetworkRow key={e.id} entry={e} /> : <LogRow key={e.id} entry={e} />))
        )}
      </div>
    </section>
  );
}

const time = (iso) => new Date(iso).toLocaleTimeString();

// Small copy button; shows "Copied" briefly so the click has visible feedback.
function CopyButton({ text, label = 'Copy' }) {
  const [state, setState] = useState('');
  async function copy(e) {
    e.stopPropagation();
    try {
      await navigator.clipboard.writeText(text);
      setState('Copied');
    } catch {
      setState('Copy failed');
    }
    setTimeout(() => setState(''), 1200);
  }
  return (
    <span
      role="button"
      tabIndex={0}
      className="console-copy"
      title={label}
      aria-label={label}
      onClick={copy}
      onKeyDown={(e) => (e.key === 'Enter' || e.key === ' ') && copy(e)}
    >
      {state || <Icon name="copy" size={12} />}
    </span>
  );
}

const headerLines = (headers) => (headers || []).map((h) => `${h.key}: ${h.value ?? ''}`).join('\n');
function LogRow({ entry }) {
  return (
    <div className={`console-row level-${entry.level}`}>
      <span className="console-time">{time(entry.at)}</span>
      <span className="console-level">{entry.level}</span>
      <span className="console-text">{entry.text}</span>
      <CopyButton text={entry.text} label="Copy message" />
    </div>
  );
}

function NetworkRow({ entry }) {
  const [open, setOpen] = useState(false);
  const res = entry.response;
  return (
    <div className={`console-row-group ${entry.error ? 'level-error' : ''}`}>
      <button type="button" className="console-row console-network" onClick={() => setOpen((v) => !v)} aria-expanded={open}>
        <span className="console-time">{time(entry.at)}</span>
        <Icon name={open ? 'chevronDown' : 'chevronRight'} size={12} />
        <span className="console-method">{entry.method}</span>
        <span className="console-text">{entry.url}</span>
        <span className="console-meta">
          {res ? `${res.status} ${res.statusText}`.trim() : entry.error}
          {res?.timeMs != null && ` · ${res.timeMs} ms`}
        </span>
        <CopyButton text={`${entry.method} ${entry.url}`} label="Copy method and URL" />
      </button>
      {open && (
        <div className="console-details">
          <DetailBlock title="Request Headers" headers={entry.request.headers} />
          {entry.request.body ? <DetailBlock title="Request Body" body={entry.request.body} /> : null}
          {res && <DetailBlock title="Response Headers" headers={res.headers} />}
          {res && <DetailBlock title="Response Body" body={res.body} />}
          {entry.error && <DetailBlock title="Error" body={entry.error} />}
        </div>
      )}
    </div>
  );
}

function DetailBlock({ title, headers, body }) {
  return (
    <details className="console-detail" open>
      <summary>
        {title}
        <CopyButton
          text={headers ? headerLines(headers) : typeof body === 'string' ? body : JSON.stringify(body, null, 2)}
          label={`Copy ${title.toLowerCase()}`}
        />
      </summary>
      {headers ? (
        <table className="console-headers">
          <tbody>
            {headers.map((h, i) => (
              <tr key={i}>
                <td>{h.key}</td>
                <td>{String(h.value ?? '')}</td>
              </tr>
            ))}
          </tbody>
        </table>
      ) : (
        <pre className="console-body">{typeof body === 'string' ? body : JSON.stringify(body, null, 2)}</pre>
      )}
    </details>
  );
}
