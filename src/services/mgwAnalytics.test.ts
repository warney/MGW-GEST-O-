import test from 'node:test';
import assert from 'node:assert/strict';
import { classifyPath } from './mgwAnalytics.ts';

test('separa visitas do site institucional e dos cardápios digitais', () => {
  assert.equal(classifyPath('/'), 'institutional');
  assert.equal(classifyPath('/mgw-gestao'), 'institutional');
  assert.equal(classifyPath('/cardapio'), 'digital_menu');
  assert.equal(classifyPath('/cardapio/pastelaria'), 'digital_menu');
  assert.equal(classifyPath('/cardapio/pedido/abc123'), 'digital_menu');
  assert.equal(classifyPath('/pedido/abc123'), 'digital_menu');
  assert.equal(classifyPath('/dashboard'), null);
  assert.equal(classifyPath('/login'), null);
});
