// Precalcula y guarda en Qdrant (almacén permanente de búsquedas) la lista de clips de todas las
// palabras que ya tienen videos guardados, para que el feed las cargue al instante aunque Render
// haya borrado su caché en disco con un deploy.
//
//   npm run warm-search-results                 # todos los idiomas
//   npm run warm-search-results -- --lang pt    # solo un idioma
//   npm run warm-search-results -- --force      # recalcula también las ya guardadas
//   npm run warm-search-results -- --include-incomplete   # guarda también las de menos clips
//
// No usa YouTube (no gasta cuota): solo canales preferidos y transcripciones de Qdrant. Las
// palabras que así no llegan a CLIPS_PER_WORD clips no se guardan (el servidor las completará
// con YouTube la primera vez que alguien las pida), salvo con --include-incomplete: útil para
// palabras raras en las que YouTube ya no encuentra más (así no tardan 10 s cada vez).
// `top-up-clips` puede completarlas después.
import 'dotenv/config';
import { findClipsForWord, listCachedWordCounts } from '../services/youtubeService.js';
import { readStoredSearches, writeStoredSearch } from '../services/searchResultStore.js';
import { getSearchCacheKey, normalizeSearchWord } from '../cache/searchCache.js';
import { CLIPS_PER_WORD } from '../services/clipTopUp.js';
import { LANGUAGE_CODES } from './scriptLanguages.js';

const args = process.argv.slice(2);
const langIndex = args.indexOf('--lang');
const onlyLang = langIndex >= 0 ? args[langIndex + 1] : null;
const force = args.includes('--force');
const includeIncomplete = args.includes('--include-incomplete');

const summary = { saved: 0, skippedExisting: 0, incomplete: [], failed: [] };
for (const lang of onlyLang ? [onlyLang] : LANGUAGE_CODES) {
  const words = (await listCachedWordCounts(lang)).map((item) => item.word);
  const keys = words.map((word) => getSearchCacheKey(lang, normalizeSearchWord(word)));
  const existing = force ? new Map() : await readStoredSearches(keys);
  console.log(`\n[${lang}] ${words.length} palabras con videos; ${existing.size} ya guardadas.`);
  for (const [index, word] of words.entries()) {
    const key = keys[index];
    if (existing.has(key)) {
      summary.skippedExisting += 1;
      continue;
    }
    const started = Date.now();
    try {
      const clips = await findClipsForWord(word, lang, { allowLiveSearch: () => false });
      if (clips.length < CLIPS_PER_WORD && !(includeIncomplete && clips.length)) {
        summary.incomplete.push(`${lang}:${word} (${clips.length})`);
        console.log(`  · ${word}: ${clips.length} clips, sin guardar (le falta YouTube)`);
        continue;
      }
      await writeStoredSearch(key, { lang, word: normalizeSearchWord(word), clips });
      summary.saved += 1;
      console.log(`  ✓ ${word}: ${clips.length} clips (${Date.now() - started} ms)`);
    } catch (error) {
      summary.failed.push(`${lang}:${word}`);
      console.log(`  ✗ ${word}: ${error.message}`);
    }
  }
}
console.log(`\nGuardadas: ${summary.saved} · ya estaban: ${summary.skippedExisting} · incompletas: ${summary.incomplete.length} · errores: ${summary.failed.length}`);
if (summary.incomplete.length) console.log('Incompletas:', summary.incomplete.join(', '));
