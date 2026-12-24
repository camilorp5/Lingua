import { useMemo, useState } from 'react';
import {
  ChartCard,
  CalendarHeatmap,
  HourHeatmap,
  Legend,
  LineChart,
  RankedBars,
  SegmentedBar,
  SequentialLegend,
  StackedColumnChart,
  StatTile
} from './charts.jsx';
import { SERIES_COLORS, STATUS_COLORS } from './chartTheme.js';
import { LANGUAGES } from '../../config/languages.js';
import {
  comparePeriods,
  getBestStreak,
  getCalendar,
  getDaySeries,
  getDaysSinceFirstActivity,
  getEvaluationHistory,
  getGameStats,
  getHardestWords,
  getHourHeatmap,
  getLanguageClips,
  getPeakHour,
  getStatusBreakdown,
  getTrend,
  getVaultGrowth,
  getWeekdayProfile,
  relativeChange,
  rollingAccuracy
} from '../../utils/stats.js';
import { getUiLocale, t, tk } from '../../i18n/index.js';

const RANGES = [7, 30, 90];
const CALENDAR_WEEKS = 17;
const GAME_TITLES = {
  feed: tk('Retos del feed'),
  'feed:choice': tk('Retos: selección múltiple'),
  'feed:translate': tk('Retos: traducción'),
  'feed:pairs': tk('Retos: parejas'),
  'feed:dictation': tk('Retos: dictado'),
  story: tk('Completa la historia'),
  guess: tk('Adivina la palabra'),
  wheel: tk('Une las letras'),
  write: tk('Tu frase'),
  crossword: tk('Crucigrama'),
  wordsearch: tk('Sopa de letras'),
  decode: tk('Descifra la palabra'),
  hangman: tk('Ahorcado'),
  memory: tk('Memorama'),
  dictation: tk('Dictado'),
  sentence: tk('Ordena la frase'),
  verbs: tk('Verbos')
};
const STATUS_ICONS = { red: '🔴', yellow: '🟡', green: '🟢' };

function dayDate(key) {
  const [year, month, day] = key.split('-').map(Number);
  return new Date(year, month - 1, day, 12);
}

// Lunes → domingo (2024-01-01 fue lunes).
function weekdayNames(format) {
  return Array.from({ length: 7 }, (_, index) => new Date(2024, 0, 1 + index, 12).toLocaleDateString(getUiLocale(), { weekday: format }));
}

/**
 * Panel de estadísticas (Ajustes → Ver estadísticas): actividad, precisión, constancia, horarios,
 * bóveda, juegos, idiomas y evaluaciones. Todo se calcula en el dispositivo con los datos guardados.
 */
export default function StatsView({ progress, vaults = {}, evaluationLanguages = {}, onBack }) {
  const [range, setRange] = useState(30);
  const { days = {}, goal = 20, todayKey, streak = 0 } = progress || {};
  const locale = getUiLocale();

  const format = useMemo(() => {
    const number = new Intl.NumberFormat(locale, { maximumFractionDigits: 1 });
    const integer = new Intl.NumberFormat(locale, { maximumFractionDigits: 0 });
    const percent = new Intl.NumberFormat(locale, { style: 'percent', maximumFractionDigits: 0 });
    return {
      number: (value) => number.format(value),
      integer: (value) => integer.format(value),
      percent: (value) => (value === null || value === undefined ? '–' : percent.format(value)),
      signedPercent: (value) => `${value > 0 ? '+' : ''}${percent.format(value)}`,
      short: (key) => dayDate(key).toLocaleDateString(locale, range === 7 ? { weekday: 'short' } : { day: 'numeric', month: 'short' }),
      long: (key) => dayDate(key).toLocaleDateString(locale, { weekday: 'long', day: 'numeric', month: 'long' })
    };
  }, [locale, range]);

  const stats = useMemo(() => {
    const series = getDaySeries(days, range, todayKey);
    const { current, previous } = comparePeriods(days, range, todayKey);
    const heatmap = getHourHeatmap(days, range, todayKey);
    const growth = getVaultGrowth(vaults, range, todayKey);
    const wordsTotal = Object.values(vaults).reduce((sum, words) => sum + (words?.length || 0), 0);
    return {
      series,
      current,
      previous,
      rolling: rollingAccuracy(series, 7),
      calendar: getCalendar(days, CALENDAR_WEEKS, todayKey),
      heatmap,
      peak: getPeakHour(heatmap.grid),
      weekdays: getWeekdayProfile(series),
      trend: getTrend(series),
      goalDays: series.filter((day) => day.points >= goal).length,
      bestStreak: getBestStreak(days, goal),
      since: getDaysSinceFirstActivity(days, todayKey),
      games: getGameStats(days, range, todayKey),
      languages: getLanguageClips(days, range, todayKey),
      statuses: getStatusBreakdown(vaults, evaluationLanguages),
      growth,
      wordsTotal,
      // Palabras que había el día antes de empezar el periodo.
      wordsAtStart: getVaultGrowth(vaults, range + 1, todayKey)[0]?.value || 0,
      evaluations: getEvaluationHistory(evaluationLanguages),
      hardest: getHardestWords(vaults, evaluationLanguages, 6),
      vaultByLanguage: Object.entries(vaults)
        .map(([lang, words]) => ({ lang, count: words?.length || 0 }))
        .filter((item) => item.count > 0)
        .sort((left, right) => right.count - left.count)
    };
  }, [days, evaluationLanguages, goal, range, todayKey, vaults]);

  const weekdayShort = useMemo(() => weekdayNames('short'), []);
  const weekdayNarrow = useMemo(() => weekdayNames('narrow'), []);
  const weekdayLong = useMemo(() => weekdayNames('long'), []);
  const languageLabel = (code) => {
    const language = LANGUAGES.find((item) => item.code === code);
    return language ? `${language.flag} ${language.name}` : code;
  };

  const { current, previous } = stats;
  const delta = (now, before) => relativeChange(now, before);
  const deltaText = (value) => (value === null ? '' : t('{change} vs. periodo anterior', { change: format.signedPercent(value) }));
  const accuracyChange = current.accuracy !== null && previous.accuracy !== null ? current.accuracy - previous.accuracy : null;
  const wordsAdded = stats.wordsTotal - stats.wordsAtStart;
  const series = [
    { id: 'clips', label: t('Videos'), color: SERIES_COLORS.primary },
    { id: 'challenges', label: t('Retos'), color: SERIES_COLORS.secondary }
  ];
  const columnData = stats.series.map((day) => ({
    key: day.key,
    label: format.short(day.key),
    longLabel: format.long(day.key),
    values: { clips: day.clips, challenges: day.challenges }
  }));
  const calendarLevel = (points) => {
    if (!points) return 0;
    const ratio = points / goal;
    return ratio >= 1 ? 4 : ratio >= 0.66 ? 3 : ratio >= 0.33 ? 2 : 1;
  };

  const insights = [];
  if (stats.trend) {
    const slope = format.number(Math.abs(stats.trend.slope));
    const r2 = new Intl.NumberFormat(locale, { minimumFractionDigits: 2, maximumFractionDigits: 2 }).format(stats.trend.r2);
    if (stats.trend.r2 < 0.1 || Math.abs(stats.trend.slope) < 0.05) {
      insights.push(t('➖ Sin tendencia clara (R² = {r2}): tu actividad es bastante estable.', { r2 }));
    } else {
      insights.push(t(stats.trend.slope > 0
        ? '📈 Tu actividad sube {slope} puntos por día (regresión lineal, R² = {r2}).'
        : '📉 Tu actividad baja {slope} puntos por día (regresión lineal, R² = {r2}).', { slope, r2 }));
    }
  }
  const bestWeekday = stats.weekdays.reduce((best, day) => (day.average > (best?.average || 0) ? day : best), null);
  if (bestWeekday) {
    insights.push(t('📅 Tu mejor día es el {weekday}: {average} puntos de media.', { weekday: weekdayLong[bestWeekday.weekday], average: format.number(bestWeekday.average) }));
  }
  if (stats.peak) insights.push(t('⏰ Tu hora pico es hacia las {hour}:00.', { hour: stats.peak.hour }));
  insights.push(t('🎯 Cumpliste la meta {met} de {total} días ({percent}).', {
    met: stats.goalDays,
    total: range,
    percent: format.percent(stats.goalDays / range)
  }));
  if (current.activeDays) {
    insights.push(t('⚡ Media de {average} puntos en los días que usas la app.', { average: format.number(current.points / current.activeDays) }));
  }

  const vaultSegments = [
    { id: 'mastered', label: t('Dominadas'), icon: '🟢', value: stats.statuses.mastered, color: STATUS_COLORS.good },
    { id: 'green', label: t('En consolidación'), icon: '🌱', value: stats.statuses.green, color: STATUS_COLORS.consolidating },
    { id: 'yellow', label: t('Casi'), icon: '🟡', value: stats.statuses.yellow, color: STATUS_COLORS.warning },
    { id: 'red', label: t('Por reforzar'), icon: '🔴', value: stats.statuses.red, color: STATUS_COLORS.critical },
    { id: 'none', label: t('Sin evaluar'), icon: '⚪', value: stats.statuses.none, color: STATUS_COLORS.neutral }
  ];

  return (
    <div className="app-view flex h-full w-full flex-col gap-4 overflow-y-auto bg-slate-950 p-4">
      <header className="flex items-center gap-3">
        <button type="button" onClick={onBack} aria-label={t('Volver a Ajustes')} className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full bg-slate-800 text-slate-200">←</button>
        <div className="min-w-0">
          <h1 className="text-lg font-black text-white">📊 {t('Estadísticas')}</h1>
          <p className="text-[11px] text-slate-400">
            {stats.since ? t('Aprendiendo desde hace {count} días · calculado en este dispositivo', { count: stats.since }) : t('Calculado en este dispositivo')}
          </p>
        </div>
      </header>

      {/* Un único filtro para todos los gráficos del periodo. */}
      <div role="radiogroup" aria-label={t('Periodo')} className="sticky top-0 z-20 -mx-1 grid grid-cols-3 gap-1 rounded-xl border border-slate-800 bg-slate-900/95 p-1 backdrop-blur">
        {RANGES.map((value) => (
          <button
            key={value}
            type="button"
            role="radio"
            aria-checked={range === value}
            onClick={() => setRange(value)}
            className={`rounded-lg py-1.5 text-xs font-bold ${range === value ? 'bg-slate-100 text-slate-950' : 'text-slate-300 hover:bg-slate-800'}`}
          >
            {t('{count} días', { count: value })}
          </button>
        ))}
      </div>

      {/* Cifra principal. */}
      <section className="rounded-2xl border border-slate-800 bg-gradient-to-br from-slate-900 to-slate-950 p-5">
        <p className="text-[11px] font-semibold uppercase tracking-wide text-slate-400">{t('Puntos de aprendizaje')}</p>
        <p className="mt-1 text-5xl font-black tabular-nums text-white">{format.integer(current.points)}</p>
        <p className="mt-1 text-xs text-slate-400">
          {delta(current.points, previous.points) === null
            ? t('Sin periodo anterior con el que comparar')
            : `${delta(current.points, previous.points) >= 0 ? '▲' : '▼'} ${deltaText(delta(current.points, previous.points))}`}
          {' · '}
          {t('{active} de {total} días activos', { active: current.activeDays, total: range })}
        </p>
      </section>

      <div className="grid grid-cols-2 gap-2">
        <StatTile icon="🎬" label={t('Videos vistos')} value={format.integer(current.clips)} delta={delta(current.clips, previous.clips)} deltaLabel={deltaText(delta(current.clips, previous.clips))} />
        <StatTile icon="🧩" label={t('Retos respondidos')} value={format.integer(current.challenges)} delta={delta(current.challenges, previous.challenges)} deltaLabel={deltaText(delta(current.challenges, previous.challenges))} />
        <StatTile
          icon="✅"
          label={t('Precisión')}
          value={format.percent(current.accuracy)}
          delta={accuracyChange}
          deltaLabel={accuracyChange === null ? '' : t('{change} pp vs. periodo anterior', { change: `${accuracyChange > 0 ? '+' : ''}${format.number(accuracyChange * 100)}` })}
        />
        <StatTile icon="⏱️" label={t('Minutos activos')} value={format.integer(current.minutes)} delta={delta(current.minutes, previous.minutes)} deltaLabel={deltaText(delta(current.minutes, previous.minutes))} />
        <StatTile icon="🔥" label={t('Racha actual')} value={t(streak === 1 ? '{count} día' : '{count} días', { count: streak })} delta={0} deltaLabel={t('Mejor racha: {count}', { count: stats.bestStreak })} />
        <StatTile icon="📦" label={t('Palabras en la bóveda')} value={format.integer(stats.wordsTotal)} delta={wordsAdded > 0 ? 1 : 0} deltaLabel={t('+{count} en el periodo', { count: wordsAdded })} />
      </div>

      <section className="flex flex-col gap-2 rounded-2xl border border-sky-500/20 bg-sky-500/5 p-4">
        <h2 className="text-sm font-bold text-white">🔎 {t('Lo que dicen tus datos')}</h2>
        <ul className="flex flex-col gap-1.5 text-xs leading-relaxed text-slate-300">
          {insights.map((text) => <li key={text}>{text}</li>)}
        </ul>
      </section>

      <ChartCard
        title={t('Actividad diaria')}
        subtitle={t('Videos vistos y retos respondidos cada día; la línea discontinua es tu meta.')}
        legend={<Legend items={[...series, { label: t('Meta diaria'), color: '#cbd5e1', shape: 'line' }]} />}
        table={{
          columns: [
            { key: 'date', label: t('Día') },
            { key: 'clips', label: t('Videos'), align: 'right' },
            { key: 'challenges', label: t('Retos'), align: 'right' },
            { key: 'points', label: t('Puntos'), align: 'right' }
          ],
          rows: [...stats.series].reverse().map((day) => ({ id: day.key, date: format.long(day.key), clips: day.clips, challenges: day.challenges, points: day.points }))
        }}
      >
        <StackedColumnChart data={columnData} series={series} goal={goal} formatValue={format.integer} ariaLabel={t('Actividad diaria')} />
      </ChartCard>

      <ChartCard
        title={t('Precisión en los retos')}
        subtitle={t('Media móvil de 7 días: aciertos / retos respondidos.')}
        table={{
          columns: [
            { key: 'date', label: t('Día') },
            { key: 'accuracy', label: t('Precisión (7 días)'), align: 'right' },
            { key: 'challenges', label: t('Retos (7 días)'), align: 'right' }
          ],
          rows: [...stats.rolling].reverse().map((item) => ({ id: item.key, date: format.long(item.key), accuracy: format.percent(item.value), challenges: item.challenges }))
        }}
        footer={current.challenges ? null : t('Responde retos en el feed o en Práctica para ver tu precisión.')}
      >
        <LineChart
          data={stats.rolling.map((item) => ({ ...item, label: format.short(item.key), longLabel: format.long(item.key) }))}
          yMax={1}
          formatValue={format.percent}
          describe={(item) => t('{percent} de aciertos en {count} retos', { percent: format.percent(item.value), count: item.challenges })}
          ariaLabel={t('Precisión en los retos')}
        />
      </ChartCard>

      <ChartCard
        title={t('Constancia')}
        subtitle={t('Últimas {count} semanas (no depende del filtro). Cada casilla es un día.', { count: CALENDAR_WEEKS })}
        legend={<SequentialLegend low={t('Menos')} high={t('Meta cumplida')} />}
        table={{
          columns: [{ key: 'date', label: t('Día') }, { key: 'points', label: t('Puntos'), align: 'right' }],
          rows: stats.calendar.flat().filter((day) => !day.future && day.points > 0).reverse()
            .map((day) => ({ id: day.key, date: format.long(day.key), points: day.points }))
        }}
      >
        <div className="overflow-x-auto">
          <CalendarHeatmap
            weeks={stats.calendar}
            levelOf={calendarLevel}
            weekdayLabels={weekdayNarrow}
            monthLabel={(week, previousWeek) => {
              const month = dayDate(week[0].key).getMonth();
              if (previousWeek && dayDate(previousWeek[0].key).getMonth() === month) return '';
              return dayDate(week[0].key).toLocaleDateString(locale, { month: 'short' });
            }}
            describe={(day) => t('{date}: {count} puntos', { date: format.long(day.key), count: day.points })}
            ariaLabel={t('Constancia')}
          />
        </div>
      </ChartCard>

      <ChartCard
        title={t('¿Cuándo aprendes?')}
        subtitle={t('Videos y retos por día de la semana y hora.')}
        legend={<SequentialLegend low={t('Menos')} high={t('Más')} />}
        table={{
          columns: [{ key: 'weekday', label: t('Día') }, { key: 'hour', label: t('Hora'), align: 'right' }, { key: 'count', label: t('Actividad'), align: 'right' }],
          rows: stats.heatmap.grid.flatMap((row, weekday) => row.map((count, hour) => ({ id: `${weekday}-${hour}`, weekday: weekdayLong[weekday], hour: `${hour}:00`, count })))
            .filter((row) => row.count > 0)
            .sort((left, right) => right.count - left.count)
        }}
        footer={stats.heatmap.total ? null : t('Las horas se registran desde esta versión: vuelve en unos días para ver tu patrón.')}
      >
        <HourHeatmap
          grid={stats.heatmap.grid}
          weekdayLabels={weekdayShort.map((name) => name.slice(0, 2))}
          describe={(weekday, hour, count) => t('{weekday}, {hour}:00–{next}:00: {count}', { weekday: weekdayLong[weekday], hour, next: hour + 1, count })}
          ariaLabel={t('¿Cuándo aprendes?')}
        />
      </ChartCard>

      <ChartCard
        title={t('Tu bóveda')}
        subtitle={t('Resultado de la última evaluación semanal de cada palabra.')}
        table={{
          columns: [{ key: 'label', label: t('Estado') }, { key: 'value', label: t('Palabras'), align: 'right' }],
          rows: vaultSegments.map((segment) => ({ id: segment.id, label: `${segment.icon} ${segment.label}`, value: segment.value }))
        }}
      >
        <SegmentedBar segments={vaultSegments} formatPercent={format.percent} />
        <div className="flex flex-col gap-1">
          <p className="text-[11px] font-semibold text-slate-400">{t('Palabras guardadas (acumulado)')}</p>
          <LineChart
            data={stats.growth.map((item) => ({ ...item, label: format.short(item.key), longLabel: format.long(item.key) }))}
            area
            height={120}
            formatValue={format.integer}
            describe={(item) => t('{count} palabras', { count: item.value })}
            ariaLabel={t('Palabras guardadas (acumulado)')}
          />
        </div>
        {stats.vaultByLanguage.length > 1 && (
          <RankedBars rows={stats.vaultByLanguage.map((item) => ({ id: item.lang, label: languageLabel(item.lang), value: item.count }))} formatValue={format.integer} />
        )}
      </ChartCard>

      <ChartCard
        title={t('Juegos y retos')}
        subtitle={t('Partidas en el periodo y porcentaje de aciertos.')}
        table={{
          columns: [{ key: 'game', label: t('Juego') }, { key: 'played', label: t('Jugadas'), align: 'right' }, { key: 'accuracy', label: t('Aciertos'), align: 'right' }],
          rows: stats.games.map((game) => ({ id: game.id, game: t(GAME_TITLES[game.id] || game.id), played: game.played, accuracy: format.percent(game.accuracy) }))
        }}
      >
        {stats.games.length
          ? <RankedBars rows={stats.games.map((game) => ({ id: game.id, label: t(GAME_TITLES[game.id] || game.id), value: game.played, detail: format.percent(game.accuracy) }))} formatValue={format.integer} />
          : <p className="text-xs text-slate-500">{t('Aún no hay partidas en este periodo. Las partidas se registran desde esta versión.')}</p>}
      </ChartCard>

      <ChartCard
        title={t('Videos por idioma')}
        subtitle={t('Videos vistos en el periodo, por idioma.')}
        table={{
          columns: [{ key: 'language', label: t('Idioma') }, { key: 'clips', label: t('Videos'), align: 'right' }],
          rows: stats.languages.map((item) => ({ id: item.lang, language: languageLabel(item.lang), clips: item.clips }))
        }}
      >
        {stats.languages.length
          ? <RankedBars rows={stats.languages.map((item) => ({ id: item.lang, label: languageLabel(item.lang), value: item.clips }))} formatValue={format.integer} />
          : <p className="text-xs text-slate-500">{t('Aún no hay videos con idioma registrado en este periodo.')}</p>}
      </ChartCard>

      <ChartCard
        title={t('Evaluaciones semanales')}
        subtitle={t('Nota de cada evaluación (todas las fechas).')}
        table={{
          columns: [{ key: 'date', label: t('Fecha') }, { key: 'language', label: t('Idioma') }, { key: 'result', label: t('Resultado'), align: 'right' }],
          rows: [...stats.evaluations].reverse().map((item) => ({
            id: `${item.lang}-${item.takenAt}`,
            date: new Date(item.takenAt).toLocaleDateString(locale, { day: 'numeric', month: 'short', year: 'numeric' }),
            language: languageLabel(item.lang),
            result: `${item.correct}/${item.total} (${format.percent(item.score)})`
          }))
        }}
      >
        {stats.evaluations.length ? (
          <LineChart
            data={stats.evaluations.map((item) => ({
              key: `${item.lang}-${item.takenAt}`,
              label: new Date(item.takenAt).toLocaleDateString(locale, { day: 'numeric', month: 'short' }),
              longLabel: `${languageLabel(item.lang)} · ${new Date(item.takenAt).toLocaleDateString(locale, { day: 'numeric', month: 'long' })}`,
              value: item.score,
              item
            }))}
            yMax={1}
            formatValue={format.percent}
            describe={({ item }) => t('{correct} de {total} correctas ({percent})', { correct: item.correct, total: item.total, percent: format.percent(item.score) })}
            ariaLabel={t('Evaluaciones semanales')}
          />
        ) : <p className="text-xs text-slate-500">{t('Todavía no has hecho ninguna evaluación semanal.')}</p>}
        {stats.hardest.length > 0 && (
          <div className="flex flex-col gap-2">
            <p className="text-[11px] font-semibold text-slate-400">{t('Las palabras que más te cuestan (% de aciertos)')}</p>
            <RankedBars
              rows={stats.hardest.map((item) => ({ id: `${item.lang}-${item.word}`, label: `${STATUS_ICONS[item.status] || '⚪'} ${item.word}`, value: item.ratio }))}
              formatValue={format.percent}
              color={SERIES_COLORS.secondary}
            />
          </div>
        )}
      </ChartCard>
    </div>
  );
}
