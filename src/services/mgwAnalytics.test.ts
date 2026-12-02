import test from 'node:test';
import assert from 'node:assert/strict';

function classifyPath(pathname: string): 'institutional' | 'digital_menu' | null {
  if (/^\/(cardapio\/|pedido\/)/i.test(pathname)) return 'digital_menu';
  const pages = ['/', '/mgw-gestao', '/cardapio-digital', '/recursos', '/planos', '/parceiros', '/contato'];
  return pages.includes(pathname.replace(/\/$/, '') || '/') ? 'institutional' : null;
}

test('separa visitas do site institucional e dos cardápios', () => {
  assert.equal(classifyPath('/'), 'institutional');
  assert.equal(classifyPath('/mgw-gestao'), 'institutional');
  assert.equal(classifyPath('/cardapio'), 'digital_menu');
  assert.equal(classifyPath('/cardapio/pastelaria'), 'digital_menu');
  assert.equal(classifyPath('/cardapio/pedido/abc123'), 'digital_menu');
  assert.equal(classifyPath('/dashboard'), null);
});
