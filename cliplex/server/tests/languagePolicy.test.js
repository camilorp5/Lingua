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

test('coreano: la palabra coincide aunque lleve partículas pegadas, sin partir sílabas', async () => {
  const { createFormsRegex } = await import('../services/youtubeService.js');
  const normalize = (text) => text.normalize('NFD').replace(/\p{Diacritic}/gu, '').normalize('NFC');
  const sarang = createFormsRegex(['사랑']);
  assert.equal(sarang.test(normalize('저는 사랑을 믿어요')), true);
  assert.equal(sarang.test(normalize('사랑')), true);
  assert.equal(sarang.test(normalize('첫사랑 이야기')), false);
  // "가" no debe coincidir con "각" (misma sílaba inicial con consonante final).
  assert.equal(createFormsRegex(['가족']).test(normalize('각족')), false);
  // Los demás idiomas siguen exigiendo la palabra completa.
  const casa = createFormsRegex(['casa']);
  assert.equal(casa.test('minhas casas'), true);
  assert.equal(casa.test('casamento'), false);
});

test('pt-PT sin audio declarado: decide el país del canal', async () => {
  const { isVideoLanguageAccepted, needsChannelCountry } = await import('../services/languagePolicy.js');
  const ptPtOnly = { defaultLanguage: 'pt-PT' };
  assert.equal(needsChannelCountry(ptPtOnly, 'pt'), true);
  // Canal de Brasil o sin país: se acepta (etiqueta de YouTube Studio poco fiable).
  assert.equal(isVideoLanguageAccepted({ ...ptPtOnly, channelCountry: 'BR' }, 'pt'), true);
  assert.equal(isVideoLanguageAccepted({ ...ptPtOnly, channelCountry: '' }, 'pt'), true);
  // Canal de Portugal, o país no consultado / consulta fallida: se rechaza.
  assert.equal(isVideoLanguageAccepted({ ...ptPtOnly, channelCountry: 'PT' }, 'pt'), false);
  assert.equal(isVideoLanguageAccepted({ ...ptPtOnly, channelCountry: 'pt' }, 'pt'), false);
  assert.equal(isVideoLanguageAccepted(ptPtOnly, 'pt'), false);
  assert.equal(isVideoLanguageAccepted({ ...ptPtOnly, channelCountry: null }, 'pt'), false);
});

test('con idioma de audio declarado manda el audio, no el país', async () => {
  const { isVideoLanguageAccepted, needsChannelCountry } = await import('../services/languagePolicy.js');
  assert.equal(needsChannelCountry({ defaultLanguage: 'pt-PT', defaultAudioLanguage: 'pt-PT' }, 'pt'), false);
  assert.equal(isVideoLanguageAccepted({ defaultLanguage: 'pt-PT', defaultAudioLanguage: 'pt-PT', channelCountry: 'BR' }, 'pt'), false);
  assert.equal(isVideoLanguageAccepted({ defaultLanguage: 'pt-PT', defaultAudioLanguage: 'en-US', channelCountry: 'BR' }, 'pt'), false);
  assert.equal(isVideoLanguageAccepted({ defaultLanguage: 'pt-PT', defaultAudioLanguage: 'pt-BR' }, 'pt'), true);
  // Idiomas sin política de variantes: igual que antes.
  assert.equal(needsChannelCountry({ defaultLanguage: 'es' }, 'en'), false);
  assert.equal(isVideoLanguageAccepted({ defaultLanguage: 'es', channelCountry: 'US' }, 'en'), false);
  assert.equal(isVideoLanguageAccepted({}, 'en'), true);
});
