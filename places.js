// Lieux favoris. Coordonnées issues du géocodage Open-Meteo (Agay : point littoral, voir RAPPORT_LOT0.md).
// Altitude (14/12/2026) : service d'altitude d'Open-Meteo (/v1/elevation), celui qu'utilise la prévision ; affichée dans la liste des lieux.
// `countryCode` choisit le plan de modèles dans weather-provider.js.
import { timed, seconds, TIMEOUTS } from "./net.js?v=26ccf5e2";

export const FAVORITES = [
  { id: "bar-le-duc", name: "Bar-le-Duc", country: "France", countryCode: "FR", latitude: 48.77275, longitude: 5.16108, timezone: "Europe/Paris", elevation: 186 },
  { id: "agay", name: "Agay", country: "France", countryCode: "FR", latitude: 43.43248, longitude: 6.85564, timezone: "Europe/Paris", elevation: 3 },
  { id: "paris", name: "Paris", country: "France", countryCode: "FR", latitude: 48.85341, longitude: 2.3488, timezone: "Europe/Paris", elevation: 43 },
  { id: "nancy", name: "Nancy", country: "France", countryCode: "FR", latitude: 48.68439, longitude: 6.18496, timezone: "Europe/Paris", elevation: 215 },
  { id: "strasbourg", name: "Strasbourg", country: "France", countryCode: "FR", latitude: 48.58392, longitude: 7.74553, timezone: "Europe/Paris", elevation: 150 },
  { id: "montreal", name: "Montréal", country: "Canada", countryCode: "CA", latitude: 45.50884, longitude: -73.58781, timezone: "America/Toronto", elevation: 226 },
  { id: "perigueux", name: "Périgueux", country: "France", countryCode: "FR", latitude: 45.18691, longitude: 0.71439, timezone: "Europe/Paris", elevation: 102 },
  { id: "tokyo", name: "Tokyo", country: "Japon", countryCode: "JP", latitude: 35.6895, longitude: 139.69171, timezone: "Asia/Tokyo", elevation: 40 },
];

export const DEFAULT_PLACE = FAVORITES[0];
export const CUSTOM_ID = "custom";

const GEOCODE_URL = "https://geocoding-api.open-meteo.com/v1/search";

// Nettoie la saisie : pas de caractères de contrôle, espaces normalisés, longueur bornée. Renvoie null si inexploitable.
export function cleanQuery(raw) {
  const q = String(raw ?? "").replace(/[\u0000-\u001f\u007f<>]/g, " ").replace(/\s+/g, " ").trim().slice(0, 80);
  return q.length >= 2 ? q : null;
}

const validTimezone = (tz) => {
  if (typeof tz !== "string" || !tz) return false;
  try { new Intl.DateTimeFormat("fr-FR", { timeZone: tz }); return true; } catch { return false; }
};
const inRange = (v, lo, hi) => typeof v === "number" && Number.isFinite(v) && v >= lo && v <= hi;
const str = (v, max = 100) => (typeof v === "string" ? v.slice(0, max) : "");

// Un lieu n'est accepté que s'il a des coordonnées et un fuseau réels : rien n'est deviné.
export function validatePlace(p) {
  if (!p || typeof p !== "object") return null;
  if (!inRange(p.latitude, -90, 90) || !inRange(p.longitude, -180, 180) || !validTimezone(p.timezone)) return null;
  const name = str(p.name, 80);
  if (!name) return null;
  return {
    id: CUSTOM_ID, name, admin1: str(p.admin1, 80), country: str(p.country, 80),
    countryCode: /^[A-Z]{2}$/.test(p.countryCode ?? "") ? p.countryCode : "",
    latitude: p.latitude, longitude: p.longitude, timezone: p.timezone,
    // Le géocodage écrit -9999 quand il ne connaît pas l'altitude (Tromsø, 15/12/2026) : hors des altitudes terrestres = inconnue.
    elevation: inRange(p.elevation, -500, 9000) ? p.elevation : null,
    // Type de lieu GeoNames donné par le géocodage (« MTS » massif, « PPL » lieu habité, « AIRP » aéroport…), vide si inconnu.
    kind: /^[A-Z0-9]{2,10}$/.test(p.kind ?? "") ? p.kind : "",
  };
}

// Ligne de détail d'un lieu (14/12/2026, liste des lieux et résultats de recherche) : coordonnées au centième (environ 1 km), au format
// de Balade (« 30,33° N · 130,50° E »), et altitude ; high = altitude d'au moins HIGH_ALT_M, écrite en gras. Altitude inconnue : absente.
export const HIGH_ALT_M = 800;
export function placeDetail(p) {
  const f = (v, pos, neg) => `${Math.abs(v).toLocaleString("fr-FR", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}°\u00a0${v >= 0 ? pos : neg}`;
  const alt = typeof p.elevation === "number" ? `${Math.round(p.elevation).toLocaleString("fr-FR")}\u00a0m` : "";
  return { coords: `${f(p.latitude, "N", "S")} · ${f(p.longitude, "E", "O")}`, alt, high: alt !== "" && p.elevation >= HIGH_ALT_M };
}

// Étiquette du type de lieu (14/12/2026, demandé après Yakushima : le premier résultat était le massif à 1 742 m, la prévision celle du
// sommet). relief = la prévision vaut pour un relief, pas pour un lieu habité (étiquette jaune) ; sinon étiquette discrète. Lieu habité
// ou type inconnu : null.
const KINDS = {
  MTS: ["massif montagneux", true], MT: ["montagne", true], PK: ["sommet", true], PKS: ["sommets", true], HLL: ["colline", true],
  HLLS: ["collines", true], PASS: ["col", true], VLC: ["volcan", true], RDGE: ["crête", true],
  AIRP: ["aéroport", false], ISL: ["île", false],
};
export function placeKind(p) {
  const k = KINDS[p?.kind];
  return k ? { label: k[0], relief: k[1] } : null;
}

export function placeLabel(p) {
  return [p.name, p.admin1 && p.admin1 !== p.name ? p.admin1 : null, p.country].filter(Boolean).join(", ");
}

// Recherche par géocodage. Toutes les homonymies sont renvoyées pour un choix explicite.
export async function searchPlaces(query, { fetchImpl = fetch, timeoutMs = TIMEOUTS.search } = {}) {
  const q = cleanQuery(query);
  if (!q) throw new Error("Saisissez au moins 2 caractères.");
  const url = `${GEOCODE_URL}?${new URLSearchParams({ name: q, count: "10", language: "fr", format: "json" })}`;
  const body = await timed(timeoutMs, async (signal) => {
    let res;
    try { res = await fetchImpl(url, { signal }); } catch (e) { throw new Error(`Recherche impossible (réseau) : ${e.message}`); }
    if (!res.ok) throw new Error(`Le service de recherche a répondu HTTP ${res.status}`);
    try { return await res.json(); } catch { throw new Error("Réponse du service de recherche illisible"); }
  }, () => new Error(`Recherche impossible : le service ne répond pas (aucune réponse en ${seconds(timeoutMs)}). Réessayez.`));
  const results = Array.isArray(body?.results) ? body.results : [];
  return results.map((r) => validatePlace({
    name: r.name, admin1: r.admin1, country: r.country, countryCode: r.country_code,
    latitude: r.latitude, longitude: r.longitude, timezone: r.timezone, elevation: r.elevation, kind: r.feature_code,
  })).filter(Boolean);
}

// Le même point ? Par les coordonnées : l'identifiant d'un lieu ajouté peut changer, et deux villes cherchées peuvent porter le même.
export const samePoint = (a, b) => Boolean(a && b) && a.latitude === b.latitude && a.longitude === b.longitude;

// Chargement échoué (Ailleurs). Un autre lieu reste affiché : les deux sont nommés, pour ne jamais prendre l'un pour l'autre.
export function loadFailText(e, { asked, shown = null, label = (p) => p.name }) {
  const other = shown && !samePoint(asked, shown);
  const kept = shown ? ` Les données affichées (${label(shown)}) sont celles de la dernière consultation réussie.` : "";
  return `Impossible de récupérer la météo${other ? ` pour ${label(asked)}` : ""} (${e.kind ?? "erreur"}) : ${e.message}.${kept}`;
}
