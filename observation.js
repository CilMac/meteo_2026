// Pression MESURÉE à la station la plus proche : en Europe, service commun des météos nationales (MeteoGate, plus bas) ; ailleurs et en
// secours, dernier message METAR (observation d'aviation) lu via l'Iowa Environmental Mesonet (domaine public, attribution souhaitée).
// La position n'est envoyée à aucun des deux : on demande les stations d'un grand rectangle ou d'un pays, et la plus proche est choisie ici. Rien n'est inventé : sans station proche et récente, l'appelant garde la valeur du modèle.

import { timed, seconds, TIMEOUTS } from "./net.js?v=26ccf5e2";

// Deux adresses du même service (01/01/2027). L'adresse historique, surchargée, redirige vers la nouvelle (Cloudflare) sans l'autorisation
// (CORS) qu'exige un navigateur : toute lecture y échouait. La nouvelle passe en premier, l'historique reste en secours.
export const IEM_HOSTS = ["https://iem.weather.im", "https://mesonet.agron.iastate.edu"];
const IEM_CURRENTS = "/api/1/currents.json";
export const SWITCH_AFTER = 0.6; // sans réponse à 60 % du délai, l'autre adresse est essayée en parallèle, dans le même délai total
export const OBS_MAX_KM = 100;                 // au-delà, la pression d'une station n'est plus celle d'ici
export const OBS_MAX_AGE_MS = 3 * 60 * 60 * 1000; // un METAR a une heure ; au-delà de 3 h, la station est considérée muette
export const OBS_CACHE_MS = 10 * 60 * 1000;
const INHG_TO_HPA = 33.8639;
const isNum = (v) => typeof v === "number" && Number.isFinite(v);

export class ObsError extends Error {
  constructor(kind, message, status = null) { super(message); this.kind = kind; this.status = status; }
}
// Stations injoignables (à ne pas confondre avec « aucune station proche ») : genres d'erreur de lecture.
export const isUnreachable = (kind) => ["network", "timeout", "http", "format"].includes(kind);

let iemHost = 0; // adresse en service, gardée jusqu'à la fermeture de l'appli ; au lancement : la nouvelle
export const resetIemHost = () => { iemHost = 0; }; // tests
// Lit `path` à l'adresse en service ; si elle est en panne ou trop lente, essaie une fois l'autre, gardée ensuite si elle répond.
// « Trop de demandes » (429) ne fait pas basculer : c'est le même service derrière les deux adresses. parse(res) : lecture du corps.
function readIem(path, parse, { fetchImpl, timeoutMs, fallback = true }) {
  const first = iemHost, other = 1 - first;
  return timed(timeoutMs, (signal) => {
    const ask = async (i) => {
      let res;
      try { res = await fetchImpl(IEM_HOSTS[i] + path, { signal }); } catch (e) { throw new ObsError("network", `Stations injoignables (réseau) : ${e.message}`); }
      if (!res.ok) throw new ObsError("http", `Le service des stations a répondu HTTP ${res.status}`, res.status);
      return parse(res);
    };
    if (!fallback) return ask(first);
    return new Promise((resolve, reject) => {
      let done = false, second = false, secondFailed = false, firstError = null;
      const trySecond = () => {
        if (second || signal.aborted) return;
        second = true;
        ask(other).then((v) => { if (!done) { done = true; iemHost = other; resolve(v); } }, () => { secondFailed = true; if (firstError) reject(firstError); });
      };
      const timer = setTimeout(trySecond, timeoutMs * SWITCH_AFTER);
      ask(first).then((v) => { clearTimeout(timer); done = true; resolve(v); }, (e) => {
        clearTimeout(timer); firstError = e;
        if (e.status === 429 || secondFailed) reject(e); else trySecond();
      });
    });
  }, () => new ObsError("timeout", `Le service des stations ne répond pas (aucune réponse en ${seconds(timeoutMs)})`));
}

export function distanceKm(lat1, lon1, lat2, lon2) {
  const rad = Math.PI / 180, dLat = (lat2 - lat1) * rad, dLon = (lon2 - lon1) * rad;
  const a = Math.sin(dLat / 2) ** 2 + Math.cos(lat1 * rad) * Math.cos(lat2 * rad) * Math.sin(dLon / 2) ** 2;
  return 6371 * 2 * Math.asin(Math.min(1, Math.sqrt(a)));
}

// QNH en hPa : « Q1013 » du message METAR (valeur telle que publiée), sinon l'altimètre en pouces de mercure converti.
export function qnhHpa(row) {
  const m = /\bQ(\d{4})\b/.exec(typeof row?.raw === "string" ? row.raw : "");
  if (m) { const v = Number(m[1]); if (v >= 850 && v <= 1100) return v; }
  return isNum(row?.alti) && row.alti > 25 && row.alti < 32.5 ? Math.round(row.alti * INHG_TO_HPA) : null;
}

// Station la plus proche qui a une pression récente, dans la limite de distance ; null sinon.
export function pickStation(rows, lat, lon, { now = Date.now(), maxKm = OBS_MAX_KM, maxAgeMs = OBS_MAX_AGE_MS } = {}) {
  const found = [];
  for (const r of Array.isArray(rows) ? rows : []) {
    if (!isNum(r?.lat) || !isNum(r?.lon) || typeof r.station !== "string") continue;
    const hpa = qnhHpa(r), at = Date.parse(r.utc_valid);
    if (hpa === null || !Number.isFinite(at) || now - at > maxAgeMs || at - now > 10 * 60 * 1000) continue;
    const km = distanceKm(lat, lon, r.lat, r.lon);
    if (km <= maxKm) found.push({ station: r.station, name: typeof r.name === "string" ? stationName(r.name) : r.station, km, hpa, at });
  }
  found.sort((a, b) => a.km - b.km);
  return found[0] ?? null;
}

// « de » devant un nom de station : d'Avignon, du Mans, des Éplatures, de La Rochelle, de Nancy (23/12/2026).
// « h » : aspiré par défaut (de Hambourg), sauf Hyères ; « y » devant une voyelle : de Yakushima.
export function ofStation(name) {
  const n = String(name ?? "");
  if (/^le\s/i.test(n)) return `du ${n.slice(3)}`;
  if (/^les\s/i.test(n)) return `des ${n.slice(4)}`;
  const bare = n.normalize("NFD").replace(/[\u0300-\u036f]/g, "");
  return /^([aeiou\u0153\u00e6]|y[^aeiouy]|hyeres)/i.test(bare) ? `d'${n}` : `de ${n}`;
}

const cache = new Map();
// Dernières observations d'un pays (réseau « FR__ASOS » pour la France), gardées 10 minutes : une seule lecture, partagée même en cours, sert à la pression
// et aux orages observés. Les pays à réseaux par région (Canada, États-Unis…) ne sont pas couverts.
async function networkRows(countryCode, { fetchImpl, now, timeoutMs }) {
  if (!/^[A-Z]{2}$/.test(countryCode ?? "")) throw new ObsError("country", "Pays inconnu : pas de réseau de stations à interroger.");
  const network = `${countryCode}__ASOS`;
  let hit = cache.get(network);
  if (!hit || now - hit.at > OBS_CACHE_MS) {
    // Délai court : la vue « Lieu actuel » attend cette mesure ; sans réponse à temps, elle garde la valeur du modèle (« ≈ »).
    const mine = { at: now, data: readIem(`${IEM_CURRENTS}?${new URLSearchParams({ network })}`, async (res) => {
      let body;
      try { body = await res.json(); } catch { throw new ObsError("format", "Réponse du service des stations illisible"); }
      if (!Array.isArray(body?.data)) throw new ObsError("format", "Réponse du service des stations inattendue");
      return body.data;
    }, { fetchImpl, timeoutMs }) };
    hit = mine;
    cache.set(network, mine);
    mine.data.catch(() => { if (cache.get(network) === mine) cache.delete(network); }); // échec : rien n'est gardé
  }
  return hit.data;
}
// Mesures des services météo nationaux d'Europe, réunies par EUMETNET (MeteoGate, licence CC BY 4.0) : pression au niveau de la mer, en
// général toutes les heures (01/01/2027). Lecture faite en même temps que celle de l'IEM, qui sert de secours (et donne orages et pluie).
// La position n'est pas envoyée : seulement un rectangle aux degrés entiers, assez large pour contenir toute station à moins de OBS_MAX_KM.
export const EU_HOST = "https://api.meteogate.eu/eu-eumetnet-surface-observations/collections/observations";
const EU_PARAM = "air_pressure_at_mean_sea_level:0.0:point:PT0S";
export const EU_ZONE = { south: 34, north: 72, west: -25, east: 35 };
export const EU_MAX_AGE_MS = 2 * 60 * 60 * 1000; // mesure horaire : au-delà de 2 h, l'IEM est préféré
export const EU_NEAR_KM = 50;                    // station européenne plus loin : celle de l'IEM est prise si elle est plus proche
const EU_HOURS = 6;                              // assez pour le dernier relevé (2 h au plus) et celui d'environ 3 h avant
export function euBox(lat, lon) {
  if (!isNum(lat) || !isNum(lon) || lat < EU_ZONE.south || lat > EU_ZONE.north || lon < EU_ZONE.west || lon > EU_ZONE.east) return null;
  const s = Math.floor(lat), w = Math.floor(lon);
  const dLon = Math.ceil(OBS_MAX_KM / (111 * Math.cos((s + 2) * Math.PI / 180)));
  return { west: w - dLon, south: s - 1, east: w + 1 + dLon, north: s + 2 };
}
// « SAINT_DIZIER » → « Saint-Dizier » ; les noms français sont publiés sans accents : ceux des stations connues sont rétablis.
const FR_WORDS = { aeroport: "aéroport", alencon: "Alençon", amberieu: "Ambérieu", bale: "Bâle", bear: "Béar", beaucouze: "Beaucouzé", besancon: "Besançon",
  beziers: "Béziers", bihoue: "Bihoué", boutheon: "Bouthéon", chambery: "Chambéry", chateaudun: "Châteaudun", chateauroux: "Châteauroux", deols: "Déols",
  etienne: "Étienne", evreux: "Évreux", exupery: "Exupéry", gueret: "Guéret", hyeres: "Hyères", ile: "Île", lanveoc: "Lanvéoc", macon: "Mâcon", marce: "Marcé",
  meaulte: "Méaulte", mez: "Mézières", merignac: "Mérignac", montelimar: "Montélimar", nimes: "Nîmes", orleans: "Orléans", pte: "Pointe", sete: "Sète", tille: "Tillé" };
export function euStationName(raw, id = "") {
  let n = String(raw ?? "").replace(/_/g, " ").replace(/\s+/g, " ").trim();
  if (!n) return null;
  if (n === n.toUpperCase()) {
    n = n.toLowerCase().replace(/\p{L}+/gu, (w, at) => (at > 0 && SMALL_WORDS.has(w) ? w : w[0].toUpperCase() + w.slice(1)));
  }
  if (!/^0-250-/.test(id)) return n;
  return n.replace(/\p{L}+/gu, (w) => FR_WORDS[w.toLowerCase()] ?? w).replace(/\b(?:Saint|St) (?=\p{L})/gu, "Saint-").replace(/Ploumanac H$/, "Ploumanac'h").replace(/Île de Re$/, "Île de Ré");
}
// Réponse CoverageJSON (une station, ou une collection) → la station la plus proche ayant une mesure récente, avec ses relevés ; null sinon.
export function pickEuStation(body, names, lat, lon, { now = Date.now(), maxKm = OBS_MAX_KM, maxAgeMs = EU_MAX_AGE_MS } = {}) {
  let best = null;
  for (const c of Array.isArray(body?.coverages) ? body.coverages : [body]) {
    const ax = c?.domain?.axes, la = ax?.y?.values?.[0], lo = ax?.x?.values?.[0], id = c?.["metocean:wigosId"], name = names.get(id);
    const unit = (c?.parameters ?? body?.parameters)?.[EU_PARAM]?.unit?.symbol;
    const values = c?.ranges?.[EU_PARAM]?.values, times = ax?.t?.values;
    if (!isNum(la) || !isNum(lo) || !name || !Array.isArray(values) || !Array.isArray(times) || (unit?.value ?? unit ?? "hPa") !== "hPa") continue;
    const km = distanceKm(lat, lon, la, lo);
    if (km > maxKm || (best && km >= best.km)) continue;
    const history = times.map((t, i) => ({ at: Date.parse(t), hpa: isNum(values[i]) ? Math.round(values[i]) : null }))
      .filter((h) => Number.isFinite(h.at) && h.hpa >= 850 && h.hpa <= 1100 && h.at - now <= 10 * 60 * 1000).sort((a, b) => a.at - b.at);
    const last = history.at(-1);
    if (last && now - last.at <= maxAgeMs) best = { station: id, name, km, hpa: last.hpa, at: last.at, source: "eu", history };
  }
  return best;
}
const euCache = new Map();
function euRead(box, { fetchImpl, now, timeoutMs }) {
  const key = Object.values(box).join();
  let hit = euCache.get(key);
  if (!hit || now - hit.at > OBS_CACHE_MS) {
    const { west: w, south: s, east: e, north: n } = box;
    const since = `${new Date(now - EU_HOURS * 3600000).toISOString().slice(0, 13)}:00:00Z`;
    const url = (path, q) => `${EU_HOST}${path}?${new URLSearchParams({ ...q, "parameter-name": EU_PARAM })}`;
    const data = timed(timeoutMs, (signal) => {
      const ask = async (u) => {
        let res, body;
        try { res = await fetchImpl(u, { signal }); } catch (err) { throw new ObsError("network", `Service européen injoignable (réseau) : ${err.message}`); }
        try { body = await res.json(); } catch { body = null; }
        if (res.status === 404 && typeof body?.detail === "string") return null; // réponse normale du service : rien dans ce rectangle
        if (!res.ok) throw new ObsError("http", `Le service européen a répondu HTTP ${res.status}`, res.status);
        if (!body) throw new ObsError("format", "Réponse du service européen illisible");
        return body;
      };
      // deux lectures : les mesures ne portent que le numéro des stations, la liste donne leur nom
      return Promise.all([ask(url("/area", { coords: `POLYGON((${w} ${s},${e} ${s},${e} ${n},${w} ${n},${w} ${s}))`, datetime: `${since}/..` })),
        ask(url("/locations", { bbox: [w, s, e, n].join() }))]);
    }, () => new ObsError("timeout", `Le service européen ne répond pas (aucune réponse en ${seconds(timeoutMs)})`))
      .then(([body, list]) => {
        if (body && list && (!(Array.isArray(body.coverages) || body.domain) || !Array.isArray(list.features))) throw new ObsError("format", "Réponse du service européen inattendue");
        return { body, names: new Map((list?.features ?? []).map((f) => [f?.id, euStationName(f?.properties?.name, f?.id)])) };
      });
    hit = { at: now, data };
    euCache.set(key, hit);
    data.catch(() => { if (euCache.get(key) === hit) euCache.delete(key); }); // échec : rien n'est gardé
  }
  return hit.data;
}
async function fetchEuPressure(latitude, longitude, box, opts) {
  const { body, names } = await euRead(box, opts);
  const best = body && pickEuStation(body, names, latitude, longitude, { now: opts.now });
  if (!best) throw new ObsError("none", `Aucune station européenne avec une mesure récente à moins de ${OBS_MAX_KM} km.`);
  return best;
}
async function fetchIemPressure({ latitude, longitude, countryCode }, opts) {
  const best = pickStation(await networkRows(countryCode, opts), latitude, longitude, { now: opts.now });
  if (!best) throw new ObsError("none", `Aucune station avec une mesure récente à moins de ${OBS_MAX_KM} km.`);
  return best;
}
// Pression mesurée la plus proche. En Europe : service européen d'abord, IEM en secours (lu en même temps).
// Service européen muet : l'attente s'arrête à 60 % du délai.
export async function fetchObservedPressure(place, { fetchImpl = fetch, now = Date.now(), timeoutMs = TIMEOUTS.pressure } = {}) {
  const opts = { fetchImpl, now, timeoutMs }, box = euBox(place.latitude, place.longitude);
  const settle = (p) => p.then((value) => ({ value }), (error) => ({ error }));
  const iemP = settle(fetchIemPressure(place, opts));
  const eu = box ? await settle(fetchEuPressure(place.latitude, place.longitude, box, { ...opts, timeoutMs: timeoutMs * SWITCH_AFTER })) : null;
  if (eu?.value && eu.value.km <= EU_NEAR_KM) return eu.value;
  const iem = await iemP;
  if (eu?.value) return iem.value && iem.value.km < eu.value.km ? iem.value : eu.value;
  if (iem.value) return iem.value;
  throw eu && isUnreachable(eu.error.kind) ? eu.error : iem.error; // un service muet l'emporte sur « aucune station proche »
}

// ── Tendance sur 3 heures (23/11/2026) ───────────────────────────────────────────────────────────────────────────────────────
// Pression mesurée par la MÊME station environ 3 h plus tôt. Les stations européennes et japonaises donnent le QNH au hPa entier : un
// écart affiché de 1 hPa peut n'être presque rien, il est donc dit « à peu près stable ». Sans relevé à l'heure voulue : pas de tendance.
const IEM_HISTORY = "/cgi-bin/request/asos.py";
export const TREND_MS = 3 * 60 * 60 * 1000;
export const TREND_TOLERANCE_MS = 30 * 60 * 1000; // relevé retenu : entre 2 h 30 et 3 h 30 avant le dernier
export const TREND_MIN_HPA = 2;                   // en dessous : « à peu près stable »

// Réponse CSV « station,valid,alti,metar » (heures UTC) → [{ at, hpa }], lignes illisibles ignorées.
export function parseHistory(csv, station) {
  const out = [];
  for (const line of String(csv ?? "").split(/\r?\n/)) {
    const m = /^([^,]+),(\d{4}-\d{2}-\d{2}) (\d{2}:\d{2}),([^,]*),(.*)$/.exec(line);
    if (!m || m[1] !== station) continue;
    const at = Date.parse(`${m[2]}T${m[3]}:00Z`), alti = Number.parseFloat(m[4]);
    const hpa = qnhHpa({ raw: m[5], alti: Number.isFinite(alti) ? alti : null });
    if (Number.isFinite(at) && hpa !== null) out.push({ at, hpa });
  }
  return out;
}
// Relevé le plus proche de « 3 h avant » ; null si aucun dans la tolérance.
export function pressureTrend(observed, history) {
  if (!observed || !isNum(observed.hpa) || !isNum(observed.at)) return null;
  const target = observed.at - TREND_MS;
  let past = null;
  for (const h of Array.isArray(history) ? history : []) {
    const gap = Math.abs(h.at - target);
    if (gap <= TREND_TOLERANCE_MS && (!past || gap < Math.abs(past.at - target))) past = h;
  }
  if (!past) return null;
  const delta = observed.hpa - past.hpa;
  return { hpa: past.hpa, at: past.at, delta, dir: delta >= TREND_MIN_HPA ? "up" : delta <= -TREND_MIN_HPA ? "down" : "steady" };
}
const historyCache = new Map();
// L'IEM refuse (429) deux demandes d'historique dans la même seconde (vérifié le 25/11/2026) : à l'ouverture, l'écran d'accueil et la page
// en font une chacun. Même station : lecture partagée, même en cours ; sinon chacune part à son tour (HISTORY_GAP_MS entre deux
// départs, 23/12/2026) ; en cas d'échec, une seule nouvelle tentative, un peu plus tard.
export const TREND_RETRY_MS = 2000;
export const HISTORY_GAP_MS = 2200; // mesuré le 23/12/2026 entre deux départs : 1,2 s refusé, 1,6 s une fois sur deux, 2 s accepté ; 2,2 s accepté aussi par la nouvelle adresse (01/01/2027)
let nextHistoryAt = 0;
function historyTurn(gapMs) {
  const t = Date.now(), at = gapMs ? Math.min(Math.max(t, nextHistoryAt), t + 5 * gapMs) : t; // borne : une horloge reculée ne bloque rien
  nextHistoryAt = at + gapMs;
  return at > t ? new Promise((r) => setTimeout(r, at - t)) : Promise.resolve();
}
const historyText = async (res) => {
  const csv = await res.text();
  if (!/^station,valid/.test(csv)) throw new ObsError("format", "Historique de la station illisible");
  return csv;
};
// Tendance de la station déjà choisie, ou null (relevé absent) ; lève ObsError si le service est illisible.
export async function fetchPressureTrend(observed, { fetchImpl = fetch, now = Date.now(), timeoutMs = TIMEOUTS.pressure, retryMs = TREND_RETRY_MS, gapMs = HISTORY_GAP_MS } = {}) {
  if (Array.isArray(observed?.history)) return pressureTrend(observed, observed.history); // service européen : relevés déjà reçus
  if (!observed || !/^[A-Z0-9]{3,8}$/.test(observed.station)) return null;
  const key = `${observed.station}|${observed.at}`;
  let hit = historyCache.get(key);
  if (!hit || now - hit.at > OBS_CACHE_MS) {
    const hours = Math.min(12, Math.ceil((now - observed.at + TREND_MS + TREND_TOLERANCE_MS) / 3600000) + 1);
    const q = `station=${observed.station}&data=alti&data=metar&hours=${hours}&tz=Etc/UTC&format=onlycomma&latlon=no&missing=null&trace=null&direct=no&report_type=3&report_type=4`;
    const path = `${IEM_HISTORY}?${q}`;
    const read = historyTurn(gapMs).then(() => readIem(path, historyText, { fetchImpl, timeoutMs })).catch(async (e) => {
      if (e.kind === "timeout") throw e;
      await new Promise((r) => setTimeout(r, retryMs)); // un 429 sans en-tête CORS se présente comme une panne de réseau
      await historyTurn(gapMs);
      return readIem(path, historyText, { fetchImpl, timeoutMs, fallback: false }); // les deux adresses viennent d'être essayées
    });
    hit = { at: now, history: read.then((csv) => parseHistory(csv, observed.station)) };
    historyCache.set(key, hit);
    hit.history.catch(() => { if (historyCache.get(key) === hit) historyCache.delete(key); }); // échec : rien n'est gardé
  }
  return pressureTrend(observed, await hit.history);
}
export const TREND_WORD = { up: "en hausse", down: "en baisse", steady: "à peu près stable" };
// « En hausse : +2 hPa depuis 16:00 (1023 hPa). » ; « À peu près stable depuis 16:00 (1024 hPa). »
export function trendText(trend, fmtTime) {
  if (!trend) return null;
  const since = `depuis ${fmtTime(trend.at)} (${trend.hpa}\u00a0hPa)`;
  if (trend.dir === "steady") return `À peu près stable ${since}.`;
  return `${trend.dir === "up" ? "En hausse : +" : "En baisse : −"}${Math.abs(trend.delta)}\u00a0hPa ${since}.`;
}

// Contenu de la fenêtre du baromètre : titre de tendance, lignes visibles (« now » et « past » légendent les aiguilles), explications repliées.
const trendHead = (t) => (!t ? null : t.dir === "steady" ? "À peu près stable" : `En ${t.dir === "up" ? "hausse" : "baisse"} de ${Math.abs(t.delta)}\u00a0hPa`);
const NOTE_WORDS = ["Mots du cadran", "indications traditionnelles, pour le décor. Une pression seule ne fait pas une prévision."];
function measuredPanel(observed, trend, fmtTime) {
  const eu = observed.source === "eu";
  return {
    trend: trendHead(trend),
    rows: [
      { key: "now", label: "Dernier relevé", time: fmtTime(observed.at), value: `${observed.hpa}\u00a0hPa` },
      ...(trend ? [{ key: "past", label: "Environ 3\u00a0h avant", time: fmtTime(trend.at), value: `${trend.hpa}\u00a0hPa` }] : []),
      { key: "place", label: `Station ${ofStation(observed.name)}`, time: "", value: `à ${Math.round(observed.km)}\u00a0km` },
    ],
    notes: [
      ...(trend ? [["Aiguilles", "noire, le dernier relevé ; dorée, environ 3 h plus tôt, à la même station."],
        ["Tendance", "en général, une hausse accompagne une amélioration et une baisse une dégradation, sans que ce soit une prévision. La plupart des stations arrondissent au hPa : 1 hPa d'écart est dit « à peu près stable »."]] : []),
      ["Mesure", `faite à la station météo ${eu ? "" : "d'aéroport "}la plus proche${eu ? "" : ` (${observed.station})`}, pas à l'emplacement exact.`],
      ["Niveau de la mer", eu ? "la valeur y est ramenée par le service météo qui gère la station." : "la valeur y est ramenée selon l'atmosphère standard (QNH). Elle peut différer d'environ 1 à 2 hPa de celle calculée avec la température réelle, surtout pour une station en altitude par temps froid ou chaud."],
      NOTE_WORDS,
      ["Source", eu ? "services météo nationaux d'Europe, réunis par EUMETNET (MeteoGate, licence CC BY 4.0) ; valeur arrondie au hPa." : "messages METAR, via l'Iowa Environmental Mesonet."],
    ],
  };
}

// Textes de la pression affichée : mesure d'une station (valeur seule, avec le détail dans l'info-bulle) ou, à défaut, valeur du modèle (« ≈ »).
// trend : tendance de cette mesure (jamais avec la valeur d'un modèle).
export function pressureDisplay(model, observed, fmtTime = (ms) => new Date(ms).toISOString().slice(11, 16), trend = null, unreachable = false) {
  if (observed) {
    const eu = observed.source === "eu";
    const detail = `${observed.name}${eu ? "" : ` (${observed.station})`}, à ${Math.round(observed.km)} km, relevé de ${fmtTime(observed.at)}`;
    return {
      hpa: observed.hpa, text: `${observed.hpa} hPa`, measured: true, trend: trend ?? null, trendText: trendText(trend, fmtTime),
      // QNH : pression de la station ramenée au niveau de la mer avec l'atmosphère STANDARD (pas la température réelle, contrairement
      // à la pression au niveau de la mer des modèles) ; l'écart reste faible en plaine, plus marqué en altitude par temps froid ou chaud.
      title: `Pression MESURÉE à la station (${eu ? "ramenée au niveau de la mer" : "QNH, ramenée au niveau de la mer selon l'atmosphère standard"}) : ${detail}.${trend ? ` ${trendText(trend, fmtTime)}` : ""}`,
      panel: measuredPanel(observed, trend, fmtTime),
    };
  }
  if (isNum(model)) {
    return {
      hpa: model, text: `≈ ${Math.round(model)} hPa`, measured: false,
      title: `Pression au niveau de la mer CALCULÉE par le modèle (${unreachable ? "stations injoignables" : "aucune mesure de station récente à proximité"}).`,
      panel: {
        trend: null,
        rows: [{ key: "now", label: "Maintenant", time: "", value: `≈\u00a0${Math.round(model)}\u00a0hPa` }, { key: "place", label: "Calculée par un modèle, pas mesurée", time: "", value: "" },
          ...(unreachable ? [{ key: "place", label: "Stations injoignables pour l'instant", time: "", value: "" }] : [])],
        notes: [["Pourquoi « ≈ »", `${unreachable ? "les mesures des stations n'ont pas pu être lues" : "aucune station avec une mesure récente à proximité"} : la valeur, au niveau de la mer, est calculée par le modèle. Sans mesure, pas de tendance.`], NOTE_WORDS],
      },
    };
  }
  return { hpa: null, text: "— hPa", measured: false, title: "Pression indisponible", panel: { trend: null, rows: [{ key: "place", label: "Pression indisponible", time: "", value: "" }], notes: [NOTE_WORDS] } };
}

// ── Orages OBSERVÉS (23/11/2026) ─────────────────────────────────────────────────────────────────────────────────────────────
// Code « temps présent » du METAR : TS = orage sur l'aéroport (TSRA, +TSRA, TSGR…), VCTS = à proximité (environ 8 à 16 km),
// RETS… = orage récent (dans l'heure passée). Seule la partie OBSERVÉE du message est lue : tout ce qui suit TEMPO, BECMG, NOSIG,
// RMK… est une prévision ou une remarque (vu à Toulouse et Orly : « TEMPO … TSRA » sans orage observé). Les stations automatiques
// françaises (AUTO) signalent bien l'orage (vérifié : 67 messages à Dijon à l'été 2025, tous en AUTO).
export const STORM_OBS_KM = 50;
export const STORM_OBS_MAX_AGE_MS = 60 * 60 * 1000;
const STORM_RANK = { ts: 3, vc: 2, recent: 1 };
export function metarStorm(raw) {
  if (typeof raw !== "string") return null;
  const observed = raw.split(/\s(?:TEMPO|BECMG|NOSIG|RMK|INTER|PROB\d{2}|FM\d{4,6})\b/)[0];
  let best = null;
  for (const tok of observed.split(/\s+/)) {
    const kind = /^[+-]?TS[A-Z]*$/.test(tok) ? "ts" : /^VCTS[A-Z]*$/.test(tok) ? "vc" : /^RETS[A-Z]*$/.test(tok) ? "recent" : null;
    if (kind && (!best || STORM_RANK[kind] > STORM_RANK[best.kind])) best = { kind, code: tok };
  }
  return best;
}
// Stations à moins de maxKm dont le dernier message (de moins d'une heure) signale un orage, de la plus proche à la plus lointaine.
export function stormsNear(rows, lat, lon, { now = Date.now(), maxKm = STORM_OBS_KM, maxAgeMs = STORM_OBS_MAX_AGE_MS } = {}) {
  const out = [];
  for (const r of Array.isArray(rows) ? rows : []) {
    if (!isNum(r?.lat) || !isNum(r?.lon) || typeof r.station !== "string") continue;
    const at = Date.parse(r.utc_valid);
    if (!Number.isFinite(at) || now - at > maxAgeMs || at - now > 10 * 60 * 1000) continue;
    const storm = metarStorm(r.raw);
    if (!storm) continue;
    const km = distanceKm(lat, lon, r.lat, r.lon);
    if (km <= maxKm) out.push({ station: r.station, name: typeof r.name === "string" ? stationName(r.name) : r.station, km, at, ...storm });
  }
  return out.sort((a, b) => a.km - b.km);
}
// Liste (vide si aucun orage signalé) ; lève ObsError si le réseau est illisible : l'appelant n'affiche alors rien.
export async function fetchObservedStorms({ latitude, longitude, countryCode }, { fetchImpl = fetch, now = Date.now(), timeoutMs = TIMEOUTS.pressure } = {}) {
  return stormsNear(await networkRows(countryCode, { fetchImpl, now, timeoutMs }), latitude, longitude, { now });
}
// « ⚡ Orage observé à l'aéroport de Nancy (23 km), relevé de 14:30. » (+ « et 1 autre station »)
export function stormText(storms, fmtTime) {
  if (!Array.isArray(storms) || !storms.length) return null;
  const s = storms[0];
  const what = s.kind === "ts" ? "Orage observé à l'aéroport" : s.kind === "vc" ? "Orage signalé près de l'aéroport" : "Orage récent (dans l'heure passée) à l'aéroport";
  const more = storms.length > 1 ? ` (et ${storms.length - 1} autre${storms.length > 2 ? "s" : ""} station${storms.length > 2 ? "s" : ""} à moins de ${STORM_OBS_KM} km)` : "";
  return `⚡ ${what} ${ofStation(s.name)} (${Math.round(s.km)} km), relevé de ${fmtTime(s.at)}${more}.`;
}

// ── Pluie, bruine, neige OBSERVÉES près de soi (26/11/2026) ──────────────────────────────────────────────────────────────────────
// Même lecture, mêmes règles que les orages observés (stations à ≤ 50 km, message de moins d'une heure, partie observée seulement,
// une seule lecture du réseau gardée 10 min) : demandé après une bruine vécue le 25/11/2026 alors que les modèles n'annonçaient rien
// l'après-midi (Nancy et Troyes signalaient DZ). Les codes avec orage (TS…) sont laissés au bandeau d'orage. Rang : en ce moment sur
// l'aéroport, puis à proximité (VC), puis dans l'heure passée (RE).
const PRECIP_RE = /^(?:[+-]|VC|RE)?(?:SH|FZ|BL|DR)?(?:DZ|RA|SN|SG|IC|PL|GR|GS|UP)+$/;
const PRECIP_RANK = (code) => (code.startsWith("RE") ? 1 : code.startsWith("VC") ? 2 : 3);
export function metarPrecip(raw) {
  if (typeof raw !== "string") return null;
  let best = null;
  for (const tok of observedPart(raw).split(/\s+/).slice(1)) {
    if (!PRECIP_RE.test(tok) && tok !== "VCSH") continue;
    if (!best || PRECIP_RANK(tok) > PRECIP_RANK(best)) best = tok;
  }
  return best;
}
export function precipNear(rows, lat, lon, { now = Date.now(), maxKm = STORM_OBS_KM, maxAgeMs = STORM_OBS_MAX_AGE_MS } = {}) {
  const out = [];
  for (const r of Array.isArray(rows) ? rows : []) {
    if (!isNum(r?.lat) || !isNum(r?.lon) || typeof r.station !== "string") continue;
    const at = Date.parse(r.utc_valid);
    if (!Number.isFinite(at) || now - at > maxAgeMs || at - now > 10 * 60 * 1000) continue;
    const code = metarPrecip(r.raw);
    if (!code) continue;
    const km = distanceKm(lat, lon, r.lat, r.lon);
    if (km <= maxKm) out.push({ station: r.station, name: typeof r.name === "string" ? stationName(r.name) : r.station, km, at, code });
  }
  return out.sort((a, b) => a.km - b.km);
}
export async function fetchObservedPrecip({ latitude, longitude, countryCode }, { fetchImpl = fetch, now = Date.now(), timeoutMs = TIMEOUTS.pressure } = {}) {
  return precipNear(await networkRows(countryCode, { fetchImpl, now, timeoutMs }), latitude, longitude, { now });
}
// « 💧 Observé à l'aéroport de Nancy (23 km), relevé de 14:30 — bruine, intensité faible (-DZ). » (+ autres stations)
export function precipText(list, fmtTime) {
  if (!Array.isArray(list) || !list.length) return null;
  const s = list[0], n = list.length - 1;
  const more = n ? ` (et ${n} autre${n > 1 ? "s" : ""} station${n > 1 ? "s" : ""} à moins de ${STORM_OBS_KM} km)` : "";
  return `💧 Observé à l'aéroport ${ofStation(s.name)} (${Math.round(s.km)} km), relevé de ${fmtTime(s.at)} — ${wxText(s.code)}${more}.`;
}
// Version compacte pour « Balade ? » (09/12/2026, demandé : « compacte ne veut pas dire perte d'infos importantes ») : le phénomène
// d'abord (what), puis la station (where). Mêmes informations que stormText / precipText (phénomène, intensité, à proximité ou récent,
// aéroport, distance, heure du relevé, autres stations), sauf le code METAR (« (-DZ) »), jugé inutile par l'utilisateur.
// Nom de station de l'IEM mis en forme (09/12/2026, audit, choix de l'utilisateur) : « St.-dizier » → « St.-Dizier », « Bar-le-duc » → « Bar-le-Duc ».
// Majuscule au début de chaque mot (après début, espace, trait d'union, barre, parenthèse, apostrophe), sauf les petits mots des noms
// français composés (le, la, les, de, du, des, en, sur, sous, lès, aux, au, et, d', l') hors du premier ; le reste du nom n'est pas touché.
const SMALL_WORDS = new Set(["le", "la", "les", "de", "du", "des", "en", "sur", "sous", "lès", "aux", "au", "et", "d", "l"]); // « d’ », « l’ » : élision
export function stationName(name) {
  if (typeof name !== "string") return name;
  return name.replace(/(^|[\s\-/('’])(\p{Ll})(\p{L}*)/gu, (m, sep, first, rest, at) =>
    at > 0 && SMALL_WORDS.has(first + rest) ? m : `${sep}${first.toUpperCase()}${rest}`);
}
const otherStations = (n) => (n ? ` (et ${n} autre${n > 1 ? "s" : ""} station${n > 1 ? "s" : ""} à moins de ${STORM_OBS_KM} km)` : "");
// trait d'union insécable (U+2011) : « St.-dizier » ne se coupe pas en fin de ligne
const obsWhere = (list, fmtTime) => `aéroport ${ofStation(list[0].name).replace(/-/g, "\u2011")} (${Math.round(list[0].km)} km), relevé de ${fmtTime(list[0].at)}${otherStations(list.length - 1)}`;
const capFirst = (t) => t.charAt(0).toUpperCase() + t.slice(1);
export function stormParts(storms, fmtTime) {
  if (!Array.isArray(storms) || !storms.length) return null;
  const k = storms[0].kind;
  return { what: k === "ts" ? "Orage" : k === "vc" ? "Orage à proximité" : "Orage récent (dans l'heure passée)", where: obsWhere(storms, fmtTime) };
}
export function precipParts(list, fmtTime) {
  if (!Array.isArray(list) || !list.length) return null;
  return { what: capFirst(wxText(list[0].code).replace(/\s\([^()]*\)$/, "")), where: obsWhere(list, fmtTime) };
}

// ── Message METAR décodé pour la bulle d'une station (26/11/2026) ─────────────────────────────────────────────────────────────────
// Seule la partie OBSERVÉE est lue (comme pour l'orage). Valeurs telles que publiées, converties seulement d'unité : vent en nœuds
// (ou m/s, km/h) → km/h ; hauteur des nuages en centaines de pieds au-dessus de l'aéroport → m (arrondi à 10 m). Le vent du METAR est
// la moyenne des 10 dernières minutes, la rafale le maximum de ces 10 minutes (définition OMM/OACI) ; une rafale n'est transmise que si
// elle dépasse nettement le vent moyen : son absence ne veut pas dire « 0 ». Un groupe absent ou illisible reste null : rien n'est deviné.
const KT_KMH = 1.852, FT_M = 0.3048;
const observedPart = (raw) => raw.split(/\s(?:TEMPO|BECMG|NOSIG|RMK|INTER|PROB\d{2}|FM\d{4,6})\b/)[0];
export function metarObs(raw) {
  if (typeof raw !== "string" || !raw.trim()) return null;
  const o = { auto: false, tempC: null, dewC: null, wind: null, windVar: null, visM: null, visPlus: false, cavok: false, clouds: [], sky: null, vvM: null, wx: [] };
  const toks = observedPart(raw).trim().split(/\s+/);
  const t2 = (v) => (v.startsWith("M") ? -Number(v.slice(1)) : Number(v));
  for (const t of toks.slice(1)) {
    let m;
    if (t === "AUTO") o.auto = true;
    else if (t === "CAVOK") { o.cavok = true; o.visM = 10000; o.visPlus = true; }
    else if (!o.wind && (m = /^(\d{3}|VRB)(\d{2,3})(?:G(\d{2,3}))?(KT|MPS|KMH)$/.exec(t))) {
      const f = m[4] === "KT" ? KT_KMH : m[4] === "MPS" ? 3.6 : 1, kmh = Math.round(Number(m[2]) * f);
      o.wind = { dir: m[1] === "VRB" ? null : Number(m[1]), variable: m[1] === "VRB", calm: Number(m[2]) === 0 && !m[3], kmh, gustKmh: m[3] ? Math.round(Number(m[3]) * f) : null };
    } else if (o.wind && !o.windVar && (m = /^(\d{3})V(\d{3})$/.exec(t))) o.windVar = [Number(m[1]), Number(m[2])];
    else if (o.visM === null && (m = /^(\d{4})(?:NDV)?$/.exec(t))) { const v = Number(m[1]); o.visM = v === 9999 ? 10000 : v; o.visPlus = v === 9999; }
    else if (o.visM === null && (m = /^(P)?(\d{1,2})SM$/.exec(t))) { o.visM = Math.round(Number(m[2]) * 1609.344); o.visPlus = !!m[1] || Number(m[2]) >= 10; }
    else if ((m = /^(FEW|SCT|BKN|OVC)(\d{3}|\/\/\/)(CB|TCU|\/\/\/)?$/.exec(t))) o.clouds.push({ cover: m[1], m: m[2] === "///" ? null : Math.round(Number(m[2]) * 100 * FT_M / 10) * 10, type: m[3] === "CB" || m[3] === "TCU" ? m[3] : null });
    else if ((m = /^VV(\d{3}|\/\/\/)$/.exec(t))) o.vvM = m[1] === "///" ? -1 : Math.round(Number(m[1]) * 100 * FT_M / 10) * 10;
    else if (/^(NSC|NCD|SKC|CLR)$/.test(t)) o.sky = t;
    else if ((m = /^(M?\d{2})\/(M?\d{2}|\/\/)?$/.exec(t))) { o.tempC = t2(m[1]); o.dewC = m[2] && m[2] !== "//" ? t2(m[2]) : null; }
    else if (/^(?:[+-]|VC|RE)?(?:MI|PR|BC|DR|BL|SH|TS|FZ)?(?:(?:DZ|RA|SN|SG|IC|PL|GR|GS|UP)+|BR|FG|FU|VA|DU|SA|HZ|PO|SQ|FC|SS|DS)$/.test(t) || /^(?:VC|RE)?TS$/.test(t)) o.wx.push(t);
  }
  return o;
}
const PHEN = { DZ: "bruine", RA: "pluie", SN: "neige", SG: "neige en grains", IC: "cristaux de glace", PL: "granules de glace", GR: "grêle", GS: "grésil",
  UP: "précipitation de type inconnu", BR: "brume", FG: "brouillard", FU: "fumée", VA: "cendres volcaniques", DU: "poussière", SA: "sable", HZ: "brume sèche",
  PO: "tourbillons de poussière", SQ: "grains", FC: "trombe", SS: "tempête de sable", DS: "tempête de poussière" };
// « -SHRA » → « averses de pluie, intensité faible (-SHRA) ». Le code reste affiché : la traduction peut se vérifier.
export function wxText(code) {
  const m = /^([+-]|VC|RE)?(MI|PR|BC|DR|BL|SH|TS|FZ)?([A-Z]*)$/.exec(code);
  if (!m) return code;
  const names = (m[3].match(/../g) ?? []).map((p) => PHEN[p] ?? p).join(" et ");
  const d = m[2];
  let t = d === "SH" ? `averses${names ? ` de ${names}` : ""}` : d === "TS" ? `orage${names ? ` avec ${names}` : ""}`
    : d === "FZ" ? (m[3] === "FG" ? "brouillard givrant" : `${names} se congelant au sol (verglaçante)`) : d === "BC" ? `bancs de ${names}`
    : d === "MI" ? `${names} mince (au ras du sol)` : d === "PR" ? `${names} partiel` : d === "BL" ? `${names} soulevée par le vent (haute)`
    : d === "DR" ? `${names} soulevée par le vent (basse)` : names;
  if (m[1] === "-") t += ", intensité faible"; else if (m[1] === "+") t += ", intensité forte";
  if (m[1] === "VC") t = `à proximité : ${t}`; else if (m[1] === "RE") t = `récemment : ${t}`;
  return `${t} (${code.replace(/^-/, "-\u2060")})`; // \u2060 (gluon invisible) : « (-DZ) » ne se coupe pas après le tiret
}
const COMPASS = ["nord", "nord-nord-est", "nord-est", "est-nord-est", "est", "est-sud-est", "sud-est", "sud-sud-est", "sud", "sud-sud-ouest", "sud-ouest", "ouest-sud-ouest", "ouest", "ouest-nord-ouest", "nord-ouest", "nord-nord-ouest"];
export const compassFrom = (deg) => { const n = COMPASS[Math.round(((deg % 360) / 22.5)) % 16]; return /^[eo]/.test(n) ? `de l'${n}` : `du ${n}`; };
const COVER = { FEW: "quelques nuages (1 à 2 octas)", SCT: "nuages épars (3 à 4 octas)", BKN: "nuages fragmentés (5 à 7 octas)", OVC: "ciel couvert (8 octas)" };
const SKY = { NSC: "pas de nuage significatif", NCD: "aucun nuage détecté (capteur automatique)", SKC: "ciel clair", CLR: "aucun nuage détecté sous 3 700 m environ (capteur automatique)" };
const fmtM = (m) => (m >= 1000 ? `${new Intl.NumberFormat("fr-FR", { maximumFractionDigits: 1 }).format(m / 1000)} km` : `${m} m`);
// Lignes de la bulle, dans l'ordre : température, vent, rafales, visibilité, nuages, temps présent. skip = codes déjà dits (orage).
export function metarLines(o, { skip = [] } = {}) {
  if (!o) return [];
  const out = [];
  if (o.tempC !== null) out.push(`Température : ${o.tempC} °C${o.dewC !== null ? ` · point de rosée ${o.dewC} °C` : ""}`);
  if (o.wind) {
    const w = o.wind;
    if (w.calm) out.push("Vent : calme");
    else {
      const from = w.variable ? "direction variable" : compassFrom(w.dir) + ` (${w.dir}°)`;
      const v = o.windVar ? `, variant de ${o.windVar[0]}° à ${o.windVar[1]}°` : "";
      out.push(`Vent moyen sur 10 min : ${w.kmh} km/h, ${from}${v}`);
    }
    if (w.gustKmh !== null) out.push(`Rafales (max. sur 10 min) : ${w.gustKmh} km/h`);
  }
  if (o.cavok) out.push("CAVOK : visibilité 10 km ou plus, aucun nuage sous 1 500 m (plus haut si le relief l'exige), ni cumulonimbus ni temps significatif");
  else if (o.visM !== null) out.push(`Visibilité : ${o.visPlus ? `${fmtM(o.visM)} ou plus` : o.visM < 50 ? "moins de 50 m" : fmtM(o.visM)}`);
  if (o.vvM !== null) out.push(o.vvM < 0 ? "Ciel invisible (visibilité verticale non mesurée)" : `Ciel invisible : visibilité verticale ${o.vvM} m`);
  if (o.clouds.length) out.push(`Nuages (hauteur au-dessus de l'aéroport) : ${o.clouds.map((c) => `${COVER[c.cover]} à ${c.m === null ? "hauteur inconnue" : `${c.m} m`}${c.type === "CB" ? ", cumulonimbus" : c.type === "TCU" ? ", cumulus bourgeonnants" : ""}`).join(" ; ")}`);
  else if (o.sky && !o.cavok) out.push(`Nuages : ${SKY[o.sky]}`);
  const wx = o.wx.filter((c) => !skip.includes(c));
  if (wx.length) out.push(`Temps présent : ${wx.map(wxText).join(" ; ")}`);
  return out;
}

// ── Stations sur la carte (26/11/2026) ───────────────────────────────────────────────────────────────────────────────────────────
// Toutes les stations du réseau du pays (même lecture, gardée 10 min, que la pression et les orages : pas d'appel en plus si elle
// vient d'être faite) dont le dernier message a moins de 3 h : pression (QNH) et orage observé (message de moins d'une heure,
// mêmes règles que le bandeau). Une station sans l'un ni l'autre n'est pas montrée ; une valeur absente reste null.
export function stationsForMap(rows, { now = Date.now(), maxAgeMs = OBS_MAX_AGE_MS } = {}) {
  const out = [];
  for (const r of Array.isArray(rows) ? rows : []) {
    if (!isNum(r?.lat) || !isNum(r?.lon) || typeof r.station !== "string") continue;
    const at = Date.parse(r.utc_valid);
    if (!Number.isFinite(at) || now - at > maxAgeMs || at - now > 10 * 60 * 1000) continue;
    const hpa = qnhHpa(r), storm = now - at <= STORM_OBS_MAX_AGE_MS ? metarStorm(r.raw) : null;
    if (hpa === null && !storm) continue;
    out.push({ station: r.station, name: typeof r.name === "string" ? stationName(r.name) : r.station, lat: r.lat, lon: r.lon, at, hpa, storm, obs: metarObs(r.raw), raw: typeof r.raw === "string" ? r.raw : null });
  }
  return out;
}
export async function fetchStationsForMap(countryCode, { fetchImpl = fetch, now = Date.now(), timeoutMs = TIMEOUTS.pressure } = {}) {
  return stationsForMap(await networkRows(countryCode, { fetchImpl, now, timeoutMs }), { now });
}
// Ligne d'orage de la fenêtre d'une station (mêmes mots que le bandeau).
export const STORM_WORDS = { ts: "Orage observé sur l'aéroport", vc: "Orage signalé à proximité de l'aéroport", recent: "Orage récent (dans l'heure passée)" };
