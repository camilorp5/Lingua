// Genera las historias de "Completa la historia" y las guarda en Qdrant (<colección>-stories).
//
//   npm run generate-stories                       # hasta 50 por idioma
//   npm run generate-stories -- --lang pt          # solo un idioma
//   npm run generate-stories -- --count 80         # otro objetivo por idioma
//   npm run generate-stories -- --delay 8          # segundos entre historias (por defecto 5)
//
// Comparte la cuota de Groq con la app: va despacio y, si Groq pide esperar más de un minuto
// (límite diario), se detiene. Basta con volver a ejecutarlo otro día: sigue donde quedó.
// Usa las palabras que ya tienen videos (las que los usuarios pueden añadir a la bóveda), de 2 a
// 4 por historia, repartiéndolas para que todas salgan parecido. Es incremental: si ya hay
// historias guardadas, solo genera las que faltan hasta el objetivo. Necesita GROQ_API_KEY.
import 'dotenv/config';
import { listCachedWordCounts } from '../services/youtubeService.js';
import { listStoredStories, writeStoredStory } from '../services/storyStore.js';
import { createStory, getStoryWordCount, pickStoryWords } from '../services/stories.js';
import { LANGUAGE_CODES } from './scriptLanguages.js';

const args = process.argv.slice(2);
const argValue = (name) => {
  const index = args.indexOf(name);
  return index >= 0 ? args[index + 1] : null;
};
const onlyLang = argValue('--lang');
const target = Number(argValue('--count')) || 50;
const delayMs = (Number(argValue('--delay')) || 5) * 1000;
const MAX_WAIT_MS = 60_000;
const MAX_FAILURES_IN_A_ROW = 5;
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
const keyOf = (word) => word.normalize('NFC').trim().toLocaleLowerCase();

const summary = { created: 0, failed: 0 };
let stopAll = false;
for (const lang of onlyLang ? [onlyLang] : LANGUAGE_CODES) {
  if (stopAll) break;
  const pool = (await listCachedWordCounts(lang)).map((item) => item.word);
  const existing = await listStoredStories(lang);
  console.log(`\n[${lang}] ${pool.length} palabras · ${existing.length} historias guardadas · objetivo ${target}`);
  if (pool.length < 2) {
    console.log('  Hacen falta al menos 2 palabras con videos; se omite.');
    continue;
  }
  // Uso de cada palabra en las historias ya guardadas: se eligen primero las menos usadas.
  const usage = new Map(pool.map((word) => [keyOf(word), 0]));
  existing.forEach((story) => story.words.forEach((word) => {
    if (usage.has(keyOf(word))) usage.set(keyOf(word), usage.get(keyOf(word)) + 1);
  }));

  let count = existing.length;
  let failuresInARow = 0;
  while (count < target && failuresInARow < MAX_FAILURES_IN_A_ROW) {
    const words = pickStoryWords(pool, { size: getStoryWordCount(pool.length), usage });
    try {
      const story = await createStory({ lang, words });
      if (!story) {
        failuresInARow += 1;
        summary.failed += 1;
        console.log(`  ✗ (${words.join(', ')}): el modelo no usó bien las palabras`);
        continue;
      }
      await writeStoredStory(story);
      story.words.forEach((word) => usage.set(keyOf(word), (usage.get(keyOf(word)) || 0) + 1));
      count += 1;
      summary.created += 1;
      failuresInARow = 0;
      console.log(`  ✓ ${count}/${target} «${story.title}» (${story.words.join(', ')})`);
    } catch (error) {
      failuresInARow += 1;
      summary.failed += 1;
      console.log(`  ✗ (${words.join(', ')}): ${error.message}`);
      if (error.status === 429) {
        // Límite por minuto: se espera y se sigue. Límite diario (esperas largas): se para.
        if ((error.retryAfterMs || 0) > MAX_WAIT_MS) {
          console.log('\nGroq pide esperar demasiado (límite diario). Vuelve a ejecutarlo más tarde: seguirá donde quedó.');
          stopAll = true;
          break;
        }
        await sleep(error.retryAfterMs || 20_000);
      }
    }
    await sleep(delayMs);
  }
}
console.log(`\nCreadas: ${summary.created} · fallidas: ${summary.failed}`);
