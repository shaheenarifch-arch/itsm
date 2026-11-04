import assert from 'node:assert/strict';
import { test } from 'node:test';
import { parseEnvFile } from '../src/config.js';

test('parseEnvFile handles comments, quotes and export', () => {
  const v = parseEnvFile('# c\nA=1\nexport B="two words"\nC=\'x\'\n\nbad line\n');
  assert.deepEqual(v, { A: '1', B: 'two words', C: 'x' });
});
