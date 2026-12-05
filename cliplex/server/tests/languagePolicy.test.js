import { test } from 'node:test';
import assert from 'node:assert/strict';
import { isDeclaredLanguageAccepted } from '../services/languagePolicy.js';

test('acepta pt o pt-BR aunque también figure pt-PT', () => {
  assert.equal(isDeclaredLanguageAccepted(['pt', 'pt-PT'], 'pt'), true);
  assert.equal(isDeclaredLanguageAccepted(['pt-PT', 'pt-BR'], 'pt'), true);
  assert.equal(isDeclaredLanguageAccepted(['pt-BR'], 'pt'), true);
  assert.equal(isDeclaredLanguageAccepted(['pt_BR', 'pt_PT'], 'pt'), true);
});

test('rechaza si solo hay pt-PT u otros idiomas', () => {
  assert.equal(isDeclaredLanguageAccepted(['pt-PT'], 'pt'), false);
  assert.equal(isDeclaredLanguageAccepted(['pt-PT', 'pt-PT'], 'pt'), false);
  assert.equal(isDeclaredLanguageAccepted(['es', 'pt-PT'], 'pt'), false);
  assert.equal(isDeclaredLanguageAccepted(['en'], 'pt'), false);
});

test('sin idiomas declarados se acepta; otros idiomas no cambian', () => {
  assert.equal(isDeclaredLanguageAccepted([], 'pt'), true);
  assert.equal(isDeclaredLanguageAccepted([undefined, ' '], 'pt'), true);
  assert.equal(isDeclaredLanguageAccepted(['en-US', 'en-GB'], 'en'), true);
  assert.equal(isDeclaredLanguageAccepted(['es'], 'en'), false);
});
