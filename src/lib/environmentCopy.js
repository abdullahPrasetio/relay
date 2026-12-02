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
 * Add the variables from `source` whose keys `target` does not have yet.
 * Existing keys are never overwritten. Returns `{ variables, added }`.
 */
export function copyMissingVariables(targetVars = [], sourceVars = []) {
  const have = new Set(targetVars.map((v) => v.key).filter(Boolean));
  const added = [];
  for (const v of sourceVars) {
    if (!v.key || have.has(v.key)) continue;
    have.add(v.key);
    added.push(cloneVar(v));
  }
  // Drop a trailing blank editor row so new keys do not land after it.
  const base = targetVars.filter((v, i) => !(i === targetVars.length - 1 && !v.key && !v.value));
  return { variables: added.length ? [...base, ...added] : targetVars, added: added.length };
}
