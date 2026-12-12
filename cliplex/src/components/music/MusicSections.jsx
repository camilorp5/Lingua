import { useMemo, useState } from 'react';
import { isSongUnplayable } from '../../services/apiClient.js';
import { t } from '../../i18n/index.js';
import { GENRE_LABELS, countryFlag, countryName } from './musicLabels.js';

// Secciones de Lingua Music al estilo de una app de música: carruseles de canciones, «Para ti»
// y los artistas del idioma.

function hue(text) {
  let hash = 0;
  for (const char of text) hash = (hash * 31 + char.codePointAt(0)) % 360;
  return hash;
}

function SongCard({ song, subtitle, isCurrent, inLibrary, onPlay, onAdd }) {
  return (
    <li className="w-32 shrink-0">
      <div className="relative">
        <button type="button" onClick={() => onPlay(song)} className="block w-full text-left" aria-label={t('Reproducir «{title}»', { title: song.title })}>
          <img src={song.thumbnail} alt="" loading="lazy" className={`aspect-square w-full rounded-xl object-cover ${isCurrent ? 'ring-2 ring-emerald-400' : ''}`} />
        </button>
        {!inLibrary && (
          <button
            type="button"
            onClick={() => onAdd(song)}
            aria-label={t('Añadir «{title}» al repertorio', { title: song.title })}
            className="absolute bottom-1.5 right-1.5 rounded-full bg-black/70 px-2 py-0.5 text-xs font-black text-emerald-300 backdrop-blur hover:bg-black"
          >
            ＋
          </button>
        )}
      </div>
      <button type="button" onClick={() => onPlay(song)} className="mt-1.5 block w-full text-left">
        <span className={`block truncate text-xs font-bold ${isCurrent ? 'text-emerald-300' : 'text-white'}`}>{isCurrent ? '🔊 ' : ''}{song.title}</span>
        <span className="block truncate text-[11px] text-slate-400">{subtitle || song.artist}</span>
      </button>
    </li>
  );
}

/** Fila horizontal de canciones con título y subtítulo. */
export function SongCarousel({ title, subtitle, songs, libraryIds, currentSong, onPlay, onAdd, cardSubtitle }) {
  const visible = songs.filter((song) => !isSongUnplayable(song.videoId));
  if (!visible.length) return null;
  return (
    <section className="flex flex-col gap-2">
      <header>
        <h3 className="text-sm font-black text-white">{title}</h3>
        {subtitle && <p className="text-[11px] text-slate-400">{subtitle}</p>}
      </header>
      <ul className="-mx-4 flex gap-3 overflow-x-auto px-4 pb-1">
        {visible.map((song) => (
          <SongCard
            key={song.videoId}
            song={song}
            subtitle={cardSubtitle?.(song)}
            isCurrent={currentSong?.videoId === song.videoId}
            inLibrary={libraryIds.has(song.videoId)}
            onPlay={onPlay}
            onAdd={onAdd}
          />
        ))}
      </ul>
    </section>
  );
}

/** «Para ti»: más de los artistas escuchados y del mismo género. */
export function ForYouSections({ status, sections, languageName, hasHistory, ...carouselProps }) {
  if (!hasHistory) {
    return (
      <section className="rounded-2xl border border-dashed border-slate-800 p-3">
        <h3 className="text-sm font-black text-white">{t('Para ti')}</h3>
        <p className="mt-1 text-[11px] text-slate-400">{t('Escucha alguna canción y aquí te recomendaremos más de ese artista y de su mismo género.')}</p>
      </section>
    );
  }
  if (status === 'loading') return <p className="text-xs text-slate-400">{t('Buscando canciones para ti…')}</p>;
  return sections.map((section) => {
    const based = section.basedOn ? t('Porque escuchaste «{title}»', { title: section.basedOn.title }) : '';
    if (section.type === 'artist') {
      return <SongCarousel key={`artist:${section.artist}`} title={t('Más de {artist}', { artist: section.artist })} subtitle={based} songs={section.songs} {...carouselProps} />;
    }
    if (section.type === 'genre') {
      return (
        <SongCarousel
          key={`genre:${section.genre}`}
          title={based || t('Para ti')}
          subtitle={t('Del mismo género: {genre}', { genre: t(GENRE_LABELS[section.genre]) })}
          songs={section.songs}
          {...carouselProps}
        />
      );
    }
    return <SongCarousel key="discover" title={t('Descubre más en {language}', { language: languageName })} subtitle={based} songs={section.songs} {...carouselProps} />;
  });
}

function ArtistAvatar({ artist }) {
  if (artist.thumbnail) return <img src={artist.thumbnail} alt="" loading="lazy" className="h-20 w-20 rounded-full object-cover" />;
  const initials = artist.name.split(/\s+/).filter((word) => /\p{L}|\p{N}/u.test(word[0] || '')).slice(0, 2).map((word) => word[0]).join('').toUpperCase();
  const base = hue(artist.name);
  return (
    <span
      aria-hidden="true"
      className="flex h-20 w-20 items-center justify-center rounded-full text-xl font-black text-white"
      style={{ background: `linear-gradient(135deg, hsl(${base} 65% 40%), hsl(${(base + 50) % 360} 70% 25%))` }}
    >
      {initials}
    </span>
  );
}

/** Artistas que cantan en el idioma, con filtro por género. Al pulsar uno, salen sus canciones. */
export function ArtistsSection({ artists, languageName, onOpenArtist }) {
  const [genre, setGenre] = useState('all');
  const genres = useMemo(() => Object.keys(GENRE_LABELS).filter((key) => artists.some((artist) => artist.genres.includes(key))), [artists]);
  const visible = genre === 'all' ? artists : artists.filter((artist) => artist.genres.includes(genre));
  if (!artists.length) return null;
  const chip = (key, label) => (
    <button
      key={key}
      type="button"
      onClick={() => setGenre(key)}
      aria-pressed={genre === key}
      className={`shrink-0 rounded-full px-3 py-1 text-[11px] font-bold transition-colors ${genre === key ? 'bg-emerald-500 text-slate-950' : 'bg-slate-800 text-slate-300 hover:bg-slate-700'}`}
    >
      {label}
    </button>
  );
  return (
    <section className="flex flex-col gap-2">
      <h3 className="text-sm font-black text-white">{t('Artistas en {language}', { language: languageName })}</h3>
      <div className="-mx-4 flex gap-2 overflow-x-auto px-4">
        {chip('all', t('Todos'))}
        {genres.map((key) => chip(key, t(GENRE_LABELS[key])))}
      </div>
      <ul className="-mx-4 flex gap-3 overflow-x-auto px-4 pb-1">
        {visible.map((artist) => (
          <li key={artist.name} className="w-24 shrink-0">
            <button type="button" onClick={() => onOpenArtist(artist)} className="flex w-full flex-col items-center gap-1.5 text-center">
              <ArtistAvatar artist={artist} />
              <span className="w-full truncate text-xs font-bold text-white">{artist.name}</span>
              {artist.country && (
                <span className="w-full truncate text-[10px] text-slate-400">{countryFlag(artist.country)} {countryName(artist.country)}</span>
              )}
            </button>
          </li>
        ))}
      </ul>
    </section>
  );
}
