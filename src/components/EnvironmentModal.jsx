import React from 'react';
import Modal from './Modal.jsx';
import KeyValueEditor from './KeyValueEditor.jsx';
import CopyVariablesFrom from './CopyVariablesFrom.jsx';

// Edits one environment's variables in a proper modal (not a cramped popover).
export default function EnvironmentModal({ environment, environments = [], onClose, onChange }) {
  return (
    <Modal title={`Environment · ${environment.name}`} onClose={onClose} width={560}>
      <CopyVariablesFrom target={environment} environments={environments} onChange={onChange} />
      <KeyValueEditor
        rows={environment.variables || []}
        onChange={(variables) => onChange(variables)}
        keyPlaceholder="Variable"
        showType
      />
      <p className="auth-hint">
        Reference with <code>{'{{name}}'}</code> in the URL, params, headers, body, or scripts.
      </p>
    </Modal>
  );
}
