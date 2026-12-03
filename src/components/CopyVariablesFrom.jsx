import React, { useState } from 'react';
import { createPortal } from 'react-dom';
import Modal from './Modal.jsx';
import { copyVariables } from '../lib/environmentCopy.js';

// Picker for copying several variables from another environment. Missing keys
// are preselected; keys the target already has are listed too and replace the
// current value only when ticked.
export function CopyVariablesModal({ target, environments, onApply, onClose }) {
  const others = environments.filter((e) => e.id !== target.id);
  const [sourceId, setSourceId] = useState(others[0]?.id || '');
  const source = others.find((e) => e.id === sourceId);
  const have = new Set((target.variables || []).map((v) => v.key).filter(Boolean));
  const rows = (source?.variables || []).filter((v, i, all) => v.key && all.findIndex((o) => o.key === v.key) === i);
  const [selected, setSelected] = useState(() => new Set(rows.filter((v) => !have.has(v.key)).map((v) => v.key)));

  function pickSource(id) {
    setSourceId(id);
    const next = others.find((e) => e.id === id);
    setSelected(new Set((next?.variables || []).filter((v) => v.key && !have.has(v.key)).map((v) => v.key)));
  }
  function toggle(key) {
    setSelected((prev) => {
      const next = new Set(prev);
      if (next.has(key)) next.delete(key);
      else next.add(key);
      return next;
    });
  }
  const allOn = rows.length > 0 && rows.every((v) => selected.has(v.key));
  function apply() {
    const { variables, added, replaced } = copyVariables(target.variables || [], source?.variables || [], [...selected]);
    if (added || replaced) onApply(variables);
    onClose();
  }

  return createPortal(
    <Modal
      title={`Copy variables into ${target.name}`}
      onClose={onClose}
      width={520}
      footer={
        <>
          <button type="button" className="mini-btn" onClick={onClose}>Cancel</button>
          <button
            type="button"
            className="mini-btn primary"
            data-testid="env-copy-apply"
            disabled={!selected.size}
            onClick={apply}
          >
            Copy {selected.size || ''} variable{selected.size === 1 ? '' : 's'}
          </button>
        </>
      }
    >
      <label className="env-copy-source">
        From
        <select aria-label="Source environment" data-testid="env-copy-source" value={sourceId} onChange={(e) => pickSource(e.target.value)}>
          {others.map((e) => (
            <option key={e.id} value={e.id}>{e.name}</option>
          ))}
        </select>
      </label>
      {rows.length === 0 ? (
        <p className="auth-hint">This environment has no variables.</p>
      ) : (
        <div className="env-copy-list" role="group" aria-label="Variables to copy">
          <label className="env-copy-row env-copy-all">
            <input
              type="checkbox"
              checked={allOn}
              onChange={() => setSelected(allOn ? new Set() : new Set(rows.map((v) => v.key)))}
            />
            <span>Select all</span>
          </label>
          {rows.map((v) => (
            <label key={v.key} className="env-copy-row">
              <input type="checkbox" checked={selected.has(v.key)} onChange={() => toggle(v.key)} />
              <span className="env-copy-key">{v.key}</span>
              <span className="env-copy-value">{v.type === 'secret' ? '••••••' : v.value}</span>
              {have.has(v.key) && <span className="env-copy-exists">replaces current</span>}
            </label>
          ))}
        </div>
      )}
    </Modal>,
    document.body
  );
}

// Entry point inside the environment editors.
export default function CopyVariablesFrom({ target, environments, onChange }) {
  const [open, setOpen] = useState(false);
  if (environments.every((e) => e.id === target.id)) return null;
  return (
    <div className="env-copy-from">
      <button type="button" className="mini-btn" data-tour="environments.copyFrom" data-testid="env-copy-open" onClick={() => setOpen(true)}>
        Copy variables from…
      </button>
      {open && <CopyVariablesModal target={target} environments={environments} onApply={onChange} onClose={() => setOpen(false)} />}
    </div>
  );
}
