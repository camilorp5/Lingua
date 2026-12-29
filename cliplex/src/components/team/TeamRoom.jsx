import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import useTeamRoom from '../../hooks/useTeamRoom.js';
import { fetchFlashcardContent } from '../../services/apiClient.js';
import { askTeamQuestion, deleteTeamMessage, reportTeamMessage, sendGameAction, sendTeamMessage } from '../../services/teamApi.js';
import { getAuthorHue, getAuthorTag, parseCommand, splitWords } from '../../utils/teamChat.js';
import { getUiLocale, t, tk } from '../../i18n/index.js';
import StopGame from './StopGame.jsx';

const MAX_TEXT_LENGTH = 500;
// Los mensajes seguidos de la misma persona se agrupan bajo un solo nombre.
const GROUP_MS = 5 * 60 * 1000;
const NEAR_BOTTOM_PX = 120;

const createClientId = () => Array.from(crypto.getRandomValues(new Uint8Array(12)), (byte) => byte.toString(16).padStart(2, '0')).join('');

function formatWhen(at) {
  const date = new Date(at);
  const isToday = date.toDateString() === new Date().toDateString();
  return date.toLocaleString(getUiLocale(), isToday
    ? { hour: '2-digit', minute: '2-digit' }
    : { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' });
}

/** Palabra tocada en un mensaje: significado, pronunciación y guardar en la bóveda. */
function WordSheet({ word, lang, isSaved, onPlay, onSave, onClose }) {
  const [meaning, setMeaning] = useState(null);

  useEffect(() => {
    const controller = new AbortController();
    fetchFlashcardContent({ word, lang, signal: controller.signal })
      .then((content) => setMeaning(content.meaning))
      .catch((error) => {
        if (error.name !== 'AbortError') setMeaning('');
      });
    return () => controller.abort();
  }, [lang, word]);

  return (
    <section aria-label={word} className="flex flex-col gap-2 border-t border-slate-700 bg-slate-900 p-3">
      <div className="flex items-center gap-2">
        <h3 className="min-w-0 flex-1 truncate text-lg font-black text-violet-300">{word}</h3>
        <button type="button" onClick={onPlay} aria-label={t('Escuchar la palabra')} className="h-9 w-9 rounded-lg bg-slate-800">🔊</button>
        <button type="button" onClick={onSave} disabled={isSaved} className="h-9 rounded-lg bg-amber-400 px-3 text-xs font-black text-slate-950 disabled:bg-slate-800 disabled:text-slate-400">
          {isSaved ? t('En tu bóveda') : t('Añadir a mi bóveda')}
        </button>
        <button type="button" onClick={onClose} aria-label={t('Cerrar')} className="h-9 w-9 rounded-lg text-slate-400">✕</button>
      </div>
      <p className="text-sm text-slate-300">{meaning === null ? t('Buscando significado…') : meaning || t('No se pudo obtener el significado.')}</p>
    </section>
  );
}

// Avisos del servidor sobre la partida, por código.
const GAME_ERRORS = {
  exists: tk('Ya hay una partida en este grupo.'),
  gone: tk('Esa partida ya terminó.'),
  full: tk('La partida está llena.'),
  alone: tk('Hace falta al menos otra persona.'),
  late: tk('La ronda ya terminó.'),
  incomplete: tk('Completa todas las categorías con la letra correcta.')
};
const getGameError = (error) => t(GAME_ERRORS[error.code] || tk('No se pudo completar la acción. Inténtalo de nuevo.'));

// Mensajes que publica la app: pregunta al azar y resultado de una partida.
const KINDS = {
  question: { title: tk('💡 {name} pregunta al grupo'), className: 'rounded-xl border border-violet-400/40 bg-violet-500/15 p-3 font-bold' },
  stop: { title: tk('🏆 Resultado de Stop'), className: 'rounded-xl border border-amber-400/40 bg-amber-400/10 p-3 font-bold' }
};

function Message({ message, isMine, isContinuation, isOpen, onToggle, onWord, onDelete, onReport, onBlock }) {
  const action = 'rounded-lg border border-slate-700 px-3 py-1.5 text-xs font-bold text-slate-200';
  const kind = KINDS[message.kind];
  return (
    <li className={`group px-3 ${isContinuation ? 'pt-0.5' : 'pt-3'}`} data-message={message.id}>
      {!isContinuation && (
        <p className="flex items-baseline gap-2 text-sm">
          <span className="truncate font-bold" style={{ color: `hsl(${getAuthorHue(message.authorId)} 80% 75%)` }}>{kind ? t(kind.title, { name: message.name }) : message.name}</span>
          {!kind && <span className="text-[11px] text-slate-500">{isMine ? t('tú') : getAuthorTag(message.authorId)}</span>}
          <time className="shrink-0 text-[11px] text-slate-500" dateTime={new Date(message.at).toISOString()}>{formatWhen(message.at)}</time>
        </p>
      )}
      <div className="flex items-start gap-1">
        <p className={`min-w-0 flex-1 whitespace-pre-wrap break-words text-[15px] leading-relaxed text-slate-100 ${kind?.className || ''}`}>
          {splitWords(message.text).map(({ text, word }, index) => (word
            ? <button key={index} type="button" onClick={() => onWord(word)} className="inline max-w-full break-words rounded text-left hover:bg-violet-500/25">{text}</button>
            : <span key={index}>{text}</span>))}
        </p>
        <button type="button" onClick={onToggle} aria-expanded={isOpen} aria-label={t('Opciones del mensaje')} className="h-7 w-8 shrink-0 rounded text-slate-500 hover:bg-slate-800">⋯</button>
      </div>
      {isOpen && (
        <div className="flex flex-wrap gap-2 py-1.5">
          {isMine ? <button type="button" onClick={onDelete} className={action}>{t('Eliminar mensaje')}</button> : (
            <>
              <button type="button" onClick={onReport} className={action}>{t('Reportar mensaje')}</button>
              <button type="button" onClick={onBlock} className={action}>{t('Bloquear a esta persona')}</button>
            </>
          )}
        </div>
      )}
    </li>
  );
}

export default function TeamRoom({ language, identity, onAuthorId, onRead, onBlock, onBack, onPlayWord, onSaveWord, isWordInVault }) {
  const lang = language.code;
  const { messages, online, game, status, apply } = useTeamRoom(lang);
  const [text, setText] = useState('');
  const [isSending, setIsSending] = useState(false);
  const [notice, setNotice] = useState('');
  const [openId, setOpenId] = useState(null);
  const [word, setWord] = useState(null);
  // Último mensaje que había al subir a leer los anteriores (null = está al final).
  const [leftAtId, setLeftAtId] = useState(null);
  const listRef = useRef(null);
  const isAtBottomRef = useRef(true);
  // El mismo identificador hasta que el mensaje sale: reintentar no lo duplica.
  const draftIdRef = useRef(null);

  const [view, setView] = useState('chat'); // chat | game
  const [isSettingUp, setIsSettingUp] = useState(false);
  const [isGameBusy, setIsGameBusy] = useState(false);
  const myId = identity.authorId;
  const isInGame = Boolean(game?.players.some((player) => player.id === myId));

  // Al empezar cada ronda, quien juega pasa a la partida aunque esté leyendo el chat.
  const roundKey = game?.phase === 'playing' && isInGame ? `${game.id}:${game.round}` : null;
  const [shownRound, setShownRound] = useState(null);
  if (roundKey && roundKey !== shownRound) {
    setShownRound(roundKey);
    setView('game');
  }
  // La partida se cerró: de vuelta al chat, salvo que se esté preparando otra.
  if (view === 'game' && !game && !isSettingUp) setView('chat');

  const blockedIds = new Set(identity.blocked.map((person) => person.id));
  const visible = messages.filter((message) => !blockedIds.has(message.authorId));
  const last = visible.at(-1);

  useEffect(() => {
    if (last) onRead(lang, last.at);
  }, [lang, last, onRead]);

  // Sigue la conversación solo si ya se estaba leyendo el final.
  const lastId = last?.id;
  useLayoutEffect(() => {
    const list = listRef.current;
    if (list && isAtBottomRef.current) list.scrollTop = list.scrollHeight;
  }, [lastId, view, word]);

  function handleScroll() {
    const list = listRef.current;
    const isAtBottom = list.scrollHeight - list.scrollTop - list.clientHeight < NEAR_BOTTOM_PX;
    isAtBottomRef.current = isAtBottom;
    setLeftAtId((current) => (isAtBottom ? null : current ?? lastId));
  }

  function scrollToBottom() {
    isAtBottomRef.current = true;
    listRef.current.scrollTop = listRef.current.scrollHeight;
  }

  async function send(event) {
    event?.preventDefault();
    const clean = text.trim();
    if (!clean || isSending) return;
    const command = parseCommand(clean);
    if (command) {
      setText('');
      if (command === 'question') await ask();
      else openGame();
      return;
    }
    setIsSending(true);
    setNotice('');
    draftIdRef.current ??= createClientId();
    try {
      const message = await sendTeamMessage(lang, { secret: identity.secret, name: identity.name, text: clean, clientId: draftIdRef.current });
      draftIdRef.current = null;
      isAtBottomRef.current = true;
      if (message.authorId !== identity.authorId) onAuthorId(message.authorId);
      apply('message', message);
      setText('');
    } catch (error) {
      setNotice(error.status === 429
        ? t('Vas muy rápido. Espera un momento y vuelve a enviarlo.')
        : t('No se pudo enviar. Tu mensaje sigue aquí: inténtalo de nuevo.'));
    } finally {
      setIsSending(false);
    }
  }

  async function ask() {
    if (isSending) return;
    setIsSending(true);
    setNotice('');
    try {
      const message = await askTeamQuestion(lang, { secret: identity.secret, name: identity.name, clientId: createClientId() });
      if (message.authorId !== identity.authorId) onAuthorId(message.authorId);
      isAtBottomRef.current = true;
      apply('message', message);
    } catch (error) {
      setNotice(error.status === 429
        ? t('Vas muy rápido. Espera un momento y vuelve a enviarlo.')
        : t('No se pudo completar la acción. Inténtalo de nuevo.'));
    } finally {
      setIsSending(false);
    }
  }

  function openGame() {
    setNotice('');
    setIsSettingUp(!game);
    setView('game');
  }

  // Los cambios de la partida llegan a todos por la conexión en vivo, también a quien los hace.
  async function act(action, body = {}, { silent = false } = {}) {
    if (!silent) {
      setIsGameBusy(true);
      setNotice('');
    }
    try {
      const { authorId } = await sendGameAction(lang, action, { secret: identity.secret, name: identity.name, ...body });
      if (authorId !== identity.authorId) onAuthorId(authorId);
      if (action === 'create' || action === 'leave') setIsSettingUp(false);
      if (action === 'leave') setView('chat');
    } catch (error) {
      if (!silent) setNotice(getGameError(error));
    } finally {
      if (!silent) setIsGameBusy(false);
    }
  }

  async function runAction(message, action) {
    setOpenId(null);
    try {
      if (action === 'delete') {
        await deleteTeamMessage(lang, message.id, identity.secret);
        apply('removed', { id: message.id });
      } else {
        await reportTeamMessage(lang, message.id, identity.secret);
        setNotice(t('Gracias, mensaje reportado.'));
      }
    } catch {
      setNotice(t('No se pudo completar la acción. Inténtalo de nuevo.'));
    }
  }

  return (
    <section className="flex min-h-0 min-w-0 flex-1 flex-col" aria-label={t('Grupo de {language}', { language: language.name })}>
      <div className="flex shrink-0 items-center gap-2 border-b border-slate-800 px-3 py-2">
        <button type="button" onClick={onBack} aria-label={t('Volver a los grupos')} className="h-9 w-9 rounded-lg text-lg text-slate-300 hover:bg-slate-800 @3xl:hidden">←</button>
        <span className="text-xl" aria-hidden="true">{language.flag}</span>
        <h2 className="min-w-0 flex-1 truncate text-sm font-black text-white">{language.name}</h2>
        {status === 'live' && (
          <span className="flex shrink-0 items-center gap-1.5 text-xs font-bold text-emerald-300">
            <span className="h-2 w-2 rounded-full bg-emerald-400" aria-hidden="true" />{t('Conectados: {n}', { n: online })}
          </span>
        )}
      </div>

      {status !== 'live' && (
        <p role="status" className="shrink-0 bg-slate-900 px-3 py-2 text-center text-xs text-amber-200">
          {t('Conectando… Si nadie ha usado la app en un rato, puede tardar un minuto.')}
        </p>
      )}

      {game && (
        <div role="tablist" className="flex shrink-0 gap-1 border-b border-slate-800 p-1.5">
          {[['chat', `💬 ${t('Chat')}`], ['game', `🛑 ${isInGame ? 'Stop' : t('Stop: {n} jugando', { n: game.players.length })}`]].map(([id, label]) => (
            <button key={id} type="button" role="tab" aria-selected={view === id} onClick={() => setView(id)} className={`flex-1 rounded-lg py-2 text-xs font-black ${view === id ? 'bg-slate-800 text-white' : id === 'game' && !isInGame && game.phase !== 'finished' ? 'bg-violet-500/25 text-violet-200' : 'text-slate-400'}`}>
              {label}
            </button>
          ))}
        </div>
      )}

      {view === 'game' && (
        <div className="min-h-0 flex-1">
          <StopGame
            game={game}
            lang={lang}
            myId={myId}
            isBusy={isGameBusy}
            act={act}
            isSettingUp={isSettingUp}
            onNewGame={() => setIsSettingUp(true)}
            onCloseSetup={() => {
              setIsSettingUp(false);
              setView('chat');
            }}
            onWord={setWord}
          />
        </div>
      )}
      <div className={`relative min-h-0 flex-1 ${view === 'chat' ? '' : 'hidden'}`}>
        <ol ref={listRef} onScroll={handleScroll} aria-live="polite" className="h-full overflow-y-auto overscroll-contain pb-3">
          {status === 'live' && !visible.length && (
            <li className="p-8 text-center text-sm text-slate-400">{t('Aún no hay mensajes. Saluda y cuenta por qué aprendes este idioma.')}</li>
          )}
          {visible.map((message, index) => {
            const previous = visible[index - 1];
            return (
              <Message
                key={message.id}
                message={message}
                isMine={message.authorId === identity.authorId}
                isContinuation={previous?.authorId === message.authorId && previous.name === message.name && message.at - previous.at < GROUP_MS}
                isOpen={openId === message.id}
                onToggle={() => setOpenId((current) => (current === message.id ? null : message.id))}
                onWord={setWord}
                onDelete={() => runAction(message, 'delete')}
                onReport={() => runAction(message, 'report')}
                onBlock={() => {
                  setOpenId(null);
                  onBlock(message.authorId, message.name);
                }}
              />
            );
          })}
        </ol>
        {leftAtId && leftAtId !== lastId && (
          <button type="button" onClick={scrollToBottom} className="absolute bottom-3 left-1/2 -translate-x-1/2 rounded-full bg-violet-500 px-4 py-2 text-xs font-black text-white shadow-lg">
            {t('Mensajes nuevos')} ↓
          </button>
        )}
      </div>

      {word && (
        <WordSheet
          key={word}
          word={word}
          lang={lang}
          isSaved={isWordInVault(word, lang)}
          onPlay={() => onPlayWord(word, lang)}
          onSave={() => onSaveWord(word, lang)}
          onClose={() => setWord(null)}
        />
      )}
      {notice && <p role="status" className="shrink-0 px-3 pt-2 text-xs text-amber-200">{notice}</p>}
      {view === 'chat' && (
        <div className="flex shrink-0 gap-2 border-t border-slate-800 px-2 pt-2">
          <button type="button" disabled={isSending} onClick={ask} title="/pregunta" className="rounded-full border border-slate-700 px-3 py-1.5 text-xs font-bold text-slate-200 disabled:opacity-40">💡 {t('Pregunta al azar')}</button>
          {(!game || game.phase === 'finished') && <button type="button" onClick={openGame} title="/stop" className="rounded-full border border-slate-700 px-3 py-1.5 text-xs font-bold text-slate-200">🛑 {t('Jugar Stop')}</button>}
        </div>
      )}
      <form onSubmit={send} className={`shrink-0 items-end gap-2 p-2 ${view === 'chat' ? 'flex' : 'hidden'}`}>
        <textarea
          value={text}
          onChange={(event) => {
            setText(event.target.value.slice(0, MAX_TEXT_LENGTH));
            draftIdRef.current = null;
          }}
          onKeyDown={(event) => {
            // En el computador Enter envía; en el celular hace salto de línea.
            if (event.key === 'Enter' && !event.shiftKey && !event.nativeEvent.isComposing && window.matchMedia('(pointer: fine)').matches) send(event);
          }}
          rows={Math.min(4, text.split('\n').length)}
          lang={lang}
          readOnly={isSending}
          aria-label={t('Mensaje')}
          placeholder={t('Escribe en {language}…', { language: language.name })}
          className="min-w-0 flex-1 resize-none rounded-xl border border-slate-700 bg-slate-900 px-3 py-2.5 text-base text-white outline-none focus:border-violet-400"
        />
        <button type="submit" disabled={!text.trim() || isSending} className="h-11 shrink-0 rounded-xl bg-violet-500 px-4 text-sm font-black text-white disabled:opacity-40">
          {isSending ? '…' : t('Enviar')}
        </button>
      </form>
    </section>
  );
}
