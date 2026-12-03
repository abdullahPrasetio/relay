import { describe, expect, it } from 'vitest';
import { copyVariables, duplicateEnvironment, renameEnvironment, withDuplicate } from '../../src/lib/environmentCopy.js';

const dev = {
  id: 'env_dev',
  name: 'Dev',
  variables: [
    { key: 'base_url', value: 'http://localhost:3000', enabled: true },
    { key: 'token', value: 's3cret', type: 'secret', secretEnc: 'cipher', enabled: true },
  ],
};

describe('environmentCopy', () => {
  it('duplicates with a new id, unique name, and no ciphertext', () => {
    const copy = duplicateEnvironment(dev, [dev, { name: 'Dev Copy' }]);
    expect(copy.id).not.toBe(dev.id);
    expect(copy.name).toBe('Dev Copy 2');
    expect(copy.variables).toEqual([
      { key: 'base_url', value: 'http://localhost:3000', enabled: true },
      { key: 'token', value: 's3cret', type: 'secret', enabled: true },
    ]);
    copy.variables[0].value = 'changed';
    expect(dev.variables[0].value).toBe('http://localhost:3000');
  });

  it('renames by id, trims, and ignores blank names', () => {
    const list = [dev, { id: 'env_prod', name: 'Prod', variables: [] }];
    expect(renameEnvironment(list, 'env_dev', '  Local  ').map((e) => e.name)).toEqual(['Local', 'Prod']);
    expect(renameEnvironment(list, 'env_dev', '   ')).toBe(list);
  });

  it('inserts the duplicate after the original', () => {
    const prod = { id: 'env_prod', name: 'Prod', variables: [] };
    const { environments, copy } = withDuplicate([dev, prod], 'env_dev');
    expect(environments.map((e) => e.name)).toEqual(['Dev', 'Dev Copy', 'Prod']);
    expect(copy.name).toBe('Dev Copy');
    expect(withDuplicate([dev], 'missing').copy).toBeNull();
  });

  it('copies only the chosen keys, adding missing ones and replacing existing values', () => {
    const source = [...dev.variables, { key: 'region', value: 'ap-southeast-1', enabled: true }];
    const target = [
      { key: 'base_url', value: 'https://staging', enabled: true },
      { key: '', value: '', enabled: true },
    ];
    const { variables, added, replaced } = copyVariables(target, source, ['token', 'base_url']);
    expect({ added, replaced }).toEqual({ added: 1, replaced: 1 });
    expect(variables).toEqual([
      { key: 'base_url', value: 'http://localhost:3000', enabled: true },
      { key: 'token', value: 's3cret', type: 'secret', enabled: true },
      { key: '', value: '', enabled: true },
    ]);
    const none = copyVariables(target, source, []);
    expect(none).toEqual({ variables: target, added: 0, replaced: 0 });
  });
});
