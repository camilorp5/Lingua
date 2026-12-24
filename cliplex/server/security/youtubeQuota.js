// Tope global diario de cuota de la YouTube Data API para este proceso.
//
// La cuota de YouTube (10 000 unidades/día por defecto) se reinicia a medianoche, hora del
// Pacífico. Este contador impide que, aunque muchas IPs distintas lancen palabras nuevas, el
// servidor agote la cuota entera: al llegar al presupuesto las búsquedas nuevas responden 429
// y lo ya guardado (caché, Qdrant) sigue funcionando.
//
// Es en memoria: al reiniciar el servidor vuelve a cero. Si YouTube responde que la cuota se agotó,
// se da por gastada hasta el día siguiente (markYouTubeQuotaExhausted).

const DEFAULT_DAILY_BUDGET = 9000;
// Coste en unidades de cada endpoint de la API.
const ENDPOINT_COSTS = { search: 100 };
const DEFAULT_COST = 1;

let usage = { day: '', units: 0 };

function getBudget() {
  const value = Number(process.env.YOUTUBE_DAILY_QUOTA_BUDGET);
  return Number.isFinite(value) && value > 0 ? value : DEFAULT_DAILY_BUDGET;
}

/** Día actual en la zona horaria en que YouTube reinicia la cuota. */
export function getQuotaDay(date = new Date()) {
  return new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Los_Angeles' }).format(date);
}

/** Unidades que cuesta una llamada a esta URL de la API. */
export function getEndpointCost(endpoint) {
  const name = String(endpoint).replace(/\/+$/, '').split('/').pop();
  return ENDPOINT_COSTS[name] ?? DEFAULT_COST;
}

/**
 * Reserva las unidades de la llamada o lanza un error 429 si se superaría el presupuesto diario.
 */
export function reserveYouTubeQuota(endpoint, now = new Date()) {
  const day = getQuotaDay(now);
  if (usage.day !== day) usage = { day, units: 0 };
  const cost = getEndpointCost(endpoint);
  const budget = getBudget();
  if (usage.units + cost > budget) {
    const error = new Error('Se alcanzó el límite diario de búsquedas nuevas. Las palabras ya guardadas siguen disponibles; inténtalo mañana.');
    error.status = 429;
    error.quotaBudgetExceeded = true;
    throw error;
  }
  usage.units += cost;
  return { used: usage.units, budget };
}

/** YouTube avisó de que ya no queda cuota hoy: no se vuelve a llamar hasta que se renueve. */
export function markYouTubeQuotaExhausted(now = new Date()) {
  usage = { day: getQuotaDay(now), units: getBudget() };
}

// Las mejoras en segundo plano solo usan esta parte del presupuesto: el resto queda para las
// palabras nuevas que pide el usuario.
const BACKGROUND_SHARE = 0.5;

export function hasBackgroundYouTubeQuota(now = new Date()) {
  return usage.day !== getQuotaDay(now) || usage.units < getBudget() * BACKGROUND_SHARE;
}

export function getYouTubeQuotaUsage() {
  return { ...usage, budget: getBudget() };
}

export function resetYouTubeQuotaUsage() {
  usage = { day: '', units: 0 };
}
