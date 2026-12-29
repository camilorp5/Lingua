import { useCallback, useEffect, useState } from 'react';
import { LANGUAGES } from '../../config/languages.js';
import useTeamIdentity from '../../hooks/useTeamIdentity.js';
import { fetchTeamRooms } from '../../services/teamApi.js';
import { t } from '../../i18n/index.js';
import TeamRoom from './TeamRoom.jsx';

const ROOMS_POLL_MS = 20 * 1000;
const NAME_MIN = 2;
const NAME_MAX = 24;

function NameForm({ initialName, onSave, onCancel }) {
  const [name, setName] = useState(initialName);
  const clean = name.replace(/\s+/g, ' ').trim();
  const isValid = [...clean].length >= NAME_MIN && /[\p{L}\p{N}]/u.test(clean);
  return (
    <div className="app-view flex-1 overflow-y-auto py-6">
      <form
        className="mx-auto flex max-w-md flex-col gap-4"
        onSubmit={(event) => {
          event.preventDefault();
          if (isValid) onSave(clean);
        }}
      >
        <h2 className="text-xl font-black text-white">{t('Conversa con otras personas')}</h2>
        <p className="text-sm text-slate-300">{t('Hay un grupo por idioma. Entra al que estás aprendiendo y escribe en ese idioma, aunque cometas errores.')}</p>
        <label className="flex flex-col gap-1.5 text-xs font-bold text-slate-300">
          {t('Tu apodo')}
          <input
            value={name}
            onChange={(event) => setName(event.target.value.slice(0, NAME_MAX))}
            autoComplete="off"
            placeholder={t('Cómo te verán los demás')}
            className="rounded-xl border border-slate-700 bg-slate-900 p-3 text-base font-normal text-white outline-none focus:border-violet-400"
          />
        </label>
        <ul className="flex list-disc flex-col gap-1.5 rounded-xl border border-slate-800 bg-slate-900 p-4 pl-8 text-xs text-slate-300">
          <li>{t('Los grupos son públicos: cualquiera que use Lingua puede leer lo que escribas.')}</li>
          <li>{t('No compartas tu nombre completo, teléfono, dirección ni contraseñas.')}</li>
          <li>{t('Trata bien a los demás. Puedes reportar mensajes y bloquear personas.')}</li>
        </ul>
        <div className="flex gap-2">
          {onCancel && <button type="button" onClick={onCancel} className="rounded-xl border border-slate-700 px-4 py-3 text-sm font-bold text-slate-300">{t('Cancelar')}</button>}
          <button type="submit" disabled={!isValid} className="flex-1 rounded-xl bg-violet-500 py-3 text-sm font-black text-white disabled:opacity-40">
            {onCancel ? t('Guardar apodo') : t('Entrar a los grupos')}
          </button>
        </div>
      </form>
    </div>
  );
}

function RoomList({ rooms, error, openLang, targetLang, identity, onOpen, onRename, onUnblockAll, className }) {
  // Primero el idioma que se está aprendiendo.
  const languages = [...LANGUAGES].sort((left, right) => (right.code === targetLang) - (left.code === targetLang));
  return (
    <aside className={`min-h-0 flex-col gap-1 overflow-y-auto p-3 ${className}`} aria-label={t('Grupos de idiomas')}>
      <h2 className="px-2 pb-1 text-xs font-black uppercase tracking-wide text-slate-400">{t('Grupos de idiomas')}</h2>
      {error && <p role="alert" className="mx-2 rounded-lg bg-rose-950/70 p-2 text-xs text-rose-200">{error}</p>}
      {languages.map((language) => {
        const room = rooms?.find((item) => item.lang === language.code);
        const last = room?.last && !identity.blocked.some((person) => person.id === room.last.authorId) ? room.last : null;
        const isUnread = last && last.authorId !== identity.authorId && last.at > (identity.read[language.code] || 0) && openLang !== language.code;
        return (
          <button
            key={language.code}
            type="button"
            onClick={() => onOpen(language.code)}
            aria-current={openLang === language.code ? 'true' : undefined}
            className={`flex items-center gap-3 rounded-xl p-2.5 text-left ${openLang === language.code ? 'bg-violet-500/20' : 'hover:bg-slate-900'}`}
          >
            <span className="flex h-11 w-11 shrink-0 items-center justify-center rounded-2xl bg-slate-800 text-xl" aria-hidden="true">{language.flag}</span>
            <span className="flex min-w-0 flex-1 flex-col">
              <span className="flex items-center gap-2 text-sm font-bold text-white">
                <span className="truncate">{language.name}</span>
                {language.code === targetLang && <span className="shrink-0 rounded-full bg-violet-500/20 px-2 text-[10px] font-bold text-violet-300">{t('Lo aprendes')}</span>}
              </span>
              <span className={`truncate text-xs ${isUnread ? 'font-bold text-slate-100' : 'text-slate-400'}`}>
                {last ? `${last.name}: ${last.text}` : rooms ? t('Aún no hay mensajes') : ' '}
              </span>
            </span>
            {room?.online > 0 && (
              <span className="flex shrink-0 items-center gap-1 text-[11px] font-bold text-emerald-300" title={t('Conectados: {n}', { n: room.online })}>
                <span className="h-2 w-2 rounded-full bg-emerald-400" aria-hidden="true" />{room.online}
              </span>
            )}
            {isUnread && <span className="h-2.5 w-2.5 shrink-0 rounded-full bg-violet-400" role="img" aria-label={t('Mensajes nuevos')} />}
          </button>
        );
      })}
      <div className="mt-auto flex flex-col gap-2 border-t border-slate-800 px-2 pt-3 text-xs text-slate-400">
        <div className="flex items-center justify-between gap-2">
          <span className="truncate">{t('Escribes como {name}', { name: identity.name })}</span>
          <button type="button" onClick={onRename} className="shrink-0 py-1 font-bold text-violet-300">{t('Cambiar')}</button>
        </div>
        {identity.blocked.length > 0 && (
          <div className="flex items-center justify-between gap-2">
            <span>{t('Personas bloqueadas: {n}', { n: identity.blocked.length })}</span>
            <button type="button" onClick={onUnblockAll} className="shrink-0 py-1 font-bold text-violet-300">{t('Desbloquear')}</button>
          </div>
        )}
      </div>
    </aside>
  );
}

/** Lingua Team: grupos por idioma y el chat del grupo abierto (los dos a la vez si hay sitio). */
export default function TeamView({ targetLang, onPlayWord, onSaveWord, isWordInVault }) {
  const { identity, setName, setAuthorId, markRead, block, unblockAll } = useTeamIdentity();
  const [isRenaming, setIsRenaming] = useState(false);
  const [openLang, setOpenLang] = useState(null);
  const [rooms, setRooms] = useState(null);
  const [error, setError] = useState('');
  const hasName = Boolean(identity.name);

  const loadRooms = useCallback((signal) => fetchTeamRooms({ signal })
    .then((list) => {
      setRooms(list);
      setError('');
    })
    .catch((requestError) => {
      if (requestError.name !== 'AbortError') setError(t('No se pudo conectar con los grupos. Reintentando…'));
    }), []);

  useEffect(() => {
    if (!hasName) return undefined;
    const controller = new AbortController();
    loadRooms(controller.signal);
    const timer = setInterval(() => {
      if (!document.hidden) loadRooms(controller.signal);
    }, ROOMS_POLL_MS);
    return () => {
      clearInterval(timer);
      controller.abort();
    };
  }, [hasName, loadRooms]);

  if (!hasName || isRenaming) {
    return (
      <NameForm
        initialName={identity.name}
        onSave={(name) => {
          setName(name);
          setIsRenaming(false);
        }}
        onCancel={hasName ? () => setIsRenaming(false) : null}
      />
    );
  }

  const language = LANGUAGES.find(({ code }) => code === openLang);
  return (
    <div className="flex min-h-0 flex-1">
      <RoomList
        rooms={rooms}
        error={error}
        openLang={openLang}
        targetLang={targetLang}
        identity={identity}
        onOpen={setOpenLang}
        onRename={() => setIsRenaming(true)}
        onUnblockAll={unblockAll}
        className={`w-full @3xl:flex @3xl:w-72 @3xl:shrink-0 @3xl:border-r @3xl:border-slate-800 ${openLang ? 'hidden' : 'flex'}`}
      />
      {language ? (
        <TeamRoom
          key={openLang}
          language={language}
          identity={identity}
          onAuthorId={setAuthorId}
          onRead={markRead}
          onBlock={block}
          onBack={() => {
            setOpenLang(null);
            loadRooms();
          }}
          onPlayWord={onPlayWord}
          onSaveWord={onSaveWord}
          isWordInVault={isWordInVault}
        />
      ) : (
        <p className="m-auto hidden p-6 text-center text-sm text-slate-400 @3xl:block">{t('Elige un grupo para empezar a conversar.')}</p>
      )}
    </div>
  );
}
