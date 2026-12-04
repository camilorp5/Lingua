// Precarga Qdrant con clips buscados desde tu red local (IP residencial).
// Render sirve después esos clips desde Qdrant sin pedir transcripciones a YouTube.
//
// Uso: npm run warm-cache -- --lang en wardrobe overwhelmed "look forward to"
import 'dotenv/config';
import { findClipsForWord } from '../services/youtubeService.js';

const args = process.argv.slice(2);
const langIndex = args.indexOf('--lang');
const lang = langIndex === -1 ? 'en' : args[langIndex + 1];
const words = args.filter((_, index) => index !== langIndex && index !== langIndex + 1);

if (!lang || !words.length) {
  console.error('Uso: npm run warm-cache -- --lang <código> <palabra> [palabra...]');
  process.exit(1);
}

let failures = 0;
for (const word of words) {
  try {
    const clips = await findClipsForWord(word, lang);
    console.log(`✓ "${word}" (${lang}): ${clips.length} clips disponibles en Qdrant.`);
  } catch (error) {
    failures += 1;
    console.error(`✗ "${word}" (${lang}): ${error.message}`);
  }
}
process.exit(failures ? 1 : 0);
