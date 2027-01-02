// « Puis-je me promener dans l'heure qui suit ? » : lit la pluie, la neige et le contexte (température ressentie, vent, visibilité, UV, nuit…)
// prévus par pas de 15 minutes à la position de l'appareil (Open-Meteo, valeurs des modèles, pas un radar) et en tire un verdict prudent
// accompagné de remarques. Rien n'est inventé : une donnée manquante donne « je ne sais pas » ou n'ajoute aucune remarque.
// Sans dépendance au DOM (tests Node).

import { forecastPoint } from "./geo.js?v=31895dff";
import { timed, seconds, TIMEOUTS } from "./net.js?v=26ccf5e2";
import { RISK_PCT, probWord, weatherInfo } from "./weather-render.js?v=2506e362";
import { modelShort } from "./weather-provider.js?v=34bc15bf";

const API = "https://api.open-meteo.com/v1/forecast";
export const STEP_MS = 15 * 60 * 1000;
export const WINDOW_MS = 60 * 60 * 1000;
export const MAX_OFFSET_H = 24;   // on peut avancer le départ jusqu'à 24 h (les 24 heures de l'écran d'accueil, 06/12/2026 ; 12 h avant)
export const AHEAD_HOURS = 5;     // heures montrées dans la tuile de pluie de Balade : celle du départ et les 4 suivantes (16/12/2026)
export const MIN_STEPS = 3;       // en dessous, la fenêtre est trop pauvre pour conclure
export const WET_MM = 0.1;        // pluie : cumul d'un pas de 15 min à partir duquel il « pleut » (0,4 mm/h)
export const LIGHT_MMH = 1;       // pluie < 1 mm/h : faible ; < 4 mm/h : modérée ; au-delà : forte (seuils propres à l'application, pas des seuils officiels)
export const MODERATE_MMH = 4;
export const WET_SNOW_CM = 0.1;   // neige : cumul d'un pas de 15 min à partir duquel il « neige » (0,4 cm/h)
export const LIGHT_SNOW_CMH = 1;  // neige < 1 cm/h : faible ; < 3 cm/h : modérée ; au-delà : forte (seuils propres à l'application)
export const MODERATE_SNOW_CMH = 3;
// Conversion d'Open-Meteo (documentation de « snowfall ») : 7 cm de neige = 10 mm d'eau, soit 0,7 cm par mm ; vérifié dans les réponses de l'API.
export const SNOW_CM_PER_MM = 0.7;
export const GUST_WARN = 50, GUST_DANGER = 75; // km/h
export const HEAT_WARN = 30, HEAT_DANGER = 35;  // température ressentie, °C
export const COLD_INFO = 5, COLD_WARN = 0, COLD_DANGER = -10;
export const FOG_WARN_M = 1000, FOG_DANGER_M = 200;
const DROPS_CODE = 51; // types de temps OMM à partir de 51 : bruine, pluie, neige… (le brouillard, 45 et 48, n'en fait pas partie)
const FREEZING_CODES = [56, 57, 66, 67], SNOW_CODES = [71, 73, 75, 77, 85, 86], FOG_CODES = [45, 48];
const isNum = (v) => typeof v === "number" && Number.isFinite(v);
// Ciel affiché en haut d'Ici / Ailleurs (02/01/2027) : mot de ce qui tombe « maintenant » (« Bruine », « Averses »…), null si rien ne tombe.
// Les quarts d'heure à venir peuvent être secs juste après : on dit alors « Bruine, puis sec », jamais « Sec dans l'heure ».
export function nowWetWord(code) {
  if (!isNum(code) || code < DROPS_CODE) return null;
  return STORM_CODES.includes(code) ? "Orage" : code === 56 || code === 57 ? "Bruine verglaçante" : code === 66 || code === 67 ? "Pluie verglaçante"
    : code < 60 ? "Bruine" : SNOW_CODES.includes(code) ? "Neige" : code >= 80 ? "Averses" : "Pluie";
}
const capFirst = (t) => (t ? t[0].toUpperCase() + t.slice(1) : t);
const fr1 = (v) => (Math.round(v * 10) / 10).toString().replace(".", ",");

export class WalkError extends Error {
  constructor(kind, message) { super(message); this.kind = kind; }
}

export const mmPerHour = (mm15) => mm15 * 4;
// 0 = sec, 1 = faible, 2 = modérée, 3 = forte
export function rainLevel(mm15) {
  if (!isNum(mm15) || mm15 < WET_MM) return 0;
  const h = mmPerHour(mm15);
  return h < LIGHT_MMH ? 1 : h < MODERATE_MMH ? 2 : 3;
}
export function snowLevel(cm15) {
  if (!isNum(cm15) || cm15 < WET_SNOW_CM) return 0;
  const h = cm15 * 4;
  return h < LIGHT_SNOW_CMH ? 1 : h < MODERATE_SNOW_CMH ? 2 : 3;
}
export const LEVEL_WORD = ["sec", "faible", "modérée", "forte"];

// Modèles : ceux du tableau « Lieu actuel » (même ordre de priorité, valeur par valeur, comme weather-provider.js), puis en dernier
// recours le choix automatique d'Open-Meteo (« best_match »), seul à fournir la visibilité et l'indice UV (vérifié le 22/11/2026).
export const FALLBACK_MODEL = "best_match";
export function walkModels(models) {
  const list = Array.isArray(models) ? models.filter((m) => typeof m === "string" && m) : [];
  return [...new Set([...list, FALLBACK_MODEL])];
}
// Colonne d'une variable pour un modèle : suffixée (plusieurs modèles demandés) ou simple (un seul).
const column = (block, variable, model, models) => block?.[`${variable}_${model}`] ?? (models.length === 1 ? block?.[variable] : undefined) ?? null;
// Premier modèle de la liste qui donne une valeur pour ce pas : { v, m } ; aucun : { v: null, m: null } (jamais 0 deviné).
function pickAt(block, variable, i, models, ok = isNum) {
  for (const m of models) { const v = column(block, variable, m, models)?.[i]; if (ok(v)) return { v, m }; }
  return { v: null, m: null };
}
// Orage (23/11/2026) : le modèle principal (celui qui donne le code météo du pas) OU le choix automatique d'Open-Meteo.
// Mesuré sur 9 lieux et 7 modèles : JMA et GEM ne codent jamais d'orage, ECMWF presque jamais ; GFS, ICON et le choix
// automatique, si. → { by: [modèles qui annoncent l'orage], hail: grêle annoncée } ou null.
export const STORM_CODES = [95, 96, 99], HAIL_CODES = [96, 99];
export function stormAt(block, i, mainModel, models) {
  const voices = [...new Set([mainModel, FALLBACK_MODEL].filter((x) => x && models.includes(x)))];
  const by = [], codes = [];
  for (const mod of voices) { const c = column(block, "weather_code", mod, models)?.[i]; if (STORM_CODES.includes(c)) { by.push(mod); codes.push(c); } }
  return by.length ? { by, hail: codes.some((c) => HAIL_CODES.includes(c)) } : null;
}
const MINUTELY = { mm: "precipitation", snow: "snowfall", code: "weather_code", wind: "wind_speed_10m", dir: "wind_direction_10m", feels: "apparent_temperature", temp: "temperature_2m", day: "is_day", vis: "visibility", hum: "relative_humidity_2m" }; // hum : humidité relative (08/12/2026, tuile de Balade)
// Rafales (17/12/2026, choix de l'utilisateur, règle « A ») : la valeur HORAIRE (pointe de l'heure écoulée, définition d'Open-Meteo),
// comme l'écran Ici / Ailleurs, et non plus le maximum des quarts d'heure : au-delà des vrais quarts d'heure d'AROME (environ 5 h),
// Open-Meteo les interpole en courbe entre deux valeurs horaires, et leur maximum reprenait la pointe de l'heure voisine (mesuré à
// Brest : 80 km/h au lieu de 45). Chaque quart d'heure reçoit la rafale de l'heure qui le contient : tableau, Balade et verdict suivent.
const HOURLY = { prob: "precipitation_probability", depth: "snow_depth", uv: "uv_index", gust: "wind_gusts_10m" };

// Lecture : { rows, hourly, prob (%), depth (m de neige au sol), uv } ; rows = [{ t (fin du pas, ms UTC), mm, snow (cm), code, gust, wind, dir, feels, temp, day, vis, src }],
// src = modèle de chaque valeur ({ mm: "meteofrance_seamless", … }).
export async function fetchNextHour({ lat, lon, here, models: plan = [] }, { fetchImpl = fetch, now = Date.now(), timeoutMs = TIMEOUTS.walk } = {}) {
  const models = walkModels(plan), at = forecastPoint({ lat, lon, here });
  const q = new URLSearchParams({
    latitude: String(at.lat), longitude: String(at.lon), // même point que la prévision de l'écran
    minutely_15: Object.values(MINUTELY).join(","),
    // 4 quarts d'heure passés (09/12/2026, était 1) : la ligne de l'heure en cours des « 12 h » additionne ses 4 quarts ; avec un seul,
    // elle restait à « — » dès 15 min passées. Les autres calculs (verdict, écran) ne lisent que les pas après maintenant.
    past_minutely_15: "4", forecast_minutely_15: String((MAX_OFFSET_H + AHEAD_HOURS + 1) * 4),
    hourly: Object.values(HOURLY).join(","), forecast_hours: String(MAX_OFFSET_H + AHEAD_HOURS + 2), // + 1 : rafale de la dernière heure des quarts d'heure
    models: models.join(","),
    timezone: "GMT", wind_speed_unit: "kmh",
  });
  const body = await timed(timeoutMs, async (signal) => {
    let res;
    try { res = await fetchImpl(`${API}?${q}`, { signal }); } catch (e) { throw new WalkError("network", `réseau indisponible (${e.message})`); }
    if (!res.ok) throw new WalkError("http", `Open-Meteo a répondu HTTP ${res.status}`);
    try { return await res.json(); } catch { throw new WalkError("format", "réponse illisible"); }
  }, () => new WalkError("timeout", `Open-Meteo ne répond pas (aucune réponse en ${seconds(timeoutMs)})`));
  const m = body?.minutely_15;
  if (!m || !Array.isArray(m.time) || !models.some((x) => Array.isArray(column(m, "precipitation", x, models)))) throw new WalkError("format", "réponse inattendue (pas de données à 15 minutes)");
  // valeurs horaires : une entrée par heure ; on prend celle de l'heure qui contient l'instant voulu (hourlyAt)
  const h = body?.hourly;
  const hourly = h && Array.isArray(h.time) ? h.time.map((s, i) => {
    const x = { t: Date.parse(`${s}Z`), src: {} };
    for (const [k, variable] of Object.entries(HOURLY)) { const { v, m: mod } = pickAt(h, variable, i, models); x[k] = v; x.src[k] = mod; }
    return x;
  }).filter((x) => Number.isFinite(x.t)) : [];
  const gustOf = new Map(hourly.filter((x) => isNum(x.gust)).map((x) => [x.t, { v: x.gust, m: x.src.gust }]));
  const OK = { mm: (v) => isNum(v) && v >= 0, day: (v) => v === 0 || v === 1, hum: (v) => isNum(v) && v >= 0 && v <= 100 };
  const rows = m.time.map((s, i) => {
    const r = { t: Date.parse(`${s}Z`), src: {} }; // fuseau GMT demandé
    for (const [k, variable] of Object.entries(MINUTELY)) { const { v, m: mod } = pickAt(m, variable, i, models, OK[k]); r[k] = v; r.src[k] = mod; }
    r.storm = stormAt(m, i, r.src.code, models);
    const hg = gustOf.get(Math.ceil(r.t / HOUR_MS) * HOUR_MS); // heure qui contient le pas (pas de 17:45 → ligne 18:00)
    r.gust = hg?.v ?? null; r.src.gust = hg?.m ?? null;
    return r;
  }).filter((r) => Number.isFinite(r.t));
  return { rows, hourly, ...hourlyAt(hourly, now) };
}

// Désaccord pluie / probabilité (17/12/2026, maquette maquettes/balade-proba-desaccord.html, choix A) : à L'Isle-en-Rigault,
// Météo-France annonçait 0,5 mm de bruine dans l'heure et ECMWF 2 % (1 scénario sur 51). Quand l'heure qui suit le départ a
// au moins 0,1 mm, que la probabilité est sous RISK_PCT et qu'elle vient d'un autre modèle que la pluie :
// { rainModel, probModel, mm (au dixième), word: "la pluie" | "les précipitations" (neige comprise) } ; sinon null.
// Même règle pour une heure d'Ici / Ailleurs (17/12/2026) : probOdd(mm, modèle des mm, probabilité, modèle de la probabilité).
export const probOdd = (mm, rainModel, prob, probModel) =>
  isNum(mm) && Math.round(mm * 10) / 10 >= 0.1 && isNum(prob) && prob < RISK_PCT && !!rainModel && !!probModel && rainModel !== probModel;
export function probDisagree(steps, prob, probModel) {
  if (!Array.isArray(steps) || steps.some((s) => !isNum(s?.mm))) return null;
  const mm = Math.round(steps.reduce((a, s) => a + s.mm, 0) * 10) / 10;
  const rainModel = steps.find((s) => s.mm > 0)?.src?.mm ?? null;
  if (!probOdd(mm, rainModel, prob, probModel)) return null;
  const snow = steps.some((s) => isNum(s.snow) && s.snow >= 0.05);
  return { rainModel, probModel, mm, word: snow ? "les précipitations" : "la pluie" };
}

// Probabilité, neige au sol et UV de l'heure qui contient l'instant `t`, par grandeur.
// Open-Meteo : la probabilité et l'UV d'une entrée « 18:00 » portent sur l'heure PRÉCÉDENTE (17 h → 18 h) ; on prend donc
// l'entrée qui se termine dans l'heure suivant `t` (jamais une autre heure à sa place). La neige au sol est une valeur instantanée :
// l'entrée la plus récente qui ne dépasse pas `t`.
const PRECEDING_HOUR = new Set(["prob", "uv"]);
const HOUR_MS = 60 * 60 * 1000;
export function hourlyAt(hourly, t) {
  const out = { prob: null, depth: null, uv: null };
  const src = { prob: null, depth: null, uv: null }; // modèle de chaque valeur retenue
  for (const key of Object.keys(out)) {
    if (PRECEDING_HOUR.has(key)) {
      const x = (hourly ?? []).find((e) => e.t > t && e.t <= t + HOUR_MS);
      if (x && isNum(x[key])) { out[key] = x[key]; src[key] = x.src?.[key] ?? null; }
      continue;
    }
    let bestT = -Infinity;
    for (const x of hourly ?? []) if (isNum(x[key]) && x.t <= t && x.t > bestT) { bestT = x.t; out[key] = x[key]; src[key] = x.src?.[key] ?? null; }
  }
  return { ...out, src };
}

// « Modèles : pluie, neige, type de temps, température, rafales : Météo-France ; probabilité : ECMWF ; visibilité, UV : choix automatique d'Open-Meteo. »
// Seules les grandeurs qui ont une valeur dans la fenêtre sont citées ; plusieurs modèles pour une même grandeur : « A puis B » (ordre des pas).
const SOURCE_WORDS = [["mm", "pluie"], ["snow", "neige"], ["code", "type de temps"], ["temp", "température"], ["feels", "ressenti"], ["wind", "vent"], ["dir", "direction du vent"], ["gust", "rafales"], ["vis", "visibilité"], ["hum", "humidité"]];
const HOURLY_WORDS = [["prob", "probabilité"], ["depth", "neige au sol"], ["uv", "UV"]];
export function walkSources(steps, hourSrc = {}) {
  const groups = new Map(); // libellé des modèles → grandeurs
  const add = (word, models) => {
    const label = [...new Set(models.filter(Boolean))].map(modelShort).join(" puis ");
    if (!label) return;
    if (!groups.has(label)) groups.set(label, []);
    groups.get(label).push(word);
  };
  for (const [k, word] of SOURCE_WORDS) add(word, steps.map((s) => s.src?.[k]));
  for (const [k, word] of HOURLY_WORDS) add(word, [hourSrc?.[k]]);
  if (!groups.size) return null;
  return `Modèles : ${[...groups].map(([label, words]) => `${words.join(", ")} : ${label}`).join(" ; ")}.`;
}

// Heure locale « AAAA-MM-JJTHH:MM » d'un fuseau IANA → instant (ms UTC), sans bibliothèque ; illisible : null.
// Deux passes pour tomber juste autour des changements d'heure.
export function localToMs(iso, tz) {
  const m = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}/.exec(String(iso)); // format strict : Date.parse accepte aussi n'importe quoi
  const guess = m ? Date.parse(`${m[0]}:00Z`) : NaN;
  if (!Number.isFinite(guess)) return null;
  let fmt;
  try { fmt = new Intl.DateTimeFormat("en-US", { timeZone: tz, hourCycle: "h23", year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", second: "2-digit" }); } catch { return null; }
  const offset = (t) => {
    const p = Object.fromEntries(fmt.formatToParts(new Date(t)).map((x) => [x.type, x.value]));
    return Date.UTC(+p.year, +p.month - 1, +p.day, +p.hour % 24, +p.minute, +p.second) - Math.floor(t / 1000) * 1000;
  };
  const first = guess - offset(guess);
  return guess - offset(first);
}

// Pas de 15 minutes qui concernent l'heure à venir : ceux qui se terminent après « maintenant » et commencent avant « maintenant + 1 h ».
// Total d'une grandeur sur les quarts d'heure donnés (« total 0,4 mm » à droite du titre de la frise, 09/12/2026) : arrondi au dixième ;
// un quart d'heure sans valeur → null (jamais une somme partielle) ; aucun quart d'heure → null.
export function stepsTotal(steps, key = "mm") {
  if (!steps?.length || steps.some((s) => !isNum(s[key]))) return null;
  return Math.round(steps.reduce((a, s) => a + s[key], 0) * 10) / 10;
}
export function windowSteps(rows, now) {
  return rows.filter((r) => r.t > now && r.t - STEP_MS < now + WINDOW_MS).sort((a, b) => a.t - b.t);
}

const minutes = (ms) => Math.max(0, Math.round(ms / 60000));
const roundDown5 = (m) => Math.floor(m / 5) * 5;
const min = (xs) => Math.min(...xs.filter(isNum));
const max = (xs) => Math.max(...xs.filter(isNum));

// Type et niveau d'un pas : 0 = sec ; kind = rain | snow | freezing
export function stepKind(s) {
  const wetRain = isNum(s.mm) && s.mm >= 0.05;
  if (FREEZING_CODES.includes(s.code) && wetRain) return { kind: "freezing", level: Math.max(1, rainLevel(s.mm)) };
  const wetSnow = (isNum(s.snow) && s.snow >= WET_SNOW_CM) || (SNOW_CODES.includes(s.code) && isNum(s.mm) && s.mm >= WET_MM);
  if (wetSnow) return { kind: "snow", level: Math.max(1, snowLevel(isNum(s.snow) ? s.snow : s.mm * SNOW_CM_PER_MM)) }; // sans hauteur de neige : estimée depuis l'eau
  return { kind: "rain", level: rainLevel(s.mm) };
}

// Remarques hors pluie : chaleur, froid, verglas, neige au sol, brouillard, vent, UV, nuit. sev : info | warn | danger.
export function walkRemarks(steps, { depth = null, uv = null, wet = false, now = Date.now() } = {}) {
  const r = [];
  const add = (sev, icon, topic, text) => r.push({ sev, icon, topic, text }); // topic : le sujet en un mot, pour la ligne du verdict replié
  // ressenti et rafales arrondis avant d'être comparés : le seuil juge le chiffre affiché (23/12/2026)
  const feelsMax = Math.round(max(steps.map((s) => s.feels))), feelsMin = Math.round(min(steps.map((s) => s.feels))), tempMin = min(steps.map((s) => s.temp));
  const gust = Math.round(max(steps.map((s) => s.gust))), vis = min(steps.map((s) => s.vis));
  if (feelsMax >= HEAT_DANGER) add("danger", "🥵", "chaleur dangereuse", `Chaleur dangereuse : ressenti jusqu'à ${Math.round(feelsMax)}°. Évitez l'effort, sortez tôt ou tard, emportez beaucoup d'eau. (La vigilance canicule officielle n'est pas vérifiée ici : vigilance.meteofrance.fr.)`);
  else if (feelsMax >= HEAT_WARN) add("warn", "☀️", "forte chaleur", `Forte chaleur : ressenti jusqu'à ${Math.round(feelsMax)}°. Eau, chapeau, crème solaire, pauses à l'ombre.`);
  if (feelsMin <= COLD_DANGER) add("danger", "🥶", "froid extrême", `Froid extrême : ressenti ${Math.round(feelsMin)}°. Risque d'engelures en quelques minutes sur la peau découverte : reportez, ou couvrez-vous entièrement.`);
  else if (feelsMin <= COLD_WARN) add("warn", "🧤", "gel", `Gel : ressenti ${Math.round(feelsMin)}°. Bonnet, gants et plusieurs couches chaudes.`);
  else if (feelsMin <= COLD_INFO) add("info", "🧣", "temps frais", `Frais : ressenti ${Math.round(feelsMin)}°. Prévoyez une couche chaude.`);
  const frost = r.find((x) => x.icon === "🧤"); // « Gel : ressenti … » déjà dit : le verglas s'y ajoute (une seule carte « Froid et gel », 07/12/2026)
  if (tempMin <= 1 && wet) add("warn", "🧊", "verglas", "Température proche de 0° avec des précipitations : risque de verglas sur les routes et les sentiers. Marchez prudemment, chaussures adhérentes.");
  else if (tempMin <= 0 && frost) frost.text = `Froid et gel : ressenti ${Math.round(feelsMin)}°, air à ${Math.round(tempMin)}°. Bonnet, gants et plusieurs couches chaudes. Plaques de verglas possibles là où le sol est humide ou à l'ombre.`;
  else if (tempMin <= 0) add("info", "🧊", "gel", `Gel (${Math.round(tempMin)}°) : plaques de verglas possibles là où le sol est humide ou à l'ombre.`);
  if (isNum(depth) && depth >= 0.01) add(depth >= 0.2 ? "warn" : "info", "⛄", "neige au sol", `Neige au sol : environ ${Math.round(depth * 100)} cm. Chaussures adaptées ; sentiers glissants ou difficiles à lire.`);
  const fog = Number.isFinite(vis) && (vis < FOG_WARN_M || steps.some((s) => FOG_CODES.includes(s.code)));
  if (fog) {
    add(vis < FOG_DANGER_M ? "danger" : "warn", "🌫️", "brouillard", Number.isFinite(vis) && vis < FOG_WARN_M ? `Brouillard : visibilité jusqu'à ${Math.round(vis / 10) * 10} m. Restez sur des chemins connus, soyez visible.` : "Brouillard possible : visibilité réduite. Restez sur des chemins connus.");
  }
  if (gust >= GUST_DANGER) add("danger", "💨", "vent très fort", `Vent très fort : rafales jusqu'à ${Math.round(gust)} km/h. Évitez forêts, crêtes et zones découvertes.`);
  else if (gust >= GUST_WARN) add("warn", "💨", "vent fort", `Vent fort : rafales jusqu'à ${Math.round(gust)} km/h. Prudence près des arbres.`);
  if (isNum(uv) && uv >= 6) add(uv >= 8 ? "warn" : "info", "🕶️", "UV", `Indice UV ${Math.round(uv)} (${uv >= 11 ? "extrême" : uv >= 8 ? "très élevé" : "élevé"}) : lunettes, chapeau, crème solaire.`);
  const days = steps.map((s) => s.day);
  // « chemins connus » déjà dit par le brouillard : pas deux fois (audit du 09/12/2026)
  if (days.every((d) => d === 0)) add("info", "🔦", "nuit", `Il fait nuit : lampe frontale ou vêtements visibles${fog ? "" : ", restez sur des chemins connus"}.`);
  else if (days[0] === 1 && days.includes(0)) add("info", "🌆", "nuit qui tombe", `La nuit tombe dans environ ${minutes(steps[days.indexOf(0)].t - STEP_MS - now)} min : prévoyez une lampe.`);
  return r;
}

// « Brouillard · nuit » : les sujets des remarques, sous le titre du verdict replié (10/12/2026, demandé). Aucune remarque : "".
export function remarkTopics(remarks) {
  const t = [...new Set((remarks ?? []).map((r) => r.topic))].join(" · ");
  return t && t[0].toUpperCase() + t.slice(1);
}

// Ciel d'une heure (02/01/2027, choix de l'utilisateur) : la même règle pour Ici / Ailleurs, Balade et le tableau des 24 h. Avant, trois
// règles : fin de l'heure, départ, le plus marqué. Précipitation annoncée dans un des quarts d'heure : la plus marquée ; sinon, le type de
// temps le plus fréquent, à égalité le plus couvert. Aucun type connu : null.
export function mainSky(codes) {
  const known = codes.filter(isNum), wet = known.filter((c) => c >= DROPS_CODE);
  if (wet.length) return Math.max(...wet);
  const count = (c) => known.filter((x) => x === c).length;
  return known.reduce((best, c) => (best === null || count(c) > count(best) || (count(c) === count(best) && c > best) ? c : best), null);
}
// Ciel de l'heure qui commence à `start` (ms), d'après les quarts d'heure lus ; null si aucun (l'appelant garde alors la valeur horaire).
export const hourSky = (rows, start) => mainSky((rows ?? []).filter((r) => r.t > start && r.t <= start + HOUR_MS).map((r) => r.code));

// Ligne « température et vent » sous le verdict (07/12/2026) : ciel dominant de l'heure (mainSky) ; au départ pour la température et la direction ;
// sur l'heure pour le ressenti (le plus bas), le vent et les rafales (les plus forts : jamais de moyenne). Absent = null, jamais 0 deviné.
export function walkWeather(steps) {
  const s0 = steps[0] ?? {}, lo = (k) => { const v = min(steps.map((s) => s[k])); return Number.isFinite(v) ? v : null; }, hi = (k) => { const v = max(steps.map((s) => s[k])); return Number.isFinite(v) ? v : null; };
  const at = (k) => (isNum(s0[k]) ? s0[k] : null);
  return { code: mainSky(steps.map((s) => s.code)), day: at("day"), temp: at("temp"), feels: lo("feels"), wind: hi("wind"), gust: hi("gust"), dir: at("dir"), hum: at("hum") }; // humidité : au départ
}

// Les 12 prochaines heures (bouton « 12 h » de Balade, 07/12/2026), tirées des quarts d'heure déjà lus (aucun appel en plus).
// Une ligne par heure locale : la première est l'heure en cours (« 20 h » = de 19 h à 20 h). isHourEnd(t) dit si l'instant t tombe
// sur une heure pleine du fuseau du lieu (fuseaux à la demi-heure compris). Par ligne : pluie et neige = somme des 4 quarts d'heure
// (un quart manquant : null, jamais une somme partielle) ; ciel = type de temps dominant de l'heure (mainSky) ; vent et rafales = les plus
// forts de l'heure (jamais de moyenne) ; température, ressenti, direction, jour/nuit = au début du créneau (13/12/2026 ; avant : à la fin) ;
// probabilité = celle de l'heure.
// → [{ end (ms), start (ms, end − 1 h), mm, snow, code, day, temp, feels, wind, gust, dir, prob, steps }], au plus n lignes (moins si les données manquent).
export function walkHours(rows, hourly, now, isHourEnd, n = 12) {
  const sorted = [...(rows ?? [])].sort((a, b) => a.t - b.t);
  const first = sorted.find((r) => r.t > now && isHourEnd(r.t));
  if (!first) return [];
  const out = [];
  for (let k = 0; k < n; k++) {
    const end = first.t + k * HOUR_MS;
    const steps = sorted.filter((r) => r.t > end - HOUR_MS && r.t <= end);
    const last = steps.find((r) => r.t === end);
    if (!last) break; // plus de données
    // Valeurs instantanées au DÉBUT du créneau (13/12/2026, choix B de maquettes/heure-creneau.html) : la ligne s'appelle « 10 h »
    // et son départ de Balade est 10:00 ; quart d'heure daté 10:00 absent : « — ».
    const begin = sorted.find((r) => r.t === end - HOUR_MS) ?? null;
    const sum = (key) => (steps.length === 4 && steps.every((s) => isNum(s[key])) ? Math.round(steps.reduce((a, s) => a + s[key], 0) * 100) / 100 : null);
    const hi = (key) => { const v = max(steps.map((s) => s[key])); return Number.isFinite(v) ? v : null; };
    const at = (key) => (begin && isNum(begin[key]) ? begin[key] : null);
    out.push({ end, start: end - HOUR_MS, mm: sum("mm"), snow: sum("snow"), code: mainSky(steps.map((s) => s.code)), day: at("day"), temp: at("temp"), feels: at("feels"), wind: hi("wind"), gust: hi("gust"), dir: at("dir"), prob: hourlyAt(hourly, end - HOUR_MS).prob, probSrc: hourlyAt(hourly, end - HOUR_MS).src.prob, steps });
    // désaccord (17/12/2026, même règle qu'Ici et Balade) : modèle de la probabilité si elle contredit la pluie de l'heure, sinon null
    const o = out[out.length - 1], rainModel = steps.find((s) => s.mm > 0)?.src?.mm ?? null;
    o.odd = probOdd(o.mm, rainModel, o.prob, o.probSrc) ? { prob: o.probSrc, rain: rainModel } : null;
  }
  return out;
}

// Couleur du verdict de chaque ligne du tableau des 24 h (13/12/2026, maquette maquettes/quand-sortir.html, choix C) :
// vert = feu vert (« Sec dans l'heure »), jaune = quelques gouttes ou pluie possible, orange = attendre ou averses, rouge = pluie, orage, verglas.
// « unknown » : pas de couleur (rien de deviné).
export const LEVEL_TONE = { go: "green", light: "yellow", short: "yellow", caution: "orange", wait: "orange", shower: "orange", mixed: "orange", no: "red", storm: "red", ice: "red" };
// Verdict de Balade pour une liste de départs (tableau des 24 h, colonnes d'Ici / Ailleurs, 22/12/2026) : même calcul que Balade,
// sur les données déjà lues (aucun appel en plus). Le premier départ vaut « maintenant » (now) et tient compte de la pluie observée
// près d'ici (wetNow) et du ciel affiché en haut de l'écran (nowCode, 02/01/2027). { tone, title } ; tone null = pas de couleur (rien de deviné).
export function hourVerdicts(rows, hourly, starts, { now = Date.now(), wetNow = false, nowCode = null } = {}) {
  return starts.map((t, i) => {
    if (!Number.isFinite(t)) return { tone: null, title: null };
    const start = i === 0 ? now : t, at = hourlyAt(hourly, start);
    const a = walkAdvice(rows, { ...at, probModel: at.src?.prob ?? null, observedWet: i === 0 && wetNow, nowCode: i === 0 ? nowCode : null }, start);
    const tone = LEVEL_TONE[a.level] ?? null;
    return { tone, title: tone ? a.title : null };
  });
}
// Meilleurs moments pour sortir : heures vertes, sinon jaunes (jamais orange ni rouge) ; heures qui se suivent, de même couleur et
// toutes de jour ou toutes de nuit, regroupées ; classées par couleur, puis jour avant nuit, puis la plus proche. Aucune note inventée.
// rows : [{ start (ms), tone, day (1 jour, 0 nuit, null inconnu = jour) }] → au plus `max` plages { from, to (ms, fin = début + 1 h), tone, night }.
// sun ({ kind: "rise" | "set", ms }, facultatif) : lever ou coucher dans l'heure ; elle est alors coupée à cette minute, pour que « de jour »
// s'arrête au vrai coucher et commence au vrai lever (15/12/2026, demandé). Ce qui est passé à `now` ne compte pas ; une plage bornée par
// le soleil et à laquelle il reste moins de SUN_SLOT_MIN minutes n'est pas proposée.
export const SUN_SLOT_MIN = 30;
export function bestSlots(rows, max = 2, now = -Infinity) {
  const groups = [];
  for (const r of rows) {
    if (r.tone !== "green" && r.tone !== "yellow") continue;
    const end = r.start + HOUR_MS, cut = r.sun && r.sun.ms > r.start && r.sun.ms < end ? r.sun : null;
    const parts = cut ? [[r.start, cut.ms, cut.kind === "rise"], [cut.ms, end, cut.kind === "set"]] : [[r.start, end, r.day === 0]];
    for (const [from, to, night] of parts) {
      const g = groups.at(-1);
      if (g && g.tone === r.tone && g.night === night && g.to === from) { g.to = to; g.cut ||= Boolean(cut); }
      else groups.push({ from, to, tone: r.tone, night, cut: Boolean(cut) });
    }
  }
  const rank = (g) => (g.tone === "green" ? 0 : 2) + (g.night ? 1 : 0);
  return groups.filter((g) => g.to > now && !(g.cut && g.to - Math.max(g.from, now) < SUN_SLOT_MIN * 60000))
    .map(({ cut, ...g }) => g).sort((a, b) => rank(a) - rank(b) || a.from - b.from).slice(0, max);
}

// Barre violette = neige (14/12/2026, maquette maquettes/neige-ecrans.html ; violet = neige du radar de la carte) : une heure, un moment
// ou un jour neigeux dès 0,1 cm une fois arrondi au dixième (règle du texte « dont 0,2 cm de neige » du tableau des 24 h) ; un quart
// d'heure, au même rythme ramené à l'heure (les bâtons des quarts d'heure sont dessinés en mm/h). Pluie et neige mêlées : violet.
export const isSnowCm = (cm) => isNum(cm) && Math.round(cm * 10) / 10 >= 0.1;
// Vrais quarts d'heure ou heure partagée en quatre (15/12/2026, maquette maquettes/heure-en-bloc.html) : Open-Meteo ne donne de vrais pas
// de 15 minutes que pour certains modèles et quelques heures (AROME, en France) ; ailleurs, quatre quarts égaux. Renvoie les heures
// (heure UTC, celle des modèles : l'heure locale en chevauche deux dans les fuseaux à la demi-heure) dont les quarts diffèrent.
// Une heure sèche n'y est pas : quatre fois 0 mm n'apprend rien de plus que 0 mm. La dernière peut n'avoir qu'un premier quart réel,
// suivi de trois parts égales (le modèle fin s'arrête à HH:15) : elle n'est pas détaillée.
export const modelHour = (t) => Math.ceil(t / (4 * STEP_MS)); // t = fin du pas
export function splitHours(rows) {
  const byHour = new Map();
  for (const r of rows ?? []) { const h = modelHour(r.t); if (!byHour.has(h)) byHour.set(h, []); byHour.get(h).push(r.mm); }
  const out = [...byHour].filter(([, q]) => q.length === 4 && q.every(isNum) && q.some((x) => Math.abs(x - q[0]) > 1e-6)).map(([h]) => h).sort((a, b) => a - b);
  const last = byHour.get(out[out.length - 1]);
  if (last && last[1] > 0 && last[1] === last[2] && last[2] === last[3]) out.pop();
  return new Set(out);
}
// Frise de Balade (15/12/2026, lot 2 de l'heure en bloc) : cases { from, to, block, mm, snow, n (largeur en quarts d'heure) } dans l'ordre.
// Vrais quarts d'heure : une case par quart d'heure de la balade. Sinon : l'heure ENTIÈRE qu'elle touche, en bloc, avec ses vrais mm
// (jamais une part d'heure inventée). steps = quarts d'heure de la balade, rows = tous ceux qui sont lus (l'heure peut commencer avant).
export function walkCells(steps, rows, isHourEnd) {
  const HOUR = 4 * STEP_MS, split = splitHours(rows), out = [];
  for (const s of steps) {
    if (out.length && s.t <= out.at(-1).to) continue; // déjà dans le bloc précédent
    const end = [0, 1, 2, 3].map((k) => s.t + k * STEP_MS).find(isHourEnd);
    const hour = end ? rows.filter((r) => r.t > end - HOUR && r.t <= end) : [];
    const block = hour.length === 4 && hour.every((r) => isNum(r.mm) && !split.has(modelHour(r.t)));
    if (block) out.push({ from: end - HOUR, to: end, block, n: 4, mm: stepsTotal(hour), snow: hour.every((r) => isNum(r.snow)) ? hour.reduce((a, r) => a + r.snow, 0) : null });
    else out.push({ from: s.t - STEP_MS, to: s.t, block, n: 1, mm: s.mm, snow: s.snow });
  }
  return out;
}
// Tuile de pluie de Balade (16/12/2026, maquette maquettes/balade-pluie-compacte.html, choix C2) : l'heure du départ puis les suivantes,
// en heures entières du lieu { from, to, quarters (4 pas), block, mm, snow, past }. block : l'heure n'est connue qu'en entier (ou sèche),
// même règle que walkCells. past : part de la première heure déjà écoulée au départ (0 à 1). Pas manquant : mm null, jamais 0.
export function walkAhead(rows, start, isHourEnd, count = AHEAD_HOURS) {
  const HOUR = 4 * STEP_MS, split = splitHours(rows), byT = new Map((rows ?? []).map((r) => [r.t, r]));
  const first = (Math.floor(start / STEP_MS) + 1) * STEP_MS; // fin du quart d'heure du départ
  const end = [0, 1, 2, 3].map((k) => first + k * STEP_MS).find(isHourEnd);
  if (!end) return [];
  return Array.from({ length: count }, (_, i) => {
    const to = end + i * HOUR, from = to - HOUR;
    const quarters = [1, 2, 3, 4].map((k) => byT.get(from + k * STEP_MS) ?? { t: from + k * STEP_MS, mm: null });
    const known = quarters.every((q) => isNum(q.mm));
    return {
      from, to, quarters, block: known && !quarters.some((q) => split.has(modelHour(q.t))), mm: stepsTotal(quarters),
      snow: quarters.every((q) => isNum(q.snow)) ? quarters.reduce((a, q) => a + q.snow, 0) : null,
      past: Math.max(0, (start - from) / HOUR),
    };
  });
}
// Cumuls à écrire : les quarts d'heure qui se suivent additionnés, chaque heure en bloc à part. Sans bloc pluvieux : un seul cumul (exact).
export function walkSums(cells) {
  const apart = cells.some((c) => c.block && c.mm > 0), out = [];
  for (const c of cells) {
    const last = out.at(-1);
    if (last && (!apart || (!c.block && !last.block))) { last.to = c.to; last.mm = isNum(last.mm) && isNum(c.mm) ? last.mm + c.mm : null; }
    else out.push({ from: c.from, to: c.to, mm: isNum(c.mm) ? c.mm : null, block: c.block });
  }
  return out.map(({ from, to, mm }) => ({ from, to, mm: mm === null ? null : Math.round(mm * 10) / 10 }));
}
export const isSnowStep = (s) => isNum(s?.snow) && isSnowCm(s.snow * 4);
// Pluie, neige ou les deux (14/12/2026, demandé : « Au plus quelques gouttes » par neige faible) : eau totale `mm`, neige `cm` (même modèle),
// types de temps `codes`. Dès 0,1 cm de neige : « snow » si au moins 90 % de l'eau tombe en neige (1 mm d'eau ≈ 0,7 cm, SNOW_CM_PER_MM),
// sinon « mixed ». Moins de neige : d'après les types de temps annoncés (≥ 51) : tous de neige = « snow », une partie = « mixed ».
export const SNOW_SHARE = 0.9;
export function precipKind(mm, cm, codes = []) {
  if (isSnowCm(cm)) return isNum(mm) && cm / SNOW_CM_PER_MM < SNOW_SHARE * mm ? "mixed" : "snow";
  const wet = codes.filter((c) => isNum(c) && c >= DROPS_CODE);
  const sn = wet.filter((c) => SNOW_CODES.includes(c)).length;
  return !wet.length || !sn ? "rain" : sn === wet.length ? "snow" : "mixed";
}
export const DROPS_WORDS = { rain: "Au plus quelques gouttes", snow: "Au plus quelques flocons", mixed: "Au plus quelques gouttes ou flocons" };
// Gouttes ou flocons ET probabilité d'au moins RISK_PCT (02/01/2027, demandé : « Au plus quelques gouttes » au-dessus de 82 à 100 %) :
// « Quelques gouttes, pluie probable », sans « au plus », qui dirait le contraire.
export const dropsRisk = (kind, pct) => `${capFirst(DROPS_WORDS[kind].replace(/^Au plus /, ""))}, ${kind === "snow" ? "neige" : "pluie"} ${probWord(pct)}`;
const sumOf = (steps, k) => steps.reduce((a, s) => a + (isNum(s[k]) ? s[k] : 0), 0);
export const stepsKind = (steps, extraCodes = []) => precipKind(sumOf(steps, "mm"), sumOf(steps, "snow"), [...steps.map((s) => s.code), ...extraCodes]);

// Quelques gouttes dans une partie des pas (15/12/2026) : « sec » = 0 mm, jamais « moins de 0,1 mm par quart d'heure » (0,3 mm dans une heure
// partagée en quatre passait pour sec). Le type de temps d'un quart d'heure est celui de l'heure, recopié (mesuré le 15/12/2026, AROME) : il ne
// compte que si l'heure annonce de la bruine ou de la pluie sans aucun mm ; sinon, ce sont ses autres quarts d'heure qu'il décrit.
export function dropsIn(part, steps) {
  const wetHours = new Set(steps.filter((s) => s.mm > 0).map((s) => modelHour(s.t)));
  return part.some((s) => s.mm > 0 || (isNum(s.code) && s.code >= DROPS_CODE && !wetHours.has(modelHour(s.t))));
}

// Résumé de la neige du tableau des 24 h (14/12/2026, maquette maquettes/neige-evidence.html, choix B) : sur les cm affichés (arrondis
// au dixième), heures à 0,1 cm ou plus. hours : [{ start, snow }] dans l'ordre. Renvoie null sans neige, sinon
// { from, to (fin de la dernière heure de neige), cm (somme des valeurs affichées), partial (une heure inconnue au milieu : « au moins »),
//   pauses [{ from, to }] (heures sans neige entre deux heures de neige), peak { from, to, cm } (première suite d'heures au maximum),
//   open (la neige va jusqu'à la dernière ligne : peut-être au-delà) }.
export function snowSummary(hours) {
  const cm = (h) => (isNum(h.snow) ? Math.round(h.snow * 10) / 10 : null);
  const idx = hours.map((h, i) => (cm(h) >= 0.1 ? i : -1)).filter((i) => i >= 0);
  if (!idx.length) return null;
  const a = idx[0], b = idx.at(-1), span = hours.slice(a, b + 1);
  let total = 0, partial = false;
  const pauses = [];
  for (const h of span) {
    const v = cm(h);
    if (v === null) { partial = true; continue; }
    if (v >= 0.1) { total += v; continue; }
    const p = pauses.at(-1);
    if (p && p.to === h.start) p.to = h.start + HOUR_MS; else pauses.push({ from: h.start, to: h.start + HOUR_MS });
  }
  const top = Math.max(...idx.map((i) => cm(hours[i])));
  const p0 = idx.find((i) => cm(hours[i]) === top);
  let p1 = p0; while (p1 + 1 < hours.length && cm(hours[p1 + 1]) === top) p1++;
  return { from: hours[a].start, to: hours[b].start + HOUR_MS, cm: Math.round(total * 10) / 10, partial, pauses,
    peak: { from: hours[p0].start, to: hours[p1].start + HOUR_MS, cm: top }, open: b === hours.length - 1 };
}

const WORDS = {
  rain: { noun: "pluie", verb: "Il pleut", unit: "mm/h", fact: "Pluie la plus forte" },
  snow: { noun: "neige", verb: "Il neige", unit: "cm/h", fact: "Neige la plus forte" },
};

// Verdict. Niveaux : go, caution, short, light, wait, shower, mixed, no, storm, ice, unknown.
// `now` est le début de la fenêtre (maintenant, ou le départ décalé de quelques heures) ; ctx.depart = « 20:54 » quand le départ est décalé,
// ctx.departTomorrow = ce départ tombe le lendemain (« Départ demain à 14:00 : »).
export function walkAdvice(rows, ctx = {}, now = Date.now()) {
  const { prob = null, probModel = null, depth = null, uv = null, depart = null, departTomorrow = false, observedWet = false, nowCode = null, fmtTime = null } = typeof ctx === "number" || ctx === null ? { prob: ctx } : ctx; // ancienne signature : (rows, prob, now)
  const later = depart !== null;
  const nowWord = later ? null : nowWetWord(nowCode); // ce qui tombe maintenant selon le haut de l'écran : ne vaut que pour un départ maintenant
  const steps = windowSteps(rows, now);
  if (steps.length < MIN_STEPS || steps.some((s) => s.mm === null)) {
    return { level: "unknown", title: "Je ne sais pas", text: "Les prévisions à 15 minutes sont incomplètes pour votre position : impossible de conclure. Regardez le ciel, ou consultez le tableau des prochaines heures.", steps, facts: [], remarks: [], kind: "rain" };
  }
  const info = steps.map(stepKind);
  const lvl = info.map((i) => i.level);
  const wet = lvl.map((l) => l > 0);
  const anyWet = wet.some(Boolean);
  const kind = info.some((i) => i.kind === "freezing") ? "freezing" : info.some((i) => i.kind === "snow") ? "snow" : "rain";
  const W = WORDS[kind === "snow" ? "snow" : "rain"];
  const maxLvl = Math.max(...lvl);
  // Intensité des quarts d'heure pluvieux, du plus faible au plus fort (10/12/2026, demandé) : « faible à modérée », comme sur Ici et Ailleurs.
  // Avant : le seul quart d'heure le plus fort qualifiait toute l'heure (« la pluie modérée dure toute l'heure » pour 0,8 mm).
  const minLvl = Math.min(...lvl.filter((l) => l > 0)), power = `${LEVEL_WORD[minLvl] ?? ""}${minLvl < maxLvl ? ` à ${LEVEL_WORD[maxLvl]}` : ""}`;
  // orage : modèle principal (code du pas) ou choix automatique (s.storm, voir stormAt)
  const stormBy = [...new Set(steps.flatMap((s) => s.storm?.by ?? (STORM_CODES.includes(s.code) ? [s.src?.code ?? null] : [])))];
  const thunder = stormBy.length > 0;
  const hail = steps.some((s) => s.storm?.hail || HAIL_CODES.includes(s.code));
  const mainModel = steps.find((s) => s.src?.code)?.src.code ?? null;
  const mmSum = steps.reduce((a, s) => a + s.mm, 0), snowSum = steps.reduce((a, s) => a + (isNum(s.snow) ? s.snow : 0), 0);
  const peak = kind === "snow" ? Math.max(...steps.map((s) => (isNum(s.snow) ? s.snow : s.mm * SNOW_CM_PER_MM))) * 4 : mmPerHour(Math.max(...steps.map((s) => s.mm)));
  const remarks = walkRemarks(steps, { depth, uv, wet: anyWet, now });
  const facts = [];
  // pic : neige seulement (cm/h, que la frise en mm d'eau ne montre pas) ; pour la pluie, retiré le 09/12/2026 (audit, choix de l'utilisateur) :
  // « 0,8 mm/h » se comparait à tort aux bâtons en mm par quart d'heure, et la frise montre déjà le pic.
  if (maxLvl > 0 && kind === "snow") facts.push(`${W.fact} : ${peak < 10 ? fr1(peak) : Math.round(peak)} ${W.unit} (${LEVEL_WORD[maxLvl]}).`);
  // cumul de pluie : à droite du titre de la frise depuis le 09/12/2026 (« total 0,4 mm », stepsTotal) ; la neige en cm reste ici, s'il y en a.
  // Somme des quarts d'heure de la frise (souvent 5, soit 1 h 15 : tous ceux qui touchent l'heure suivant le départ), d'où « approximatif ».
  if (kind === "snow" && snowSum > 0) facts.push(`Cumul de neige approximatif dans l'heure qui suit le départ : ${fr1(snowSum)} cm.`);
  // probabilité : plus dans les faits depuis le 08/12/2026, elle est dans la tuile humidité | pluie (walkui.js, humProbTile)
  const danger = remarks.some((r) => r.sev === "danger");
  const out = (level, title, text) => ({ level, title, text: later ? `Départ ${departTomorrow ? "demain " : ""}à ${depart} : ${text}` : text, steps, facts, remarks, kind });

  if (kind === "freezing") return out("ice", "Pluie verglaçante : ne sortez pas", "Les modèles annoncent de la pluie ou de la bruine verglaçante dans l'heure qui suit : chaussées et trottoirs deviennent une patinoire. La sortie est déconseillée.");
  if (thunder) {
    // qui l'annonce : dit honnêtement quand seul le choix automatique voit l'orage et pas le modèle principal
    const named = stormBy.filter(Boolean);
    const onlyOther = mainModel && !named.includes(mainModel);
    const nm = (x) => (x === FALLBACK_MODEL ? "le choix automatique d'Open-Meteo" : modelShort(x)); // avec l'article, dans une phrase
    const who = !named.length ? "Les modèles annoncent" : named.length > 1 ? `${capFirst(named.map(nm).join(" et "))} annoncent` : `${capFirst(nm(named[0]))} annonce`;
    const res = out("storm", "Orage possible : restez à l'abri", `${who} de l'orage${hail ? ", avec risque de grêle," : ""} dans l'heure qui suit${onlyOther ? ` (${modelShort(mainModel)} n'en prévoit pas)` : ""}. Ne partez pas vous promener, surtout en terrain découvert ou sous les arbres.`);
    return { ...res, storm: { by: named, main: mainModel, onlyOther: Boolean(onlyOther) } };
  }
  if (!anyWet) {
    // Bruine ou gouttes annoncées sans cumul notable (type de temps ≥ 51, ou un peu d'eau sous le seuil de 0,1 mm par quart d'heure) :
    // jamais « sec » (même règle que l'écran d'accueil, 26/11/2026 : bruine vécue un matin où tout était « au vert »).
    const drops = steps.some((s) => s.mm > 0 || (isNum(s.code) && s.code >= DROPS_CODE));
    // Probabilité de l'heure de départ (13/12/2026, analyse d'Astra, maquette maquettes/balade-verdict-proba.html, choix A) :
    // 0 mm mais au moins RISK_PCT : jamais « Sec dans l'heure » en vert, même règle et mêmes mots qu'Ici (« Sec, mais pluie possible / probable »).
    // Modèles nommés seulement s'ils diffèrent (mm d'un modèle, probabilité d'un autre) ; probabilité absente : rien de déduit.
    const risky = isNum(prob) && prob >= RISK_PCT, pct = risky ? `${Math.round(prob)}\u00a0%` : "";
    const probTail = risky ? ` Probabilité de pluie\u00a0: ${pct}.` : "";
    const dk = drops ? stepsKind(steps) : "rain"; // « quelques flocons » quand c'est de la neige (14/12/2026)
    // Le haut de l'écran annonce de la bruine ou de la pluie, les quarts d'heure à venir non (02/01/2027, demandé : « bruine faible ou sec
    // dans l'heure ? Il faudrait savoir ») : jamais vert. Orage ou verglas à l'instant : orange.
    const nowText = nowWord ? `${weatherInfo(nowCode).label} en ce moment selon les modèles` : "", then = risky ? `pluie ${probWord(prob)} (${pct})` : "sec";
    if (nowWord && (STORM_CODES.includes(nowCode) || FREEZING_CODES.includes(nowCode))) return out("caution", `${nowWord}, puis ${drops ? DROPS_WORDS[dk].toLowerCase() : then}`, `${nowText}. ${STORM_CODES.includes(nowCode) ? "Attendez que l'orage se soit éloigné avant de partir." : "Chaussées et trottoirs peuvent rester verglacés : mieux vaut attendre."}${probTail}`);
    if (danger && nowWord && !drops) return out("caution", `${nowWord}, puis des conditions difficiles`, `${nowText}, puis aucune précipitation prévue dans l'heure qui suit.${probTail}`);
    if (danger) return out("caution", "Pas de pluie, mais des conditions difficiles", `${drops ? (dk === "rain" ? "Au plus quelques gouttes ou un peu de bruine dans l'heure qui suit" : `${DROPS_WORDS[dk]} dans l'heure qui suit`) : "Aucune précipitation prévue dans l'heure qui suit"}.${probTail}`);
    if (nowWord && !drops) return out("light", `${nowWord}, puis ${then}`, `${nowText}, puis aucune précipitation prévue dans l'heure qui suit. La fin n'est pas connue à la minute près\u00a0: prenez de quoi vous couvrir.${probTail}`);
    if (observedWet && !drops) return out("light", "Rien de prévu, mais observé à proximité", `Les modèles ne prévoient aucune précipitation dans l'heure qui suit, mais une station d'aéroport proche en signale en ce moment (ci-dessous) : prévoyez une veste.${probTail}`);
    if (drops) return out("light", risky ? `${dropsRisk(dk, prob)} (${pct})` : DROPS_WORDS[dk], `Les modèles annoncent ${{ rain: "un peu de bruine ou quelques gouttes", snow: "un peu de neige ou quelques flocons", mixed: "quelques gouttes ou flocons" }[dk]} dans l'heure qui suit, sans cumul notable. Rien qui empêche de marcher ; une veste suffit.${probTail}`);
    if (risky) {
      const named = mainModel && probModel && mainModel !== probModel && ![mainModel, probModel].includes(FALLBACK_MODEL);
      return out("light", `Sec, mais pluie ${probWord(prob)} (${pct})`, named
        ? `${modelShort(mainModel)} ne prévoit aucune précipitation dans l'heure qui suit, mais ${modelShort(probModel)} donne ${pct} de probabilité. Une averse ou de la bruine reste possible\u00a0: prenez de quoi vous couvrir.`
        : `Aucune précipitation prévue dans l'heure qui suit, mais la probabilité de pluie est de ${pct}. Une averse ou de la bruine reste possible\u00a0: prenez de quoi vous couvrir.`);
    }
    return out("go", "Sec dans l'heure", "Aucune précipitation prévue dans l'heure qui suit. Vous pouvez partir vous promener.");
  }

  const first = wet.indexOf(true), last = wet.lastIndexOf(true);
  const waitMin = minutes(steps[first].t - STEP_MS - now);                       // minutes avant le début
  const endMin = last <= steps.length - 3 ? minutes(steps[last].t - now) : null; // minutes avant la fin, si elle finit dans l'heure
  const runs = wet.reduce((n, w, i) => n + (w && (i === 0 || !wet[i - 1]) ? 1 : 0), 0);
  const snow = kind === "snow";
  // Minutes seulement si la limite tombe dans une heure à vrais quarts d'heure ; heure en bloc : « vers 16:00 » (15/12/2026, demandé).
  // fmtTime absent : toujours en minutes. Après la pluie, un reste sous le seuil se dit : « puis au plus quelques gouttes ».
  const split = splitHours(rows), inBlock = (i) => Boolean(fmtTime) && !split.has(modelHour(steps[i].t));
  const startHm = inBlock(first) ? fmtTime(steps[first].t - STEP_MS) : null, endHm = endMin !== null && inBlock(last) ? fmtTime(steps[last].t) : null;
  const arrives = startHm ? `vers ${startHm}` : `dans environ ${waitMin} min`;
  const rest = steps.slice(last + 1), tail = endMin !== null && dropsIn(rest, steps) ? `, puis ${DROPS_WORDS[stepsKind(rest)].toLowerCase()}` : "";
  const gear = snow ? "des vêtements chauds et imperméables, des chaussures adaptées" : "un imperméable";

  if (maxLvl === 1) {
    const when = first === 0 ? `Une ${W.noun} faible est prévue` : `Une ${W.noun} faible arrive ${arrives}`;
    const end = endMin !== null ? `${endHm ? ` jusque vers ${endHm}` : `, jusqu'à environ ${endMin} min`}${tail}` : "";
    return snow
      ? out("light", "Quelques flocons : bien couvert, ça passe", `${when}${end}. Avec ${gear}, la promenade reste agréable.`)
      : out("light", "Petite pluie : l'imper suffit", `${when}${end}. Avec un imperméable ou un parapluie, la promenade reste agréable ; sans, vous serez vite humide.`);
  }
  if (runs >= 2) return out("mixed", snow ? "Des chutes de neige qui se succèdent" : "Des averses qui se succèdent", `${snow ? "Neige" : "Pluie"} ${power} par moments, avec des pauses courtes. ${snow ? "Vous serez sous la neige à un moment ou à un autre" : "Vous serez mouillé à un moment ou à un autre"} : prévoyez ${gear}, ou restez à l'abri.`);
  if (first > 0 && waitMin >= 30) {
    const back = Math.max(5, roundDown5(waitMin / 2));
    return out("short", "Oui, mais restez près de chez vous", `${nowWord || dropsIn(steps.slice(0, first), steps) ? `${DROPS_WORDS[stepsKind(steps.slice(0, first), nowWord ? [nowCode] : [])]} ${startHm ? `jusque vers ${startHm}` : `pendant environ ${waitMin} min`}` : `Le sec tient ${startHm ? `jusque vers ${startHm}` : `environ ${waitMin} min`}`}, puis ${snow ? "de la neige" : "une pluie"} ${power} arrive. Prévoyez une balade courte (aller-retour d'environ ${back} min) ou emportez ${gear}.`);
  }
  if (first === 0 && endMin !== null) return out("wait", "Mieux vaut attendre un peu", `${W.verb} ${later ? "au départ" : "en ce moment"} (${W.noun} ${power}), mais ça se termine ${endHm ? `vers ${endHm}` : `dans environ ${endMin} min`}${tail}. Attendez la fin avant de partir.`);
  if (first > 0 && endMin !== null) return out("shower", snow ? "Une chute de neige va passer" : "Une averse va passer", `${snow ? "Une neige" : "Une pluie"} ${power} passe ${startHm || endHm ? `de ${fmtTime(steps[first].t - STEP_MS)} à ${fmtTime(steps[last].t)} environ` : `dans environ ${waitMin} à ${endMin} min`}${tail}. Partez après, ou restez à l'abri pendant ce temps.`);
  const start = first === 0 ? W.verb : `${snow ? "La neige commence" : "La pluie commence"} ${arrives}`;
  return out("no", snow ? "Il va neiger toute l'heure" : "Vous allez prendre la sauce", `${start}, et ${snow ? "la neige" : "la pluie"} ${power} dure toute l'heure à venir. Reportez la promenade, ou sortez équipé (${gear}, et un abri en vue).`);
}
