import { useEffect, useRef, useState } from 'react';
import {
  MAX_ANSWER_LENGTH, MAX_CATEGORIES, MAX_CATEGORY_LENGTH, MIN_CATEGORIES, MIN_PLAYERS,
  ROUND_OPTIONS, SECONDS_OPTIONS, STOP_LANGUAGES, startsWithLetter
} from '../../../shared/stopGame.js';
import { t } from '../../i18n/index.js';

const DEFAULT_CATEGORY_COUNT = 5;
const DRAFT_DELAY_MS = 1500;
const URGENT_SECONDS = 10;
// Lo escrito en la ronda sobrevive a cambiar de pestaña dentro de la app.
const drafts = new Map();

const primary = 'rounded-xl bg-violet-500 px-4 py-3 text-sm font-black text-white disabled:opacity-40';
const secondary = 'rounded-xl border border-slate-700 px-4 py-3 text-sm font-bold text-slate-200 disabled:opacity-40';
const chip = 'rounded-full border px-3 py-1.5 text-xs font-bold';

function useRemainingSeconds(deadline) {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    if (!deadline) return undefined;
    const timer = setInterval(() => setNow(Date.now()), 250);
    return () => clearInterval(timer);
  }, [deadline]);
  return deadline ? Math.max(0, Math.ceil((deadline - now) / 1000)) : null;
}

function Choice({ label, options, value, onChange, format }) {
  return (
    <fieldset className="flex flex-wrap items-center gap-2">
      <legend className="mb-1.5 text-xs font-bold text-slate-300">{label}</legend>
      {options.map((option) => (
        <button key={option} type="button" aria-pressed={value === option} onClick={() => onChange(option)} className={`${chip} ${value === option ? 'border-violet-400 bg-violet-500/25 text-white' : 'border-slate-700 text-slate-300'}`}>
          {format(option)}
        </button>
      ))}
    </fieldset>
  );
}

/** Elegir categorías (de la lista, propias o al azar), rondas y tiempo. */
function Setup({ lang, onCreate, onCancel, isBusy }) {
  const available = STOP_LANGUAGES[lang].categories;
  const [chosen, setChosen] = useState(() => available.slice(0, DEFAULT_CATEGORY_COUNT));
  const [custom, setCustom] = useState('');
  const [rounds, setRounds] = useState(ROUND_OPTIONS[0]);
  const [seconds, setSeconds] = useState(SECONDS_OPTIONS[1]);
  const isFull = chosen.length >= MAX_CATEGORIES;
  const cleanCustom = custom.replace(/\s+/g, ' ').trim();
  const canAdd = !isFull && /\p{L}/u.test(cleanCustom)
    && ![...available, ...chosen].some((label) => label.toLocaleLowerCase() === cleanCustom.toLocaleLowerCase());

  function toggle(label) {
    if (chosen.includes(label)) setChosen(chosen.filter((other) => other !== label));
    else if (!isFull) setChosen([...chosen, label]);
  }

  function shuffle() {
    const pool = [...available];
    setChosen(Array.from({ length: DEFAULT_CATEGORY_COUNT }, () => pool.splice(Math.floor(Math.random() * pool.length), 1)[0]));
  }

  return (
    <div className="flex flex-col gap-5">
      <div>
        <h3 className="text-lg font-black text-white">{t('Nueva partida de Stop')}</h3>
        <p className="mt-1 text-sm text-slate-300">{t('Sale una letra al azar y cada quien escribe una palabra por categoría. El primero en completarlas grita ¡Stop!')}</p>
      </div>
      <div className="flex flex-col gap-2">
        <div className="flex items-center justify-between gap-2">
          <h4 className="text-xs font-bold text-slate-300">{t('Categorías: {n} (de {min} a {max})', { n: chosen.length, min: MIN_CATEGORIES, max: MAX_CATEGORIES })}</h4>
          <button type="button" onClick={shuffle} className="py-1 text-xs font-bold text-violet-300">🎲 {t('Al azar')}</button>
        </div>
        <div className="flex flex-wrap gap-2" lang={lang}>
          {[...available, ...chosen.filter((label) => !available.includes(label))].map((label) => (
            <button key={label} type="button" aria-pressed={chosen.includes(label)} onClick={() => toggle(label)} className={`${chip} ${chosen.includes(label) ? 'border-violet-400 bg-violet-500/25 text-white' : 'border-slate-700 text-slate-300'}`}>
              {label}
            </button>
          ))}
        </div>
        <form
          className="flex gap-2"
          onSubmit={(event) => {
            event.preventDefault();
            if (!canAdd) return;
            setChosen([...chosen, cleanCustom]);
            setCustom('');
          }}
        >
          <input
            value={custom}
            onChange={(event) => setCustom(event.target.value.slice(0, MAX_CATEGORY_LENGTH))}
            placeholder={t('Otra categoría…')}
            aria-label={t('Otra categoría…')}
            className="min-w-0 flex-1 rounded-xl border border-slate-700 bg-slate-900 px-3 py-2 text-base text-white outline-none focus:border-violet-400"
          />
          <button type="submit" disabled={!canAdd} className={secondary}>{t('Añadir')}</button>
        </form>
      </div>
      <Choice label={t('Rondas')} options={ROUND_OPTIONS} value={rounds} onChange={setRounds} format={String} />
      <Choice label={t('Tiempo por ronda')} options={SECONDS_OPTIONS} value={seconds} onChange={setSeconds} format={(value) => t('{n} s', { n: value })} />
      <div className="flex gap-2">
        <button type="button" onClick={onCancel} className={secondary}>{t('Cancelar')}</button>
        <button type="button" disabled={isBusy || chosen.length < MIN_CATEGORIES} onClick={() => onCreate({ categories: chosen, rounds, seconds })} className={`${primary} flex-1`}>{t('Crear partida')}</button>
      </div>
    </div>
  );
}

function Players({ game, myId, showScores = false }) {
  const players = showScores ? [...game.players].sort((left, right) => right.score - left.score) : game.players;
  return (
    <ol className="flex flex-col gap-1.5">
      {players.map((player, index) => (
        <li key={player.id} className={`flex items-center gap-3 rounded-xl px-3 py-2.5 text-sm ${player.id === myId ? 'bg-violet-500/20' : 'bg-slate-900'} ${player.active ? '' : 'opacity-50'}`}>
          {showScores && <span className="w-5 font-black text-slate-400">{index + 1}</span>}
          <span className="min-w-0 flex-1 truncate font-bold text-white">{player.name}{player.id === myId ? ` (${t('tú')})` : ''}</span>
          {!player.active && <span className="text-xs text-slate-400">{t('Desconectado')}</span>}
          {showScores && <span className="font-black tabular-nums text-violet-300">{player.score}</span>}
        </li>
      ))}
    </ol>
  );
}

function Lobby({ game, myId, isPlaying, isBusy, act }) {
  const canStart = game.players.filter((player) => player.active).length >= MIN_PLAYERS;
  return (
    <div className="flex flex-col gap-4">
      <h3 className="text-lg font-black text-white">{t('Esperando jugadores')}</h3>
      <p className="text-sm text-slate-300">{t('{rounds} rondas de {seconds} segundos', { rounds: game.rounds, seconds: game.seconds })}</p>
      <ul className="flex flex-wrap gap-2">
        {game.categories.map((label) => <li key={label} className={`${chip} border-slate-700 text-slate-200`}>{label}</li>)}
      </ul>
      <Players game={game} myId={myId} />
      {isPlaying ? (
        <>
          {!canStart && <p role="status" className="text-xs text-amber-200">{t('Hace falta al menos otra persona.')}</p>}
          <button type="button" disabled={!canStart || isBusy} onClick={() => act('start', { round: game.round })} className={primary}>{t('Empezar')}</button>
        </>
      ) : <button type="button" disabled={isBusy} onClick={() => act('join')} className={primary}>{t('Unirme')}</button>}
    </div>
  );
}

/** Ronda en juego. Al sonar el Stop o acabarse el tiempo se envía lo escrito. */
function Round({ game, lang, isPlaying, act }) {
  const draftKey = `${game.id}:${game.round}`;
  const [answers, setAnswers] = useState(() => drafts.get(draftKey) || game.categories.map(() => ''));
  const remaining = useRemainingSeconds(game.deadline);
  const isCollecting = game.phase === 'collecting';
  const isComplete = answers.every((answer) => startsWithLetter(answer, game.letter, lang));
  const latest = useRef({ answers, act });
  useEffect(() => { latest.current = { answers, act }; });

  // Borrador: si se corta la conexión, el servidor ya tiene casi todo.
  useEffect(() => {
    if (!isPlaying || isCollecting || !answers.some(Boolean)) return undefined;
    const timer = setTimeout(() => latest.current.act('answers', { answers, round: game.round }, { silent: true }), DRAFT_DELAY_MS);
    return () => clearTimeout(timer);
  }, [answers, game.round, isCollecting, isPlaying]);

  useEffect(() => {
    if (isPlaying && isCollecting) latest.current.act('answers', { answers: latest.current.answers, round: game.round }, { silent: true });
  }, [game.round, isCollecting, isPlaying]);

  function change(index, value) {
    const next = answers.map((answer, position) => (position === index ? value.slice(0, MAX_ANSWER_LENGTH) : answer));
    drafts.clear();
    drafts.set(draftKey, next);
    setAnswers(next);
  }

  if (!isPlaying) {
    return (
      <div className="flex flex-col items-center gap-4 text-center">
        <p className="text-7xl font-black text-violet-300">{game.letter}</p>
        <p className="text-sm text-slate-300">{t('Ronda {n} de {total} en juego.', { n: game.round, total: game.rounds })}</p>
        <button type="button" onClick={() => act('join')} className={primary}>{t('Unirme')}</button>
      </div>
    );
  }
  return (
    <form
      className="flex flex-col gap-3"
      onSubmit={(event) => {
        event.preventDefault();
        if (isComplete && !isCollecting) act('stop', { answers, round: game.round });
      }}
    >
      <div className="sticky top-0 z-10 -mx-1 flex items-center gap-4 bg-slate-950 px-1 pb-2">
        <span className="flex h-16 w-16 shrink-0 items-center justify-center rounded-2xl bg-violet-500 text-4xl font-black text-white" aria-label={t('Letra {letter}', { letter: game.letter })}>{game.letter}</span>
        <span className="flex-1 text-xs font-bold text-slate-400">{t('Ronda {n} de {total}', { n: game.round, total: game.rounds })}</span>
        {!isCollecting && <span className={`text-3xl font-black tabular-nums ${remaining <= URGENT_SECONDS ? 'text-rose-400' : 'text-white'}`}>{remaining}</span>}
      </div>
      {isCollecting && (
        <p role="alert" className="rounded-xl bg-rose-500 p-3 text-center text-base font-black text-white">
          {game.stoppedBy ? t('¡Stop! {name} completó todo.', { name: game.stoppedBy }) : t('¡Se acabó el tiempo!')}
        </p>
      )}
      {game.categories.map((label, index) => {
        const isRight = startsWithLetter(answers[index], game.letter, lang);
        return (
          <label key={label} className="flex flex-col gap-1 text-xs font-bold text-slate-300">
            <span className="flex justify-between"><span lang={lang}>{label}</span>{isRight && <span className="text-emerald-300" aria-label={t('Correcta')}>✓</span>}</span>
            <input
              value={answers[index]}
              onChange={(event) => change(index, event.target.value)}
              readOnly={isCollecting}
              lang={lang}
              autoComplete="off"
              autoCorrect="off"
              autoCapitalize="none"
              spellCheck={false}
              enterKeyHint={index < game.categories.length - 1 ? 'next' : 'done'}
              onKeyDown={(event) => {
                // Enter pasa a la siguiente casilla; el Stop solo se da con su botón.
                if (event.key !== 'Enter' || event.nativeEvent.isComposing) return;
                event.preventDefault();
                event.currentTarget.form.querySelectorAll('input')[index + 1]?.focus();
              }}
              placeholder={`${game.letter}…`}
              className="rounded-xl border border-slate-700 bg-slate-900 px-3 py-2.5 text-base font-normal text-white outline-none focus:border-violet-400"
            />
          </label>
        );
      })}
      <button type="submit" disabled={!isComplete || isCollecting} className="sticky bottom-0 rounded-xl bg-rose-500 py-4 text-lg font-black text-white disabled:bg-slate-800 disabled:text-slate-500">¡STOP!</button>
    </form>
  );
}

function Review({ game, myId, isPlaying, isBusy, act, onWord }) {
  const remaining = useRemainingSeconds(game.deadline);
  const names = Object.fromEntries(game.players.map((player) => [player.id, player.name]));
  const isReady = game.players.find((player) => player.id === myId)?.ready;
  const waiting = game.players.filter((player) => player.active && !player.ready).length;
  return (
    <div className="flex flex-col gap-4">
      <div className="flex items-center gap-3">
        <span className="flex h-12 w-12 shrink-0 items-center justify-center rounded-xl bg-violet-500 text-2xl font-black text-white">{game.letter}</span>
        <div className="min-w-0 flex-1">
          <h3 className="text-base font-black text-white">{t('Revisen las respuestas')}</h3>
          <p className="text-xs text-slate-400">{t('Toca 👎 si una palabra no vale. Se anula si vota la mayoría de los demás.')}</p>
        </div>
        <span className="text-lg font-black tabular-nums text-slate-300">{remaining}</span>
      </div>
      {game.categories.map((label, category) => (
        <section key={label} className="rounded-2xl bg-slate-900 p-3">
          <h4 className="pb-1 text-xs font-black uppercase tracking-wide text-slate-400">{label}</h4>
          <ul className="flex flex-col">
            {Object.entries(game.answers).filter(([id]) => names[id]).map(([id, list]) => {
              const { text, points, against } = list[category];
              return (
                <li key={id} className="flex min-h-11 items-center gap-2 text-sm">
                  <span className="w-20 shrink-0 truncate text-xs text-slate-400">{names[id]}</span>
                  {text
                    ? <button type="button" onClick={() => onWord(text)} className={`min-w-0 flex-1 break-words text-left font-bold ${points ? 'text-white' : 'text-slate-500 line-through'}`}>{text}</button>
                    : <span className="flex-1 text-slate-600">—</span>}
                  <span className={`w-7 shrink-0 text-right font-black tabular-nums ${points ? 'text-emerald-300' : 'text-slate-500'}`}>{points}</span>
                  {isPlaying && id !== myId && text ? (
                    <button
                      type="button"
                      aria-pressed={against.includes(myId)}
                      aria-label={t('No vale: {word}', { word: text })}
                      onClick={() => act('vote', { playerId: id, category, round: game.round })}
                      className={`h-9 w-12 shrink-0 rounded-lg text-xs ${against.includes(myId) ? 'bg-rose-500 text-white' : 'bg-slate-800 text-slate-300'}`}
                    >
                      👎{against.length > 0 && ` ${against.length}`}
                    </button>
                  ) : <span className="w-12 shrink-0 text-center text-xs text-rose-300">{against.length > 0 && `👎 ${against.length}`}</span>}
                </li>
              );
            })}
          </ul>
        </section>
      ))}
      {isPlaying
        ? <button type="button" disabled={isReady || isBusy} onClick={() => act('ready', { round: game.round })} className={`${primary} sticky bottom-0`}>{isReady ? t('Esperando a los demás ({n})…', { n: waiting }) : t('Listo')}</button>
        : <button type="button" disabled={isBusy} onClick={() => act('join')} className={primary}>{t('Unirme')}</button>}
    </div>
  );
}

function Scores({ game, myId, isPlaying, isBusy, act, onNewGame }) {
  const isFinished = game.phase === 'finished';
  const best = Math.max(...game.players.map((player) => player.score));
  const winners = game.players.filter((player) => player.score === best).map((player) => player.name);
  const canStart = game.players.filter((player) => player.active).length >= MIN_PLAYERS;
  return (
    <div className="flex flex-col gap-4">
      <h3 className="text-lg font-black text-white">
        {isFinished
          ? `🏆 ${winners.length > 1 ? t('Empate: {names}', { names: winners.join(', ') }) : t('Ganó {name}', { name: winners[0] })}`
          : t('Puntos tras la ronda {n} de {total}', { n: game.round, total: game.rounds })}
      </h3>
      <Players game={game} myId={myId} showScores />
      {isFinished && <button type="button" onClick={onNewGame} className={primary}>{t('Jugar otra vez')}</button>}
      {!isFinished && isPlaying && (
        <>
          {!canStart && <p role="status" className="text-xs text-amber-200">{t('Hace falta al menos otra persona.')}</p>}
          <button type="button" disabled={isBusy || !canStart} onClick={() => act('start', { round: game.round })} className={primary}>{t('Siguiente ronda')}</button>
        </>
      )}
      {!isFinished && !isPlaying && <button type="button" disabled={isBusy} onClick={() => act('join')} className={primary}>{t('Unirme')}</button>}
    </div>
  );
}

/** Partida de Stop del grupo. `act(acción, datos, { silent })` la envía al servidor. */
export default function StopGame({ game, lang, myId, isBusy, act, isSettingUp, onNewGame, onCloseSetup, onWord }) {
  const isPlaying = Boolean(myId) && Boolean(game?.players.some((player) => player.id === myId));
  const props = { game, lang, myId, isPlaying, isBusy, act };
  let content;
  if (!game || (isSettingUp && game.phase === 'finished')) {
    content = <Setup lang={lang} isBusy={isBusy} onCancel={onCloseSetup} onCreate={(options) => act('create', options)} />;
  } else if (game.phase === 'lobby') content = <Lobby {...props} />;
  else if (game.phase === 'playing' || game.phase === 'collecting') content = <Round key={`${game.id}:${game.round}`} {...props} />;
  else if (game.phase === 'review') content = <Review {...props} onWord={onWord} />;
  else content = <Scores {...props} onNewGame={onNewGame} />;

  return (
    <div className="h-full overflow-y-auto overscroll-contain p-4">
      <div className="mx-auto flex max-w-xl flex-col gap-5">
        {content}
        {isPlaying && game.phase !== 'finished' && (
          <button type="button" onClick={() => act('leave')} className="self-center py-2 text-xs font-bold text-slate-400">{t('Salir de la partida')}</button>
        )}
      </div>
    </div>
  );
}
