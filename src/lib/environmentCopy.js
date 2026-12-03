import { newEnvironment } from './factory.js';

// `secretEnc` is ciphertext bound to its original row; the plaintext value is
// re-encrypted on the next persist, so copies must not carry it.
const cloneVar = (v) => {
  const copy = { ...v };
  delete copy.secretEnc;
  return copy;
};

function uniqueName(base, names) {
  if (!names.includes(base)) return base;
  let n = 2;
  while (names.includes(`${base} ${n}`)) n += 1;
  return `${base} ${n}`;
}

/** Copy of `env` with a fresh id and a unique "<name> Copy" name. */
export function duplicateEnvironment(env, environments = []) {
  const copy = newEnvironment(uniqueName(`${env.name} Copy`, environments.map((e) => e.name)));
  copy.variables = (env.variables || []).map(cloneVar);
  return copy;
}

/** Rename one environment; a blank name leaves the list unchanged. */
export function renameEnvironment(environments, envId, name) {
  const next = String(name ?? '').trim();
  if (!next) return environments;
  return environments.map((e) => (e.id === envId ? { ...e, name: next } : e));
}

/** Insert a duplicate right after the original; returns the new list and the copy. */
export function withDuplicate(environments, envId) {
  const index = environments.findIndex((e) => e.id === envId);
  if (index < 0) return { environments, copy: null };
  const copy = duplicateEnvironment(environments[index], environments);
  return { environments: [...environments.slice(0, index + 1), copy, ...environments.slice(index + 1)], copy };
}

/**
 * Copy the chosen `keys` from `sourceVars` into `targetVars`. Missing keys are
 * appended; keys the target already has get the source value (the row keeps its
 * position). Returns `{ variables, added, replaced }`.
 */
export function copyVariables(targetVars = [], sourceVars = [], keys = []) {
  const wanted = new Set(keys);
  const byKey = new Map(sourceVars.filter((v) => v.key && wanted.has(v.key)).map((v) => [v.key, v]));
  let replaced = 0;
  const variables = targetVars.map((row) => {
    const src = row.key && byKey.get(row.key);
    if (!src) return row;
    byKey.delete(row.key);
    replaced += 1;
    const type = src.type ?? row.type;
    return cloneVar({ ...row, value: src.value, enabled: src.enabled !== false, ...(type ? { type } : {}) });
  });
  const added = [...byKey.values()].map(cloneVar);
  if (!added.length && !replaced) return { variables: targetVars, added: 0, replaced: 0 };
  // Keep a trailing blank editor row last so new keys do not land after it.
  const last = variables[variables.length - 1];
  const blank = last && !last.key && !last.value ? [variables.pop()] : [];
  return { variables: [...variables, ...added, ...blank], added: added.length, replaced };
}
