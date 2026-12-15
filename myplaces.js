// Favoris et « Mes lieux » (29/11/2026 ; refait le 08/12/2026 pour la fenêtre « Choisir un lieu », maquette maquettes/choisir-lieu.html).
// - Lieux proposés : FAVORITES (places.js), en dur ; chacun peut être mis en favori (★), jamais supprimé ni déplacé.
// - Mes lieux : lieux cherchés que la personne a mis en favori au moins une fois ; gardés dans ce navigateur (localStorage),
//   supprimés seulement par ✕ (après confirmation). Retirer l'étoile ne supprime pas.
// - Favoris : une seule liste ordonnée (fav), lieux proposés et lieux ajoutés mêlés ; affichés en tête, retirés de leur groupe.
// - Ajout d'office (08/12/2026, remplace la question « Garder … ? ») : toute ville cherchée puis affichée entre dans Mes lieux, sans étoile
//   (addPlace) ; elle se supprime en glissant sa ligne vers la gauche. Un résultat à moins de 1 km d'un lieu proposé est ce lieu-là
//   (pas de doublon) ; liste pleine : le plus ancien lieu ajouté non favori sort.
// - Départ (nouvelle personne) : aucun favori, aucun lieu ajouté.
// Calculs purs (testés) ; l'application lit et écrit le stockage par readMyPlaces / saveMyPlaces.
import { validatePlace } from "./places.js?v=acc00783";

export const MY_PLACES_KEY = "meteo.places";
export const MAX_ADDED = 50; // borne de sécurité (stockage), bien au-delà d'un usage normal
export const SAME_PLACE_KM = 1; // un résultat de recherche plus proche que cela d'un lieu proposé est ce lieu proposé

// Identifiant stable d'un lieu ajouté : ses coordonnées (un même lieu cherché deux fois garde le même).
export const addedId = (p) => `u:${p.latitude.toFixed(4)},${p.longitude.toFixed(4)}`;

export const emptyPlaces = () => ({ fav: [], added: [] });

// Relit un état stocké (JSON déjà analysé ou non) : tout est revalidé, rien n'est pris tel quel ; illisible : état de départ.
// Stockage d'avant le 08/12/2026 : fav ne contenait que des lieux proposés, et chaque lieu ajouté portait fav: true ;
// ces lieux ajoutés deviennent des favoris, à la suite (même ordre qu'avant). L'ancien filtre « ★ seuls » (only) et les refus
// de la question « Garder … ? » (declined, quelques heures le 08/12/2026) sont ignorés.
export function normalizePlaces(raw, favorites) {
  const out = emptyPlaces();
  if (!raw || typeof raw !== "object") return out;
  const legacy = [];
  if (Array.isArray(raw.added)) {
    const seen = new Set();
    for (const a of raw.added) {
      const p = validatePlace(a);
      if (!p) continue;
      const id = addedId(p);
      if (seen.has(id) || out.added.length >= MAX_ADDED) continue;
      seen.add(id);
      out.added.push({ ...p, id });
      if (a.fav === true) legacy.push(id);
    }
  }
  const known = new Set([...favorites.map((p) => p.id), ...out.added.map((a) => a.id)]);
  if (Array.isArray(raw.fav)) out.fav = [...new Set(raw.fav.filter((id) => typeof id === "string" && known.has(id)))];
  for (const id of legacy) if (!out.fav.includes(id)) out.fav.push(id);
  return out;
}

export const findAdded = (st, id) => st.added.find((a) => a.id === id) ?? null;
export const isFav = (st, id) => Boolean(id) && st.fav.includes(id);

// Met ou retire l'étoile. place : un lieu proposé (son id), un lieu ajouté, ou un lieu cherché (ajouté s'il reçoit l'étoile).
// Un nouveau favori va en fin de liste. Renvoie un nouvel état (l'ancien n'est pas modifié).
export function setFav(st, place, on, favorites) {
  const next = { fav: [...st.fav], added: [...st.added] };
  let id = (favorites.some((f) => f.id === place.id) ? place : sameProposed(place, favorites))?.id ?? null;
  if (!id) {
    const p = validatePlace(place);
    if (!p) return next;
    id = addedId(p);
    if (on && !findAdded(next, id)) {
      if (!makeRoom(next)) return next;
      next.added.push({ ...p, id });
    }
  }
  next.fav = on ? (next.fav.includes(id) ? next.fav : [...next.fav, id]) : next.fav.filter((x) => x !== id);
  return next;
}

// Oublier un lieu ajouté : il quitte Mes lieux et les favoris.
export const removeAdded = (st, id) => ({ fav: st.fav.filter((x) => x !== id), added: st.added.filter((a) => a.id !== id) });

// Distance en km entre deux points (formule de haversine).
export function distanceKm(a, b) {
  const rad = Math.PI / 180, dLat = (b.latitude - a.latitude) * rad, dLon = (b.longitude - a.longitude) * rad;
  const h = Math.sin(dLat / 2) ** 2 + Math.cos(a.latitude * rad) * Math.cos(b.latitude * rad) * Math.sin(dLon / 2) ** 2;
  return 2 * 6371 * Math.asin(Math.min(1, Math.sqrt(h)));
}

// Le lieu proposé qu'un résultat de recherche désigne (à moins de SAME_PLACE_KM), sinon null.
export function sameProposed(place, favorites) {
  if (!Number.isFinite(place?.latitude) || !Number.isFinite(place?.longitude)) return null;
  return favorites.find((f) => distanceKm(f, place) < SAME_PLACE_KM) ?? null;
}

// Fait de la place pour un lieu ajouté : liste pleine, le plus ancien non favori sort (de next, modifié sur place). Faux si tous sont favoris.
function makeRoom(next) {
  if (next.added.length < MAX_ADDED) return true;
  const i = next.added.findIndex((a) => !next.fav.includes(a.id));
  if (i < 0) return false;
  next.added.splice(i, 1);
  return true;
}

// Ville cherchée puis affichée : le lieu à afficher et le nouvel état. Lieu proposé (ou à moins de 1 km de l'un d'eux) : lui, rien
// d'ajouté ; déjà dans Mes lieux : lui ; sinon ajoutée à Mes lieux, sans étoile. Illisible, ou liste pleine de favoris : telle quelle.
export function addPlace(st, place, favorites) {
  const proposed = favorites.find((f) => f.id === place.id) ?? sameProposed(place, favorites);
  if (proposed) return { st, place: proposed };
  const p = validatePlace(place);
  if (!p) return { st, place };
  const id = addedId(p), have = findAdded(st, id);
  if (have) return { st, place: have };
  const next = { fav: [...st.fav], added: [...st.added] };
  if (!makeRoom(next)) return { st, place };
  const kept = { ...p, id };
  next.added.push(kept);
  return { st: next, place: kept };
}

// Déplace un favori d'un cran (by = -1 : vers le haut, +1 : vers le bas) ; au bout : rien ne change.
export function moveFav(st, id, by) {
  const i = st.fav.indexOf(id), j = i + by;
  if (i < 0 || j < 0 || j >= st.fav.length) return st;
  const fav = [...st.fav];
  [fav[i], fav[j]] = [fav[j], fav[i]];
  return { ...st, fav };
}

// Déplace un lieu de Mes lieux (hors favoris, ceux que la fenêtre montre dans ce groupe) d'un cran parmi ses voisins visibles.
export function moveMine(st, id, by) {
  const mine = st.added.filter((a) => !st.fav.includes(a.id)), i = mine.findIndex((a) => a.id === id), j = i + by;
  if (i < 0 || j < 0 || j >= mine.length) return st;
  const added = [...st.added], a = added.indexOf(mine[i]), b = added.indexOf(mine[j]);
  [added[a], added[b]] = [added[b], added[a]];
  return { ...st, added };
}

// Les groupes de la fenêtre « Choisir un lieu » : favoris (dans leur ordre), puis Mes lieux et lieux proposés sans les favoris.
export function placeGroups(st, favorites) {
  const byId = (id) => favorites.find((p) => p.id === id) ?? findAdded(st, id);
  return {
    fav: st.fav.map(byId).filter(Boolean),
    mine: st.added.filter((a) => !st.fav.includes(a.id)),
    proposed: favorites.filter((p) => !st.fav.includes(p.id)),
  };
}

// Ce que l'on stocke : les lieux sans leur id (recalculé à la lecture). fav: true reste écrit sur chaque lieu ajouté favori,
// pour qu'une version plus ancienne de l'appli (encore en cache) relise les mêmes étoiles.
export const serializePlaces = (st) => JSON.stringify({
  fav: st.fav,
  added: st.added.map(({ id, name, admin1, country, countryCode, latitude, longitude, timezone, elevation, kind }) => ({ name, admin1, country, countryCode, latitude, longitude, timezone, elevation, kind, fav: st.fav.includes(id) })),
});
