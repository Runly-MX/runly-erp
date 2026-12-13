import test from 'node:test';
import assert from 'node:assert/strict';
import {homeConversationForCompany,scopeHomeConversation} from '../company-scope.js';
test('legacy conversation links remain readable and acquire the active company hint',()=>{
  const p=new URLSearchParams('c=conversation-a&view=inicio');
  assert.equal(homeConversationForCompany(p,'company-a'),'conversation-a');
  assert.equal(scopeHomeConversation(p,'company-a').get('homeCompany'),'company-a');assert.equal(p.has('homeCompany'),false);
});
test('company switch cannot reuse a conversation even after the component remounts',()=>{
  const p=scopeHomeConversation(new URLSearchParams('c=conversation-a'),'company-a');
  assert.equal(homeConversationForCompany(p,'company-b'),null);
  const next=scopeHomeConversation(p,'company-b');assert.equal(next.has('c'),false);assert.equal(next.has('homeCompany'),false);
});
test('scope normalization preserves a current conversation and unrelated query parameters',()=>{
  const p=new URLSearchParams('c=conversation-a&homeCompany=company-a&view=workspace&filter=keep');
  assert.equal(scopeHomeConversation(p,'company-a').toString(),p.toString());
  const next=scopeHomeConversation(p,'company-b');assert.equal(next.get('filter'),'keep');assert.equal(next.get('view'),'workspace');
});
test('an unresolved company cannot open a conversation and empty links clear obsolete hints',()=>{
  assert.equal(homeConversationForCompany(new URLSearchParams('c=a'),null),null);
  assert.equal(scopeHomeConversation(new URLSearchParams('homeCompany=company-a'),'company-a').has('homeCompany'),false);
});
