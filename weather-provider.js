// Couche fournisseur : un appel Open-Meteo par lieu, normalisation, sélection du modèle par valeur.
// Aucune valeur n'est inventée : une donnée absente reste null (jamais 0).
import { timed, seconds, TIMEOUTS } from "./net.js?v=26ccf5e2";

const API_URL = "https://api.open-meteo.com/v1/forecast";
export const FORECAST_DAYS = 8; // page coupée à 7 jours (J..J+6) le 28/11/2026 ; un jour de plus est demandé pour la seule heure de minuit
// qui clôt J+6 (pluie et rafales de 23 h à 0 h, voir dayFromHours) : le 8e jour n'est jamais affiché (KEPT_DAYS)
export const KEPT_DAYS = 7;
export const TREND_LATEST_DAY = 5; // « tendance » au plus tard à partir de J+5 (cahier 8)

// Liste de priorité des modèles par pays (hypothèses confirmées au lot 0).
// ECMWF à 9 km (14/12/2026, choix de l'utilisateur) : la même prévision qu'« ecmwf_ifs025 » (ECMWF ne fait tourner qu'un modèle, à
// 9 km ; la grille à 0,25° en est une interpolation), sur une grille plus fine : altitude et trait de côte du point plus justes.
// Mesuré sur les 8 lieux (stations Météo-France et aéroports, oct. 2025 → déc. 2026, J+1 à J+7) : erreurs presque identiques
// (Tokyo : température meilleure à 9 km). Toutes les variables de l'appli présentes, visibilité au quart d'heure en plus.
const LONG_MODEL = "ecmwf_ifs";
const MODEL_PLANS = {
  FR: ["meteofrance_seamless", LONG_MODEL],
  // Japon (14/12/2026, choix de l'utilisateur) : MSM, le modèle fin de la JMA (environ 5 km, jusqu'à J+3 environ), puis ECMWF, comme
  // Météo-France puis ECMWF en France. Avant : jma_seamless, où Open-Meteo enchaîne MSM puis GSM (modèle global grossier : pluie par
  // blocs de 6 h, quelques valeurs négatives, un jour de relais mélangé MSM / GSM ; Tokyo, jeudi 17/12 : 7,9 mm contre 14,6 chez ECMWF
  // et 14,3 chez CARROT, qui suit la JMA).
  JP: ["jma_msm", LONG_MODEL],
  CA: ["gem_seamless", LONG_MODEL],
};
export function modelPlan(countryCode) {
  return MODEL_PLANS[countryCode] ?? [LONG_MODEL];
}

// Températures et ressenti (15/12/2026, choix de l'utilisateur) : en France, ECMWF passe devant dès après-demain (J+2). Mesuré sur un an,
// 6 lieux, contre les stations Météo-France (scripts/verif-archives.mjs) : minimales 2,1 → 1,5 °C d'erreur moyenne à 2 jours, maximales
// 1,7 → 1,6 ; à 1 jour, Météo-France (AROME) reste meilleur ou égal. Évite aussi un jour mi-AROME mi-ARPEGE. Pluie et vent : inchangés.
export const TEMP_LONG_FROM = { FR: 2 };
export function tempPlan(countryCode, dayIndex) {
  const models = modelPlan(countryCode), from = TEMP_LONG_FROM[countryCode];
  return from !== undefined && dayIndex >= from ? [LONG_MODEL, ...models.filter((m) => m !== LONG_MODEL)] : models;
}

export const MODEL_INFO = {
  meteofrance_seamless: { short: "Météo-France", label: "Météo-France (AROME/ARPEGE, via Open-Meteo)", isMeteoFrance: true },
  ecmwf_ifs: { short: "ECMWF", label: "ECMWF IFS (9 km), via Open-Meteo" },
  jma_msm: { short: "JMA", label: "JMA MSM (modèle fin, environ 5 km), via Open-Meteo" },
  gem_seamless: { short: "GEM", label: "GEM (Environnement Canada), via Open-Meteo" },
  best_match: { short: "choix automatique d'Open-Meteo", label: "choix automatique du modèle par Open-Meteo (« best match »)" }, // « Balade ? » : visibilité, UV, et secours
};
export const modelShort = (m) => (m ? MODEL_INFO[m]?.short ?? m : null);
export const modelLabel = (m) => (m ? MODEL_INFO[m]?.label ?? `${m}, via Open-Meteo` : null);

const DAILY_VARS = [
  // Pluie, températures, ressenti, vent et rafales du jour sont calculés depuis les heures (dayFromHours, 28/11/2026) ;
  // temperature_2m_max ne sert plus qu'à trouver où s'arrête le modèle court (frontière « fiabilité en baisse »).
  // La probabilité aussi (28/11/2026) : la journalière d'Open-Meteo prend les lignes 00:00 → 23:00, pas celles du jour.
  "weather_code", "temperature_2m_max",
  "wind_direction_10m_dominant", "sunrise", "sunset",
];
const HOURLY_VARS = [
  "temperature_2m", "apparent_temperature", "precipitation", "precipitation_probability",
  "wind_speed_10m", "wind_gusts_10m", "wind_direction_10m", "weather_code",
  "sunshine_duration", "snowfall", // détail d'un jour (28/11/2026) : soleil (secondes de l'heure écoulée) et neige fraîche (cm)
];
// Champ des lignes horaires normalisées → variable Open-Meteo.
const HOURLY_FIELDS = {
  temp: "temperature_2m", apparent: "apparent_temperature", precip: "precipitation", precipProb: "precipitation_probability",
  wind: "wind_speed_10m", gust: "wind_gusts_10m", windDir: "wind_direction_10m", weatherCode: "weather_code",
  sunshine: "sunshine_duration", snow: "snowfall",
};
const CURRENT_VARS = ["temperature_2m", "apparent_temperature", "weather_code", "precipitation", "wind_speed_10m", "wind_gusts_10m", "wind_direction_10m", "pressure_msl"];

export class ForecastError extends Error {
  constructor(kind, message) { super(message); this.name = "ForecastError"; this.kind = kind; } // kind : network | http | format
}

export function buildUrl(place) {
  const q = new URLSearchParams({
    latitude: place.latitude, longitude: place.longitude, timezone: place.timezone,
    forecast_days: FORECAST_DAYS, models: modelPlan(place.countryCode).join(","),
    daily: DAILY_VARS.join(","), hourly: HOURLY_VARS.join(","), current: CURRENT_VARS.join(","),
  });
  return `${API_URL}?${q}`;
}

// Un seul appel réseau par lieu. Toute erreur est remontée, jamais avalée ; sans réponse dans le délai, erreur « network ».
export function fetchForecast(place, { fetchImpl = fetch, now = new Date(), timeoutMs = TIMEOUTS.forecast } = {}) {
  return timed(timeoutMs, async (signal) => {
    let res;
    try { res = await fetchImpl(buildUrl(place), { signal }); }
    catch (e) { throw new ForecastError("network", `Réseau indisponible : ${e.message}`); }
    if (!res.ok) throw new ForecastError("http", `Open-Meteo a répondu HTTP ${res.status}`);
    let raw;
    try { raw = await res.json(); }
    catch (e) { throw new ForecastError("format", "Réponse Open-Meteo illisible"); }
    return normalize(raw, place, { now });
  }, () => new ForecastError("network", `Open-Meteo ne répond pas (aucune réponse en ${seconds(timeoutMs)})`));
}

// Valeur d'une variable pour un modèle : colonne suffixée, ou colonne simple si un seul modèle a été demandé.
function column(block, variable, model, models) {
  if (!block) return null;
  return block[`${variable}_${model}`] ?? (models.length === 1 ? block[variable] : undefined) ?? null;
}
const isValue = (v) => v !== null && v !== undefined;

// Règle 3.2 : premier modèle de la liste qui fournit une valeur non nulle ; le modèle est mémorisé avec la valeur.
function pick(block, variable, index, models) {
  for (const m of models) {
    const col = column(block, variable, m, models);
    if (col && isValue(col[index])) return { value: col[index], model: m };
  }
  return { value: null, model: null };
}

export function rainClass(mm) {
  if (!isValue(mm)) return null;
  if (mm < 0.2) return "sec";
  if (mm < 2) return "faible";
  if (mm <= 10) return "modéré";
  return "fort";
}

// Étiquette d'horizon fixe, non calibrée (cahier 9). dayIndex : 0 = aujourd'hui.
export function horizonConfidence(dayIndex) {
  if (dayIndex < TREND_LATEST_DAY) return null;
  if (dayIndex <= 7) return "moyenne";
  if (dayIndex <= 10) return "faible";
  return "très faible";
}

// Date locale (YYYY-MM-DD) d'un instant dans un fuseau IANA.
export function localDateISO(instant, timeZone) {
  return new Intl.DateTimeFormat("en-CA", { timeZone, year: "numeric", month: "2-digit", day: "2-digit" }).format(instant);
}

export function normalize(raw, place, { now = new Date() } = {}) {
  if (!raw?.daily?.time || !raw?.hourly?.time) throw new ForecastError("format", "Réponse Open-Meteo incomplète");
  const models = modelPlan(place.countryCode);
  const primary = models[0];

  const days = raw.daily.time.slice(0, KEPT_DAYS);
  const daily = days.map((date, i) => {
    const f = (v) => pick(raw.daily, v, i, models);
    return {
      date,
      dayIndex: i,
      weatherCode: f("weather_code"),
      // Températures, ressenti, pluie, vent et rafales : depuis les heures, plus bas (dayFromHours).
      tempMax: null, tempMin: null, apparentMax: null, apparentMin: null, precipSum: null,
      // Définition : probabilité horaire maximale du jour, pas la probabilité de pluie sur la journée (depuis les heures, plus bas).
      precipProbMax: null,
      windMax: null, gustMax: null,
      windDirDominant: f("wind_direction_10m_dominant"),
      sunrise: f("sunrise"),
      sunset: f("sunset"),
    };
  });

  // (valeurs du jour tirées des heures : plus bas, une fois les séries horaires lues)

  // Frontière « tendance » : premier jour où le modèle court n'a plus de température, plafonnée à J+5.
  const primaryTemp = column(raw.daily, "temperature_2m_max", primary, models);
  let boundary = days.findIndex((_, i) => !(primaryTemp && isValue(primaryTemp[i])));
  if (boundary < 0) boundary = days.length;
  const trendFrom = Math.min(boundary, TREND_LATEST_DAY);
  daily.forEach((d) => {
    d.trend = d.dayIndex >= trendFrom;
    d.confidence = horizonConfidence(d.dayIndex);
  });

  const hourly = raw.hourly.time.map((time, i) => {
    const f = (v) => pick(raw.hourly, v, i, models);
    const t = (v) => pick(raw.hourly, v, i, tempPlan(place.countryCode, raw.daily.time.indexOf(time.slice(0, 10))));
    return {
      time,
      temp: t("temperature_2m"), apparent: t("apparent_temperature"),
      precip: f("precipitation"), precipProb: f("precipitation_probability"),
      wind: f("wind_speed_10m"), gust: f("wind_gusts_10m"), windDir: f("wind_direction_10m"),
      weatherCode: f("weather_code"),
      snow: f("snowfall"), // cm de neige de l'heure : jauge violette des heures d'Ici / Ailleurs (14/12/2026)
    };
  });

  // Séries horaires de chaque modèle demandé (détail d'un jour, 28/11/2026) : un moment de la journée reprend le modèle de la
  // valeur du jour qu'il détaille, pour que le bandeau et les moments ne se contredisent pas (jour de relais Météo-France → ECMWF).
  const hourlyByModel = Object.fromEntries(models.map((m) => [m,
    Object.fromEntries(Object.entries(HOURLY_FIELDS).map(([k, v]) => [k, column(raw.hourly, v, m, models)]))]));

  // Valeurs du jour tirées des heures du modèle (28/11/2026, choix de l'utilisateur : « heures partout ») et non des valeurs
  // journalières d'Open-Meteo : pour ECMWF au-delà de J+3, elles ne correspondent pas à ses propres heures (constaté le 28/11/2026 :
  // 3 mm tombés mercredi de 20 h à 23 h comptés dans le total de jeudi ; rafales du jour 22 km/h, celles d'une heure du soir 27).
  // Les 24 heures, l'écran d'accueil, « Balade ? » et le détail du jour lisent les heures : tout concorde ainsi.
  for (const d of daily) {
    const H = (field, rows, agg, order = models) => dayFromHours(d.date, raw.hourly.time, hourlyByModel, order, field, rows, agg);
    const warm = tempPlan(place.countryCode, d.dayIndex); // ordre des modèles pour les températures de ce jour
    d.precipSum = H("precip", "ends", "sum");
    d.tempMax = H("temp", "instants", "max", warm); d.tempMin = H("temp", "instants", "min", warm);
    d.apparentMax = H("apparent", "instants", "max", warm); d.apparentMin = H("apparent", "instants", "min", warm);
    d.windMax = H("wind", "instants", "max"); d.gustMax = H("gust", "ends", "max");
    // Probabilité : lignes du jour comme la pluie (« 1 h » → « 24 h »), le premier modèle qui la donne pour toutes ses heures
    // (Météo-France et JMA n'en publient pas : ECMWF ; GEM au Canada). Vérifié le 28/11/2026 : aucune heure manquante (ECMWF, GEM).
    d.precipProbMax = H("precipProb", "ends", "max");
    // Détail d'un jour (28/11/2026) : ensoleillement (secondes, heures du jour) et neige fraîche (cm). La neige vient du modèle des mm,
    // dont elle fait partie (comptée en eau dans la pluie) : « dont 1,4 cm de neige » ne mélange jamais deux modèles.
    d.sunshine = H("sunshine", "ends", "sum");
    d.snowSum = d.precipSum.model
      ? dayFromHours(d.date, raw.hourly.time, hourlyByModel, [d.precipSum.model], "snow", "ends", "sum") : { value: null, model: null };
    d.precipClass = rainClass(d.precipSum.value);
  }

  const c = raw.current ?? {};
  const current = {
    time: c.time ?? null,
    // Valeurs de modèle, non mesurées ; Open-Meteo ne précise pas le modèle retenu pour « current ».
    status: "estimation de modèle",
    model: null,
    temp: c.temperature_2m ?? null, apparent: c.apparent_temperature ?? null, weatherCode: c.weather_code ?? null,
    precip: c.precipitation ?? null, wind: c.wind_speed_10m ?? null, gust: c.wind_gusts_10m ?? null, windDir: c.wind_direction_10m ?? null, // degrés, d'où vient le vent
    pressure: c.pressure_msl ?? null, // hPa, au niveau de la mer
  };

  const localToday = localDateISO(now, place.timezone);
  return {
    location: { name: place.name, country: place.country, latitude: place.latitude, longitude: place.longitude, timezone: raw.timezone ?? place.timezone, elevation: raw.elevation ?? null },
    metadata: {
      provider: "Open-Meteo",
      modelsRequested: models,
      fetchedAt: now.toISOString(),
      sourceUpdatedAt: null, // non publié par l'API : on n'invente pas d'heure
      license: "Open-Meteo, usage non commercial — Weather data by Open-Meteo.com",
      localToday,
      firstDayIsToday: days[0] === localToday,
      trendFromDay: trendFrom,
      modelsUsed: usedModels(daily, hourly),
    },
    current, hourly, hourlyByModel, daily,
    warnings: { status: "non confirmée" },
  };
}

// Modèles réellement présents dans les valeurs affichables (pour les attributions).
export function usedModels(daily, hourly = []) {
  const set = new Set();
  const scan = (obj) => { for (const v of Object.values(obj)) if (v && typeof v === "object" && "model" in v && v.model) set.add(v.model); };
  daily.forEach(scan); hourly.forEach(scan);
  return [...set];
}

export const firstWeek = (data) => data.daily.slice(0, 7);

// Valeur d'un jour tirée des heures du modèle, heure du lieu. Deux sortes de lignes, même convention que partout :
// - "ends" (pluie, rafales) : lignes de 01:00 à 00:00 le lendemain, la ligne « 6 h » portant sur 5 h → 6 h ;
// - "instants" (température, ressenti, vent) : lignes de 00:00 à 23:00.
// agg : "sum" (arrondi à 0,1), "max", "min". Premier modèle de la liste dont TOUTES les lignes du jour sont connues (un jour de relais
// vient donc entier du modèle long) ; jour incomplet dans la réponse (minuit qui le clôt absent) : null, jamais une valeur partielle.
// Jours de 23 ou 25 h (changement d'heure) compris. Limite : un creux ou un pic entre deux heures n'est pas vu.
const nextDay = (iso) => new Date(Date.parse(`${iso}T12:00:00Z`) + 864e5).toISOString().slice(0, 10);
export function dayFromHours(date, times, byModel, models, field, rows, agg) {
  const a = `${date}T00:00`, b = `${nextDay(date)}T00:00`;
  if (!times.includes(a) || !times.includes(b)) return { value: null, model: null };
  const ks = [];
  times.forEach((t, k) => { if (rows === "ends" ? t > a && t <= b : t >= a && t < b) ks.push(k); });
  for (const m of models) {
    const col = byModel[m]?.[field];
    if (!col || !ks.every((k) => isValue(col[k]))) continue;
    const vals = ks.map((k) => col[k]);
    const value = agg === "sum" ? Math.round(vals.reduce((x, y) => x + y, 0) * 10) / 10 : agg === "max" ? Math.max(...vals) : Math.min(...vals);
    return { value, model: m };
  }
  return { value: null, model: null };
}

// 24 heures glissantes (comparaison de chaînes ISO locales, même fuseau).
// Open-Meteo : pluie, probabilité et rafales d'une ligne « 18:00 » portent sur l'heure PRÉCÉDENTE (17 h → 18 h) ;
// température, vent et code météo sont la valeur à 18:00. La première ligne gardée est donc la première qui se termine
// après l'heure de la situation actuelle : à 17:15, la ligne 18:00 (heure en cours), jamais la ligne 17:00 (heure écoulée).
export function next24h(data, currentTime = data.current.time) {
  if (!currentTime) return [];
  const start = data.hourly.findIndex((h) => h.time > currentTime);
  return start < 0 ? [] : data.hourly.slice(start, start + 24);
}
