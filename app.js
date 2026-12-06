// Orchestration : lieu, un appel réseau par validation, onglets qui re-rendent sans appel réseau.
import { FAVORITES, DEFAULT_PLACE, CUSTOM_ID, searchPlaces, validatePlace, placeLabel } from "./places.js?v=4db79912";
import { MY_PLACES_KEY, normalizePlaces, serializePlaces, setFav, setOnly, removeAdded, moveAdded, listGroups, isFav, anyFav, findAdded, addedId } from "./myplaces.js?v=656d8c78";
import { fetchForecast, localDateISO } from "./weather-provider.js?v=cbbf652c";
import { loadWarnings, officialSource } from "./warnings.js?v=79a17bd6";
import { initInfo } from "./info.js?v=c9370b62";
import { initBarometer, preloadDial, trendSign } from "./barometer.js?v=f58dbfb8";
import { createSkyLayer, addDoubleTapZoom, createStationLayer } from "./skymap.js?v=cee9838d";
import { parseMapPrefs, MAP_ZOOM, maxZoomFor } from "./weathermap.js?v=19cc2bd4";
import { initWalk } from "./walkui.js?v=096c9e9c";
import { buildHome, buildHomeNow, buildSunBand, wireHomePages, pager as homePager, homeSteps, homeAlerts, HOME_STEPS, HOME_PAGES, homeLegend, buildLegend, homeMode, HOME_KEY, localIso } from "./home.js?v=4b06e8b2";
import { buildDayTop, buildDayBody, dayRelative, longDay } from "./day.js?v=3deed6ee";
import { localToMs, fetchNextHour } from "./walk.js?v=d841e16c";
import { fetchObservedPressure, fetchPressureTrend, fetchObservedStorms, stormText, fetchObservedPrecip, precipText, pressureDisplay, TREND_WORD, fetchStationsForMap, distanceKm, STORM_WORDS, metarLines } from "./observation.js?v=9b23b237";
import { getPosition, reverseGeocode, placeFromPosition, storedGeoPlace, formatCoords, deniedHelp, GEO_ID, GEO_MAX_AGE_MS } from "./geo.js?v=aa2fc0fd";
import { shouldRefresh, STALE_MS, TRY_GAP_MS, RETRY_MS, QUIET_WAIT_MS } from "./refresh.js?v=beadd3fe";
import { createLoader } from "./loading.js?v=72442cde";
import { makeRecord, saveRecord, loadJournal, exportText, exportName } from "./journal.js?v=16bbc0ec";
import { isIOS } from "./device.js?v=7c9d7ae7";
if (isIOS()) document.documentElement.classList.add("is-ios"); // iPhone et iPad : avertissements de l'accueil repliés sur une ligne (styles.css)
import { TABS, foldTip, buildPin, buildTopPlace, buildTopNow, buildCurrent, buildHourly, hourHelpItems, buildCompact, buildMini, COMPACT_HELP_ITEMS, buildSources, buildWarnings, buildAttribution, warningsStatus, formatLocal, whereText, countryName } from "./weather-render.js?v=c98c301e";

const $ = (id) => {
  const el = document.getElementById(id);
  // Un élément absent signale presque toujours des fichiers publiés de versions différentes (index.html ancien avec app.js récent, par exemple).
  if (!el) throw new Error(`élément « #${id} » introuvable : les fichiers du site ne sont pas tous de la même version (republiez-les tous, puis rechargez avec Cmd+Maj+R)`);
  return el;
};
const PLACE_KEY = "meteo.lastPlace", CUSTOM_KEY = "meteo.customPlace", POSITION_KEY = "meteo.position", TAB_DEFAULT = "precip";

const loader = createLoader($("loader"));
const state = { place: null, data: null, warnings: null, pressure: null, tab: TAB_DEFAULT, loading: false, searching: 0, loadId: 0, posCoords: null, my: null, customPlace: null };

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
    if (place.id === GEO_ID) localStorage.setItem(POSITION_KEY, JSON.stringify(place));
  } catch { /* ignoré */ }
}
const lastPlaceId = () => { try { return localStorage.getItem(PLACE_KEY); } catch { return null; } };
// Dernière position connue (« Ma position »), relue et revalidée ; absente ou illisible : null.
function readStoredPosition() {
  try { return storedGeoPlace(JSON.parse(localStorage.getItem(POSITION_KEY))); } catch { return null; }
}

function setStatus(text, kind = "") { const s = $("status"); s.className = kind; s.textContent = text; }

// Onglets : seul `state.tab` change, aucun appel réseau.
function renderTabs() {
  const box = $("tabs");
  box.replaceChildren();
  for (const t of TABS) {
    const b = document.createElement("button");
    b.type = "button"; b.className = `tab fam-${t.id}`; b.id = `tab-${t.id}`; b.textContent = t.label; b.title = t.tip;
    b.setAttribute("role", "tab"); b.setAttribute("aria-selected", String(t.id === state.tab));
    b.setAttribute("aria-controls", "hourly"); b.tabIndex = t.id === state.tab ? 0 : -1;
    b.addEventListener("click", () => selectTab(t.id));
    b.addEventListener("keydown", (e) => {
      const i = TABS.findIndex((x) => x.id === state.tab);
      const next = e.key === "ArrowRight" ? i + 1 : e.key === "ArrowLeft" ? i - 1 : e.key === "Home" ? 0 : e.key === "End" ? TABS.length - 1 : null;
      if (next === null) return;
      e.preventDefault();
      selectTab(TABS[(next + TABS.length) % TABS.length].id, true);
    });
    box.append(b);
  }
}
function selectTab(id, focus = false) {
  state.tab = id;
  renderTabs();
  renderTabbed();
  if (focus) $(`tab-${id}`).focus();
}
// Bandeau 24 h : en changeant d'onglet, on reste sur les mêmes heures ; nouvelles données
// (autre lieu, Actualiser) : retour au début. Les cases ont la même largeur dans les trois onglets, la position suffit.
let stripScroll = { data: null, left: 0 };
function renderTabbed() {
  if (!state.data) return;
  const oldStrip = $("hourly").querySelector(".strip");
  if (oldStrip) stripScroll = { data: stripScroll.data, left: oldStrip.scrollLeft };
  if (stripScroll.data !== state.data) stripScroll = { data: state.data, left: 0 };
  $("hourly").setAttribute("aria-labelledby", `tab-${state.tab}`);
  $("hourly").replaceChildren(buildHourly(state.data, state.tab));
  const newStrip = $("hourly").querySelector(".strip");
  if (newStrip) newStrip.scrollLeft = stripScroll.left;
  $("compact").replaceChildren(buildCompact(state.data, state.tab));
  fillHelp("hourly-help", hourHelpItems(state.tab)); // « i » des 24 heures : selon l'onglet
}

// Fuseau de l'appareil : la ligne de date ne nomme l'heure du lieu que s'il est différent.
const DEVICE_TZ = Intl.DateTimeFormat().resolvedOptions().timeZone;
function renderAll() {
  const d = state.data;
  $("content").hidden = false;
  $("where").textContent = whereText(new Date(), d.location.timezone, DEVICE_TZ, d.location.name);
  $("current").replaceChildren(buildCurrent(d));
  // Épingle : seulement à la position actuelle (pas un lieu de la liste, ni une « dernière position connue »).
  const top = buildTopPlace(d, { here: state.place?.id === GEO_ID && !state.note, country: countryName(state.place?.countryCode, state.place?.country) }), star = topStar();
  if (star) top.append(star); // étoile juste après le nom (et le pays)
  $("top-place").replaceChildren(top);
  $("top-now").replaceChildren(buildTopNow(d));
  renderTabs();
  renderTabbed();
  renderWarnings();
  if (dayDlg.open && !dayView.home) renderDay(); // nouvelles données (actualisation au retour) : le détail ouvert suit
  $("refresh").disabled = false; // ↻ de la barre du haut : actif dès qu'un lieu est affiché
  $("place-map-btn").disabled = false;
  updateFreshness();
}

// Vue minimale : les prochaines heures à la position réelle de l'appareil ; remplace la page tant qu'elle est ouverte.
// La position n'est jamais stockée (mémoire seulement) ; la prévision est celle de la position, pas du lieu choisi dans la liste.
const geo = { at: 0, shown: false, data: null, coords: null, named: true, pressure: null, storms: null, precip: null, loadId: 0 };
function miniMessage(text, kind = "") { const m = $("mini-msg"); m.hidden = !text; m.textContent = text; m.className = `mini-msg${kind ? ` is-${kind}` : ""}`; }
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
      getHere: () => ({ lat: st.target.lat, lon: st.target.lon }),
      fmtTime: (ms) => formatLocal(new Date(ms), st.target.tz, { hour: "2-digit", minute: "2-digit" }), // heures du lieu montré
      show: { clouds: false, rain: false }, // toujours éteints à l'ouverture
      onSwitch: toScale,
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
// « sam. 21/11 17:42 » : dernière actualisation (position + météo), à l'heure de l'appareil.
const refreshedText =(ms, tz) => formatLocal(new Date(ms), tz, { weekday: "short", day: "numeric", month: "numeric", hour: "2-digit", minute: "2-digit" });
// Titre de la vue 🥾 : ce qu'elle montre vraiment (position de l'appareil, ou, à défaut, lieu choisi sur la page).
const MINI_TITLE = "Météo des 12 prochaines heures, à votre position";
const MINI_TITLE_FALLBACK = "Météo des 12 prochaines heures, au lieu choisi";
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
const pressureOf = (data, observed, trend = null) => pressureDisplay(data.current.pressure, observed, (ms) => formatLocal(new Date(ms), data.location.timezone, { hour: "2-digit", minute: "2-digit" }), trend);
const trendOf = (observedP) => observedP.then((o) => (o ? fetchPressureTrend(o) : null)).catch(() => null); // sans tendance : ni flèche ni aiguille dorée
function showMiniPlace(data, coords, named, pressure, at) {
  geo.shown = true;
  $("mini-title").textContent = MINI_TITLE;
  $("mini-tools").hidden = false; // baromètre et carte : seulement quand la vraie position est connue
  const pb = $("mini-pressure");
  showPressure(pb, pressure); pb.title = pressure.title;
  $("mini-baro-btn").disabled = pressure.hpa === null; // sans valeur, rien à montrer sur le cadran
  $("mini-place").replaceChildren(buildPin(), `${data.location.name}${data.location.country ? ` (${data.location.country})` : ""}`);
  // L'heure d'actualisation suit la ligne GPS ; sur téléphone, elle passe à la ligne d'un seul bloc (jamais coupée).
  const when = document.createElement("span");
  when.className = "mini-when"; when.title = "Dernière actualisation de la position et de la météo";
  when.textContent = `· actualisé ${refreshedText(at, data.location.timezone)}`; // le « · » part avec l'heure : jamais seul en fin de ligne
  $("mini-gps").replaceChildren(`GPS : ${formatCoords(coords.latitude, coords.longitude)}${coords.accuracy !== null ? ` · précision ± ${Math.round(coords.accuracy)} m` : ""}${named ? "" : " · nom du lieu indisponible"} `, when);
  $("mini-body").replaceChildren(buildMini(data, undefined, { walk: true })); // position réelle : chaque heure ouvre « Balade ? »
  $("mini-lead").textContent = "Touchez une heure pour savoir si vous pouvez partir marcher à ce moment-là.";
  // Orage OBSERVÉ par une station d'aéroport à moins de 50 km (message de moins d'une heure) : bandeau ; sinon rien.
  const st = stormText(geo.storms, (ms) => formatLocal(new Date(ms), data.location.timezone, { hour: "2-digit", minute: "2-digit" }));
  $("mini-storm").hidden = !st; $("mini-storm").textContent = st ?? "";
  // Pluie, bruine ou neige OBSERVÉE par une station à moins de 50 km (même lecture) : bandeau plus discret ; sinon rien.
  const pr = precipText(geo.precip, (ms) => formatLocal(new Date(ms), data.location.timezone, { hour: "2-digit", minute: "2-digit" }));
  $("mini-precip").hidden = !pr; $("mini-precip").textContent = pr ? `${pr} C'est une observation, pas une prévision.` : "";
}
function setHomeFlag(v) { try { localStorage.setItem(HOME_KEY, v); } catch { /* ignoré */ } }
// Position de l'appareil, puis prévision, pression et orages à cet endroit, rangés dans `geo` (vue 🥾 et écran d'accueil).
// Rend false si une autre recherche a pris le relais ; toute erreur est remontée.
async function readHere(id, onFound = () => {}) {
  const coords = await getPosition();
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
  const observedP = fetchObservedPressure(where).catch(() => null);
  const stormsP = observedP.then(() => fetchObservedStorms(where)).catch(() => null); // null = inconnu (rien affiché)
  const precipP = observedP.then(() => fetchObservedPrecip(where)).catch(() => null);
  const trendP = trendOf(observedP);
  const [data, observed, storms, precip] = await Promise.all([fetchForecast(place), observedP, stormsP, precipP]);
  if (id !== geo.loadId) return false;
  setHomeFlag("ok"); // position accordée : l'écran d'accueil peut s'ouvrir au lancement
  Object.assign(geo, { at: Date.now(), data, coords, place, named: Boolean(named), pressure: pressureOf(data, observed), storms, precip, recorded: false, cc: place.countryCode });
  trendP.then((t) => {
    if (!t || geo.data !== data) return; // une autre position a été chargée entre-temps
    geo.pressure = pressureOf(data, observed, t);
    if (geo.shown) { showPressure($("mini-pressure"), geo.pressure); $("mini-pressure").title = geo.pressure.title; }
    if (homeDlg.open) renderHome();
  });
  return true;
}
// Carnet de relevés : la prévision affichée dans la vue 🥾 est gardée sur l'appareil (une fois), pour la comparer plus tard aux observations.
function recordHere() {
  if (geo.recorded) return;
  geo.recorded = true;
  const saved = saveRecord(makeRecord(geo.data, geo.coords, { named: geo.named, at: geo.at }));
  showJournal(saved.ok ? null : "Relevé non enregistré : stockage de l'appareil plein ou bloqué.");
}
// quiet : retour dans l'application, l'ancien tableau (avec son heure d'actualisation) reste à l'écran pendant la recherche.
async function locate(force = false, { quiet = false } = {}) {
  if (!force && geo.data && Date.now() - geo.at < GEO_MAX_AGE_MS) { showMiniPlace(geo.data, geo.coords, geo.named, geo.pressure, geo.at); miniMessage(""); $("mini-map-btn").disabled = false; recordHere(); return; }
  const id = ++geo.loadId;
  $("mini-refresh").disabled = true;
  if (!quiet) {
    $("mini-map-btn").disabled = true;
    geo.shown = false;
    $("mini-title").textContent = MINI_TITLE; $("mini-tools").hidden = true; $("mini-place").textContent = ""; $("mini-gps").textContent = ""; $("mini-pressure").textContent = ""; $("mini-baro-btn").disabled = true; $("mini-lead").textContent = ""; $("mini-storm").hidden = true; $("mini-body").replaceChildren();
  }
  miniMessage(quiet ? "Mise à jour de votre position et de la météo…" : "Recherche de votre position…");
  try {
    if (!await readHere(id, () => { if (!quiet) miniMessage("Position trouvée, chargement de la météo…"); })) return;
    showMiniPlace(geo.data, geo.coords, geo.named, geo.pressure, geo.at);
    miniMessage("");
    recordHere();
    $("mini-map-btn").disabled = false;
    if ($("home-map-dlg").open && mapState.target?.here && globalThis.L) drawMap(globalThis.L, geoTarget(), { keepZoom: true }); // carte de la position ouverte (mise à jour au retour) : recentrée
  } catch (e) {
    if (id !== geo.loadId) return;
    if (quiet) { // l'ancien tableau reste, daté ; il n'est plus présenté comme étant « ici et maintenant »
      miniMessage(`Mise à jour impossible : ${e.message}${e.kind === "denied" ? ` ${deniedHelp(isIOS())}` : ""} Le tableau est celui du ${refreshedText(geo.at, geo.data.location.timezone)}, à votre position d'alors.`, "err");
      return false;
    }
    // Échec : dit pourquoi, et ne montre pas pour autant une autre ville comme si c'était la position réelle.
    miniMessage(`Position actuelle indisponible : ${e.message}${e.kind === "denied" ? ` ${deniedHelp(isIOS())}` : ""}`, "err");
    if (state.data) {
      $("mini-title").textContent = MINI_TITLE_FALLBACK;
      $("mini-place").textContent = `${state.data.location.name}${state.data.location.country ? ` (${state.data.location.country})` : ""}`;
      $("mini-gps").textContent = "Lieu choisi sur la page : ce n'est pas votre position actuelle.";
      $("mini-body").replaceChildren(buildMini(state.data));
      $("mini-lead").textContent = "";
    }
  } finally { if (id === geo.loadId) $("mini-refresh").disabled = false; }
}
// Carnet de relevés : nombre gardé sur l'appareil, et export (feuille de partage si possible, sinon téléchargement).
function showJournal(note = null) {
  const n = loadJournal().length;
  $("journal-export").disabled = n === 0;
  $("journal-info").textContent = note ?? (n ? `${n} relevé${n > 1 ? "s" : ""} gardé${n > 1 ? "s" : ""} sur cet appareil.` : "Aucun relevé gardé pour l'instant.");
}
async function exportJournal() {
  const list = loadJournal();
  if (!list.length) return showJournal();
  const at = Date.now();
  const name = exportName(at);
  const blob = new Blob([exportText(list, at)], { type: "application/json" });
  const file = typeof File === "function" ? new File([blob], name, { type: "application/json" }) : null;
  try {
    if (file && navigator.canShare?.({ files: [file] })) { await navigator.share({ files: [file], title: name }); showJournal(`${list.length} relevé${list.length > 1 ? "s" : ""} partagé${list.length > 1 ? "s" : ""} (${name}).`); return; }
  } catch (e) {
    if (e?.name === "AbortError") return showJournal(); // partage annulé par l'utilisateur
    // autre échec du partage : repli sur le téléchargement
  }
  const url = URL.createObjectURL(blob);
  const a = Object.assign(document.createElement("a"), { href: url, download: name });
  document.body.append(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 10000);
  showJournal(`Fichier ${name} téléchargé (${list.length} relevé${list.length > 1 ? "s" : ""}).`);
}
// La vue 12 h ne s'ouvre que depuis l'écran d'accueil (28/11/2026 : le marcheur de la page a été retiré) ; sa maison (⌂) y ramène.
function setMini(open) {
  document.querySelector("main.shell").hidden = open;
  $("mini").hidden = !open;
  window.scrollTo({ top: 0 });
  if (open) { showJournal(); locate(false); preloadDial(); $("mini-close").focus(); } else { geo.loadId++; $("mini-refresh").disabled = false; autoRefresh(); openHome("go", { asked: true }); } // fermer abandonne une recherche en cours ; la page principale a pu vieillir entre-temps
}
// Hauteur du haut de page fixe de « Lieu actuel » : les titres de colonnes se collent juste dessous.
if (typeof ResizeObserver !== "undefined") { const top = document.querySelector(".mini-top"); new ResizeObserver(() => $("mini").style.setProperty("--mini-top-h", `${top.offsetHeight}px`)).observe(top); }
const walk = initWalk({
  fallbackFocus: () => (homeDlg.open ? $("home-refresh") : $("mini-close")), // si l'heure touchée n'existe plus (tableau ou écran d'accueil redessiné), le curseur revient sur Actualiser ou la maisonour
  // mêmes modèles que le tableau « Lieu actuel » (selon le pays de la position)
  getHere: () => (geo.coords ? { lat: geo.coords.latitude, lon: geo.coords.longitude, models: geo.data?.metadata?.modelsRequested ?? [] } : null),
  getStorms: () => geo.storms, // orages observés par les stations (repris en tête de « Balade ? »)
  getPrecip: () => geo.precip, // pluie, bruine, neige observées (idem)
  fmtTime: (ms) => formatLocal(new Date(ms), geo.data?.location.timezone ?? Intl.DateTimeFormat().resolvedOptions().timeZone, { hour: "2-digit", minute: "2-digit" }),
});
// Toucher une heure du tableau : « Balade ? » pour un départ à cette heure (heure locale du lieu → instant).
$("mini-body").addEventListener("click", (e) => {
  const b = e.target.closest("button.mini-walk");
  if (!b || !geo.coords || !geo.data) return; // les heures ne sont cliquables qu'avec la vraie position (buildMini … { walk: true })
  if (b.dataset.now) { walk.openAt(null, b); return; } // première ligne (heure en cours) : « Dans l'heure »
  const at = localToMs(b.dataset.time, geo.data.location.timezone);
  if (at !== null) walk.openAt(at, b);
});
// Écran d'accueil : toucher une heure fait de même (27/11/2026) ; la première colonne est l'heure en cours.
$("home-body").addEventListener("click", (e) => {
  const b = e.target.closest("button.home-h-walk");
  if (!b || !geo.coords || !geo.data) return;
  if (b.dataset.now) { walk.openAt(null, b); return; }
  const at = localToMs(b.dataset.time, geo.data.location.timezone);
  if (at !== null) walk.openAt(at, b);
});
// Pression de l'écran d'accueil : un seul bouton, replacé à chaque dessin de l'écran.
const homeBaroBtn = Object.assign(document.createElement("button"), { type: "button", className: "home-baro", title: "Ouvrir le baromètre" });
homeBaroBtn.setAttribute("aria-haspopup", "dialog");
homeBaroBtn.innerHTML = '<svg class="mini-svg" viewBox="0 0 24 24" aria-hidden="true" focusable="false"><use href="#ico-baro"/></svg><span class="sr-only">Baromètre, pression : </span><span></span>';
initBarometer([
  { openBtn: $("mini-baro-btn"), getPressure: () => geo.pressure },
  { openBtn: $("place-baro-btn"), getPressure: () => state.pressure },
  { openBtn: homeBaroBtn, getPressure: () => geo.pressure },
]);
$("mini-close").addEventListener("click", () => setMini(false));
$("mini-refresh").addEventListener("click", () => locate(true));
$("mini-map-btn").addEventListener("click", () => { if (geo.coords) openMap($("mini-map-btn"), geoTarget(), (t) => miniMessage(t, "err")); });
$("journal-export").addEventListener("click", exportJournal);
document.addEventListener("keydown", (e) => { if (e.key === "Escape" && !$("mini").hidden) setMini(false); });

// Écran d'accueil (25/11/2026) : les 4 heures à venir à la position de l'appareil, au lancement sur téléphone.
// « Toutes les prévisions » marche tout de suite : la page se charge dessous.
const homeDlg = $("home");
const home = { steps: undefined, data: null, page: 0, pageOf: null }; // steps : undefined = en cours de lecture, null = illisible ; data : prévision à laquelle ils se rapportent ; page : page des 12 heures affichée (pageOf : pour quelle prévision)
const homeTime = (ms) => formatLocal(new Date(ms), geo.data.location.timezone, { hour: "2-digit", minute: "2-digit" });
function renderHome() {
  const { data } = geo;
  $("home-place").replaceChildren(buildPin(), data.location.name);
  $("home-when").textContent = `Actualisé à ${homeTime(geo.at)}, à votre position`;
  const steps = home.data === data ? home.steps : undefined;
  showPressure(homeBaroBtn.lastElementChild, geo.pressure);
  homeBaroBtn.disabled = geo.pressure.hpa === null; // sans valeur, rien à montrer sur le cadran
  $("home-map-btn").disabled = !geo.coords;
  $("home-day-btn").disabled = !data.daily?.length;
  $("home-day-n").textContent = data.daily?.[0] ? String(Number(data.daily[0].date.slice(8, 10))) : ""; // numéro du jour (fuseau de la position)
  if (dayDlg.open && dayView.home && dayView.data !== data) renderDay(); // nouvelle prévision à la position : le détail ouvert suit
  const baroHadFocus = document.activeElement === homeBaroBtn; // redessiner l'écran le lui ferait perdre
  const storm = stormText(geo.storms, homeTime);
  const precip = precipText(geo.precip, homeTime);
  $("home-now").replaceChildren(buildHomeNow(data, homeBaroBtn)); // bouton « icône, valeur, tendance » : ouvre le baromètre
  if (home.pageOf !== data) Object.assign(home, { page: 0, pageOf: data }); // nouvelles valeurs : retour aux 4 premières heures
  // Avertissements : les 4 premières heures seulement (leurs textes disent « dans les 4 heures »).
  $("home-body").replaceChildren(buildHome({ data, steps, page: home.page, fmtTime: homeTime, alerts: [storm, precip && `${precip} C'est une observation, pas une prévision.`, ...homeAlerts(data, (steps ?? []).slice(0, HOME_STEPS), homeTime)].filter(Boolean) }));
  wireHomePages($("home-body"), home.page, (n) => { home.page = n; });
  if (baroHadFocus) homeBaroBtn.focus();
  tickSun();
}
// Carte du soleil (27/11/2026) : compte à rebours et barre du jour à l'heure réelle, recalculés à chaque minute tant que l'écran
// d'accueil est ouvert (seule cette carte est remplacée : la page des 12 heures et le focus ne bougent pas).
let sunTick = 0;
function tickSun() {
  clearTimeout(sunTick);
  if (!homeDlg.open || !geo.data) return;
  const old = $("home-body").querySelector(".home-today"), band = buildSunBand(geo.data, Date.now());
  if (old) { if (band) old.replaceWith(band); else old.remove(); }
  sunTick = setTimeout(tickSun, 60000 - (Date.now() % 60000) + 50); // juste après le changement de minute
}
homeDlg.addEventListener("close", () => clearTimeout(sunTick));
// force = false : une position lue il y a moins de 10 minutes (écran d'accueil ou vue 🥾) sert telle quelle.
// asked : ouvert par la maison ; un refus de position est alors expliqué, au lieu de fermer l'écran sans un mot.
async function fillHome({ force = true, asked = false } = {}) {
  const id = ++geo.loadId, msg = $("home-msg"), btn = $("home-refresh");
  const fresh = !force && geo.data && Date.now() - geo.at < GEO_MAX_AGE_MS;
  msg.textContent = fresh ? "" : geo.data ? "Mise à jour…" : "Recherche de votre position…";
  btn.disabled = true;
  try {
    if (!fresh && !await readHere(id, () => { if (!geo.data) msg.textContent = "Chargement de la météo…"; })) return;
    const { data, coords, at } = geo;
    msg.textContent = "";
    renderHome(); preloadDial();
    if (home.data === data && home.steps) return; // pluie par quart d'heure déjà lue pour ces valeurs
    let steps = null;
    try {
      const { rows } = await fetchNextHour({ lat: coords.latitude, lon: coords.longitude, models: data.metadata.modelsRequested });
      steps = homeSteps(rows, at, HOME_STEPS * HOME_PAGES);
    } catch { /* « indisponible » affiché */ }
    if (geo.data !== data) return;
    Object.assign(home, { data, steps });
    renderHome();
  } catch (e) {
    if (id !== geo.loadId || !homeDlg.open) return;
    if (e.kind === "denied") setHomeFlag("no"); // ne plus l'ouvrir au lancement, jusqu'à ce que la position réussisse (maison, vue 🥾)
    if (e.kind === "denied" && !geo.data && !asked) { homeDlg.close(); return; } // position refusée : la page habituelle, jamais une autre ville présentée comme ici
    msg.textContent = `${geo.data ? `Mise à jour impossible (valeurs de ${homeTime(geo.at)})` : "Position ou météo indisponible"} : ${e.message}${e.kind === "denied" ? ` ${deniedHelp(isIOS())}` : ""}`;
  } finally { if (id === geo.loadId) btn.disabled = false; }
}
function openHome(mode, { asked = false } = {}) {
  homeDlg.showModal();
  home.page = 0; // chaque ouverture repart des 4 premières heures
  document.documentElement.classList.remove("home-boot"); // la page était masquée le temps d'ouvrir l'écran (index.html)
  $("home-ask").hidden = mode !== "ask"; homeDlg.classList.toggle("is-ask", mode === "ask");
  if (mode !== "ask") fillHome({ force: false, asked }); // aucun bouton n'est mis au premier plan (autofocus sur le conteneur) : Safari l'entourerait d'un gros contour
}
$("home-ask-btn").addEventListener("click", () => { $("home-ask").hidden = true; homeDlg.classList.remove("is-ask"); fillHome(); });
// Maison, à gauche du « i » : revenir à l'écran d'accueil (tous les appareils ; toucher la maison vaut accord pour chercher la position).
$("home-open").addEventListener("click", () => openHome("go", { asked: true }));
// « Toutes les prévisions » (28/11/2026) : la page s'ouvre sur « Ma position », puisque l'écran d'accueil est à la position de l'appareil.
// Invitation déclinée : la page reste sur son lieu (on ne demande pas la position à qui vient de la refuser).
$("home-all").addEventListener("click", () => {
  const declined = homeDlg.classList.contains("is-ask");
  if (declined) setHomeFlag("no"); // invitation déclinée : elle ne revient pas
  homeDlg.close();
  if (declined) return;
  const shownHere = select.value === GEO_ID && state.place?.id === GEO_ID && !state.note;
  const recent = geo.place && geo.coords && Date.now() - geo.at < GEO_MAX_AGE_MS;
  if (shownHere && (!recent || state.place.latitude === geo.place.latitude && state.place.longitude === geo.place.longitude)) return; // déjà là
  clearTimeout(changeTimer);
  select.value = GEO_ID;
  showPosition({ known: recent ? { coords: geo.coords, place: geo.place, at: geo.at } : null });
});
$("home-mini").addEventListener("click", () => { homeDlg.close(); setMini(true); });
$("home-refresh").addEventListener("click", () => fillHome());
// Carte plein écran : Leaflet chargé au premier toucher, carte créée une fois (après l'ouverture : il lui faut sa taille), recentrée à chaque ouverture.
// Zoom et fond (plan ou relief) retenus sur l'appareil (meteo.map) ; au départ, zone d'environ 200 km, plan.
// Nuages et pluie éteints à chaque ouverture (demandé le 26/11/2026).
const MAP_KEY = "meteo.map";
function readMapPrefs() { try { return parseMapPrefs(localStorage.getItem(MAP_KEY)); } catch { return parseMapPrefs(null); } }
const saveMapPrefs = (p) => { try { localStorage.setItem(MAP_KEY, JSON.stringify({ zoomPlace: p.zoomPlace, zoomSky: p.zoomSky, topo: p.topo === true, sat: p.sat === true })); } catch { /* ignoré */ } };
const homeMapDlg = $("home-map-dlg");
// btn : bouton qui ouvre la carte (désactivé pendant le chargement, puis rendu tel qu'il était) ; target : lieu montré (voir drawMap) ;
// fail(texte) : où dire que la carte est indisponible. Titre : « à votre position » seulement pour la position actuelle, sinon le nom du lieu.
// layer : calque allumé dès l'ouverture (« wind » depuis la pastille du vent de l'écran d'accueil, « rain » depuis l'icône du ciel), échelle « météo » comme au toucher.
async function openMap(btn, target, fail, layer = null) {
  const was = btn.disabled;
  btn.disabled = true;
  try {
    const L = await loadLeaflet();
    const where = target.here ? "à votre position" : target.name;
    $("home-map-title").querySelector("span").textContent = `· ${where}`;
    $("home-map").setAttribute("aria-label", target.here ? "Carte de votre position" : `Carte : ${target.name}`);
    homeMapDlg.showModal();
    drawMap(L, target, { saved: readMapPrefs(), onSave: saveMapPrefs, timeline: true });
    if (layer) mapState.sky.turnOn(layer);
  } catch (e) { fail(`Carte indisponible : ${e.message}`); }
  finally { btn.disabled = was; }
}
$("home-map-btn").addEventListener("click", () => { if (geo.coords) openMap($("home-map-btn"), geoTarget(), (t) => { $("home-msg").textContent = t; }); });
// Pastille du vent et icône du ciel (refaites à chaque dessin de l'écran) : la même carte, calque « Vent » ou « Pluie » allumé.
$("home-now").addEventListener("click", (e) => {
  const b = e.target.closest("button.home-wind, button.home-icon"); // vent : calque « Vent » ; icône du ciel : calque « Pluie »
  if (b && geo.coords) openMap(b, geoTarget(), (t) => { $("home-msg").textContent = t; }, b.classList.contains("home-wind") ? "wind" : "rain");
});
// Page principale : carte du lieu affiché. « Ma position » réellement trouvée (comme l'épingle rouge : sans « dernière position
// connue ») = votre position, avec les coordonnées précises gardées en mémoire (state.posCoords, jamais stockées) ; sinon le lieu.
function pageTarget() {
  const p = state.place, d = state.data;
  if (!p || !d) return null;
  const here = p.id === GEO_ID && !state.note, c = here ? state.posCoords : null;
  return { lat: c?.latitude ?? p.latitude, lon: c?.longitude ?? p.longitude, accuracy: c?.accuracy ?? null, here, name: placeName(d.location), tz: d.location.timezone, cc: p.countryCode };
}
$("place-map-btn").addEventListener("click", () => { const t = pageTarget(); if (t) openMap($("place-map-btn"), t, (m) => setStatus(m, "err")); });
$("home-map-close").addEventListener("click", () => homeMapDlg.close());
// Fermer ou Échap : la lecture des heures s'arrête et les calques s'éteignent (la carte se rouvre toujours sans nuages ni pluie).
homeMapDlg.addEventListener("close", () => { mapState.setBare?.(false); mapState.sky?.pause(); mapState.sky?.off(); mapState.stations?.off(); });
// Légende de l'écran d'accueil : onglet « Accueil » de l'aide (27/11/2026), rempli chaque fois qu'il est montré, avec les modèles du moment.
function fillHomeLegend() {
  const { data } = geo;
  const { sections, notes } = homeLegend(data, data && home.data === data ? home.steps : null);
  $("home-legend").replaceChildren(buildLegend(sections));
  $("home-notes").replaceChildren(...notes.map(([what, text]) => {
    const li = document.createElement("li"), b = document.createElement("strong");
    b.textContent = what; li.append(b, ` : ${text}`);
    return li;
  }));
}
let info = null; // aide (info.js), créée au démarrage
$("home-info").addEventListener("click", () => info?.openHome($("home-info")));

// Détail d'un jour (28/11/2026) : le nom d'un jour de la page ouvre son écran plein écran (day.js) ; ‹ › passe au jour voisin.
// Un seul écouteur (les lignes sont redessinées à chaque changement d'onglet). Le focus revient au nom touché à la fermeture.
const dayDlg = $("day");
const dayView = { i: 0, from: null, home: false, data: null }; // home : ouvert depuis l'écran d'accueil (position), sinon la page ; data : prévision dessinée
// Source du détail : la page (lieu affiché) ou, depuis le calendrier de l'écran d'accueil (06/12/2026), la position de l'appareil.
const daySrc = () => (dayView.home ? { d: geo.data, place: geo.place } : { d: state.data, place: state.place });
// Glissement (28/11/2026, demandé ; refait le même jour sur le modèle exact de l'écran d'accueil) : les cartes restent en place et
// leur contenu glisse dedans. Une piste de 7 jours par carte (pager + wireHomePages de home.js) : pluie, bâtons et moments suivent
// le doigt ensemble, calage au lâcher (swipeTarget), trackpad à deux doigts. Au calage, le reste (bandeau du haut, encadré
// « Hors du commun », lignes du bas) passe au jour affiché (showDay) ; la hauteur de chaque carte suit le jour affiché (fitDay).
const DAY_TILES = [".home-rain", ".day-rain-h", ".home-hours"];
let dayGo = null, dayParts = [];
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
  dayGo = wireHomePages($("day-body"), dayView.i, showDay);
  showDay(dayView.i);
  dayDlg.scrollTop = 0;
}
function showDay(i) {
  const { d, place: at } = daySrc(), place = at?.name ?? d.location.name, body = $("day-body"), part = dayParts[i];
  dayView.i = i;
  $("day-title").textContent = longDay(d.daily[i].date).replace(/^./, (c) => c.toUpperCase());
  $("day-when").textContent = `${place} · ${dayRelative(i)}`;
  $("day-top").replaceChildren(buildDayTop(d, i));
  // Chevrons ‹ › sur la ligne du titre : jour visé dans l'infobulle et pour le lecteur d'écran ; grisé au premier et au dernier jour.
  const nav = (id, j, before) => {
    const b = $(id), ok = j >= 0 && j < d.daily.length, text = ok ? `${before ? "Jour précédent" : "Jour suivant"} : ${longDay(d.daily[j].date)}` : "";
    b.disabled = !ok; b.title = text; b.querySelector(".sr-only").textContent = text;
  };
  nav("day-prev", i - 1, true); nav("day-next", i + 1, false);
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
$("content").addEventListener("click", (e) => {
  const btn = e.target.closest(".day-open");
  if (!btn || !state.data) return;
  Object.assign(dayView, { i: Number(btn.dataset.day), from: btn, home: false });
  renderDay();
  dayDlg.showModal();
  fitDay(); // fenêtre fermée : pas de hauteur mesurable avant
});
// Au bout de la semaine, le chevron touché est grisé : le focus passe à l'autre (sinon il se perd).
const dayStep = (by, self, other) => { dayGo?.(dayView.i + by); if ($(self).disabled && document.activeElement === $(self)) $(other).focus(); };
$("day-prev").addEventListener("click", () => dayStep(-1, "day-prev", "day-next"));
$("day-next").addEventListener("click", () => dayStep(1, "day-next", "day-prev"));
$("day-close").addEventListener("click", () => dayDlg.close());
// Calendrier de l'écran d'accueil (06/12/2026, maquette maquettes/accueil-aujourdhui.html, variante A) : aujourd'hui en détail,
// à la position de l'appareil (geo.data : la prévision de l'écran d'accueil, aucun appel en plus). ‹ › et le glissement restent.
$("home-day-btn").addEventListener("click", () => {
  if (!geo.data) return;
  Object.assign(dayView, { i: 0, from: $("home-day-btn"), home: true });
  renderDay();
  dayDlg.showModal();
  fitDay();
});
dayDlg.addEventListener("close", () => {
  // Le nom touché a pu être redessiné (actualisation) : on rend le focus au nom du même jour.
  const back = dayView.from?.isConnected ? dayView.from : $("compact").querySelector(`.day-open[data-day="${dayView.i}"]`);
  back?.focus({ preventScroll: true });
});

// Vigilances et sources : redessinés ensemble, car les sources citent ECCC si ses alertes sont affichées.
function renderWarnings() {
  if (!state.data) return;
  $("warnings").replaceChildren(buildWarnings(state.data, state.warnings));
  const st = warningsStatus(state.data, state.warnings);
  $("warnings-status").textContent = st.text;
  $("warnings-status").classList.toggle("is-alert", st.alert);
  $("sources").replaceChildren(buildSources(state.data, state.warnings));
  $("attribution").replaceChildren(buildAttribution(state.data, state.warnings));
}

// Pression du lieu affiché (bouton à côté de la carte) ; null = mesure en cours de lecture, jamais la pression du lieu précédent.
function renderPressure() {
  const btn = $("place-baro-btn"), p = state.pressure;
  btn.hidden = !state.data;
  btn.disabled = typeof p?.hpa !== "number";
  btn.title = p?.title ?? "Lecture de la pression…";
  showPressure($("place-pressure"), p);
  // Rappel discret, non cliquable, à droite du lever et du coucher du soleil : même valeur que le bouton.
  const sun = $("current").querySelector(".cur-sun");
  if (sun) {
    let el = sun.querySelector(".cur-pressure");
    if (!el) {
      el = document.createElement("span");
      el.className = "cur-pressure"; el.innerHTML = '<span class="sr-only">Pression : </span><span></span>';
      sun.append(el);
    }
    el.title = btn.title;
    showPressure(el.lastElementChild, p);
  }
  if (!btn.disabled) preloadDial();
}

// Données périmées ou premier jour ≠ aujourd'hui : signalé, jamais masqué.
function updateFreshness() {
  const d = state.data;
  if (!d || state.loading) return;
  const age = Date.now() - new Date(d.metadata.fetchedAt).getTime();
  if (d.daily[0]?.date !== localDateISO(new Date(), d.location.timezone)) setStatus("Ces données ne commencent plus à la date locale d'aujourd'hui : actualisez.", "warn");
  else if (age > STALE_MS) setStatus(`Données récupérées il y a ${Math.round(age / 60000)} min : actualisez pour les mettre à jour.`, "warn");
  else setStatus(state.note?.text ?? "", state.note?.kind ?? ""); // message propre au lieu affiché (ex. « dernière position connue »)
}

// note : message affiché après un chargement réussi (ex. « dernière position connue »), au lieu de vider la zone d'état.
// quiet : retour dans l'application. Les anciennes valeurs restent à l'écran, sans fenêtre de chargement, jusqu'à ce que tout soit arrivé.
// Rend true (affiché), false (échec, dit à l'écran) ou undefined (un autre chargement a pris le relais).
async function load(place, { note = "", kind = "", quiet = false } = {}) {
  const id = ++state.loadId;
  state.loading = true;
  setStatus(quiet ? "Mise à jour des prévisions…" : "Chargement…");
  // Vigilance en parallèle : n'attend pas la météo et ne la bloque pas (loadWarnings ne lève jamais).
  if (!quiet) loader.start(place.name);
  const warningsP = loadWarnings(place);
  const observedP = fetchObservedPressure(place).catch(() => null); // pression mesurée : n'attend pas la météo et ne la bloque pas
  const trendP = trendOf(observedP);
  try {
    const data = await fetchForecast(place);
    if (id !== state.loadId) return; // un lieu plus récent a été demandé entre-temps
    loader.done("forecast");
    if (quiet) { // retour discret : tout d'un coup, une fois vigilance et pression arrivées
      await Promise.race([Promise.allSettled([warningsP, trendP]), new Promise((r) => setTimeout(r, QUIET_WAIT_MS))]);
      if (id !== state.loadId) return;
    }
    const focusId = document.activeElement?.id; // redessiner les onglets leur ferait perdre le curseur
    state.place = place; state.data = data; state.warnings = null; state.pressure = null; state.loading = false;
    state.note = note ? { text: note, kind } : null; // reste affiché tant que ces données sont à l'écran (renderAll → état « périmé »)
    renderAll();
    renderPressure();
    if (quiet && focusId && document.activeElement === document.body) document.getElementById(focusId)?.focus({ preventScroll: true });
    observedP.then((o) => {
      if (id !== state.loadId) return;
      state.pressure = pressureOf(data, o);
      renderPressure();
      trendP.then((t) => { if (t && id === state.loadId) { state.pressure = pressureOf(data, o, t); renderPressure(); } });
    });
    warningsP.then((w) => { if (id === state.loadId) { state.warnings = w; renderWarnings(); loader.done("warnings", true); } });

    return true;
  } catch (e) {
    if (id !== state.loadId) return;
    loader.fail(); // l'erreur est affichée ci-dessous : la fenêtre de chargement se ferme
    state.loading = false;
    // L'erreur reste visible ; les anciennes données éventuelles restent affichées mais signalées.
    setStatus(`Impossible de récupérer la météo (${e.kind ?? "erreur"}) : ${e.message}.${state.data ? ` Les données affichées (${state.data.location.name}) sont celles de la dernière consultation réussie.` : ""}`, "err");
    return false;
  }
}

const select = $("place");
// Liste des lieux (29/11/2026, favoris) : « 📍 Ma position », groupe « Lieux proposés » (en dur), groupe « Mes lieux » (cet appareil),
// filtrés par « ★ seuls » ; filtre éteint, un ★ devant les favoris. Le lieu choisi absent de la liste (cherché sans étoile, ou masqué
// par le filtre) est ajouté en bas tant qu'il est affiché. Reconstruite à chaque changement (fillSelect), le choix est gardé.
const POSITION_LABEL = "📍 Ma position";
let positionLabel = POSITION_LABEL;
const setPositionLabel = (place) => { positionLabel = place ? `${POSITION_LABEL} (${place.name})` : POSITION_LABEL; const o = select.querySelector(`option[value="${GEO_ID}"]`); if (o) o.text = positionLabel; };
const proposedLabel = (p) => `${p.name} (${p.country})`;
const placeById = (id) => (id === CUSTOM_ID ? state.customPlace : FAVORITES.find((p) => p.id === id) ?? findAdded(state.my, id));
const labelOf = (p) => (FAVORITES.includes(p) ? proposedLabel(p) : placeLabel(p));
function fillSelect(keep = select.value) {
  const opts = [new Option(positionLabel, GEO_ID)], g = listGroups(state.my, FAVORITES);
  const group = (label, items) => {
    if (!items.length) return;
    const og = document.createElement("optgroup"); og.label = label;
    for (const { place, star } of items) og.append(new Option(`${star ? "★ " : ""}${labelOf(place)}`, place.id));
    opts.push(og);
  };
  group("Lieux proposés", g.proposed); group("Mes lieux", g.mine);
  select.replaceChildren(...opts);
  const extra = keep && keep !== GEO_ID && !select.querySelector(`option[value="${CSS.escape(keep)}"]`) ? placeById(keep) : null;
  if (extra) select.add(new Option(labelOf(extra), keep));
  select.value = extra || select.querySelector(`option[value="${CSS.escape(keep ?? "")}"]`) ? keep : GEO_ID;
  renderOnly();
}
// Lieu cherché : affiché sans être gardé (il n'entre dans « Mes lieux » qu'avec une étoile) ; déjà dans « Mes lieux » : celui-là.
function setCustomPlace(place) {
  const known = findAdded(state.my, addedId(place));
  if (known) { fillSelect(known.id); return; }
  state.customPlace = place;
  fillSelect(CUSTOM_ID);
}
state.my = readMyPlaces();
const initial = readLastPlace();
if (initial.id === CUSTOM_ID) state.customPlace = initial;
fillSelect(initial.id);

// Choisir un lieu dans la liste suffit à le valider : la météo se charge aussitôt (choix de l'utilisateur, 22/11/2026, écart avec le
// cahier v1.1 qui demandait un bouton « Afficher la météo »). Petit délai : si l'on fait défiler la liste fermée au clavier
// (une flèche = un changement), seul le dernier lieu est chargé.
// Position réelle de l'appareil pour la page principale. Échec : le motif est affiché ; avec une position déjà connue, celle-ci est
// montrée en le disant (« dernière position connue ») ; sans, le lieu affiché ne change pas : jamais une autre ville présentée comme ici.
let posSeq = 0;
// known : position et lieu que l'écran d'accueil vient de lire ({ coords, place, at }), repris sans nouvelle demande.
async function showPosition({ quiet = false, known = null } = {}) {
  const seq = ++posSeq;
  state.searching++;
  const stillWanted = () => seq === posSeq && select.value === GEO_ID;
  setStatus("Recherche de votre position…");
  try {
    const coords = known?.coords ?? await getPosition();
    if (!stillWanted()) return;
    state.posCoords = coords; // précises, en mémoire seulement : pour la carte (le lieu gardé est arrondi à 0,01°)
    let named = null;
    if (!known) try { named = await reverseGeocode(coords.latitude, coords.longitude); } catch { /* repli : « Position GPS » */ }
    if (!stillWanted()) return;
    const place = known?.place ?? placeFromPosition(coords, named);
    if (!place) throw new Error("coordonnées ou fuseau horaire invalides");
    const stamped = { ...place, at: known?.at ?? Date.now() };
    setPositionLabel(stamped);
    saveLastPlace(stamped);
    return await load(stamped, { quiet });
  } catch (e) {
    if (!stillWanted()) return;
    const why = `Position indisponible : ${e.message}${e.kind === "denied" ? ` ${deniedHelp(isIOS())}` : ""}`;
    const stored = readStoredPosition();
    if (stored) {
      setPositionLabel(stored);
      const when = stored.at ? ` (${formatLocal(new Date(stored.at), Intl.DateTimeFormat().resolvedOptions().timeZone, { weekday: "short", day: "numeric", month: "numeric", hour: "2-digit", minute: "2-digit" })})` : "";
      // l'essentiel d'abord (ce qui est affiché), puis le motif et l'aide
      return await load(stored, { note: `Dernière position connue${when}, qui n'est peut-être plus la vôtre. ${why}`, kind: "warn", quiet });
    } else {
      const back = state.place ?? readLastPlaceOrDefault();
      fillSelect(back.id === GEO_ID ? DEFAULT_PLACE.id : back.id);
      setStatus(`${why} Le lieu affiché n'a pas changé.`, "err");
      if (!state.data) load(back.id === GEO_ID ? DEFAULT_PLACE : back);
    }
  } finally { state.searching--; }
}
const readLastPlaceOrDefault = () => { const p = readLastPlace(); return p.id === GEO_ID ? DEFAULT_PLACE : p; };

const CHANGE_DELAY_MS = 400;
let changeTimer = null;
const selectedPlace = () => placeById(select.value);
function showSelected() {
  clearTimeout(changeTimer);
  if (select.value === GEO_ID) { showPosition(); return; }
  posSeq++; // une recherche de position en cours est abandonnée
  const place = selectedPlace();
  if (!place) return;
  saveLastPlace(place);
  load(place);
}
select.addEventListener("change", () => { clearTimeout(changeTimer); changeTimer = setTimeout(showSelected, CHANGE_DELAY_MS); });
$("form").addEventListener("submit", (ev) => { ev.preventDefault(); showSelected(); }); // Entrée dans le formulaire : tout de suite

// « Autre lieu » (loupe, 28/11/2026) : ouvre ou ferme la recherche sous le bloc du lieu ; à l'ouverture, le curseur va dans le champ.
function setSearch(open) {
  $("other").hidden = !open;
  $("search-open").setAttribute("aria-expanded", String(open));
  if (open) $("q").focus();
}
$("search-open").addEventListener("click", () => setSearch($("other").hidden));
foldTip($("baro-more"), "les explications");
foldTip($("home-more"), "les modèles et les sources");

// Recherche d'un autre lieu : géocodage, liste complète des homonymes, choix explicite.
$("search").addEventListener("submit", async (ev) => {
  ev.preventDefault();
  const msg = $("search-msg"), list = $("results"), btn = ev.submitter ?? $("search").querySelector("button");
  list.replaceChildren();
  btn.disabled = true; msg.textContent = "Recherche…";
  try {
    const found = await searchPlaces($("q").value);
    msg.textContent = found.length ? `${found.length} résultat(s) : choisissez le bon lieu.` : "Aucun lieu trouvé. Vérifiez l'orthographe.";
    for (const p of found) {
      const li = document.createElement("li"), b = document.createElement("button");
      b.type = "button"; b.textContent = placeLabel(p);
      const sub = document.createElement("span"); sub.className = "sub";
      sub.textContent = `${p.latitude.toFixed(2)}, ${p.longitude.toFixed(2)} · ${p.timezone}${p.elevation !== null ? ` · ${Math.round(p.elevation)} m` : ""}`;
      b.append(sub);
      // Toucher un résultat = choisir ce lieu : la météo s'affiche, la recherche se referme.
      b.addEventListener("click", () => {
        setCustomPlace(p);
        list.replaceChildren();
        msg.textContent = "";
        setSearch(false);
        select.focus();
        showSelected();
      });
      li.append(b, starButton(p, "res-star")); list.append(li);
    }
  } catch (e) {
    msg.textContent = e.message;
  } finally { btn.disabled = false; }
});
// --- Favoris (29/11/2026) : étoile ☆/★ = favori (barre du lieu, résultats de recherche, « Gérer mes lieux ») ; « ★ seuls » filtre la liste.
const STAR_SVG = '<svg viewBox="0 0 24 24" aria-hidden="true" focusable="false"><path d="M12 3.5l2.6 5.4 5.9.8-4.3 4.1 1 5.8L12 16.8l-5.2 2.8 1-5.8-4.3-4.1 5.9-.8z"/></svg>';
const favKey = (p) => (FAVORITES.some((f) => f.id === p.id) ? p.id : addedId(p));
function paintStar(b, on, name) {
  b.setAttribute("aria-pressed", String(on));
  b.title = on ? "Retirer des favoris" : "Mettre en favori";
  b.setAttribute("aria-label", `${b.title} : ${name}`);
}
function starButton(place, cls) {
  const b = document.createElement("button");
  b.type = "button"; b.className = `fav-star ${cls}`; b.innerHTML = STAR_SVG; b.dataset.key = favKey(place); b.dataset.name = place.name;
  paintStar(b, isFav(state.my, b.dataset.key), place.name);
  b.addEventListener("click", (e) => { e.stopPropagation(); toggleFav(place); });
  return b;
}
// Étoile à côté du nom du lieu affiché (barre du lieu) ; pas pour « Ma position », toujours en tête.
function topStar() {
  const p = state.place;
  return p && p.id !== GEO_ID ? starButton(p, "top-star") : null;
}
function changed() {
  saveMyPlaces();
  // Lieu affiché : cherché puis gardé → devient un lieu de « Mes lieux » ; oublié par ✕ → redevient un lieu cherché.
  const p = state.place;
  if (p?.id === CUSTOM_ID) {
    const kept = findAdded(state.my, addedId(p));
    if (kept) { state.place = { ...p, id: kept.id }; state.customPlace = null; saveLastPlace(state.place); }
  } else if (p?.id?.startsWith("u:") && !findAdded(state.my, p.id)) {
    state.place = { ...p, id: CUSTOM_ID }; state.customPlace = state.place; saveLastPlace(state.place);
  }
  fillSelect(state.place?.id ?? select.value);
  document.querySelectorAll(".fav-star").forEach((b) => paintStar(b, isFav(state.my, b.dataset.key), b.dataset.name));
  if ($("places-dlg").open) renderPlacesDlg();
}
function toggleFav(place) {
  state.my = setFav(state.my, place, !isFav(state.my, favKey(place)), FAVORITES);
  changed();
}
function renderOnly() {
  const b = $("only-fav"), any = anyFav(state.my);
  b.setAttribute("aria-pressed", String(state.my.only));
  b.disabled = !any;
  b.title = !any ? "Mettez d'abord une étoile à un lieu" : state.my.only ? "Afficher tous les lieux" : "Afficher seulement les favoris";
  b.setAttribute("aria-label", b.title);
}
$("only-fav").addEventListener("click", () => { state.my = setOnly(state.my, !state.my.only); changed(); });
// Fenêtre « Gérer mes lieux » : tous les lieux, étoile pour chacun ; lieux ajoutés : ↑ ↓ et ✕ (après confirmation).
function renderPlacesDlg() {
  const row = (place, added, i, n) => {
    const li = document.createElement("li"), nm = document.createElement("span");
    nm.className = "pl-name"; nm.textContent = added ? place.name : proposedLabel(place);
    if (added) { const sub = document.createElement("small"); sub.textContent = [place.admin1 !== place.name ? place.admin1 : "", place.country].filter(Boolean).join(", "); nm.append(sub); }
    li.append(starButton(place, "pl-star"), nm);
    if (added) {
      const mk = (text, title, cls, off, fn) => { const b = document.createElement("button"); b.type = "button"; b.className = `pl-btn ${cls}`; b.textContent = text; b.title = title; b.setAttribute("aria-label", `${title} : ${place.name}`); b.disabled = off; b.addEventListener("click", fn); return b; };
      li.append(
        mk("↑", "Monter", "pl-up", i === 0, () => { state.my = moveAdded(state.my, place.id, -1); changed(); }),
        mk("↓", "Descendre", "pl-down", i === n - 1, () => { state.my = moveAdded(state.my, place.id, 1); changed(); }),
        mk("✕", "Oublier ce lieu", "pl-rm", false, () => {
          if (!confirm(`Oublier ${placeLabel(place)} ?\n\nIl disparaîtra de la liste des lieux de cet appareil. Pour le retrouver : la loupe, puis l'étoile.`)) return;
          state.my = removeAdded(state.my, place.id); changed();
        }));
    }
    return li;
  };
  $("places-proposed").replaceChildren(...FAVORITES.map((p) => row(p, false)));
  const mine = state.my.added;
  $("places-mine").replaceChildren(...mine.map((p, i) => row(p, true, i, mine.length)));
  $("places-empty").hidden = mine.length > 0;
}
const placesDlg = $("places-dlg");
$("places-open").addEventListener("click", () => { renderPlacesDlg(); placesDlg.showModal(); });
$("places-close").addEventListener("click", () => placesDlg.close());
placesDlg.addEventListener("click", (e) => { if (e.target === placesDlg) placesDlg.close(); });
placesDlg.addEventListener("close", () => $("places-open").focus({ preventScroll: true }));

$("refresh").addEventListener("click", () => { if (select.value === GEO_ID) showPosition(); else if (state.place) load(state.place); }); // « Ma position » : la position est recherchée à nouveau
// Retour dans l'application (icône de l'écran d'accueil, changement d'onglet, appareil réveillé) : des prévisions périmées sont relues
// d'elles-mêmes ; en attendant, les anciennes restent affichées. Vue 🥾 ouverte : c'est elle qui est relue (position comprise).
const lastAutoTry = { page: null, mini: null };
async function autoRefresh({ retry = true } = {}) {
  if (document.hidden) return;
  if (homeDlg.open && geo.data && Date.now() - geo.at >= GEO_MAX_AGE_MS) fillHome(); // écran d'accueil resté ouvert : relu lui aussi
  if (homeDlg.open) tickSun(); // minuteur suspendu pendant l'absence : le compte à rebours est remis à l'heure tout de suite
  const now = Date.now(), view = $("mini").hidden ? "page" : "mini", lastTryMs = retry ? lastAutoTry[view] : null;
  let ok;
  if (view === "mini") {
    const busy = !geo.shown || $("mini-refresh").disabled; // rien à garder à l'écran, ou recherche déjà en cours
    if (busy || now - geo.at < GEO_MAX_AGE_MS || (lastTryMs !== null && now - lastTryMs < TRY_GAP_MS)) return;
    lastAutoTry.mini = now;
    ok = await locate(true, { quiet: true });
  } else {
    const d = state.data;
    const due = shouldRefresh({
      hasData: Boolean(d), busy: state.loading || state.searching > 0, lastTryMs, now,
      fetchedAtMs: Date.parse(d?.metadata.fetchedAt), firstDay: d?.daily[0]?.date, today: d ? localDateISO(new Date(now), d.location.timezone) : null,
    });
    if (!due) { if ($("status").className !== "err") updateFreshness(); return; } // une erreur affichée reste lisible
    lastAutoTry.page = now;
    if (select.value === GEO_ID) ok = await showPosition({ quiet: Boolean(d) });
    else {
      const place = selectedPlace() ?? state.place; // le lieu de la liste, même si son premier chargement avait échoué
      if (place) ok = await load(place, { quiet: Boolean(d) && place.id === state.place?.id });
    }
  }
  if (ok === false && retry) setTimeout(() => autoRefresh({ retry: false }), RETRY_MS);
}
document.addEventListener("visibilitychange", () => autoRefresh());
window.addEventListener("pageshow", (e) => { if (e.persisted) autoRefresh(); }); // page ressortie de la mémoire du navigateur

// Une seule vue depuis le 28/11/2026 (l'ancienne vue détaillée est retirée ; son choix mémorisé est effacé plus bas).
// Petits « i » des 24 heures et des 7 jours : une liste courte qui s'ouvre et se ferme sous le titre.
function fillHelp(id, items) {
  const ul = document.createElement("ul");
  for (const t of items) { const li = document.createElement("li"); li.textContent = t; ul.append(li); }
  $(id).replaceChildren(ul);
}
fillHelp("compact-help", COMPACT_HELP_ITEMS);
for (const [btn, box] of [["compact-info-btn", "compact-help"], ["hourly-info-btn", "hourly-help"]]) {
  $(btn).addEventListener("click", () => {
    const open = $(box).hidden; // hidden = fermé : un clic l'ouvre
    $(box).hidden = !open;
    $(btn).setAttribute("aria-expanded", String(open));
  });
}
// Sections repliables (bouton à flèche seule) : l'infobulle dit ce que fera le clic, selon l'état.
for (const d of document.querySelectorAll("details.fold")) {
  foldTip(d, `« ${(d.querySelector("h2 .h2-main") ?? d.querySelector("h2")).textContent.trim()} »`);
}
try { localStorage.removeItem("meteo.theme"); localStorage.removeItem("meteo.view"); } catch { /* ignoré */ }
{
  let flag = null;
  try { flag = localStorage.getItem(HOME_KEY); } catch { /* stockage indisponible */ }
  const forced = new URLSearchParams(location.search).has("accueil"); // ?accueil : l'ouvre même après un refus (tests)
  info = initInfo({ homeTab: true, fillHome: fillHomeLegend }); // onglet « Accueil » : l'écran d'accueil existe sur tous les appareils (28/11/2026)
  const mode = homeMode({
    forced, flag,
    used: lastPlaceId() === GEO_ID || Boolean(readStoredPosition()) || loadJournal().length > 0,
  });
  if (mode !== "none") openHome(mode);
  document.documentElement.classList.remove("home-boot");
}
// Premier lancement : lieu mémorisé (Bar-le-Duc par défaut).
if (lastPlaceId() === GEO_ID) { select.value = GEO_ID; setPositionLabel(readStoredPosition()); showPosition(); } else load(readLastPlace());
