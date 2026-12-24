import { tk } from '../../../i18n/index.js';

// Para qué sirve cada tiempo, en el idioma de la interfaz (`use` en shared/verbTenses.js).
export const TENSE_USES = {
  present: tk('Presente: hábitos y hechos'),
  now: tk('Lo que está pasando ahora'),
  past: tk('Pasado: algo que ya terminó'),
  imperfect: tk('Pasado: costumbres y descripciones'),
  perfect: tk('Pasado que importa ahora'),
  narrative: tk('Pasado en relatos y textos'),
  future: tk('Futuro: planes y predicciones'),
  later: tk('Futuro lejano o formal'),
  conditional: tk('Lo que harías'),
  subjunctive: tk('Deseos, dudas y pedidos'),
  wish: tk('Lo que quieres hacer')
};
