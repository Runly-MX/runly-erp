import test from 'node:test';
import assert from 'node:assert/strict';
import { MODULES_PROMPT, NO_INTERNALS, sanitizeAssistantText } from '../mirai-prompts.js';

test('the prompts never promise deleting and tell the model to hide internal names', () => {
  assert.doesNotMatch(MODULES_PROMPT, /crear, editar, eliminar/);
  assert.match(MODULES_PROMPT, /SOLO las acciones que lista el modulo/);
  assert.match(NO_INTERNALS, /NUNCA muestres nombres de herramientas/);
});
test('a tool name that slips into a reply is replaced by what it does', () => {
  const out = sanitizeAssistantText('Puedo usar search_runly, showqueryresult, listmodules y propose_action.', { markdown: true });
  assert.doesNotMatch(out, /search_runly|showqueryresult|listmodules|propose_action/i);
  assert.match(out, /la busqueda/);
});
