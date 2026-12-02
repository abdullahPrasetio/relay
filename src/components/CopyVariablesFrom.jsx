import React, { useState } from 'react';
import { copyMissingVariables } from '../lib/environmentCopy.js';

// "Copy variables from…" picker shown in the environment editors. Adds the
// keys the current environment lacks (with the source values); never overwrites.
export default function CopyVariablesFrom({ target, environments, onChange }) {
  const [note, setNote] = useState('');
  const others = environments.filter((e) => e.id !== target.id);
  if (!others.length) return null;
  function apply(sourceId) {
    const source = others.find((e) => e.id === sourceId);
    if (!source) return;
    const { variables, added } = copyMissingVariables(target.variables || [], source.variables || []);
    if (added) onChange(variables);
    setNote(added ? `Added ${added} variable${added === 1 ? '' : 's'} from ${source.name}.` : `No new keys in ${source.name}.`);
  }
  return (
    <div className="env-copy-from" data-tour="environments.copyFrom">
      <select
        aria-label="Copy variables from environment"
        data-testid="env-copy-from"
        value=""
        onChange={(e) => apply(e.target.value)}
      >
        <option value="">Copy missing variables from…</option>
        {others.map((e) => (
          <option key={e.id} value={e.id}>{e.name}</option>
        ))}
      </select>
      {note && <span className="env-copy-note" role="status">{note}</span>}
    </div>
  );
}
