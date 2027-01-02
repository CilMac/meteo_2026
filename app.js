// Orchestration : un seul écran, « Ici » (position de l'appareil) ou « Ailleurs » (lieu choisi) ; la page « Toutes les prévisions » a été retirée le 06/12/2026 (lot 4b).
import { samePoint, loadFailText, FAVORITES, DEFAULT_PLACE, CUSTOM_ID, searchPlaces, validatePlace, placeLabel, placeDetail, placeKind } from "./places.js?v=47240b8f";
import { MY_PLACES_KEY, normalizePlaces, serializePlaces, setFav, removeAdded, moveFav, moveMine, placeGroups, isFav, findAdded, addedId, addPlace, sameProposed } from "./myplaces.js?v=b682f4c7";
import { fetchForecast, localDateISO } from "./weather-provider.js?v=34bc15bf";
import { loadWarnings, officialSource } from "./warnings.js?v=79a17bd6";
import { initInfo } from "./info.js?v=232ccb08";
import { initBarometer, preloadDial, trendSign } from "./barometer.js?v=f58dbfb8";
import { createSkyLayer, addDoubleTapZoom, createStationLayer } from "./skymap.js?v=15737604";
import { parseMapPrefs, MAP_ZOOM, maxZoomFor } from "./weathermap.js?v=baab14a1";
import { initWalk } from "./walkui.js?v=0553041b";
import { ageText, buildHome, buildHomeNow, homeMiniText, buildSunBand, wireHomePages, wireHomeStrip, pager as homePager, homeSteps, homeAlerts, HOME_STEPS, HOME_PAGES, homeLegend, buildLegend, homeMode, HOME_KEY, localIso, hourSun } from "./home.js?v=e149c2c9";
import { buildDayTop, buildDayBody, dayRelative, dayShort, dayMiniText, longDay } from "./day.js?v=674b5cd2";
import { localToMs, fetchNextHour, hourVerdicts, hourSky } from "./walk.js?v=956ec484";
import { fetchObservedPressure, fetchPressureTrend, fetchObservedStorms, stormText, fetchObservedPrecip, precipText, pressureDisplay, TREND_WORD, fetchStationsForMap, isUnreachable, distanceKm, STORM_WORDS, metarLines } from "./observation.js?v=a48f589b";
import { getPosition, reverseGeocode, placeFromPosition, formatCoords, deniedHelp, GEO_ID, GEO_MAX_AGE_MS } from "./geo.js?v=31895dff";
import { isPastHour, shouldKeepFresh, shouldRefresh, STALE_MS, RETRY_MS, QUIET_WAIT_MS } from "./refresh.js?v=1e2a6fd6";
import { isIOS, keepPageInPlace } from "./device.js?v=906e18d7";
if (isIOS()) document.documentElement.classList.add("is-ios"); // iPhone et iPad : avertissements de l'accueil repliés sur une ligne (styles.css)
import { rulerBubble, centerIn, foldTip, buildPin, fillBackName, buildSources, buildWarnings, buildAttribution, warningsStatus, formatLocal } from "./weather-render.js?v=2506e362";
keepPageInPlace(); // iPhone : page décalée après un passage en paysage (29/12/2026)

const $ = (id) => {
  const el = document.getElementById(id);
  // Un élément absent signale presque toujours des fichiers publiés de versions différentes (index.html ancien avec app.js récent, par exemple).
  if (!el) throw new Error(`élément « #${id} » introuvable : les fichiers du site ne sont pas tous de la même version (republiez-les tous, puis rechargez avec Cmd+Maj+R)`);
  return el;
};
const PLACE_KEY = "meteo.lastPlace", CUSTOM_KEY = "meteo.customPlace", POSITION_KEY = "meteo.position";

// Lieu choisi pour « Ailleurs » et sa prévision (chargée par load).
const state = { place: null, data: null, warnings: null, pressure: null, loading: false, loadId: 0, my: null, customPlace: null };

// Dernier « autre lieu » choisi, relu et revalidé (jamais pris tel quel dans le stockage) ; absent ou illisible : null.
function readCustomPlace() {
  try { return validatePlace(JSON.parse(localStorage.getItem(CUSTOM_KEY))); } catch { return null; }
}
// Favoris et « Mes lieux » (29/11/2026, myplaces.js) : relus et revalidés au lancement, réécrits à chaque changement.
function readMyPlaces() {
  try { return normalizePlaces(JSON.parse(localStorage.getItem(MY_PLACES_KEY)), FAVORITES); } catch { return normalizePlaces(null, FAVORITES); }
}
function saveMyPlaces() { try { localStorage.setItem(MY_PLACES_KEY, serializePlaces(state.my)); } catch { /* stockage indisponible : gardés pour cette visite */ } }
// Dernier lieu validé : lieu proposé, lieu de « Mes lieux », ou lieu cherché non gardé (affiché en dernier).
function readLastPlace() {
  try {
    const id = localStorage.getItem(PLACE_KEY);
    if (id === CUSTOM_ID) return readCustomPlace() ?? DEFAULT_PLACE;
    return FAVORITES.find((p) => p.id === id) ?? findAdded(state.my, id) ?? DEFAULT_PLACE;
  } catch { return DEFAULT_PLACE; } // stockage indisponible ou corrompu
}
function saveLastPlace(place) {
  try {
    localStorage.setItem(PLACE_KEY, place.id);
    if (place.id === CUSTOM_ID) localStorage.setItem(CUSTOM_KEY, JSON.stringify(place));
  } catch { /* ignoré */ }
}
const lastPlaceId = () => { try { return localStorage.getItem(PLACE_KEY); } catch { return null; } };

// Messages du lieu choisi (chargement, échec, données périmées) : sous le haut de l'écran quand « Ailleurs » est affiché ;
// gardés pour le moment où on y revient.
function setStatus(text) {
  state.status = text;
  if (view.there) $("home-msg").textContent = text;
}

// Fuseau de l'appareil : « heure de … » n'est écrit sous le lieu choisi que s'il est différent.
const DEVICE_TZ = Intl.DateTimeFormat().resolvedOptions().timeZone;
// Position réelle de l'appareil et sa prévision (écran d'accueil, Balade, carte « à votre position ») ; la position n'est jamais stockée
// (mémoire seulement) ; la prévision est celle de la position, pas du lieu choisi dans la liste. La vue des 12 heures a été retirée le 06/12/2026.
const geo = { at: 0, data: null, coords: null, named: true, pressure: null, storms: null, precip: null, warnings: null, loadId: 0 };
// Écran affiché (06/12/2026, lot 4a de la refonte « Ici / Ailleurs ») : « Ici » = position de l'appareil (`geo`) ; « Ailleurs » = lieu
// choisi dans la liste (`state`, chargé par load), plus ses quarts d'heure et ses observations (`there`). Même écran, mêmes blocs.
const view = { there: false };
const there = { steps: undefined, walk: null, of: null, storms: null, precip: null }; // of : prévision à laquelle se rapportent steps, storms et precip
function src() {
  if (!view.there) return { here: true, data: geo.data, at: geo.at, coords: geo.coords, place: geo.place, pressure: geo.pressure, storms: geo.storms, precip: geo.precip, warnings: geo.warnings, steps: geo.data && home.data === geo.data ? home.steps : undefined, walk: geo.data && home.data === geo.data ? home.walk : null };
  const p = state.place, d = state.data, mine = d !== null && there.of === d;
  return { here: false, data: d, at: d ? Date.parse(d.metadata.fetchedAt) : 0, coords: p && d ? { latitude: p.latitude, longitude: p.longitude, accuracy: null } : null, place: p, pressure: state.pressure,
    storms: mine ? there.storms : null, precip: mine ? there.precip : null, warnings: state.warnings, steps: mine ? there.steps : undefined, walk: mine ? there.walk : null };
}
// Carte : Leaflet est chargé au premier clic seulement (aucun appel réseau tant qu'on ne l'ouvre pas).
const LEAFLET = {
  css: { href: "https://unpkg.com/leaflet@1.9.4/dist/leaflet.css", integrity: "sha256-p4NxAoJBhIIN+hmNHrzRCf9tD/miZyoHS5obTRR9BMY=" },
  js: { src: "https://unpkg.com/leaflet@1.9.4/dist/leaflet.js", integrity: "sha256-20nQCchB9co0qIjJZRGuk2/Z9VM+kNiyxNV1lvTlZBo=" },
};
let leafletP = null;
function loadLeaflet() {
  if (globalThis.L) return Promise.resolve(globalThis.L);
  leafletP ??= new Promise((resolve, reject) => {
    const link = document.createElement("link");
    link.rel = "stylesheet"; link.href = LEAFLET.css.href; link.integrity = LEAFLET.css.integrity; link.crossOrigin = "";
    const script = document.createElement("script");
    script.src = LEAFLET.js.src; script.integrity = LEAFLET.js.integrity; script.crossOrigin = "";
    script.onload = () => resolve(globalThis.L);
    script.onerror = () => { leafletP = null; script.remove(); reject(new Error("la bibliothèque de carte n'a pas pu être chargée (réseau ou blocage)")); };
    document.head.append(link, script);
  });
  return leafletP;
}
// Une seule carte, plein écran (26/11/2026 : la carte intégrée à la vue 🥾 a été remplacée par celle-ci), ouverte par le bouton carte
// de l'écran d'accueil et par le bouton « Carte » de la vue 🥾. Fermer ramène à l'écran d'où l'on vient.
const mapState = { map: null, layer: null, sky: null, target: null, centerBtn: null };
// Lieu montré par la carte (26/11/2026 : la page principale ouvre aussi la carte, sur le lieu affiché) :
// { lat, lon, accuracy (m, ou null), here (vrai seulement pour la position actuelle de l'appareil), name, tz }.
// here : point bleu plein (+ disque de précision) et « à votre position » ; sinon anneau blanc cerclé de bleu et le nom du lieu.
const placeName = (l) => `${l.name}${l.country ? ` (${l.country})` : ""}`;
const geoTarget = () => ({ lat: geo.coords.latitude, lon: geo.coords.longitude, accuracy: geo.coords.accuracy ?? null, here: true, name: placeName(geo.data.location), tz: geo.data.location.timezone, cc: geo.cc });
// opts.saved : réglages retenus (zoom, calques, fond) ; opts.onSave(réglages) : à chaque changement ; opts.timeline : réglette des 12 heures.
// keepZoom : garder le zoom en cours (position mise à jour pendant que la carte est ouverte) ; sinon ouverture à l'échelle « lieu ».
function drawMap(L, target, { saved = null, onSave = null, timeline = false, keepZoom = false } = {}) {
  const st = mapState, box = $("home-map");
  st.target = target;
  const here = [target.lat, target.lon];
  const centerTip = target.here ? "Recentrer sur votre position" : `Recentrer sur ${target.name}`;
  if (!st.map) {
    const prefs = st.prefs = saved ?? parseMapPrefs(null);
    st.skyOn = false;
    st.map = L.map(box, { zoomControl: false, attributionControl: true, doubleClickZoom: false, minZoom: MAP_ZOOM.min, maxZoom: maxZoomFor({ topo: prefs.topo }) }).setView(here, prefs.zoomPlace);
    addDoubleTapZoom(L, st.map); // le double toucher de Leaflet ne marche pas sur iPhone (constaté le 26/11/2026)
    // « Carte seule » (29/11/2026, demandé) : premier bouton en haut à gauche, il cache tout (titre, ✕, boutons, interrupteurs,
    // légendes, réglettes, lignes d'état) sauf lui-même, en version « retour », et le crédit des cartes (obligatoire). Les calques
    // allumés restent : ils font partie de la carte. Fermer la fenêtre rend tout (setBare(false) à la fermeture).
    const bareCtl = L.control({ position: "topleft" });
    bareCtl.onAdd = () => {
      const bar = L.DomUtil.create("div", "leaflet-bar map-base map-bare"), b = L.DomUtil.create("a", "", bar);
      b.href = "#"; b.setAttribute("role", "button");
      const OUT = '<path d="M4 9V4h5M15 4h5v5M20 15v5h-5M9 20H4v-5"/>', IN = '<path d="M9 4v5H4M20 9h-5V4M15 20v-5h5M4 15h5v5"/>';
      st.setBare = (on) => {
        box.closest("dialog").classList.toggle("is-bare", on);
        b.innerHTML = `<svg viewBox="0 0 24 24" width="20" height="20" aria-hidden="true" focusable="false">${on ? IN : OUT}</svg>`;
        const t = on ? "Revenir à la carte avec ses boutons" : "Carte seule : cacher les boutons, interrupteurs et légendes";
        b.title = t; b.setAttribute("aria-label", t); b.setAttribute("aria-pressed", String(on));
      };
      st.setBare(false);
      L.DomEvent.on(b, "click", (e) => { L.DomEvent.preventDefault(e); L.DomEvent.stopPropagation(e); st.setBare(!box.closest("dialog").classList.contains("is-bare")); });
      L.DomEvent.disableClickPropagation(bar);
      return bar;
    };
    bareCtl.addTo(st.map);
    L.control.zoom({ zoomInTitle: "Zoom avant", zoomOutTitle: "Zoom arrière" }).addTo(st.map);
    // Recentrer sur la position (après un déplacement de la carte), sans changer le zoom.
    const center = L.control({ position: "topleft" });
    center.onAdd = () => {
      const bar = L.DomUtil.create("div", "leaflet-bar map-center"), b = L.DomUtil.create("a", "", bar);
      b.href = "#"; b.setAttribute("role", "button"); st.centerBtn = b;
      b.innerHTML = '<svg viewBox="0 0 24 24" width="18" height="18" aria-hidden="true" focusable="false"><circle cx="12" cy="12" r="6.5"/><circle cx="12" cy="12" r="2" class="dot"/><path d="M12 2v3M12 19v3M2 12h3M19 12h3"/></svg>';
      L.DomEvent.on(b, "click", (e) => { L.DomEvent.preventDefault(e); L.DomEvent.stopPropagation(e); st.map.setView([st.target.lat, st.target.lon], st.map.getZoom()); });
      return bar;
    };
    center.addTo(st.map);
    new ResizeObserver(() => st.map.invalidateSize()).observe(box); // la ligne d'état sous la carte change sa hauteur : le centre doit rester juste
    // Deux fonds : « Plan » (OpenStreetMap) et « Relief » (OpenTopoMap : courbes de niveau, ombrage, sentiers ; 26/11/2026, demandé).
    // OpenTopoMap (opentopomap.org/about, lu le 26/11/2026) : CC-BY-SA 3.0, attribution obligatoire (le texte ci-dessous),
    // gratuit et sans garantie ; tuiles jusqu'au zoom 17 seulement (au-delà, il renvoie « max zoom layer = 17 ») : agrandies aux zooms 18 et 19.
    const plan = L.tileLayer("https://tile.openstreetmap.org/{z}/{x}/{y}.png", { maxZoom: 19, attribution: "© contributeurs <a href=\"https://www.openstreetmap.org/copyright\">OpenStreetMap</a>" });
    // Crédit raccourci (26/11/2026, demandé : 3 lignes sur iPhone) : noms, © et licence gardés, mots « Données » / « Rendu » retirés
    // (OpenTopoMap « devrait » afficher sa formule, pas « doit » ; OpenStreetMap exige son nom et le lien vers /copyright).
    const relief = L.tileLayer("https://{s}.tile.opentopomap.org/{z}/{x}/{y}.png", { subdomains: "abc", maxZoom: MAP_ZOOM.topoMax,
      attribution: "© <a href=\"https://www.openstreetmap.org/copyright\">OpenStreetMap</a>, SRTM · © <a href=\"https://opentopomap.org/\">OpenTopoMap</a> (<a href=\"https://creativecommons.org/licenses/by-sa/3.0/\">CC-BY-SA</a>)" });
    // « Satellite » (29/11/2026, maquette maquettes/carte-satellite.html, bouton globe choisi) : deux sources superposées, une seule
    // règle partout. Dessous, EOxCloudless 2025 (Sentinel-2, monde entier, pixels de 10 m : tuiles jusqu'au zoom 17, agrandies au-delà ;
    // usage personnel non commercial permis, CC BY-NC-SA 4.0, crédit imposé et visible, lu le 29/11/2026 sur cloudless.eox.at).
    // Dessus, photographies aériennes de l'IGN (Géoplateforme, ORTHOIMAGERY.ORTHOPHOTOS, Licence Ouverte, sans clé, tuiles « non
    // soumises à limite d'usage » d'après les CGU de cartes.gouv.fr) : France jusqu'au zoom 19, monde entier jusqu'au zoom 12 seulement
    // (vérifié : Kyoto, Montréal) ; là où l'IGN n'a pas de tuile, elle reste transparente et EOX se voit dessous.
    // Ce sont des photos prises par beau temps, pas le ciel du jour (dit dans l'aide).
    const NO_TILE = "data:image/gif;base64,R0lGODlhAQABAIAAAAAAAP///yH5BAEAAAAALAAAAAABAAEAAAIBRAA7";
    const sat = L.layerGroup([
      L.tileLayer("https://tiles.maps.eox.at/wmts/1.0.0/s2cloudless-2025_3857/default/g/{z}/{y}/{x}.jpg", { maxNativeZoom: 17, maxZoom: MAP_ZOOM.max,
        attribution: "Photos : © <a href=\"https://cartes.gouv.fr/\">IGN</a> (Licence Ouverte) · <a href=\"https://cloudless.eox.at\">EOxCloudless</a> by EOX IT Services GmbH (Contains modified Copernicus Sentinel data 2025, <a href=\"https://creativecommons.org/licenses/by-nc-sa/4.0/\">CC BY-NC-SA</a>)" }),
      L.tileLayer("https://data.geopf.fr/wmts?SERVICE=WMTS&REQUEST=GetTile&VERSION=1.0.0&LAYER=ORTHOIMAGERY.ORTHOPHOTOS&STYLE=normal&TILEMATRIXSET=PM&FORMAT=image/jpeg&TILEMATRIX={z}&TILEROW={y}&TILECOL={x}",
        { maxZoom: MAP_ZOOM.max, errorTileUrl: NO_TILE }),
    ]);
    // Un seul fond à la fois : plan (par défaut), relief ou satellite ; chaque bouton allume le sien ou revient au plan.
    const layers = { plan, topo: relief, sat };
    let fond = prefs.topo ? "topo" : prefs.sat ? "sat" : "plan";
    const isTopo = () => fond === "topo";
    // Zoom maximal selon le mode : 10 avec Nuages ou Pluie, 17 avec le relief (le « + » se grise de lui-même).
    const applyMax = () => st.map.setMaxZoom(maxZoomFor({ sky: st.skyOn, topo: isTopo() }));
    layers[fond].addTo(st.map);
    const BASES = {
      topo: { cls: "map-base", label: "Fond relief", on: "Fond relief affiché (OpenTopoMap) : toucher pour revenir au plan", off: "Afficher le fond relief (courbes de niveau, sentiers ; OpenTopoMap)",
        icon: '<path d="M2.5 19.5 9 8.5l3.6 6 2.4-3.5 6.5 8.5z"/><path d="m7.2 11.6 1.8 1.4 1.6-1.6"/>' },
      sat: { cls: "map-base map-sat", label: "Fond satellite", on: "Fond satellite affiché (photos IGN et EOX) : toucher pour revenir au plan", off: "Afficher le fond satellite (photos aériennes, prises par beau temps : pas le ciel du jour)",
        icon: '<circle cx="12" cy="12" r="8.5"/><path d="M3.5 12h17 M12 3.5c-2.8 2.6-4 5.5-4 8.5s1.2 5.9 4 8.5 M12 3.5c2.8 2.6 4 5.5 4 8.5s-1.2 5.9-4 8.5"/>' },
    };
    const shows = [];
    for (const [kind, d] of Object.entries(BASES)) {
      const ctl = L.control({ position: "topleft" });
      ctl.onAdd = () => {
        const bar = L.DomUtil.create("div", `leaflet-bar ${d.cls}`), b = L.DomUtil.create("a", "", bar);
        b.href = "#"; b.setAttribute("role", "button"); b.setAttribute("aria-label", d.label);
        b.innerHTML = `<svg viewBox="0 0 24 24" width="20" height="20" aria-hidden="true" focusable="false">${d.icon}</svg>`;
        const show = () => { const on = fond === kind; b.title = on ? d.on : d.off; b.setAttribute("aria-pressed", String(on)); bar.classList.toggle("is-on", on); };
        shows.push(show); show();
        L.DomEvent.on(b, "click", (e) => {
          L.DomEvent.preventDefault(e); L.DomEvent.stopPropagation(e);
          const next = fond === kind ? "plan" : kind;
          layers[next].addTo(st.map); layers[fond].remove(); fond = next;
          applyMax(); // relief au zoom 18 ou 19 : la carte recule à 17 (le zoom retenu suit)
          shows.forEach((f) => f()); prefs.topo = fond === "topo"; prefs.sat = fond === "sat"; onSave?.(prefs);
        });
        return bar;
      };
      ctl.addTo(st.map);
    }
    st.stations = createStationLayer(L, st.map, {
      getTarget: () => st.target, load: (cc) => fetchStationsForMap(cc), distanceKm, stormWords: STORM_WORDS, metarLines,
      fmtTime: (ms) => formatLocal(new Date(ms), st.target.tz, { hour: "2-digit", minute: "2-digit" }),
    });
    // Le crédit des cartes (obligatoire) change de hauteur selon le fond et la largeur (3 lignes à 375 px avec le relief) :
    // la légende des calques, en bas à gauche, se place toujours au-dessus de lui (--attrib-h, lu par styles.css).
    // Valeurs météo de la carte (flèche du vent toujours, nuages, pluie, vent) : Open-Meteo, crédit obligatoire toujours visible (09/12/2026, absent jusque-là)
    st.map.attributionControl.addAttribution("<a href=\"https://open-meteo.com/\" rel=\"noopener\">Weather data by Open‑Meteo.com</a>"); // trait d'union insécable : « Open- / Meteo.com » se coupait
    st.map.attributionControl.setPrefix(false); // sans « Leaflet » ni drapeau : non exigé par sa licence (BSD), place gagnée ; Leaflet reste cité dans l'aide
    const attrib = st.map.attributionControl.getContainer();
    new ResizeObserver(() => box.style.setProperty("--attrib-h", `${attrib.offsetHeight}px`)).observe(attrib);
    L.control.scale({ position: "bottomright", metric: true, imperial: false, maxWidth: 110 }).addTo(st.map); // échelle des distances, sous le crédit des cartes
    // Deux échelles retenues chacune de son côté (zoomPlace, zoomSky) ; en passant de l'une à l'autre, le centre regardé est gardé.
    // Un zoom lancé juste avant (« + », « − », pincement) peut finir APRÈS le changement d'échelle et l'annuler (constaté le
    // 26/11/2026, l'animation de Leaflet démarre à l'image suivante) : le zoom choisi est donc tenu au moins LOCK_MS et LOCK_FRAMES
    // images (une page en arrière-plan ralentit les images : le temps seul ne suffit pas).
    const LOCK_MS = 700, LOCK_FRAMES = 4;
    let switching = false, lock = null;
    const setZoomQuiet = (z) => { switching = true; st.map.setZoom(z, { animate: false }); switching = false; };
    const toScale = (sky) => {
      st.skyOn = sky;
      const z = sky ? Math.min(prefs.zoomSky, maxZoomFor({ sky: true, topo: isTopo() })) : Math.min(prefs.zoomPlace, maxZoomFor({ topo: isTopo() }));
      if (sky) { setZoomQuiet(z); switching = true; applyMax(); switching = false; } else { switching = true; applyMax(); switching = false; setZoomQuiet(z); }
      const l = lock = { zoom: z, until: Date.now() + LOCK_MS, frames: 0 };
      const tick = () => { if (lock === l && ++l.frames < LOCK_FRAMES) requestAnimationFrame(tick); };
      requestAnimationFrame(tick);
    };
    st.sky = createSkyLayer(L, st.map, {
      getHere: () => ({ lat: st.target.lat, lon: st.target.lon, here: st.target.here }),
      fmtTime: (ms) => formatLocal(new Date(ms), st.target.tz, { hour: "2-digit", minute: "2-digit" }), // heures du lieu montré
      show: { clouds: false, rain: false }, // toujours éteints à l'ouverture
      onSwitch: toScale,
      onStamp: mapStamp, // heure de lecture sous le titre (14/12/2026 : la ligne sous la carte ne sert plus qu'aux pannes)
      timeline,
      radar: true, // radar de pluie observée (RainViewer)
    });
    st.map.on("zoomend", () => {
      if (switching) return;
      const zoom = st.map.getZoom();
      if (lock && (Date.now() < lock.until || lock.frames < LOCK_FRAMES)) { if (zoom !== lock.zoom) setZoomQuiet(lock.zoom); return; } // zoom arrivé en retard : on remet l'échelle choisie
      lock = null;
      if (st.skyOn) prefs.zoomSky = Math.min(zoom, MAP_ZOOM.skyMax); else prefs.zoomPlace = zoom;
      onSave?.(prefs);
    });
  } else { st.map.setView(here, keepZoom ? st.map.getZoom() : st.prefs.zoomPlace); st.sky?.update(); } // calques éteints à la fermeture : ouverture à l'échelle « lieu »
  st.centerBtn.title = centerTip; st.centerBtn.setAttribute("aria-label", centerTip);
  st.layer?.remove();
  st.layer = L.layerGroup(target.here
    ? [...(target.accuracy ? [L.circle(here, { radius: target.accuracy, color: "#285775", weight: 1, fillOpacity: 0.12 })] : []),
      L.circleMarker(here, { radius: 8, color: "#ffffff", weight: 3, fillColor: "#285775", fillOpacity: 1 })]
    : [L.circleMarker(here, { radius: 7, color: "#285775", weight: 3, fillColor: "#ffffff", fillOpacity: 1 })]).addTo(st.map);
  st.map.invalidateSize();
}
// Pression et sa tendance : flèche verte (hausse) ou rouge (baisse), simple trait si stable (dessinés : le caractère ↗ devient un pictogramme bleu sur iPhone), dite aussi aux lecteurs d'écran.
function showPressure(el, p) {
  el.textContent = p?.text ?? "… hPa";
  if (!p?.trend) return;
  const word = document.createElement("span");
  word.className = "sr-only"; word.textContent = `, ${TREND_WORD[p.trend.dir]}`;
  el.append(word);
  el.append(trendSign(p.trend.dir));
}
// Textes de la pression à l'heure du lieu ; la tendance arrive un peu après la mesure et complète l'affichage.
const pressureOf = (data, observed, trend = null, unreachable = false) => pressureDisplay(data.current.pressure, observed, (ms) => formatLocal(new Date(ms), data.location.timezone, { hour: "2-digit", minute: "2-digit" }), trend, unreachable);
const trendOf = (observedP) => observedP.then((o) => (o ? fetchPressureTrend(o) : null)).catch(() => null); // sans tendance : ni flèche ni aiguille dorée
function setHomeFlag(v) { try { localStorage.setItem(HOME_KEY, v); } catch { /* ignoré */ } }
// Position de l'appareil, puis prévision, pression et orages à cet endroit, rangés dans `geo` (écran d'accueil).
// Rend false si une autre recherche a pris le relais ; toute erreur est remontée.
// known : position déjà connue, reprise telle quelle (aucune demande à l'appareil).
async function readHere(id, onFound = () => {}, known = null) {
  const coords = known ?? await getPosition();
  if (id !== geo.loadId) return false;
  onFound();
  let named = null;
  try { named = await reverseGeocode(coords.latitude, coords.longitude); } catch { /* repli : « Position GPS » */ }
  if (id !== geo.loadId) return false;
  const place = placeFromPosition(coords, named);
  if (!place) throw new Error("coordonnées ou fuseau horaire invalides");
  // Prévision et pression mesurée (station la plus proche) en parallèle ; sans mesure, la valeur du modèle reste, marquée « ≈ ».
  // Orages observés : même lecture du réseau de stations, faite après la pression (gardée 10 min, donc sans second appel).
  const where = { latitude: coords.latitude, longitude: coords.longitude, countryCode: place.countryCode };
  let noStations = false; // stations injoignables (et non « aucune station proche »)
  const observedP = fetchObservedPressure(where).catch((e) => { noStations = isUnreachable(e?.kind); return null; });
  const stormsP = observedP.then(() => fetchObservedStorms(where)).catch(() => null); // null = inconnu (rien affiché)
  const precipP = observedP.then(() => fetchObservedPrecip(where)).catch(() => null);
  const trendP = trendOf(observedP);
  const warningsP = loadWarnings(place); // vigilances de la position (bas de l'écran) : ne bloque rien, ne lève jamais
  const [data, observed, storms, precip] = await Promise.all([fetchForecast(place), observedP, stormsP, precipP]);
  if (id !== geo.loadId) return false;
  setHomeFlag("ok"); // position accordée : l'écran d'accueil peut s'ouvrir au lancement
  Object.assign(geo, { at: Date.now(), data, coords, place, named: Boolean(named), pressure: pressureOf(data, observed, null, noStations), storms, precip, warnings: null, cc: place.countryCode });
  warningsP.then((w) => { if (geo.data !== data) return; geo.warnings = w; if (homeDlg.open && !view.there) renderHomeInfo(); });
  trendP.then((t) => {
    if (!t || geo.data !== data) return; // une autre position a été chargée entre-temps
    geo.pressure = pressureOf(data, observed, t);
    if (homeDlg.open) renderHome();
  });
  return true;
}
const walk = initWalk({
  // Tuiles de Balade (09/12/2026) : la carte du lieu de l'écran, calque « Pluie » ou « Vent », à l'heure du départ (at, ms ; null = maintenant)
  openMap: (layer, at, from) => { const t = homeTarget(); if (t) openMap(from, t, (m) => { from.title = m; from.closest(".walk-part")?.prepend(Object.assign(document.createElement("p"), { className: "muted small", textContent: m })); }, layer, at); },
  fallbackFocus: () => $("home-refresh"), // si l'heure touchée n'existe plus (écran d'accueil redessiné), le curseur revient sur Actualiser
  // mêmes modèles que l'écran d'accueil (selon le pays de la position)
  // Ici : la position ; Ailleurs : le lieu choisi (06/12/2026). Mêmes modèles que l'écran (selon le pays).
  getHere: () => { const s = src(); return s.coords && s.data ? { lat: s.coords.latitude, lon: s.coords.longitude, models: s.data.metadata?.modelsRequested ?? [], here: s.here, name: s.data.location.name, tz: s.data.location.timezone } : null; },
  getStorms: () => src().storms, // orages observés par les stations (repris en tête de « Balade ? »)
  getPrecip: () => src().precip, // pluie, bruine, neige observées (idem)
  getNowCode: () => src().data?.current.weatherCode ?? null, // ciel affiché en haut de l'écran (02/01/2027)
  fmtTime: (ms) => formatLocal(new Date(ms), src().data?.location.timezone ?? DEVICE_TZ, { hour: "2-digit", minute: "2-digit" }),
  // « 12 h » : lever ou coucher du soleil dans l'heure qui se termine à `ms` (même règle que les colonnes de l'écran)
  // + l'instant (`ms`) pour le compte à rebours de la prochaine ligne (12/12/2026)
  getSun: (ms) => { const d = src().data, tz = d?.location.timezone ?? DEVICE_TZ, s = d ? hourSun(localIso(ms, tz), d.daily) : null; return s ? { ...s, ms: localToMs(s.iso, tz) } : null; },
  // Soleil au départ (08/12/2026) : même tuile que l'écran, à l'instant du départ ; compte à rebours seulement pour un départ dans l'heure
  getSunBand: (ms, isNow) => { const d = src().data; return d ? buildSunBand(d, ms, { countdown: isNow }) : null; },
  isTomorrow: (ms) => { const tz = src().data?.location.timezone ?? DEVICE_TZ; return localIso(ms, tz).slice(0, 10) > localIso(Date.now(), tz).slice(0, 10); },
});
// Écran d'accueil : toucher une heure ouvre « Balade ? » pour un départ à cette heure (27/11/2026) ; la première colonne est l'heure en cours.
$("home-body").addEventListener("click", (e) => {
  // Toute la colonne d'une heure est touchable (13/12/2026, analyse d'Astra : « j'ai cliqué sur la température et rien ne s'est produit ») :
  // l'heure soulignée reste le seul bouton (un arrêt de Tab par heure, VoiceOver lit les valeurs à part), un toucher ailleurs dans la colonne vaut pour elle.
  const b = e.target.closest("button.home-h-walk") ?? e.target.closest("#home .home-hour")?.querySelector("button.home-h-walk"), s = src();
  if (e.target.closest("button.home-12h-btn") && s.coords && s.data) { walk.open12(e.target.closest("button")); return; } // « 12 h » (12/12/2026)
  if (!b || !s.coords || !s.data) return;
  if (b.dataset.now) { walk.openAt(null, b); return; }
  const at = localToMs(b.dataset.time, s.data.location.timezone);
  if (at !== null) walk.openAt(at, b);
});
// Pression de l'écran d'accueil : un seul bouton, replacé à chaque dessin de l'écran.
const homeBaroBtn = Object.assign(document.createElement("button"), { type: "button", className: "home-baro", title: "Ouvrir le baromètre" });
homeBaroBtn.setAttribute("aria-haspopup", "dialog");
homeBaroBtn.innerHTML = '<svg class="mini-svg" viewBox="0 0 24 24" aria-hidden="true" focusable="false"><use href="#ico-baro"/></svg><span class="sr-only">Baromètre, pression : </span><span></span>';
initBarometer([
  { openBtn: homeBaroBtn, getPressure: () => src().pressure },
]);

// Écran d'accueil (25/11/2026) : les 4 heures à venir à la position de l'appareil, au lancement sur téléphone.
// « Toutes les prévisions » marche tout de suite : la page se charge dessous.
const homeDlg = $("home");
// Zone de l'heure et de la batterie sur iPhone (15/12/2026) : iOS 26+ ignore theme-color et prend la couleur d'un élément fixe en haut,
// sur toute la largeur (WebKit, LocalFrameView::fixedContainerEdges). Nos fenêtres plein écran ne suffisent pas : pour elles, il garde la
// couleur précédente. D'où une bande invisible par fenêtre (.status-tint), à la couleur de son bandeau.
for (const id of ["home", "day", "walk", "walk12", "home-map-dlg"]) {
  const t = document.createElement("div"); t.className = "status-tint"; t.setAttribute("aria-hidden", "true"); $(id).append(t);
}
// WebKit ne relit la couleur que si un élément fixe apparaît ou disparaît (ouvrir une fenêtre suffit) : même fenêtre, on en ajoute un, puis on le retire.
function retint() {
  const n = document.createElement("div"); n.className = "status-nudge"; n.setAttribute("aria-hidden", "true");
  homeDlg.append(n); setTimeout(() => n.remove(), 300);
}
matchMedia("(prefers-color-scheme: dark)").addEventListener("change", retint);
const home = { steps: undefined, walk: null, data: null, page: 0, pageOf: null }; // steps : undefined = en cours de lecture, null = illisible ; data : prévision à laquelle ils se rapportent ; page : décalage en heures des 4 heures affichées, 0 = maintenant (pageOf : pour quelle prévision)
const homeTime = (ms) => formatLocal(new Date(ms), src().data.location.timezone, { hour: "2-digit", minute: "2-digit" });
// Haut de l'écran selon l'écran affiché : Ici, épingle et nom de la position ; Ailleurs, le bouton du lieu tient lieu de nom
// (le nom n'est pas écrit deux fois ; il ouvre « Choisir un lieu »).
// Nom court d'un lieu : « Tokyo (Japon) », « Agay » en France (demandé le 08/12/2026). Bouton du lieu d'Ailleurs et « dernier : … » d'Ici.
function placeShort(p) { return p.country && p.countryCode !== "FR" && p.country !== "France" ? `${p.name} (${p.country})` : p.name; }
function renderHomeHead(s) {
  if (homeDlg.classList.contains("is-there") === Boolean(s.here)) retint(); // l'écran change : la zone de l'heure aussi
  homeDlg.classList.toggle("is-there", !s.here);
  homeDlg.setAttribute("aria-label", s.here ? "Météo de maintenant et des 24 prochaines heures, à votre position" : "Météo du lieu choisi");
  // Bouton du bas (06/12/2026, choix B) : sur Ailleurs, « Ici » et, dessous en petit italique gris, le nom de la position (s'il est connu).
  // Sur Ici (06/12/2026, choix A) : « Ailleurs » et, dessous, « dernier : Paris » (le dernier lieu choisi, celui qu'Ailleurs affichera).
  const thereName = state.place ? placeShort(state.place) : "";
  const hereName = s.here ? (thereName ? `dernier\u00a0: ${thereName}` : "") : geo.data ? geo.data.location.name : "";
  const sw = $("home-switch"), main = document.createElement("span");
  main.textContent = s.here ? "Ailleurs" : "Ici";
  sw.replaceChildren(main);
  if (hereName) { const sub = document.createElement("span"), i = document.createElement("i"); sub.className = "sw-sub"; i.textContent = hereName; sub.append(i); sw.append(sub); }
  $("home-switch").title = s.here ? "Choisir un autre lieu" : "Revenir à votre position";
  $("home-refresh").title = s.here ? "Relire la position et recharger la météo" : "Recharger la météo du lieu choisi";
  $("home-mini").title = `Balade ? Partir maintenant ou à une autre heure, ${s.here ? "à votre position" : "au lieu choisi"}`;
  $("home-mini").setAttribute("aria-label", $("home-mini").title);
  $("home-map-btn").title = s.here ? "Carte de votre position, avec nuages, pluie et vent" : "Carte du lieu choisi, avec nuages, pluie et vent";
  $("home-map-btn").setAttribute("aria-label", s.here ? "Carte de votre position" : "Carte du lieu choisi");
  if (s.here) { if (s.data) $("home-place").replaceChildren(buildPin(), s.data.location.name); }
  else $("home-place").replaceChildren();
  paintWhen(s);
}
// Ailleurs : l'heure du lieu, nommée si son fuseau n'est pas celui de l'appareil (comme sur l'ancienne page).
// Ancienneté (12/12/2026, variante D) : « Actualisé à 18:02 · il y a 12 min », relue chaque minute par tickSun ;
// « , à votre position » retiré sur Ici (l'épingle rouge le dit déjà, et la ligne passait sur deux lignes à 402 px).
function paintWhen(s = src()) {
  const tz = s.data?.location.timezone, age = s.data ? ageText(s.at, Date.now()) : null;
  $("home-when").textContent = !s.data ? (s.here ? "À votre position" : "")
    : `Actualisé à ${homeTime(s.at)}${!s.here && tz !== DEVICE_TZ ? `, heure de ${s.data.location.name}` : ""}${age ? ` · ${age}` : ""}`;
}
function renderHome() {
  const s = src(), { data } = s;
  renderHomeHead(s);
  if (!data) { $("home-now").replaceChildren(); $("home-body").replaceChildren(); homeBar.replaceChildren(); return; } // Ailleurs, lieu en cours de chargement
  const { steps } = s;
  showPressure(homeBaroBtn.lastElementChild, s.pressure);
  homeBaroBtn.disabled = typeof s.pressure?.hpa !== "number"; // sans valeur, rien à montrer sur le cadran
  $("home-map-btn").disabled = !s.coords;
  if (s.here && dayDlg.open && dayView.home && dayView.data !== data) renderDay(); // nouvelle prévision à la position : le détail ouvert suit
  const baroHadFocus = document.activeElement === homeBaroBtn; // redessiner l'écran le lui ferait perdre
  const storm = stormText(s.storms, homeTime);
  const precip = precipText(s.precip, homeTime);
  $("home-now").replaceChildren(buildHomeNow(data, homeBaroBtn)); // bouton « icône, valeur, tendance » : ouvre le baromètre
  fillHomeBar(s);
  if (home.pageOf !== data) Object.assign(home, { page: 0, pageOf: data }); // nouvelles valeurs : retour aux 4 premières heures
  // Avertissements : les 4 premières heures seulement (leurs textes disent « dans les 4 heures »).
  // Pastille de chaque heure teintée par le verdict de Balade pour un départ au début de l'heure (22/12/2026, comme le tableau des 24 h ;
  // première colonne = départ maintenant, avec la pluie observée près d'ici). Quarts d'heure pas encore lus : pastilles neutres.
  const tz = data.location.timezone, wetNow = (s.precip ?? []).some((p) => !p.code.startsWith("RE"));
  const verdicts = s.walk ? (starts) => hourVerdicts(s.walk.rows, s.walk.hourly, starts.map((t) => (t ? localToMs(t, tz) ?? NaN : NaN)), { wetNow, nowCode: data.current.weatherCode }) : null;
  const skyAt = s.walk ? (t) => { const ms = localToMs(t, tz); return ms === null ? null : hourSky(s.walk.rows, ms); } : null; // ciel dominant de l'heure (02/01/2027)
  $("home-body").replaceChildren(buildHome({ data, steps, verdicts, skyAt, off: home.page, fmtTime: homeTime, alerts: [storm, precip && `${precip} C'est une observation, pas une prévision.`, ...homeAlerts(data, (steps ?? []).slice(0, HOME_STEPS), homeTime)].filter(Boolean) }));
  wireHomeStrip($("home-body"), home.page, (n) => { home.page = n; });
  renderHomeInfo();
  if (baroHadFocus) homeBaroBtn.focus();
  tickSun();
  syncWeekBtn(); // bouton « 7 jours » / « ↑ » selon l'endroit
  fitHomeBars();
}
// Tuile du soleil visible à l'ouverture (13/12/2026, demandé, Mac et toutes tailles) : si elle passe sous les boutons du bas, les
// bâtons de pluie raccourcissent d'autant (BARS_MIN au plus bas ; en dessous, l'écran défile comme avant). Calcul refait à chaque
// dessin et quand la fenêtre change de taille. Règle générale : elle ne fait rien quand tout tient déjà (iPhone, iPad).
const BARS_MIN = 26;
function fitHomeBars() {
  const bars = $("home-body").querySelector(".home-rain .home-bars"), sun = $("home-body").querySelector(".home-today");
  if (!bars || !sun || !homeDlg.open) return;
  bars.style.removeProperty("--bars");
  const foot = homeDlg.querySelector(".home-foot");
  const over = sun.getBoundingClientRect().bottom + homeDlg.scrollTop + 6 - (homeDlg.clientHeight - foot.offsetHeight);
  if (over <= 0) return;
  const cur = parseFloat(getComputedStyle(bars).getPropertyValue("--bars")) || 0;
  bars.style.setProperty("--bars", `${Math.max(BARS_MIN, Math.floor(cur - over))}px`);
}
let fitTimer = 0;
addEventListener("resize", () => { clearTimeout(fitTimer); fitTimer = setTimeout(fitHomeBars, 120); });
// Bas de l'écran (06/12/2026, lot 4a) : vigilances et sources, repliées, puis les attributions obligatoires (ECCC si ses alertes sont
// affichées). Ici, ce sont celles de la position. Redessinées seules quand la vigilance arrive.
// Une seule tuile depuis le 07/12/2026 (demandé : deux tuiles regroupées, flèche plus discrète) : sous le titre, une ligne d'état
// par partie (la vigilance reste lisible repliée) ; dépliée, ces lignes disparaissent (sinon tout était dit deux fois : « confus »)
// et chaque partie commence par son petit titre : l'état de la vigilance, puis « Sources et limites ».
function foldZone(cls, title, statuses, ...body) {
  const d = document.createElement("details"), sum = document.createElement("summary"), h2 = document.createElement("h2");
  d.className = `home-zone fold home-fold ${cls}`; h2.textContent = title; sum.append(h2);
  for (const [text, alert] of statuses) { const st = document.createElement("span"); st.className = `fold-status${alert ? " is-alert" : ""}`; st.textContent = text; sum.append(st); }
  d.append(sum, ...body);
  return foldTip(d, `« ${title} »`);
}
const foldPart = (title) => { const h = document.createElement("h3"); h.className = "home-fold-part"; h.textContent = title; return h; };
function renderHomeInfo() {
  const s = src(), body = $("home-body");
  if (!s.data || !body.childElementCount) return;
  const old = body.querySelector(".home-info"), wasOpen = [...(old?.querySelectorAll("details.home-fold") ?? [])].map((d) => d.open);
  const st = warningsStatus(s.data, s.warnings), box = document.createElement("div");
  box.className = "home-info";
  box.append(foldZone("home-more-info", "Vigilances, sources et limites",
    [[st.text, st.alert], ["Modèles utilisés, dates, données manquantes, limites", false]],
    buildWarnings(s.data, s.warnings), foldPart("Sources et limites"), buildSources(s.data, s.warnings)),
    buildAttribution(s.data, s.warnings));
  box.querySelectorAll("details.home-fold").forEach((d, i) => { d.open = wasOpen[i] ?? false; }); // un redessin ne referme pas ce qui était ouvert
  if (old) old.replaceWith(box); else body.append(box);
}
// Carte du soleil (27/11/2026) : compte à rebours et barre du jour à l'heure réelle, recalculés à chaque minute tant que l'écran
// d'accueil est ouvert (seule cette carte est remplacée : la page des 12 heures et le focus ne bougent pas).
let sunTick = 0;
function tickSun() {
  clearTimeout(sunTick);
  const { data } = src();
  if (!homeDlg.open || !data) return;
  paintWhen(); // « il y a … » avance avec la minute
  const old = $("home-body").querySelector(".home-today"), band = buildSunBand(data, Date.now());
  if (old) { if (band) old.replaceWith(band); else old.remove(); }
  sunTick = setTimeout(() => { tickSun(); keepFresh(); }, 60000 - (Date.now() % 60000) + 50); // juste après le changement de minute
}
homeDlg.addEventListener("close", () => clearTimeout(sunTick));
// Appli laissée ouverte (23/12/2026) : vérifié chaque minute, sur l'écran affiché seulement et si aucune autre fenêtre n'est ouverte par-dessus.
let lastTouchMs = Date.now(), lastOpenTryMs = null;
for (const t of ["pointerdown", "touchmove", "wheel", "keydown"]) document.addEventListener(t, () => { lastTouchMs = Date.now(); }, { capture: true, passive: true });
const readHour = (s, now) => { const tz = s.data.location.timezone; return { atMs: s.at, hourAt: localIso(s.at, tz).slice(0, 13), hourNow: localIso(now, tz).slice(0, 13), now }; };
async function keepFresh() {
  const s = src(), now = Date.now();
  if (document.hidden || !homeDlg.open || !s.data || document.querySelector("dialog[open]:not(#home)")) return;
  if (!shouldKeepFresh({ ...readHour(s, now), busy: s.here ? $("home-refresh").disabled : state.loading, idleMs: Math.max(0, now - lastTouchMs), lastTryMs: lastOpenTryMs })) return;
  lastOpenTryMs = now;
  if (!s.here) { load(wanted, { quiet: samePoint(wanted, state.place) }); return; }
  // Position : relue seulement si l'autorisation est acquise ; sinon la dernière connue, pour ne jamais faire surgir une demande sans un toucher.
  let granted = false;
  try { granted = (await navigator.permissions.query({ name: "geolocation" })).state === "granted"; } catch { /* inconnu : dernière position */ }
  if (!view.there && !$("home-refresh").disabled) fillHome({ quiet: true, known: granted ? null : geo.coords });
}
// force = false : une position lue il y a moins de 10 minutes (écran d'accueil ou vue 🥾) sert telle quelle.
// asked : ouvert par la maison ; un refus de position est alors expliqué, au lieu de fermer l'écran sans un mot.
// quiet : relecture d'elle-même, sans « Mise à jour… » ; known : position reprise au lieu d'être redemandée.
async function fillHome({ force = true, asked = false, quiet = false, known = null } = {}) {
  const id = ++geo.loadId, msg = $("home-msg"), btn = $("home-refresh");
  const fresh = !force && geo.data && Date.now() - geo.at < GEO_MAX_AGE_MS;
  if (!quiet) msg.textContent = fresh ? "" : geo.data ? "Mise à jour…" : "Recherche de votre position…";
  if (!fresh && !geo.data) renderHome(); // Ici sans valeurs encore : en-tête de « Ici », corps vide
  btn.disabled = true;
  try {
    if (!fresh && !await readHere(id, () => { if (!geo.data && !view.there) msg.textContent = "Chargement de la météo…"; }, known)) return;
    const { data, coords, at } = geo;
    if (view.there) return; // passé à « Ailleurs » entre-temps : la position est gardée pour le retour
    msg.textContent = "";
    renderHome(); preloadDial();
    if (home.data === data && home.steps) return; // pluie par quart d'heure déjà lue pour ces valeurs
    let steps = null, walkData = null;
    try {
      const { rows, hourly } = await fetchNextHour({ lat: coords.latitude, lon: coords.longitude, here: true, models: data.metadata.modelsRequested });
      steps = homeSteps(rows, at, HOME_STEPS * HOME_PAGES); walkData = { rows, hourly }; // rows, hourly : couleur des heures (verdict de Balade)
    } catch { /* « indisponible » affiché */ }
    if (geo.data !== data) return;
    Object.assign(home, { data, steps, walk: walkData });
    if (!view.there) renderHome();
  } catch (e) {
    if (id !== geo.loadId || !homeDlg.open || view.there) return;
    if (e.kind === "denied") setHomeFlag("no"); // ne plus l'ouvrir au lancement, jusqu'à ce que la position réussisse
    if (e.kind === "denied" && !geo.data && !asked) { setView(true); return; } // position refusée : « Ailleurs » (dernier lieu), jamais une autre ville présentée comme ici
    msg.textContent = `${geo.data ? `Mise à jour impossible (valeurs de ${homeTime(geo.at)})` : "Position ou météo indisponible"} : ${e.message}${e.kind === "denied" ? ` ${deniedHelp(isIOS())}` : ""}`;
  } finally { if (id === geo.loadId) btn.disabled = false; }
}
function openHome(mode, { asked = false } = {}) {
  if (!homeDlg.open) homeDlg.showModal();
  view.there = false;
  home.page = 0; // chaque ouverture repart des 4 premières heures
  $("home-ask").hidden = mode !== "ask"; homeDlg.classList.toggle("is-ask", mode === "ask");
  if (mode !== "ask") fillHome({ force: false, asked }); // aucun bouton n'est mis au premier plan (autofocus sur le conteneur) : Safari l'entourerait d'un gros contour
}
$("home-ask-btn").addEventListener("click", () => { $("home-ask").hidden = true; homeDlg.classList.remove("is-ask"); retint(); fillHome(); });
// Ailleurs (06/12/2026, lot 4a) : le même écran, au lieu choisi dans la liste (chargé à la première demande, puis gardé).
function setView(toThere) {
  if (!homeDlg.open) homeDlg.showModal();
  view.there = toThere;
  home.page = 0;
  $("home-ask").hidden = true; homeDlg.classList.remove("is-ask");
  homeDlg.scrollTop = 0;
  if (!toThere) { renderHome(); fillHome({ force: false, asked: true }); return; } // anciennes valeurs de la position (ou rien) pendant la relecture
  $("home-refresh").disabled = false; // la recherche de position l'avait désactivé : elle ne concerne qu'Ici
  $("home-msg").textContent = state.data ? state.status ?? "" : "Chargement…";
  renderHome();
  if (!state.data && !state.loading) load(wanted);
  else if (state.data && !state.loading && isPastHour(readHour(src(), Date.now()))) load(wanted, { quiet: samePoint(wanted, state.place) }); // valeurs d'une heure passée : relues
  else if (state.data && there.of !== state.data) loadThere(state.place, state.data, state.loadId);
}
// Ailleurs : quarts d'heure (pour la pluie et les avertissements) et observations des stations au lieu choisi, après sa prévision.
async function loadThere(place, data, id) {
  there.of = data; there.steps = undefined; there.walk = null; there.storms = null; there.precip = null;
  const where = { latitude: place.latitude, longitude: place.longitude, countryCode: place.countryCode };
  const obs = Promise.all([fetchObservedStorms(where).catch(() => null), fetchObservedPrecip(where).catch(() => null)])
    .then(([storms, precip]) => { if (there.of !== data) return; Object.assign(there, { storms, precip }); if (view.there && id === state.loadId) renderHome(); });
  let steps = null, walkData = null;
  try {
    const { rows, hourly } = await fetchNextHour({ lat: place.latitude, lon: place.longitude, here: false, models: data.metadata.modelsRequested });
    steps = homeSteps(rows, Date.parse(data.metadata.fetchedAt), HOME_STEPS * HOME_PAGES); walkData = { rows, hourly };
  } catch { /* « indisponible » affiché */ }
  if (there.of !== data) return;
  there.steps = steps; there.walk = walkData;
  if (view.there && id === state.loadId) renderHome();
  await obs;
}
// Bouton du bas « Ailleurs » / « Ici » (06/12/2026, remplace « Toutes les prévisions ») : passe d'un écran à l'autre.
// Invitation déclinée (« Ailleurs » sous « Utiliser ma position ») : elle ne revient pas.
$("home-switch").addEventListener("click", () => {
  if (homeDlg.classList.contains("is-ask")) setHomeFlag("no");
  setView(!view.there);
});
// La touche Échap ne ferme pas l'écran : il n'y a rien dessous.
homeDlg.addEventListener("cancel", (e) => e.preventDefault());
// Marcheur (06/12/2026) : « Balade ? » directement, départ maintenant (‹ › pour une autre heure, jusqu'à 24 h). La vue des 12 heures n'existe plus.
// Bouton « 7 jours » (12/12/2026, demandé, maquette maquettes/sept-jours-acces.html, choix A) : l'écran défile en douceur jusqu'aux 7 jours.
// 13/12/2026 (demandé : « pas cohérent », on descendait par un bouton et on remontait par le rond ↑ flottant ; maquette
// maquettes/barre-7jours.html, choix A3) : un seul bouton fait l'aller et le retour. Tant que les 7 jours n'occupent pas l'écran,
// calendrier « 7 » (descend) ; dès que le haut de la carte a passé le milieu de l'écran, flèche ↑ seule (remonte en haut). Le rond ↑
// n'existe plus sur Ici / Ailleurs (il reste dans le détail d'un jour). Défiler au doigt change le bouton de la même façon.
const weekBtn = $("home-week-btn");
const smooth = () => (matchMedia("(prefers-reduced-motion: reduce)").matches ? "auto" : "smooth");
function syncWeekBtn() {
  const weekBtn = $("home-week-btn"), w = $("home-body").querySelector(".home-week"); // appelée aussi par renderHome, plus haut
  const up = !!w && w.getBoundingClientRect().top < homeDlg.clientHeight / 2;
  if (weekBtn.classList.contains("is-up") === up) return;
  weekBtn.classList.toggle("is-up", up);
  const t = up ? "Revenir en haut de l'écran" : "Aller aux 7 jours";
  weekBtn.setAttribute("aria-label", t); weekBtn.title = t;
}
homeDlg.addEventListener("scroll", syncWeekBtn, { passive: true });
weekBtn.addEventListener("click", () => {
  if (weekBtn.classList.contains("is-up")) homeDlg.scrollTo({ top: 0, behavior: smooth() });
  else $("home-body").querySelector(".home-week")?.scrollIntoView({ behavior: smooth(), block: "start" });
});
$("home-mini").addEventListener("click", () => { const s = src(); if (s.coords && s.data) walk.openAt(null, $("home-mini")); });
$("home-refresh").addEventListener("click", () => { if (!view.there) fillHome(); else load(wanted); }); // le lieu demandé, même si son chargement a échoué
// Carte plein écran : Leaflet chargé au premier toucher, carte créée une fois (après l'ouverture : il lui faut sa taille), recentrée à chaque ouverture.
// Zoom et fond (plan ou relief) retenus sur l'appareil (meteo.map) ; au départ, zone d'environ 200 km, plan.
// Nuages et pluie éteints à chaque ouverture (demandé le 26/11/2026).
const MAP_KEY = "meteo.map";
function readMapPrefs() { try { return parseMapPrefs(localStorage.getItem(MAP_KEY)); } catch { return parseMapPrefs(null); } }
const saveMapPrefs = (p) => { try { localStorage.setItem(MAP_KEY, JSON.stringify({ zoomPlace: p.zoomPlace, zoomSky: p.zoomSky, topo: p.topo === true, sat: p.sat === true })); } catch { /* ignoré */ } };
const homeMapDlg = $("home-map-dlg");
// Sous le titre : coordonnées du lieu marqué (pas du centre de l'écran) puis, dès qu'un calque a été lu, « actualisé à 16:47 »
// (heure du lieu ; prévision : dernière lecture, relue au déplacement ; radar : liste des images).
let mapTarget = null;
function mapStamp(ms) {
  if (!mapTarget) return;
  const at = ms ? ` · actualisé à ${formatLocal(new Date(ms), mapTarget.tz, { hour: "2-digit", minute: "2-digit" })}` : "";
  $("home-map-gps").textContent = formatCoords(mapTarget.lat, mapTarget.lon) + at;
}
// btn : bouton qui ouvre la carte (désactivé pendant le chargement, puis rendu tel qu'il était) ; target : lieu montré (voir drawMap) ;
// fail(texte) : où dire que la carte est indisponible. Titre : « à votre position » seulement pour la position actuelle, sinon le nom du lieu.
// layer : calque allumé dès l'ouverture (« wind » depuis la pastille du vent de l'écran d'accueil, « rain » depuis l'icône du ciel), échelle « météo » comme au toucher.
async function openMap(btn, target, fail, layer = null, at = null) {
  const was = btn.disabled;
  btn.disabled = true;
  try {
    const L = await loadLeaflet();
    const where = target.here ? "à votre position" : target.name;
    $("home-map-title").querySelector("span").textContent = `· ${where}`;
    mapTarget = target; mapStamp(null);
    $("home-map").setAttribute("aria-label", target.here ? "Carte de votre position" : `Carte : ${target.name}`);
    homeMapDlg.showModal();
    drawMap(L, target, { saved: readMapPrefs(), onSave: saveMapPrefs, timeline: true });
    mapState.sky.only(layer); // ouverte par une icône d'un sujet : seul son interrupteur ; par le bouton carte : tous
    if (layer) mapState.sky.turnOn(layer);
    if (at !== null) mapState.sky.goAt(at); // Balade : la réglette sur l'heure du départ (au-delà de 12 h : « Maintenant »)
  } catch (e) { fail(`Carte indisponible : ${e.message}`); }
  finally { btn.disabled = was; }
}
// Ailleurs : le lieu choisi (anneau blanc cerclé de bleu, titre = son nom).
function thereTarget() {
  const p = state.place, d = state.data;
  return p && d ? { lat: p.latitude, lon: p.longitude, accuracy: null, here: false, name: placeName(d.location), tz: d.location.timezone, cc: p.countryCode } : null;
}
const homeTarget = () => (view.there ? thereTarget() : geo.coords ? geoTarget() : null); // Ici : la position ; Ailleurs : le lieu choisi
$("home-map-btn").addEventListener("click", () => { const t = homeTarget(); if (t) openMap($("home-map-btn"), t, (m) => { $("home-msg").textContent = m; }); });
// Pastille du vent et icône du ciel (refaites à chaque dessin de l'écran) : la même carte, calque « Vent » ou « Pluie » allumé.
$("home-now").addEventListener("click", (e) => {
  const b = e.target.closest("button.home-wind, button.home-icon"); // vent : calque « Vent » ; icône du ciel : calque « Pluie »
  const t = b ? homeTarget() : null;
  if (t) openMap(b, t, (m) => { $("home-msg").textContent = m; }, b.classList.contains("home-wind") ? "wind" : "rain");
});
$("home-map-close").addEventListener("click", () => homeMapDlg.close());
// Fermer ou Échap : la lecture des heures s'arrête et les calques s'éteignent (la carte se rouvre toujours sans nuages ni pluie).
homeMapDlg.addEventListener("close", () => { mapState.setBare?.(false); mapState.sky?.pause(); mapState.sky?.off(); mapState.stations?.off(); });
// Légende de l'écran d'accueil : onglet « Accueil » de l'aide (27/11/2026), rempli chaque fois qu'il est montré, avec les modèles du moment.
function fillHomeLegend() {
  const { data, steps } = src();
  const { sections, notes } = homeLegend(data, data ? steps ?? null : null);
  $("home-legend").replaceChildren(buildLegend(sections));
  $("home-notes").replaceChildren(...notes.map(([what, text]) => {
    const li = document.createElement("li"), b = document.createElement("strong");
    b.textContent = what; li.append(b, ` : ${text}`);
    return li;
  }));
}
let info = null; // aide (info.js), créée au démarrage
$("home-info").addEventListener("click", () => info?.openHome($("home-info")));
$("ask-info").addEventListener("click", () => info?.openGuide($("ask-info"))); // écran d'invitation : le Guide (17/12/2026)

// Détail d'un jour (28/11/2026) : le nom d'un jour de la page ouvre son écran plein écran (day.js) ; ‹ › passe au jour voisin.
// Un seul écouteur (les lignes sont redessinées à chaque changement d'onglet). Le focus revient au nom touché à la fermeture.
const dayDlg = $("day");

// Retour en haut (06/12/2026, demandé) : l'écran (Ici / Ailleurs) et le détail d'un jour défilent sous leur bandeau du haut, resté
// fixe ; dès que le contenu a commencé à passer dessous, un bouton ↑ apparaît en bas à droite, juste au-dessus des boutons du bas.
// withButton = false (Ici / Ailleurs, 13/12/2026) : seulement la mesure de --foot-h ; le bouton « 7 jours » / « ↑ » remonte.
function wireToTop(dlg, withButton = true) {
  const foot = dlg.querySelector(".home-foot"), inner = dlg.querySelector(".home-in");
  new ResizeObserver(() => dlg.style.setProperty("--foot-h", `${foot.offsetHeight}px`)).observe(foot);
  if (!withButton) return;
  const b = document.createElement("button");
  b.type = "button"; b.className = "btn nav-sq to-top"; b.hidden = true;
  b.setAttribute("aria-label", "Revenir en haut"); b.title = "Revenir en haut";
  b.innerHTML = '<svg class="mini-svg" viewBox="0 0 24 24" width="26" height="26" aria-hidden="true" focusable="false"><path d="M12 19V5M5.5 11.5 12 5l6.5 6.5"/></svg>';
  inner.append(b);
  const show = () => { b.hidden = dlg.scrollTop < 4; };
  dlg.addEventListener("scroll", show, { passive: true });
  b.addEventListener("click", () => {
    inner.focus({ preventScroll: true }); // le bouton va disparaître : le focus reste dans l'écran
    dlg.scrollTo({ top: 0, behavior: matchMedia("(prefers-reduced-motion: reduce)").matches ? "auto" : "smooth" });
  });
}
wireToTop(homeDlg, false);
wireToTop(dayDlg);
// Ligne repliée (07/12/2026, maquette maquettes/bandeau-compact.html, choix C) : le bandeau du haut ne reste plus fixé ; quand il est
// sorti de l'écran (Ici, Ailleurs) ou dès que la pilule de retour est sortie (détail d'un jour, qui défile peu), une ligne fixe de 52 px glisse
// à sa place, par-dessus le contenu (rien ne saute). watched : l'élément dont la sortie la fait apparaître.
function wireMiniBar(dlg, watched) {
  const bar = document.createElement("div");
  bar.className = "mini-bar"; bar.inert = true;
  dlg.querySelector(".home-in").prepend(bar);
  new IntersectionObserver(([e]) => {
    const on = dlg.open && !e.isIntersecting && e.boundingClientRect.height > 0 && e.boundingClientRect.bottom < 60; // parti vers le haut, pas caché
    bar.classList.toggle("is-on", on); bar.inert = !on;
  }, { root: dlg, rootMargin: "-52px 0px 0px 0px" }).observe(watched);
  return bar;
}
const homeBar = wireMiniBar(homeDlg, homeDlg.querySelector(".home-top"));
const dayBar = wireMiniBar(dayDlg, dayDlg.querySelector(".day-nav")); // dès que la pilule de retour sort : le retour reste toujours à portée
const barText = (cls, text, title) => { const s = document.createElement("span"); s.className = cls; s.textContent = text; if (title) s.title = title; return s; };
// Ici : épingle et nom de la position ; Ailleurs : nom du lieu choisi. Puis ciel et température, ↻ et « i » (mêmes actions que le bandeau).
function fillHomeBar(s) {
  const m = homeMiniText(s.data), name = barText("mb-name", "");
  if (s.here) name.append(buildPin());
  name.append(s.here ? s.data.location.name : state.place?.name ?? s.data.location.name);
  const copy = (id) => {
    const b = document.createElement("button"), src = $(id);
    b.type = "button"; b.className = `btn nav-sq${id === "home-info" ? " home-i" : ""}`; b.innerHTML = src.innerHTML;
    b.title = src.title; b.setAttribute("aria-label", src.getAttribute("aria-label"));
    b.addEventListener("click", () => (id === "home-info" ? info?.openHome(b) : src.click())); // l'aide rend le focus à ce bouton-ci
    return b;
  };
  homeBar.replaceChildren(name, barText("mb-wx", `${m.icon}\u00a0${m.temp}`, m.label), barText("mb-sp", ""), copy("home-refresh"), copy("home-info"));
}
const dayView = { i: 0, from: null, home: false, data: null }; // home : ouvert depuis l'écran d'accueil (position), sinon la page ; data : prévision dessinée
// Source du détail : la page (lieu affiché) ou, depuis les 7 jours de l'écran d'accueil (06/12/2026), la position de l'appareil.
const daySrc = () => (dayView.home ? { d: geo.data, place: geo.place } : { d: state.data, place: state.place });
// Glissement (28/11/2026, demandé ; refait le même jour sur le modèle exact de l'écran d'accueil) : les cartes restent en place et
// leur contenu glisse dedans. Une piste de 7 jours par carte (pager + wireHomePages de home.js) : pluie, bâtons et moments suivent
// le doigt ensemble, calage au lâcher (swipeTarget), trackpad à deux doigts. Au calage, le reste (bandeau du haut, encadré
// « Hors du commun », lignes du bas) passe au jour affiché (showDay) ; la hauteur de chaque carte suit le jour affiché (fitDay).
const DAY_TILES = [".home-rain", ".day-rain-h", ".home-hours"];
let dayGo = null, dayParts = [];
// Jour affiché en bleu dans la réglette du bas (aussi pendant un glissé, avant que la page ait fini de glisser).
function markDay(i) { $("day-days").querySelectorAll("button").forEach((b, j) => { b.classList.toggle("is-on", j === i); if (j === i) b.setAttribute("aria-current", "date"); else b.removeAttribute("aria-current"); }); }
function renderDay() {
  const { d, place } = daySrc(), src = place ? officialSource(place) : null;
  dayView.data = d;
  const opts = { now: localIso(Date.now(), d.location.timezone), official: src ? [src, src.extra].filter(Boolean) : [] };
  dayView.i = Math.max(0, Math.min(dayView.i, d.daily.length - 1));
  dayParts = d.daily.map((_, j) => { const box = document.createElement("div"); box.append(buildDayBody(d, j, opts)); return box; });
  const frames = DAY_TILES.map((sel) => {
    const frame = dayParts[dayView.i].querySelector(sel).cloneNode(false); // la carte (ses classes) ; le contenu vient de chaque jour
    frame.append(homePager(dayParts.map((p) => [...p.querySelector(sel).childNodes]), dayView.i));
    return frame;
  });
  $("day-body").replaceChildren(...frames);
  // Réglette des jours (07/12/2026, remplace ‹ ›) : un bouton par jour, libellé court et petit trait ; le jour affiché en bleu.
  $("day-days").replaceChildren(...d.daily.map((x, j) => {
    const b = document.createElement("button"), lab = document.createElement("span");
    b.type = "button"; b.dataset.day = j; lab.textContent = dayShort(x.date, j);
    b.title = `Détail du ${longDay(x.date)}`; b.setAttribute("aria-label", longDay(x.date));
    b.append(lab, document.createElement("i"));
    return b;
  }));
  dayGo = wireHomePages($("day-body"), dayView.i, showDay);
  showDay(dayView.i);
  dayDlg.scrollTop = 0;
}
function showDay(i) {
  const { d, place: at } = daySrc(), place = at?.name ?? d.location.name, body = $("day-body"), part = dayParts[i];
  dayView.i = i;
  $("day-title").textContent = longDay(d.daily[i].date).replace(/^./, (c) => c.toUpperCase());
  $("day-when").textContent = dayRelative(i); // en minuscules, à droite de la date (14/12/2026) ; le lieu est en haut, à côté du rond ←
  fillBackName($("day-back-name"), place, { here: dayView.home });
  $("day-close").title = `Retour à ${place}`; $("day-close").setAttribute("aria-label", `Retour à ${place}`);
  const m = dayMiniText(d, i), lead = $("day-close").parentElement.cloneNode(true);
  lead.classList.add("is-small"); lead.querySelectorAll("[id]").forEach((n) => n.removeAttribute("id"));
  lead.querySelector("button").addEventListener("click", () => dayDlg.close());
  dayBar.replaceChildren(lead, barText("mb-wx", `${m.date} · ${m.icon}\u00a0${m.temps}`, m.label));
  $("day-top").replaceChildren(buildDayTop(d, i));
  markDay(i);
  body.querySelectorAll(":scope > :is(.day-alerts, .day-sep, .day-models)").forEach((n) => n.remove());
  const alerts = part.querySelector(".day-alerts");
  if (alerts) body.prepend(alerts.cloneNode(true));
  body.append(...[".day-sep", ".day-models"].map((sel) => part.querySelector(sel)?.cloneNode(true)).filter(Boolean));
  fitDay();
}
// Hauteur de chaque carte = celle du jour affiché (les autres jours, plus hauts ou plus bas, ne laissent pas de vide).
function fitDay() {
  $("day-body").querySelectorAll(".home-pager").forEach((box) => {
    const page = box.firstElementChild?.children[dayView.i];
    if (page) box.style.height = `${page.offsetHeight}px`;
  });
}
new ResizeObserver(() => { if (dayDlg.open) fitDay(); }).observe($("day-body"));
$("day-days").addEventListener("click", (e) => { const b = e.target.closest("button[data-day]"); if (b) dayGo?.(Number(b.dataset.day)); });
// Glisser le doigt (ou la souris) le long de la réglette (12/12/2026, demandé) : le jour sous le doigt s'affiche au fil du geste.
// Le jour est lu à la position horizontale (7 colonnes égales) ; un simple toucher reste un clic.
{
  const days = $("day-days"), bubble = rulerBubble(days.parentNode); // bulle au-dessus du pied, pendant le glissé
  const tell = (i) => { const x = daySrc().d?.daily?.[i]; if (x && days.children[i]) bubble.show(longDay(x.date).replace(/^./, (c) => c.toUpperCase()), dayRelative(i).replace(/^./, (c) => c.toUpperCase()), centerIn(days.parentNode, days.children[i])); };
  let drag = null;
  const dayAt = (x) => { const r = days.getBoundingClientRect(), n = days.children.length; return Math.max(0, Math.min(n - 1, Math.floor(((x - r.left) / r.width) * n))); };
  days.addEventListener("pointerdown", (e) => { if (e.button === 0) drag = { x: e.clientX, id: e.pointerId, moved: false, last: dayView.i }; });
  days.addEventListener("pointermove", (e) => {
    if (!drag || e.pointerId !== drag.id) return;
    if (!drag.moved && Math.abs(e.clientX - drag.x) < 6) return;
    if (!drag.moved) { drag.moved = true; try { days.setPointerCapture(e.pointerId); } catch { /* pointeur déjà relâché */ } }
    const i = dayAt(e.clientX);
    tell(i);
    if (i !== drag.last) { drag.last = i; markDay(i); dayGo?.(i); }
  });
  const end = (e) => { if (drag && e.pointerId === drag.id) { drag = null; bubble.hide(); } };
  days.addEventListener("pointerup", end); days.addEventListener("pointercancel", end);
}
$("day-close").addEventListener("click", () => dayDlg.close());
// 7 jours de l'écran d'accueil (06/12/2026, lot 3 ; remplace le calendrier) : le nom d'un jour ouvre son détail, à la position de
// l'appareil (geo.data : la prévision de l'écran d'accueil, aucun appel en plus). Réglette des jours et glissement.
// Explications des 7 jours (22/12/2026) : ouvertes par le « i » du titre, « Couleur des jours » toujours déplié à l'ouverture, « Trait épais » replié ; le focus revient au « i » (redessiné : au nouveau).
const lookDlg = $("week-look");
$("home-body").addEventListener("click", (e) => {
  const info = e.target.closest(".home-wk-i");
  if (!info) return;
  $("week-look-color").open = true; $("week-look-later").open = false;
  $("week-look-later").hidden = !info.dataset.later; // pas de trait épais affiché : rien à expliquer
  $("week-look-from").textContent = info.dataset.later ?? "";
  lookDlg.showModal();
  lookDlg.querySelector(".modal-body").scrollTop = 0; // toujours depuis le haut
});
$("week-look-close").addEventListener("click", () => lookDlg.close());
lookDlg.addEventListener("close", () => $("home-body").querySelector(".home-wk-i")?.focus());
lookDlg.addEventListener("click", (e) => {
  if (e.target !== lookDlg) return;
  const r = lookDlg.getBoundingClientRect();
  if (e.clientX < r.left || e.clientX > r.right || e.clientY < r.top || e.clientY > r.bottom) lookDlg.close();
});
$("home-body").addEventListener("click", (e) => {
  // toute la ligne d'un jour ouvre son détail (12/12/2026, demandé) ; seul indice visible : le nom souligné
  const btn = e.target.closest(".day-open") ?? (e.target.closest("button, a") ? null : e.target.closest(".home-wk-row:not(.is-hd)")?.querySelector(".day-open"));
  if (!btn || !src().data) return;
  Object.assign(dayView, { i: Number(btn.dataset.day), from: btn, home: !view.there }); // Ailleurs : le lieu choisi (state)
  renderDay();
  dayDlg.showModal();
  fitDay();
});
dayDlg.addEventListener("close", () => {
  // Le nom touché a pu être redessiné (actualisation) : on rend le focus au nom du même jour.
  const back = dayView.from?.isConnected ? dayView.from : $("home-body").querySelector(`.day-open[data-day="${dayView.i}"]`);
  back?.focus({ preventScroll: true });
});



// Pression du lieu choisi (bouton de l'écran, Ailleurs) ; null = mesure en cours de lecture, jamais la pression du lieu précédent.
function renderPressure() {
  if (typeof state.pressure?.hpa === "number") preloadDial();
  if (view.there && homeDlg.open && state.data) { showPressure(homeBaroBtn.lastElementChild, state.pressure); homeBaroBtn.disabled = typeof state.pressure?.hpa !== "number"; }
}

// Données périmées ou premier jour ≠ aujourd'hui : signalé, jamais masqué.
function updateFreshness() {
  const d = state.data;
  if (!d || state.loading) return;
  const age = Date.now() - new Date(d.metadata.fetchedAt).getTime();
  if (d.daily[0]?.date !== localDateISO(new Date(), d.location.timezone)) setStatus("Ces données ne commencent plus à la date locale d'aujourd'hui : actualisez.");
  else if (age > STALE_MS) setStatus(`Données récupérées il y a ${Math.round(age / 60000)} min : actualisez pour les mettre à jour.`);
  else setStatus("");
}

// quiet : retour dans l'application. Les anciennes valeurs restent à l'écran, jusqu'à ce que tout soit arrivé.
// Rend true (affiché), false (échec, dit à l'écran) ou undefined (un autre chargement a pris le relais).
async function load(place, { quiet = false } = {}) {
  const id = ++state.loadId;
  state.loading = true;
  setStatus(quiet ? "Mise à jour des prévisions…" : state.data && !samePoint(place, state.place) ? `Chargement : ${placeShort(place)}…` : "Chargement…"); // le nom en haut reste celui des valeurs affichées
  // Vigilance en parallèle : n'attend pas la météo et ne la bloque pas (loadWarnings ne lève jamais).
  const warningsP = loadWarnings(place);
  let noStations = false;
  const observedP = fetchObservedPressure(place).catch((e) => { noStations = isUnreachable(e?.kind); return null; }); // pression mesurée : n'attend pas la météo et ne la bloque pas
  const trendP = trendOf(observedP);
  try {
    const data = await fetchForecast(place);
    if (id !== state.loadId) return; // un lieu plus récent a été demandé entre-temps
    if (quiet) { // retour discret : tout d'un coup, une fois vigilance et pression arrivées
      await Promise.race([Promise.allSettled([warningsP, trendP]), new Promise((r) => setTimeout(r, QUIET_WAIT_MS))]);
      if (id !== state.loadId) return;
    }
    state.place = place; state.data = data; state.warnings = null; state.pressure = null; state.loading = false;
    paintPlaceBtn();
    updateFreshness();
    if (dayDlg.open && !dayView.home) renderDay(); // nouvelles données (actualisation au retour) : le détail ouvert suit
    if (view.there) { renderHome(); loadThere(place, data, id); } // quarts d'heure et observations : seulement si « Ailleurs » est affiché (sinon à son ouverture)
    observedP.then((o) => {
      if (id !== state.loadId) return;
      state.pressure = pressureOf(data, o, null, noStations);
      renderPressure();
      trendP.then((t) => { if (t && id === state.loadId) { state.pressure = pressureOf(data, o, t); renderPressure(); } });
    });
    warningsP.then((w) => { if (id === state.loadId) { state.warnings = w; if (view.there && homeDlg.open) renderHomeInfo(); } });

    return true;
  } catch (e) {
    if (id !== state.loadId) return;
    state.loading = false;
    // L'erreur reste visible ; les anciennes données éventuelles restent affichées mais signalées.
    setStatus(loadFailText(e, { asked: place, shown: state.data ? state.place : null, label: placeShort }));
    return false;
  }
}

// Lieu d'Ailleurs (08/12/2026, maquette maquettes/choisir-lieu.html, choix A) : le nom du lieu, en bouton en haut d'Ailleurs, ouvre la
// fenêtre « Choisir un lieu » : recherche, puis Favoris (en tête, dans leur ordre, retirés de leur groupe), Mes lieux, Lieux proposés.
// Une ville cherchée puis affichée entre d'office dans Mes lieux, sans étoile (glisser sa ligne vers la gauche la supprime). Toucher un lieu
// l'affiche et ferme la fenêtre ; l'étoile ne fait que mettre en favori ; « Modifier » : ↑ ↓ (favoris, Mes lieux) et ✕ (oublier un lieu ajouté).
const labelOf = placeShort; // bouton du haut : court (la région est dans la fenêtre)
state.my = readMyPlaces();
let wanted = readLastPlace(); // lieu demandé pour Ailleurs (le dernier choisi) ; un ancien « 📍 Ma position » mémorisé donne le lieu par défaut
if (wanted.id === CUSTOM_ID) state.customPlace = wanted;
// Lieu des valeurs affichées ; avant le premier chargement réussi, le lieu demandé. Jamais le nom d'un lieu sur les valeurs d'un autre.
const shownPlace = () => state.place ?? wanted;
function paintPlaceBtn() {
  $("place-btn-name").textContent = labelOf(shownPlace());
  $("place-btn").setAttribute("aria-label", `${labelOf(shownPlace())} : choisir un autre lieu`);
}
paintPlaceBtn();
function choose(place) {
  wanted = place;
  saveLastPlace(place);
  paintPlaceBtn();
  load(place);
}
foldTip($("baro-more"), "les explications");
foldTip($("week-look-color"), "la couleur des jours"); foldTip($("week-look-later"), "le trait épais");
foldTip($("home-more"), "les modèles et les sources");

const STAR_SVG = '<svg viewBox="0 0 24 24" aria-hidden="true" focusable="false"><path d="M12 3.5l2.6 5.4 5.9.8-4.3 4.1 1 5.8L12 16.8l-5.2 2.8 1-5.8-4.3-4.1 5.9-.8z"/></svg>';
const favKey = (p) => (FAVORITES.some((f) => f.id === p.id) ? p.id : sameProposed(p, FAVORITES)?.id ?? addedId(p)); // un résultat à < 1 km d'un lieu proposé est ce lieu
function starButton(place) {
  const b = document.createElement("button"), on = isFav(state.my, favKey(place));
  b.type = "button"; b.className = "fav-star"; b.innerHTML = STAR_SVG;
  b.setAttribute("aria-pressed", String(on));
  b.title = on ? "Retirer des favoris" : "Mettre en favori";
  b.setAttribute("aria-label", `${b.title} : ${place.name}`);
  b.addEventListener("click", () => { state.my = setFav(state.my, place, !on, FAVORITES); changed(); });
  return b;
}
const placesDlg = $("places-dlg");
// Case « Détail » (14/12/2026, demandé) : sous chaque lieu de Favoris, Mes lieux et Lieux proposés, la région puis « coordonnées ·
// altitude » ; décochée, le nom seul. Retenue sur l'appareil (DETAIL_KEY), cochée au départ. Les résultats de recherche montrent toujours
// le détail : c'est là qu'on choisit, et qu'un massif doit se voir (Yakushima).
const DETAIL_KEY = "meteo.placesDetail";
const readDetail = () => { try { return localStorage.getItem(DETAIL_KEY) !== "0"; } catch { return true; } };
const picker = { edit: false, query: "", found: null, detail: readDetail() }; // found : résultats de la recherche affichés (null : les groupes)
const sameAsShown = (p) => favKey(p) === favKey(shownPlace()); // le lieu affiché, où qu'il soit dans la fenêtre
const regionOf = (p) => [p.admin1 && p.admin1 !== p.name ? p.admin1 : "", p.country].filter(Boolean).join(", ");
// Une ligne : le lieu (toucher = l'afficher) puis, selon le mode, l'étoile ou ↑ ↓ ✕. swipe : glisser vers la gauche découvre « Supprimer ».
function placeRow(place, { sub, detail = false, move = null, forget = false, swipe = false } = {}) {
  const li = document.createElement("li"), on = sameAsShown(place), slide = document.createElement("div");
  if (on) li.className = "is-on";
  slide.className = "pl-slide";
  const pick = document.createElement(picker.edit ? "span" : "button");
  pick.className = "pl-pick";
  const nm = document.createElement("b"); nm.textContent = place.name; pick.append(nm);
  if (sub) { const s = document.createElement("small"); s.textContent = sub; pick.append(s); }
  if (detail) {
    const d = placeDetail(place), s = document.createElement("small");
    s.className = "pl-detail"; s.append(d.coords);
    if (d.alt) { s.append(" · "); const a = document.createElement(d.high ? "b" : "span"); a.textContent = d.alt; s.append(a); }
    pick.append(s);
    const k = placeKind(place);
    if (k) {
      const t = document.createElement("span");
      t.className = `pl-kind${k.relief ? " is-relief" : ""}`;
      t.textContent = k.relief && d.alt ? `${k.label} · ${d.alt} d'altitude` : k.label;
      pick.append(t);
    }
  }
  if (on) { const k = document.createElement("span"); k.className = "pl-on"; k.textContent = "affiché"; pick.append(k); }
  if (!picker.edit) {
    pick.type = "button"; pick.title = `Afficher ${place.name}`;
    pick.addEventListener("click", () => {
      // Ville cherchée : ajoutée d'office à Mes lieux, sans étoile (ou le lieu proposé à moins de 1 km) ; liste pleine de favoris : provisoire.
      const res = addPlace(state.my, place, FAVORITES);
      if (res.st !== state.my) { state.my = res.st; saveMyPlaces(); }
      const shown = !res.place.id || res.place.id === CUSTOM_ID ? { ...res.place, id: CUSTOM_ID } : res.place;
      state.customPlace = shown.id === CUSTOM_ID ? shown : null;
      placesDlg.close();
      choose(shown);
    });
  }
  slide.append(pick);
  li.append(slide);
  if (picker.edit) {
    const mk = (text, title, cls, off, fn) => {
      const b = document.createElement("button"); b.type = "button"; b.className = `pl-btn ${cls}`; b.textContent = text; b.title = title;
      b.setAttribute("aria-label", `${title} : ${place.name}`); b.disabled = off; b.addEventListener("click", fn); return b;
    };
    if (move) slide.append(mk("↑", "Monter", "pl-up", move.first, () => move.go(-1)), mk("↓", "Descendre", "pl-down", move.last, () => move.go(1)));
    if (forget) slide.append(mk("✕", "Oublier ce lieu", "pl-rm", false, () => {
      if (!confirm(`Oublier ${placeLabel(place)} ?\n\nIl disparaîtra de vos lieux sur cet appareil. Pour le retrouver : le chercher, puis l'afficher.`)) return;
      state.my = removeAdded(state.my, place.id); changed();
    }));
  } else slide.append(starButton(place));
  if (swipe && !picker.edit) wireRowSwipe(li, slide, place);
  return li;
}

// Glisser une ligne de Mes lieux vers la gauche (08/12/2026, demandé) : la ligne suit le doigt et découvre « Supprimer » (rouge, au bout) ;
// lâchée au-delà de la moitié, elle reste ouverte, sinon elle revient. Toucher « Supprimer » retire le lieu, sans autre confirmation ;
// toucher ailleurs (ou ouvrir une autre ligne) la referme. Doigt : sens décidé aux 5 premiers px (vertical = défilement de la liste) ;
// trackpad : glissé horizontal à deux doigts (une seule action par geste). Clavier et VoiceOver : « Modifier », puis ✕.
const DEL_W = 104; // largeur du bouton « Supprimer » (styles.css, .pl-del)
let openRow = null; // { li, close } de la ligne ouverte
function closeOpenRow(except = null) { if (openRow && openRow.li !== except) openRow.close(); }
function wireRowSwipe(li, slide, place) {
  const del = document.createElement("button");
  del.type = "button"; del.className = "pl-del"; del.textContent = "Supprimer"; del.tabIndex = -1; del.setAttribute("aria-hidden", "true");
  del.addEventListener("click", () => { openRow = null; state.my = removeAdded(state.my, place.id); changed(); });
  li.prepend(del); li.classList.add("can-swipe");
  const put = (x, anim) => { slide.style.transition = anim ? "" : "none"; slide.style.transform = x ? `translateX(${x}px)` : ""; };
  const isOpen = () => li.classList.contains("is-open");
  const setOpen = (on) => {
    put(on ? -DEL_W : 0, true);
    li.classList.toggle("is-open", on);
    del.tabIndex = on ? 0 : -1; del.toggleAttribute("aria-hidden", !on);
    if (on) { closeOpenRow(li); openRow = { li, close: () => setOpen(false) }; } else if (openRow?.li === li) openRow = null;
  };
  let id = null, x0 = 0, y0 = 0, dir = null, base = 0, dx = 0, dragged = 0;
  slide.addEventListener("pointerdown", (e) => {
    if (e.button > 0) return;
    closeOpenRow(li);
    id = e.pointerId; x0 = e.clientX; y0 = e.clientY; dir = null; dx = 0; base = isOpen() ? -DEL_W : 0;
  });
  slide.addEventListener("pointermove", (e) => {
    if (e.pointerId !== id) return;
    const mx = e.clientX - x0, my = e.clientY - y0;
    if (!dir) {
      if (Math.hypot(mx, my) < 5) return;
      dir = Math.abs(mx) > Math.abs(my) ? "h" : "v";
      if (dir === "h") { try { slide.setPointerCapture(id); } catch { /* pointeur déjà relâché */ } }
    }
    if (dir !== "h") return;
    dx = mx;
    const x = base + dx;
    put(x > 0 ? x / 4 : x < -DEL_W ? -DEL_W + (x + DEL_W) / 3 : x, false); // résistance aux bouts
  });
  const end = (e) => {
    if (e.pointerId !== id) return;
    id = null;
    if (dir === "h") { dragged = Date.now(); setOpen(base + dx < -DEL_W / 2); }
    dir = null;
  };
  slide.addEventListener("pointerup", end);
  slide.addEventListener("pointercancel", end);
  slide.addEventListener("touchmove", (e) => { if (dir === "h") e.preventDefault(); }, { passive: false }); // iPhone : la liste ne défile pas pendant le glissé
  slide.addEventListener("click", (e) => { // juste après un glissé, ou ligne ouverte : pas d'action, la ligne se referme
    if (Date.now() - dragged < 400) { e.preventDefault(); e.stopPropagation(); return; }
    if (isOpen()) { e.preventDefault(); e.stopPropagation(); setOpen(false); }
  }, true);
  let wSum = 0, wDone = false, wTimer = 0;
  slide.addEventListener("wheel", (e) => {
    if (Math.abs(e.deltaX) <= Math.abs(e.deltaY)) return;
    e.preventDefault();
    clearTimeout(wTimer); wTimer = setTimeout(() => { wSum = 0; wDone = false; }, 250); // geste terminé : 250 ms sans mouvement
    if (wDone) return;
    wSum += e.deltaX;
    if (Math.abs(wSum) > 40) { setOpen(wSum > 0); wDone = true; }
  }, { passive: false });
}
function placeGroup(title, rows, { action = null, empty = "" } = {}) {
  const head = document.createElement("div"), h = document.createElement("h3");
  head.className = "pl-head"; h.textContent = title; head.append(h);
  if (action) head.append(action);
  const out = [head];
  if (rows.length) { const ul = document.createElement("ul"); ul.className = "pl-list"; ul.append(...rows); out.push(ul); }
  else if (empty) { const p = document.createElement("p"); p.className = "pl-empty"; p.textContent = empty; out.push(p); }
  return out;
}
const textBtn = (text, title, fn) => { const b = document.createElement("button"); b.type = "button"; b.className = "pl-act"; b.textContent = text; b.title = title; b.addEventListener("click", fn); return b; };
function renderPlacesDlg() {
  const body = $("places-body"), parts = [];
  openRow = null;
  if (picker.found) {
    parts.push(...placeGroup(`Résultats pour « ${picker.query} »`, picker.found.map((p) => placeRow(p, {
      sub: regionOf(p), detail: true,
    })), { action: textBtn("Annuler", "Revenir à vos lieux", () => { picker.found = null; $("search-msg").textContent = ""; renderPlacesDlg(); }), empty: "Aucun lieu trouvé. Vérifiez l'orthographe." }));
  } else {
    const g = placeGroups(state.my, FAVORITES);
    const any = g.fav.length + g.mine.length > 0;
    const edit = any ? textBtn(picker.edit ? "OK" : "Modifier", picker.edit ? "Terminer" : "Changer l'ordre, oublier un lieu", () => { picker.edit = !picker.edit; renderPlacesDlg(); }) : null;
    const isAdded = (p) => Boolean(findAdded(state.my, p.id));
    const det = picker.detail;
    const box = document.createElement("label"), cb = document.createElement("input");
    box.className = "pl-detail-box"; box.title = "Afficher la région, les coordonnées et l'altitude sous chaque lieu";
    cb.type = "checkbox"; cb.checked = det;
    cb.addEventListener("change", () => {
      picker.detail = cb.checked;
      try { localStorage.setItem(DETAIL_KEY, cb.checked ? "1" : "0"); } catch { /* gardé pour cette visite */ }
      renderPlacesDlg();
      $("places-body").querySelector(".pl-detail-box input")?.focus();
    });
    box.append(cb, " Détail");
    const favActs = document.createElement("span"); favActs.className = "pl-head-acts"; favActs.append(box);
    if (edit) favActs.append(edit);
    parts.push(...placeGroup("Favoris", g.fav.map((p, i) => placeRow(p, {
      sub: det ? (isAdded(p) ? regionOf(p) : p.country) : "", detail: det, forget: isAdded(p),
      move: { first: i === 0, last: i === g.fav.length - 1, go: (by) => { state.my = moveFav(state.my, p.id, by); changed(); } },
    })), { action: favActs, empty: "Aucun favori : touchez l'étoile d'un lieu." }));
    const hint = g.mine.length && !picker.edit ? Object.assign(document.createElement("span"), { className: "pl-hint", textContent: "← glisser pour supprimer" }) : null;
    parts.push(...placeGroup("Mes lieux", g.mine.map((p, i) => placeRow(p, {
      sub: det ? regionOf(p) : "", detail: det, forget: true, swipe: true,
      move: { first: i === 0, last: i === g.mine.length - 1, go: (by) => { state.my = moveMine(state.my, p.id, by); changed(); } },
    })), { action: hint, empty: "Les villes que vous cherchez et affichez s'ajoutent ici." }));
    parts.push(...placeGroup("Lieux proposés", g.proposed.map((p) => placeRow(p, { sub: det ? p.country : "", detail: det }))));
    const note = document.createElement("p"); note.className = "pl-empty";
    note.textContent = "Favoris et Mes lieux sont gardés sur cet appareil, dans ce navigateur seulement. Sur iPhone, l'icône de l'écran d'accueil a sa propre liste, séparée de Safari.";
    parts.push(note);
  }
  body.replaceChildren(...parts);
}
$("place-btn").addEventListener("click", () => {
  Object.assign(picker, { edit: false, found: null, query: "" });
  $("q").value = ""; $("search-msg").textContent = "";
  renderPlacesDlg();
  placesDlg.showModal();
  $("places-body").scrollTop = 0;
});
$("places-close").addEventListener("click", () => placesDlg.close());
placesDlg.addEventListener("click", (e) => { if (e.target === placesDlg) placesDlg.close(); });
// Ligne ouverte : toucher ailleurs ne fait que la refermer (comme sur iOS), sans afficher le lieu touché ni rien d'autre.
let rowClosedAt = 0;
placesDlg.addEventListener("pointerdown", (e) => { if (openRow && !openRow.li.contains(e.target)) { openRow.close(); rowClosedAt = Date.now(); } }, true);
placesDlg.addEventListener("click", (e) => { if (Date.now() - rowClosedAt < 600) { rowClosedAt = 0; e.preventDefault(); e.stopPropagation(); } }, true);

placesDlg.addEventListener("close", () => $("place-btn").focus({ preventScroll: true }));

// Recherche d'un autre lieu : géocodage, liste complète des homonymes (région, coordonnées, altitude, fuseau pour les distinguer).
$("search").addEventListener("submit", async (ev) => {
  ev.preventDefault();
  const msg = $("search-msg"), btn = ev.submitter ?? $("search").querySelector("button"), q = $("q").value.trim();
  btn.disabled = true; msg.textContent = "Recherche…";
  try {
    const found = await searchPlaces(q);
    Object.assign(picker, { found, query: q, edit: false });
    msg.textContent = found.length ? `${found.length} résultat(s) : touchez le bon lieu.` : "";
    renderPlacesDlg();
    $("places-body").scrollTop = 0;
  } catch (e) {
    msg.textContent = e.message;
  } finally { btn.disabled = false; }
});

// Après chaque changement des favoris ou de Mes lieux : stockage, puis le lieu affiché suit (cherché puis gardé → lieu de Mes lieux ;
// oublié par ✕ → redevient un lieu cherché), bouton du haut et fenêtre redessinés.
function changed() {
  saveMyPlaces();
  const conv = (p) => {
    if (p?.id === CUSTOM_ID) { const kept = findAdded(state.my, addedId(p)); return kept ? { ...p, id: kept.id } : p; }
    if (p?.id?.startsWith("u:") && !findAdded(state.my, p.id)) return { ...p, id: CUSTOM_ID };
    return p;
  };
  const before = wanted;
  wanted = conv(wanted);
  if (state.place) state.place = conv(state.place);
  if (wanted !== before) { state.customPlace = wanted.id === CUSTOM_ID ? wanted : null; saveLastPlace(wanted); paintPlaceBtn(); }
  if (placesDlg.open) renderPlacesDlg();
}

// Retour dans l'application (icône de l'écran d'accueil, changement d'onglet, appareil réveillé) : des prévisions périmées sont relues
// d'elles-mêmes ; en attendant, les anciennes restent affichées.
const lastAutoTry = { page: null };
async function autoRefresh({ retry = true } = {}) {
  if (document.hidden) return;
  if (homeDlg.open && !view.there && geo.data && Date.now() - geo.at >= GEO_MAX_AGE_MS) fillHome(); // Ici resté ouvert : relu lui aussi
  if (homeDlg.open) tickSun(); // minuteur suspendu pendant l'absence : le compte à rebours est remis à l'heure tout de suite
  const now = Date.now(), lastTryMs = retry ? lastAutoTry.page : null;
  let ok;
  const d = state.data;
  const due = shouldRefresh({
    hasData: Boolean(d) && samePoint(wanted, state.place), busy: state.loading, lastTryMs, now,
    fetchedAtMs: Date.parse(d?.metadata.fetchedAt), firstDay: d?.daily[0]?.date, today: d ? localDateISO(new Date(now), d.location.timezone) : null,
  });
  if (!due) { if (!state.status?.startsWith("Impossible")) updateFreshness(); return; } // une erreur affichée reste lisible
  lastAutoTry.page = now;
  const place = wanted ?? state.place; // le lieu demandé, même si son premier chargement avait échoué
  if (place) ok = await load(place, { quiet: Boolean(d) && samePoint(place, state.place) });
  if (ok === false && retry) setTimeout(() => autoRefresh({ retry: false }), RETRY_MS);
}
document.addEventListener("visibilitychange", () => autoRefresh());
window.addEventListener("pageshow", (e) => { if (e.persisted) autoRefresh(); }); // page ressortie de la mémoire du navigateur

// Carnet de relevés supprimé le 06/12/2026 : ses relevés (positions arrondies comprises) sont effacés de l'appareil. Dernière position
// de l'ancienne « 📍 Ma position » (lot 4b, même jour) : elle ne sert plus qu'à savoir que la position a déjà servi, puis est effacée.
// Carnet de diagnostic retiré le 01/01/2027 (meteo.diag) : effacé aussi, il pouvait contenir des noms de lieux.
let usedPosition = false;
try { usedPosition = Boolean(localStorage.getItem(POSITION_KEY)); } catch { /* ignoré */ }
try { for (const k of ["meteo.theme", "meteo.view", "meteo.journal", "meteo.diag", "meteo.diag.log", POSITION_KEY]) localStorage.removeItem(k); } catch { /* ignoré */ }
{
  let flag = null;
  try { flag = localStorage.getItem(HOME_KEY); } catch { /* stockage indisponible */ }
  const forced = new URLSearchParams(location.search).has("accueil"); // ?accueil : l'ouvre même après un refus (tests)
  info = initInfo({ homeTab: true, fillHome: fillHomeLegend }); // onglet « Accueil » : l'écran d'accueil existe sur tous les appareils (28/11/2026)
  const mode = homeMode({
    forced, flag,
    used: lastPlaceId() === GEO_ID || usedPosition,
  });
  // Sans position (refusée, ou jamais acceptée et invitation déjà déclinée) : « Ailleurs », au dernier lieu choisi.
  if (mode !== "none") openHome(mode); else setView(true);
}
// Lieu de « Ailleurs » : le dernier choisi (Bar-le-Duc par défaut), chargé dès le lancement.
if (!state.loading && !state.data) load(wanted);
