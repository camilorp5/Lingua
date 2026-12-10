import 'dotenv/config';
import { listStoredStories } from '../services/storyStore.js';
const stories = await listStoredStories(process.argv[2] || 'pt');
for (const s of stories.slice(-3)) console.log('—', s.title, s.words, '\n', s.text, '\n');
