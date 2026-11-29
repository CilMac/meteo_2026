// Favoris et « Mes lieux » (29/11/2026, maquette maquettes/favoris-mes-lieux.html validée).
// - Lieux proposés : FAVORITES (places.js), en dur ; chacun peut être mis en favori (★), jamais supprimé.
// - Mes lieux : lieux cherchés que la personne a mis en favori au moins une fois ; gardés dans ce navigateur (localStorage),
//   ★ ou ☆, réordonnables, supprimés seulement par ✕ (après confirmation). Retirer l'étoile ne supprime pas.
// - Filtre « ★ seuls » : la liste ne montre que les favoris ; sans aucun favori, il ne peut pas être allumé (jamais de liste vide).
// - Départ (nouvelle personne) : aucun favori, aucun lieu ajouté, filtre éteint : tous les lieux proposés, comme avant.
// Calculs purs (testés) ; l'application lit et écrit le stockage par readMyPlaces / saveMyPlaces.
import { validatePlace } from "./places.js?v=4db79912";

export const MY_PLACES_KEY = "meteo.places";
export const MAX_ADDED = 50; // borne de sécurité (stockage), bien au-delà d'un usage normal

// Identifiant stable d'un lieu ajouté : ses coordonnées (un même lieu cherché deux fois garde le même).
export const addedId = (p) => `u:${p.latitude.toFixed(4)},${p.longitude.toFixed(4)}`;

export const emptyPlaces = () => ({ fav: [], added: [], only: false });

// Relit un état stocké (JSON déjà analysé ou non) : tout est revalidé, rien n'est pris tel quel ; illisible : état de départ.
export function normalizePlaces(raw, favorites) {
  const out = emptyPlaces();
  if (!raw || typeof raw !== "object") return out;
  const known = new Set(favorites.map((p) => p.id));
  if (Array.isArray(raw.fav)) out.fav = [...new Set(raw.fav.filter((id) => typeof id === "string" && known.has(id)))];
  if (Array.isArray(raw.added)) {
    const seen = new Set();
    for (const a of raw.added) {
      const p = validatePlace(a);
      if (!p) continue;
      const id = addedId(p);
      if (seen.has(id) || out.added.length >= MAX_ADDED) continue;
      seen.add(id);
      out.added.push({ ...p, id, fav: a.fav === true });
    }
  }
  out.only = raw.only === true && anyFav(out);
  return out;
}

export const anyFav = (st) => st.fav.length > 0 || st.added.some((a) => a.fav);
export const findAdded = (st, id) => st.added.find((a) => a.id === id) ?? null;
export function isFav(st, id) {
  if (!id) return false;
  return st.fav.includes(id) || Boolean(findAdded(st, id)?.fav);
}

// Met ou retire l'étoile. place : un lieu proposé (son id), un lieu ajouté, ou un lieu cherché (ajouté s'il reçoit l'étoile).
// Renvoie un nouvel état (l'ancien n'est pas modifié). Plus aucun favori : le filtre s'éteint.
export function setFav(st, place, on, favorites) {
  const next = { fav: [...st.fav], added: st.added.map((a) => ({ ...a })), only: st.only };
  if (favorites.some((f) => f.id === place.id)) {
    next.fav = on ? [...new Set([...next.fav, place.id])] : next.fav.filter((id) => id !== place.id);
  } else {
    const p = validatePlace(place);
    if (p) {
      const id = addedId(p), a = next.added.find((x) => x.id === id);
      if (a) a.fav = on;
      else if (on && next.added.length < MAX_ADDED) next.added.push({ ...p, id, fav: true });
    }
  }
  if (!anyFav(next)) next.only = false;
  return next;
}

export function removeAdded(st, id) {
  const next = { ...st, added: st.added.filter((a) => a.id !== id) };
  if (!anyFav(next)) next.only = false;
  return next;
}

// Déplace un lieu ajouté d'un cran (by = -1 : vers le haut, +1 : vers le bas) ; au bout : rien ne change.
export function moveAdded(st, id, by) {
  const i = st.added.findIndex((a) => a.id === id), j = i + by;
  if (i < 0 || j < 0 || j >= st.added.length) return st;
  const added = [...st.added];
  [added[i], added[j]] = [added[j], added[i]];
  return { ...st, added };
}

// Filtre : ne s'allume qu'avec au moins un favori.
export const setOnly = (st, on) => ({ ...st, only: Boolean(on) && anyFav(st) });

// Contenu de la liste déroulante : lieux proposés puis mes lieux, filtrés si « ★ seuls » ; star : marquer les favoris
// d'un ★ (filtre éteint seulement : allumé, tous le sont).
export function listGroups(st, favorites) {
  const keep = (id) => !st.only || isFav(st, id);
  return {
    proposed: favorites.filter((p) => keep(p.id)).map((p) => ({ place: p, star: !st.only && isFav(st, p.id) })),
    mine: st.added.filter((a) => keep(a.id)).map((a) => ({ place: a, star: !st.only && a.fav })),
  };
}

// Ce que l'on stocke : les lieux sans leur id (recalculé à la lecture).
export const serializePlaces = (st) => JSON.stringify({
  fav: st.fav, only: st.only,
  added: st.added.map(({ name, admin1, country, countryCode, latitude, longitude, timezone, elevation, fav }) => ({ name, admin1, country, countryCode, latitude, longitude, timezone, elevation, fav })),
});
