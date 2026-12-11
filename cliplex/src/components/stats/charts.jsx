// Gráficos del panel de estadísticas, en SVG/HTML sin librerías.
// Reglas: marcas finas (barras ≤ 24 px con extremo redondeado de 4 px, líneas de 2 px), rejilla
// tenue, tooltip al pasar el dedo/ratón o con las flechas del teclado, y vista de tabla en cada
// gráfico. El texto siempre en tonos de texto (slate), nunca en el color de la serie.
import { useEffect, useRef, useState } from 'react';
import { t } from '../../i18n/index.js';
import { SEQUENTIAL, SERIES_COLORS } from './chartTheme.js';
const GRID = '#1e293b';
const AXIS_TEXT = '#64748b';
const SURFACE = '#0f172a';

/** Ancho del elemento (se actualiza al girar el móvil o cambiar el tamaño de la ventana). */
function useElementWidth() {
  const ref = useRef(null);
  const [width, setWidth] = useState(0);
  useEffect(() => {
    const element = ref.current;
    if (!element) return undefined;
    const observer = new ResizeObserver(([entry]) => setWidth(Math.floor(entry.contentRect.width)));
    observer.observe(element);
    return () => observer.disconnect();
  }, []);
  return [ref, width];
}

/** Máximo "redondo" para el eje (1, 2, 5 × 10^n). */
function niceMax(value) {
  if (!(value > 0)) return 1;
  const power = 10 ** Math.floor(Math.log10(value));
  const step = [1, 2, 2.5, 5, 10].find((candidate) => candidate * power >= value);
  return step * power;
}

/** Rectángulo con las esquinas de arriba redondeadas (extremo de la barra). */
function topRoundedRect(x, y, width, height, radius) {
  const r = Math.max(0, Math.min(radius, width / 2, height));
  return `M${x},${y + height}V${y + r}Q${x},${y} ${x + r},${y}H${x + width - r}Q${x + width},${y} ${x + width},${y + r}V${y + height}Z`;
}

/**
 * Índice activo de un gráfico con elementos en fila: puntero (ratón/dedo) y flechas del teclado.
 * Devuelve [active, handlers] para el contenedor.
 */
function useActiveIndex(count, getIndexFromX) {
  const [active, setActive] = useState(null);
  const handlers = {
    tabIndex: 0,
    onPointerMove: (event) => {
      const rect = event.currentTarget.getBoundingClientRect();
      setActive(getIndexFromX(event.clientX - rect.left));
    },
    onPointerDown: (event) => {
      const rect = event.currentTarget.getBoundingClientRect();
      setActive(getIndexFromX(event.clientX - rect.left));
    },
    onPointerLeave: (event) => {
      if (event.pointerType === 'mouse') setActive(null);
    },
    onBlur: () => setActive(null),
    onKeyDown: (event) => {
      if (!count) return;
      if (event.key === 'ArrowRight' || event.key === 'ArrowLeft') {
        event.preventDefault();
        const step = event.key === 'ArrowRight' ? 1 : -1;
        setActive((current) => Math.min(count - 1, Math.max(0, (current ?? (step > 0 ? -1 : count)) + step)));
      } else if (event.key === 'Escape') {
        setActive(null);
      }
    }
  };
  return [active, handlers];
}

/** Tooltip anclado en `x` (px dentro del gráfico), sin salirse por los lados. */
function Tooltip({ x, width, children }) {
  const tooltipWidth = Math.min(200, width);
  const left = Math.min(Math.max(0, x - tooltipWidth / 2), Math.max(0, width - tooltipWidth));
  return (
    <div
      role="status"
      className="pointer-events-none absolute -top-2 z-10 -translate-y-full rounded-lg border border-slate-700 bg-slate-950/95 px-2.5 py-1.5 text-[11px] leading-snug text-slate-200 shadow-lg"
      style={{ left, width: tooltipWidth }}
    >
      {children}
    </div>
  );
}

export function Swatch({ color, shape = 'square' }) {
  return (
    <span
      aria-hidden="true"
      className={`inline-block shrink-0 ${shape === 'line' ? 'h-0.5 w-3' : 'h-2.5 w-2.5 rounded-sm'}`}
      style={{ backgroundColor: color }}
    />
  );
}

export function Legend({ items }) {
  return (
    <div className="flex flex-wrap gap-x-3 gap-y-1 text-[11px] text-slate-400">
      {items.map((item) => (
        <span key={item.label} className="flex items-center gap-1.5">
          {item.color && <Swatch color={item.color} shape={item.shape} />}
          {item.icon && <span aria-hidden="true">{item.icon}</span>}
          {item.label}
        </span>
      ))}
    </div>
  );
}

/**
 * Tarjeta de un gráfico: título, explicación corta y botón para cambiar a la tabla con los datos.
 * `table`: { columns: [{ key, label, align }], rows: [{ id, ...valores }] }.
 */
export function ChartCard({ title, subtitle, legend, table, footer, children }) {
  const [showTable, setShowTable] = useState(false);
  return (
    <section className="flex flex-col gap-3 rounded-2xl border border-slate-800 bg-slate-900 p-4">
      <header className="flex items-start justify-between gap-3">
        <div className="min-w-0">
          <h3 className="text-sm font-bold text-white">{title}</h3>
          {subtitle && <p className="mt-0.5 text-[11px] text-slate-400">{subtitle}</p>}
        </div>
        {table && (
          <button
            type="button"
            onClick={() => setShowTable((value) => !value)}
            aria-pressed={showTable}
            className="shrink-0 rounded-lg border border-slate-700 px-2 py-1 text-[10px] font-bold text-slate-300 hover:border-slate-500"
          >
            {showTable ? `📈 ${t('Gráfico')}` : `▦ ${t('Tabla')}`}
          </button>
        )}
      </header>
      {!showTable && legend}
      {showTable && table ? <DataTable {...table} /> : children}
      {footer && <p className="text-[10px] text-slate-500">{footer}</p>}
    </section>
  );
}

function DataTable({ columns, rows }) {
  return (
    <div className="max-h-72 overflow-auto rounded-xl border border-slate-800">
      <table className="w-full text-left text-[11px]">
        <thead className="sticky top-0 bg-slate-950 text-slate-400">
          <tr>{columns.map((column) => <th key={column.key} scope="col" className={`px-2 py-1.5 font-semibold ${column.align === 'right' ? 'text-right' : ''}`}>{column.label}</th>)}</tr>
        </thead>
        <tbody className="text-slate-200">
          {rows.map((row) => (
            <tr key={row.id} className="border-t border-slate-800">
              {columns.map((column) => <td key={column.key} className={`px-2 py-1 tabular-nums ${column.align === 'right' ? 'text-right' : ''}`}>{row[column.key]}</td>)}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

/** Etiquetas del eje X repartidas (como mucho `max`), siempre con la primera y la última. */
function pickTickIndexes(count, max = 6) {
  if (count <= max) return Array.from({ length: count }, (_, index) => index);
  const step = (count - 1) / (max - 1);
  return Array.from({ length: max }, (_, index) => Math.round(index * step));
}

const PAD = { top: 8, right: 8, bottom: 20, left: 40 };

/**
 * Columnas apiladas por día (p. ej. videos + retos) con la meta diaria como línea discontinua.
 * `data`: [{ key, label, values: { [serie]: número } }]; `series`: [{ id, label, color }].
 */
export function StackedColumnChart({ data, series, goal, height = 170, formatValue = String, ariaLabel }) {
  const [ref, width] = useElementWidth();
  const plotWidth = Math.max(0, width - PAD.left - PAD.right);
  const plotHeight = height - PAD.top - PAD.bottom;
  const totals = data.map((item) => series.reduce((sum, serie) => sum + (item.values[serie.id] || 0), 0));
  const yMax = niceMax(Math.max(goal || 0, ...totals));
  const step = data.length ? plotWidth / data.length : 0;
  const barWidth = Math.max(2, Math.min(24, step * 0.7));
  const y = (value) => PAD.top + plotHeight - (value / yMax) * plotHeight;
  const [active, handlers] = useActiveIndex(data.length, (x) => (
    step ? Math.min(data.length - 1, Math.max(0, Math.floor((x - PAD.left) / step))) : null
  ));
  const activeItem = active === null ? null : data[active];

  return (
    <div ref={ref} className="relative outline-none focus-visible:ring-2 focus-visible:ring-sky-400 rounded-lg" aria-label={ariaLabel} {...handlers}>
      {width > 0 && (
        <svg width={width} height={height} role="img" aria-label={ariaLabel}>
          {[0, 0.5, 1].map((fraction) => (
            <g key={fraction}>
              <line x1={PAD.left} x2={width - PAD.right} y1={y(yMax * fraction)} y2={y(yMax * fraction)} stroke={GRID} strokeWidth="1" />
              <text x={PAD.left - 6} y={y(yMax * fraction) + 3} textAnchor="end" fontSize="10" fill={AXIS_TEXT}>{formatValue(yMax * fraction)}</text>
            </g>
          ))}
          {active !== null && (
            <rect x={PAD.left + active * step} y={PAD.top} width={step} height={plotHeight} fill="#ffffff" opacity="0.06" rx="3" />
          )}
          {data.map((item, index) => {
            const x = PAD.left + index * step + (step - barWidth) / 2;
            let base = 0;
            const visible = series.filter((serie) => item.values[serie.id] > 0);
            return (
              <g key={item.key} opacity={active === null || active === index ? 1 : 0.55}>
                {visible.map((serie, serieIndex) => {
                  const value = item.values[serie.id];
                  const top = y(base + value);
                  const bottom = y(base);
                  base += value;
                  // 2 px de separación entre segmentos apilados.
                  const gap = serieIndex > 0 ? 2 : 0;
                  const segmentHeight = Math.max(0, bottom - top - gap);
                  const isTop = serieIndex === visible.length - 1;
                  return isTop
                    ? <path key={serie.id} d={topRoundedRect(x, top, barWidth, segmentHeight, 4)} fill={serie.color} />
                    : <rect key={serie.id} x={x} y={top} width={barWidth} height={segmentHeight} fill={serie.color} />;
                })}
              </g>
            );
          })}
          {goal > 0 && (
            <g>
              <line x1={PAD.left} x2={width - PAD.right} y1={y(goal)} y2={y(goal)} stroke="#cbd5e1" strokeWidth="1" strokeDasharray="4 3" />
              <text x={width - PAD.right} y={y(goal) - 4} textAnchor="end" fontSize="10" fill="#cbd5e1">{t('Meta')} {formatValue(goal)}</text>
            </g>
          )}
          {pickTickIndexes(data.length).map((index) => (
            <text key={index} x={PAD.left + index * step + step / 2} y={height - 5} textAnchor="middle" fontSize="10" fill={AXIS_TEXT}>{data[index].label}</text>
          ))}
        </svg>
      )}
      {activeItem && (
        <Tooltip x={PAD.left + active * step + step / 2} width={width}>
          <p className="font-bold text-white">{activeItem.longLabel || activeItem.label}</p>
          {series.map((serie) => (
            <p key={serie.id} className="flex items-center gap-1.5">
              <Swatch color={serie.color} />{serie.label}: <span className="ml-auto font-bold tabular-nums">{formatValue(activeItem.values[serie.id] || 0)}</span>
            </p>
          ))}
          <p className="mt-0.5 flex border-t border-slate-800 pt-0.5 text-slate-400">{t('Total')}<span className="ml-auto font-bold tabular-nums text-slate-200">{formatValue(totals[active])}</span></p>
        </Tooltip>
      )}
    </div>
  );
}

/**
 * Línea de una serie (2 px) con cruceta y punto activo. `data`: [{ key, label, value|null }]
 * (null = sin dato: la línea se corta). `yMax` fija el máximo (p. ej. 1 para porcentajes).
 */
export function LineChart({ data, color = SERIES_COLORS.primary, yMax: fixedMax, height = 150, formatValue = String, ariaLabel, describe, area = false }) {
  const [ref, width] = useElementWidth();
  const plotWidth = Math.max(0, width - PAD.left - PAD.right);
  const plotHeight = height - PAD.top - PAD.bottom;
  const values = data.map((item) => item.value).filter((value) => value !== null && value !== undefined);
  const yMax = fixedMax ?? niceMax(Math.max(0, ...values));
  const step = data.length > 1 ? plotWidth / (data.length - 1) : 0;
  const x = (index) => PAD.left + (data.length > 1 ? index * step : plotWidth / 2);
  const y = (value) => PAD.top + plotHeight - (value / yMax) * plotHeight;
  const [active, handlers] = useActiveIndex(data.length, (pointerX) => (
    data.length ? Math.min(data.length - 1, Math.max(0, Math.round((pointerX - PAD.left) / (step || 1)))) : null
  ));

  // Tramos sin huecos (los null cortan la línea).
  const segments = [];
  let current = [];
  data.forEach((item, index) => {
    if (item.value === null || item.value === undefined) {
      if (current.length) segments.push(current);
      current = [];
    } else {
      current.push([x(index), y(item.value)]);
    }
  });
  if (current.length) segments.push(current);
  const lastIndex = data.findLastIndex((item) => item.value !== null && item.value !== undefined);
  const activeItem = active === null ? null : data[active];
  const activeHasValue = activeItem && activeItem.value !== null && activeItem.value !== undefined;

  return (
    <div ref={ref} className="relative outline-none focus-visible:ring-2 focus-visible:ring-sky-400 rounded-lg" aria-label={ariaLabel} {...handlers}>
      {width > 0 && (
        <svg width={width} height={height} role="img" aria-label={ariaLabel}>
          {[0, 0.5, 1].map((fraction) => (
            <g key={fraction}>
              <line x1={PAD.left} x2={width - PAD.right} y1={y(yMax * fraction)} y2={y(yMax * fraction)} stroke={GRID} strokeWidth="1" />
              <text x={PAD.left - 6} y={y(yMax * fraction) + 3} textAnchor="end" fontSize="10" fill={AXIS_TEXT}>{formatValue(yMax * fraction)}</text>
            </g>
          ))}
          {area && segments.map((points, index) => (
            <path
              key={`area-${index}`}
              d={`M${points[0][0]},${y(0)}L${points.map(([px, py]) => `${px},${py}`).join('L')}L${points.at(-1)[0]},${y(0)}Z`}
              fill={color}
              opacity="0.12"
            />
          ))}
          {segments.map((points, index) => (
            points.length === 1
              ? <circle key={index} cx={points[0][0]} cy={points[0][1]} r="3" fill={color} />
              : <polyline key={index} points={points.map(([px, py]) => `${px},${py}`).join(' ')} fill="none" stroke={color} strokeWidth="2" strokeLinejoin="round" strokeLinecap="round" />
          ))}
          {active !== null && (
            <line x1={x(active)} x2={x(active)} y1={PAD.top} y2={PAD.top + plotHeight} stroke="#94a3b8" strokeWidth="1" />
          )}
          {activeHasValue && (
            <circle cx={x(active)} cy={y(activeItem.value)} r="4.5" fill={color} stroke={SURFACE} strokeWidth="2" />
          )}
          {/* Etiqueta directa solo en el último valor. */}
          {active === null && lastIndex >= 0 && (
            <>
              <circle cx={x(lastIndex)} cy={y(data[lastIndex].value)} r="4" fill={color} stroke={SURFACE} strokeWidth="2" />
              <text x={Math.min(x(lastIndex), width - PAD.right)} y={y(data[lastIndex].value) - 8} textAnchor="end" fontSize="10" fontWeight="700" fill="#e2e8f0">
                {formatValue(data[lastIndex].value)}
              </text>
            </>
          )}
          {pickTickIndexes(data.length, 5).map((index) => (
            <text key={index} x={x(index)} y={height - 5} textAnchor={index === 0 ? 'start' : index === data.length - 1 ? 'end' : 'middle'} fontSize="10" fill={AXIS_TEXT}>{data[index].label}</text>
          ))}
        </svg>
      )}
      {activeItem && (
        <Tooltip x={x(active)} width={width}>
          <p className="font-bold text-white">{activeItem.longLabel || activeItem.label}</p>
          <p>{activeHasValue ? (describe ? describe(activeItem) : formatValue(activeItem.value)) : t('Sin datos')}</p>
        </Tooltip>
      )}
    </div>
  );
}

/**
 * Calendario de actividad: columnas = semanas, filas = lunes…domingo. `weeks`: getCalendar().
 * `levelOf(points)` da el nivel 0–4 de la escala secuencial.
 */
export function CalendarHeatmap({ weeks, levelOf, weekdayLabels, monthLabel, describe, ariaLabel }) {
  const [ref, width] = useElementWidth();
  const [active, setActive] = useState(null); // [semana, día]
  const labelWidth = 16;
  const gap = 3;
  const cell = weeks.length ? Math.max(6, Math.min(18, (width - labelWidth) / weeks.length - gap)) : 0;
  const pitch = cell + gap;
  const days = weeks.flat();
  const activeDay = active ? weeks[active[0]]?.[active[1]] : null;

  function onKeyDown(event) {
    const moves = { ArrowRight: [1, 0], ArrowLeft: [-1, 0], ArrowDown: [0, 1], ArrowUp: [0, -1] };
    const move = moves[event.key];
    if (event.key === 'Escape') setActive(null);
    if (!move) return;
    event.preventDefault();
    setActive((current) => {
      const [week, day] = current || [weeks.length - 1, 0];
      return [Math.min(weeks.length - 1, Math.max(0, week + move[0])), Math.min(6, Math.max(0, day + move[1]))];
    });
  }

  return (
    <div
      ref={ref}
      tabIndex={0}
      onKeyDown={onKeyDown}
      onBlur={() => setActive(null)}
      onPointerLeave={(event) => event.pointerType === 'mouse' && setActive(null)}
      className="relative rounded-lg outline-none focus-visible:ring-2 focus-visible:ring-sky-400"
      aria-label={ariaLabel}
    >
      {width > 0 && (
        <svg width={labelWidth + weeks.length * pitch} height={16 + 7 * pitch} role="img" aria-label={ariaLabel}>
          {weeks.map((week, weekIndex) => {
            const label = monthLabel(week, weeks[weekIndex - 1]);
            return label ? <text key={`m-${weekIndex}`} x={labelWidth + weekIndex * pitch} y={10} fontSize="10" fill={AXIS_TEXT}>{label}</text> : null;
          })}
          {[0, 2, 4].map((day) => (
            <text key={day} x={0} y={16 + day * pitch + cell - 1} fontSize="9" fill={AXIS_TEXT}>{weekdayLabels[day]}</text>
          ))}
          {weeks.map((week, weekIndex) => week.map((day, dayIndex) => (
            day.future ? null : (
              <rect
                key={day.key}
                x={labelWidth + weekIndex * pitch}
                y={16 + dayIndex * pitch}
                width={cell}
                height={cell}
                rx="2"
                fill={SEQUENTIAL[levelOf(day.points)]}
                stroke={active && active[0] === weekIndex && active[1] === dayIndex ? '#f8fafc' : 'none'}
                strokeWidth="1.5"
                onPointerEnter={() => setActive([weekIndex, dayIndex])}
                onPointerDown={() => setActive([weekIndex, dayIndex])}
              />
            )
          )))}
        </svg>
      )}
      {activeDay && !activeDay.future && (
        <Tooltip x={labelWidth + active[0] * pitch + cell / 2} width={width}>{describe(activeDay)}</Tooltip>
      )}
      <span className="sr-only">{t('{count} días con actividad', { count: days.filter((day) => day.points > 0).length })}</span>
    </div>
  );
}

/** Mapa de calor día de la semana × hora (7 × 24). */
export function HourHeatmap({ grid, weekdayLabels, describe, ariaLabel }) {
  const [ref, width] = useElementWidth();
  const [active, setActive] = useState(null); // [día, hora]
  const labelWidth = 18;
  const gap = 2;
  const cell = Math.max(4, (width - labelWidth) / 24 - gap);
  const pitch = cell + gap;
  const cellHeight = Math.min(16, Math.max(10, cell));
  const max = Math.max(0, ...grid.flat());
  const level = (count) => (!count || !max ? 0 : Math.min(4, Math.max(1, Math.ceil((count / max) * 4))));

  function onKeyDown(event) {
    const moves = { ArrowRight: [0, 1], ArrowLeft: [0, -1], ArrowDown: [1, 0], ArrowUp: [-1, 0] };
    const move = moves[event.key];
    if (event.key === 'Escape') setActive(null);
    if (!move) return;
    event.preventDefault();
    setActive((current) => {
      const [day, hour] = current || [0, 12];
      return [Math.min(6, Math.max(0, day + move[0])), Math.min(23, Math.max(0, hour + move[1]))];
    });
  }

  return (
    <div
      ref={ref}
      tabIndex={0}
      onKeyDown={onKeyDown}
      onBlur={() => setActive(null)}
      onPointerLeave={(event) => event.pointerType === 'mouse' && setActive(null)}
      className="relative rounded-lg outline-none focus-visible:ring-2 focus-visible:ring-sky-400"
      aria-label={ariaLabel}
    >
      {width > 0 && (
        <svg width={width} height={7 * (cellHeight + gap) + 14} role="img" aria-label={ariaLabel}>
          {grid.map((row, day) => (
            <g key={day}>
              <text x={0} y={day * (cellHeight + gap) + cellHeight - 2} fontSize="9" fill={AXIS_TEXT}>{weekdayLabels[day]}</text>
              {row.map((count, hour) => (
                <rect
                  key={hour}
                  x={labelWidth + hour * pitch}
                  y={day * (cellHeight + gap)}
                  width={cell}
                  height={cellHeight}
                  rx="2"
                  fill={SEQUENTIAL[level(count)]}
                  stroke={active && active[0] === day && active[1] === hour ? '#f8fafc' : 'none'}
                  strokeWidth="1.5"
                  onPointerEnter={() => setActive([day, hour])}
                  onPointerDown={() => setActive([day, hour])}
                />
              ))}
            </g>
          ))}
          {[0, 6, 12, 18, 23].map((hour) => (
            <text key={hour} x={labelWidth + hour * pitch + cell / 2} y={7 * (cellHeight + gap) + 10} textAnchor="middle" fontSize="9" fill={AXIS_TEXT}>{`${hour}h`}</text>
          ))}
        </svg>
      )}
      {active && (
        <Tooltip x={labelWidth + active[1] * pitch + cell / 2} width={width}>{describe(active[0], active[1], grid[active[0]][active[1]])}</Tooltip>
      )}
    </div>
  );
}

/** Leyenda de una escala secuencial: Menos ■■■■■ Más. */
export function SequentialLegend({ low, high }) {
  return (
    <div className="flex items-center gap-1 text-[10px] text-slate-500">
      {low}
      {SEQUENTIAL.map((color) => <span key={color} className="h-2.5 w-2.5 rounded-sm" style={{ backgroundColor: color }} />)}
      {high}
    </div>
  );
}

/**
 * Barra segmentada alta (partes de un todo) con leyenda: cada segmento con icono, nombre,
 * cantidad y porcentaje. `segments`: [{ id, label, icon, value, color }].
 */
export function SegmentedBar({ segments, formatPercent }) {
  const total = segments.reduce((sum, segment) => sum + segment.value, 0);
  const visible = segments.filter((segment) => segment.value > 0);
  return (
    <div className="flex flex-col gap-2.5">
      <div className="flex h-7 w-full gap-[2px] overflow-hidden rounded" role="img" aria-label={segments.map((segment) => `${segment.label}: ${segment.value}`).join(', ')}>
        {total === 0
          ? <div className="h-full w-full rounded bg-slate-800" />
          : visible.map((segment) => (
            <div
              key={segment.id}
              className="h-full first:rounded-l last:rounded-r"
              style={{ width: `${(segment.value / total) * 100}%`, backgroundColor: segment.color }}
              title={`${segment.label}: ${segment.value}`}
            />
          ))}
      </div>
      <ul className="grid grid-cols-1 gap-y-1.5 text-[11px] text-slate-300 min-[420px]:grid-cols-2 min-[420px]:gap-x-4">
        {segments.map((segment) => (
          <li key={segment.id} className="flex items-center gap-1.5">
            {/* El icono de estado lleva el mismo color que su segmento. */}
            <span aria-hidden="true">{segment.icon}</span>
            <span>{segment.label}</span>
            <span className="ml-auto font-bold tabular-nums text-white">{segment.value}</span>
            <span className="w-9 text-right tabular-nums text-slate-500">{total ? formatPercent(segment.value / total) : '–'}</span>
          </li>
        ))}
      </ul>
    </div>
  );
}

/**
 * Barras horizontales ordenadas (una serie): etiqueta, barra fina y valor.
 * `rows`: [{ id, label, value, detail? }].
 */
export function RankedBars({ rows, formatValue = String, color = SERIES_COLORS.primary }) {
  const max = Math.max(0, ...rows.map((row) => row.value));
  return (
    <ul className="flex flex-col gap-2">
      {rows.map((row) => (
        <li key={row.id} className="grid grid-cols-[minmax(0,7.5rem)_1fr_auto] items-center gap-2 text-[11px]">
          <span className="truncate text-slate-300" title={row.label}>{row.label}</span>
          <span className="h-2.5 overflow-hidden rounded-r bg-slate-800/60">
            <span className="block h-full rounded-r" style={{ width: `${max ? Math.max(2, (row.value / max) * 100) : 0}%`, backgroundColor: color }} />
          </span>
          <span className="text-right tabular-nums text-slate-200">
            <span className="font-bold">{formatValue(row.value)}</span>
            {row.detail && <span className="ml-1.5 text-slate-500">{row.detail}</span>}
          </span>
        </li>
      ))}
    </ul>
  );
}

/** Cifra con variación frente al periodo anterior (▲ / ▼, con texto, no solo color). */
export function StatTile({ icon, label, value, delta, deltaLabel, invert = false }) {
  const hasDelta = delta !== null && delta !== undefined && Number.isFinite(delta);
  const up = hasDelta && delta > 0.005;
  const down = hasDelta && delta < -0.005;
  const good = invert ? down : up;
  const bad = invert ? up : down;
  return (
    <div className="flex flex-col gap-0.5 rounded-xl border border-slate-800 bg-slate-950 p-3">
      <p className="text-[10px] font-semibold uppercase tracking-wide text-slate-500">{icon} {label}</p>
      <p className="text-xl font-black tabular-nums text-white">{value}</p>
      <p className={`text-[10px] tabular-nums ${good ? 'text-emerald-300' : bad ? 'text-rose-300' : 'text-slate-500'}`}>
        {hasDelta ? `${up ? '▲' : down ? '▼' : '■'} ${deltaLabel}` : t('sin datos previos')}
      </p>
    </div>
  );
}
