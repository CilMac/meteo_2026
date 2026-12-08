// Humidité « habituelle » (08/12/2026, maquette maquettes/balade-humidite-proba-2.html, choix B demi-cadrans) : pour un lieu, une date
// et une heure locale, les valeurs habituelles de l'humidité relative à 2 m = 25e, 50e et 75e centiles sur les 10 dernières années
// complètes, à ± 15 jours de la même date, à la même heure locale. Source : réanalyse ERA5 (archives d'Open-Meteo, maille d'environ
// 25 km ; pas une station). Une demande par année (31 jours d'une variable : la plus légère pour le quota d'Open-Meteo), deux à la fois ;
// résultat gardé dans ce navigateur (une normale ne change pas) pour le lieu arrondi à 0,1° et réutilisé à 3 jours près.
// Calculs purs (testés) ; l'appel et le stockage sont en bas.
import { timed, seconds } from "./net.js?v=26ccf5e2";

export const NORM_YEARS = 10, NORM_DAYS = 15, NORM_MIN_VALUES = 60; // en dessous de 60 valeurs pour une heure : pas de normale
export const NORM_KEY = "meteo.humnorm", NORM_REUSE_DAYS = 3, NORM_MAX_PLACES = 12;
const DAY_MS = 86400000;
const iso = (ms) => new Date(ms).toISOString().slice(0, 10);

// Les fenêtres à demander : pour chacune des NORM_YEARS années complètes avant `date` (« AAAA-MM-JJ », date locale du lieu),
// du même jour − 15 au même jour + 15 (une fenêtre peut déborder sur l'année voisine). Le 29 février devient le 28 les autres années.
export function normWindows(date, years = NORM_YEARS, days = NORM_DAYS) {
  const [y, m, d] = date.split("-").map(Number);
  const out = [];
  for (let k = years; k >= 1; k--) {
    const yy = y - k, dd = m === 2 && d === 29 && !(yy % 4 === 0 && (yy % 100 !== 0 || yy % 400 === 0)) ? 28 : d;
    const mid = Date.UTC(yy, m - 1, dd);
    out.push({ start: iso(mid - days * DAY_MS), end: iso(mid + days * DAY_MS) });
  }
  return out;
}

// Centile au rang le plus proche (sur une liste triée) : la valeur dont le rang est floor(f × (n − 1)).
const pct = (sorted, f) => sorted[Math.floor(f * (sorted.length - 1))];

// times : heures locales « AAAA-MM-JJTHH:MM » ; values : humidité en %. Renvoie 24 entrées (une par heure locale) :
// { p25, p50, p75, n } ou null (trop peu de valeurs). Valeurs hors 0-100 ou absentes ignorées.
export function humNormals(times, values) {
  const by = Array.from({ length: 24 }, () => []);
  (times ?? []).forEach((t, i) => {
    const v = values?.[i], h = Number(String(t).slice(11, 13));
    if (typeof v === "number" && Number.isFinite(v) && v >= 0 && v <= 100 && h >= 0 && h < 24) by[h].push(v);
  });
  return by.map((xs) => {
    if (xs.length < NORM_MIN_VALUES) return null;
    xs.sort((a, b) => a - b);
    return { p25: pct(xs, 0.25), p50: pct(xs, 0.5), p75: pct(xs, 0.75), n: xs.length };
  });
}

// Plus sec / habituel / plus humide que d'habitude : sous le 25e centile, entre les deux, au-dessus du 75e. Inconnu : null.
export function humVerdict(v, q) {
  if (typeof v !== "number" || !Number.isFinite(v) || !q) return null;
  return v < q.p25 ? "dry" : v > q.p75 ? "wet" : "usual";
}
export const HUM_WORDS = { dry: "plus sec que d'habitude", usual: "habituelle ici", wet: "plus humide que d'habitude" };

// Cache (objet stocké) : { "48.8,5.2": { date: "2026-12-08", q: [...24] , at } } ; à réutiliser si la date est à 3 jours près.
export const normPlaceKey = (lat, lon) => `${lat.toFixed(1)},${lon.toFixed(1)}`;
export function normFromCache(store, lat, lon, date) {
  const e = store?.[normPlaceKey(lat, lon)];
  if (!e || !Array.isArray(e.q) || e.q.length !== 24 || typeof e.date !== "string") return null;
  return Math.abs(Date.parse(e.date) - Date.parse(date)) <= NORM_REUSE_DAYS * DAY_MS ? e.q : null;
}
export function normIntoCache(store, lat, lon, date, q, now = Date.now()) {
  const next = { ...(store && typeof store === "object" ? store : {}), [normPlaceKey(lat, lon)]: { date, q, at: now } };
  const keys = Object.keys(next).sort((a, b) => (next[b].at ?? 0) - (next[a].at ?? 0));
  for (const k of keys.slice(NORM_MAX_PLACES)) delete next[k]; // les plus anciens sortent
  return next;
}

export class NormError extends Error {}
const ARCHIVE = "https://archive-api.open-meteo.com/v1/archive";
export const NORM_TIMEOUT_MS = 20000, NORM_PARALLEL = 2;

// Lit les 10 fenêtres et calcule les normales. lat, lon : déjà arrondis par l'appelant (position arrondie à 0,01°) ; tz : fuseau du lieu.
export async function fetchHumNormals({ lat, lon, tz, date }, { fetchImpl = fetch, timeoutMs = NORM_TIMEOUT_MS } = {}) {
  const wins = normWindows(date);
  const one = (w) => timed(timeoutMs, async (signal) => {
    const u = `${ARCHIVE}?latitude=${lat.toFixed(2)}&longitude=${lon.toFixed(2)}&start_date=${w.start}&end_date=${w.end}&hourly=relative_humidity_2m&timezone=${encodeURIComponent(tz || "GMT")}`;
    const r = await fetchImpl(u, { signal });
    if (!r.ok) throw new NormError(`archives d'Open-Meteo : erreur ${r.status}`);
    const b = await r.json();
    if (!Array.isArray(b?.hourly?.time) || !Array.isArray(b?.hourly?.relative_humidity_2m)) throw new NormError("réponse inattendue des archives");
    return b.hourly;
  }, () => new NormError(`archives d'Open-Meteo : aucune réponse en ${seconds(timeoutMs)}`));
  // Deux demandes à la fois au plus : au-delà, les archives répondent 429 « Too many concurrent requests » (constaté le 08/12/2026).
  const parts = [];
  for (let i = 0; i < wins.length; i += NORM_PARALLEL) parts.push(...(await Promise.all(wins.slice(i, i + NORM_PARALLEL).map(one))));
  return humNormals(parts.flatMap((p) => p.time), parts.flatMap((p) => p.relative_humidity_2m));
}

// Stockage du navigateur (jamais en Node) : lecture tolérante, écriture silencieuse si le stockage est plein ou interdit.
export function readNormStore() {
  try { const s = JSON.parse(localStorage.getItem(NORM_KEY) ?? "null"); return s && typeof s === "object" ? s : {}; } catch { return {}; }
}
export function saveNormStore(store) {
  try { localStorage.setItem(NORM_KEY, JSON.stringify(store)); } catch { /* stockage plein ou interdit : la normale sera relue */ }
}
