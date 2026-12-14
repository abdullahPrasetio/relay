import React, { useState } from 'react';
import Icon from './Icon.jsx';
import { useVarContext } from './VarContext.jsx';

const VAR_RE = /\{\{\s*([\w.-]+)\s*\}\}/g;

function scopeShort(scope) {
  if (scope === 'environment') return 'E';
  if (scope === 'collection') return 'C';
  if (scope === 'globals') return 'G';
  return '•';
}

function scopeLabel(scope) {
  if (scope === 'environment') return 'Environment';
  if (scope === 'collection') return 'Collection';
  if (scope === 'globals') return 'Globals';
  return 'Unresolved';
}

// A text input that:
//  - right-click on a selection -> "set as variable"
//  - shows a hover card for {{variables}} with their value/scope and an Edit
//    action, so variables can be updated from URL, params, headers and auth.
// Behaves like a normal <input> otherwise.
// `multiline`: a textarea that wraps and grows with long values (URL bar) but
// still behaves like a single-line field (no newlines, Enter does not break).
export default function VarInput({ value, onChange, className, placeholder, type = 'text', readOnly, multiline = false }) {
  const { lookup, onSetVariable, onEditVariable, onShowVariables } = useVarContext();
  const [tipOpen, setTipOpen] = useState(false);
  const [selectionText, setSelectionText] = useState('');
  const [revealed, setRevealed] = useState(false);

  const tokens = extractTokens(value);
  const hasVars = tokens.length > 0;
  const anyUnresolved = tokens.some((t) => !lookup(t));
  const Field = multiline ? 'textarea' : 'input';
  function readSelection(e) {
    const el = e.target;
    if (typeof el.selectionStart !== 'number' || el.selectionEnd <= el.selectionStart) {
      setSelectionText('');
      return;
    }
    setSelectionText(String(value ?? '').slice(el.selectionStart, el.selectionEnd).trim());
  }

  function onContextMenu(e) {
    const el = e.target;
    const sel =
      typeof el.selectionStart === 'number'
        ? String(value ?? '').substring(el.selectionStart, el.selectionEnd)
        : '';
    if (sel && sel.trim()) {
      e.preventDefault();
      onSetVariable(sel);
    }
  }

  return (
    <span
      className="varinput-wrap"
      onMouseEnter={() => hasVars && setTipOpen(true)}
      onMouseLeave={() => setTipOpen(false)}
    >
      <Field
        {...(multiline
          ? {
              rows: 1,
              onKeyDown: (e) => {
                if (e.key === 'Enter' && !e.metaKey && !e.ctrlKey) e.preventDefault();
              },
            }
          : { type: type === 'password' && revealed ? 'text' : type })}
        className={`${className || ''} ${type === 'password' ? 'has-reveal' : ''} ${hasVars ? (anyUnresolved ? 'has-unresolved-var' : 'has-var') : ''}`}
        value={value ?? ''}
        placeholder={placeholder}
        readOnly={readOnly}
        // A native <input> drops pasted line breaks; keep that for the textarea too.
        onChange={(e) => onChange && onChange(multiline ? e.target.value.replace(/\r?\n/g, '') : e.target.value)}
        onContextMenu={onContextMenu}
        onSelect={readSelection}
        onKeyUp={readSelection}
        onMouseUp={readSelection}
        onBlur={(e) => {
          setSelectionText('');
          // Show the start of a long URL again once it collapses to one line.
          if (multiline) e.target.scrollLeft = e.target.scrollTop = 0;
        }}
        title={hasVars ? tokens.map((name) => `${name} = ${lookup(name)?.value ?? '(unresolved)'}`).join('\n') : undefined}
      />
      {type === 'password' && (
        <button
          type="button"
          className="var-reveal-btn"
          title={revealed ? 'Hide value' : 'Show value'}
          aria-label={revealed ? 'Hide value' : 'Show value'}
          onClick={() => setRevealed((value) => !value)}
        >
          <Icon name={revealed ? 'eyeOff' : 'eye'} size={14} />
        </button>
      )}
      {selectionText && (
        <button
          type="button"
          className="var-selection-action"
          data-testid="var-set-variable"
          title="Create a new variable from the selected text"
          onMouseDown={(e) => e.preventDefault()}
          onClick={() => {
            onSetVariable(selectionText);
            setSelectionText('');
          }}
        >
          Create variable
        </button>
      )}
      {tipOpen && hasVars && (
        // Keep focus in the field: a blur re-lays out the multiline URL input and
        // would move or close this card mid-click.
        <span className="var-tooltip var-tip-card" role="tooltip" onMouseDown={(e) => e.preventDefault()}>
          {tokens.map((name) => {
            const hit = lookup(name);
            return (
              <span key={name} className="var-tip-item">
                {tokens.length > 1 && (
                  <span className="var-tip-name">{`{{${name}}}`}</span>
                )}
                <span
                  className={`var-tip-value-box${hit ? '' : ' var-tip-value-action'}`}
                  data-testid={`var-value-${name}`}
                  role={hit ? undefined : 'button'}
                  tabIndex={hit ? undefined : 0}
                  title={hit ? undefined : `Set {{${name}}}`}
                  onClick={() => {
                    if (hit) return;
                    setTipOpen(false);
                    onEditVariable(name);
                  }}
                  onKeyDown={(event) => {
                    if (hit || (event.key !== 'Enter' && event.key !== ' ')) return;
                    event.preventDefault();
                    setTipOpen(false);
                    onEditVariable(name);
                  }}
                >
                  {hit ? hit.value : 'variable is not defined'}
                </span>
                <span className="var-tip-footer">
                  <span className="var-tip-scope">
                    <span className={`var-scope-badge scope-${hit?.scope || 'unresolved'}`}>
                      {hit ? scopeShort(hit.scope) : '!'}
                    </span>
                    <span>{scopeLabel(hit?.scope)}</span>
                  </span>
                  <span className="var-tip-actions">
                    <button
                      type="button"
                      className={`var-tip-link${hit ? '' : ' var-tip-primary'}`}
                      data-testid={`var-edit-${name}`}
                      onClick={() => {
                        setTipOpen(false);
                        onEditVariable(name);
                      }}
                    >
                      {hit ? 'Edit' : 'Set variable'}
                    </button>
                    <button
                      type="button"
                      className="var-tip-link"
                      data-testid="variables-in-request"
                      onClick={() => {
                        setTipOpen(false);
                        onShowVariables();
                      }}
                    >
                      Variables in request →
                    </button>
                  </span>
                </span>
              </span>
            );
          })}
        </span>
      )}
    </span>
  );
}

function extractTokens(str) {
  if (typeof str !== 'string' || !str) return [];
  const names = [];
  let m;
  VAR_RE.lastIndex = 0;
  while ((m = VAR_RE.exec(str)) !== null) {
    if (!names.includes(m[1])) names.push(m[1]);
  }
  return names;
}
