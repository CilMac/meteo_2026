// Rendu commun (mots, nombres, ciel, vent, modèles, jours hors du commun, vigilances, sources). Les helpers purs sont testables sous Node ;
// `document` n'est utilisé que dans les builders. Ce qui ne servait qu'à la page « Toutes les prévisions » est retiré (06/12/2026, lot 4b).
import { ECCC_ATTRIBUTION, ECCC_LICENCE_URL } from "./warnings.js?v=79a17bd6";
import { modelShort, modelLabel, next24h } from "./weather-provider.js?v=cbbf652c";

// ---------- helpers purs ----------
const nf1 = new Intl.NumberFormat("fr-FR", { maximumFractionDigits: 1 });
const nf0 = new Intl.NumberFormat("fr-FR", { maximumFractionDigits: 0 });
export const isNum = (v) => typeof v === "number" && Number.isFinite(v);
export const num1 = (v) => (isNum(v) ? nf1.format(v) : "—");
export const num0 = (v) => (isNum(v) ? nf0.format(Math.round(v) + 0) : "—"); // +0 évite « -0 »
export const deg = (v) => (isNum(v) ? `${num0(v)}°` : "—");

// Codes WMO → libellé français et pictogramme (jour, nuit). Les pictogrammes sont des emoji colorés.
const WMO = {
  0: ["Ciel dégagé", "☀️", "🌙"], 1: ["Plutôt dégagé", "🌤️", "🌙"], 2: ["Partiellement nuageux", "⛅", "☁️"], 3: ["Couvert", "☁️", "☁️"],
  45: ["Brouillard", "🌫️", "🌫️"], 48: ["Brouillard givrant", "🌫️", "🌫️"],
  51: ["Bruine faible", "🌦️", "🌧️"], 53: ["Bruine", "🌦️", "🌧️"], 55: ["Bruine dense", "🌧️", "🌧️"],
  56: ["Bruine verglaçante", "🌧️", "🌧️"], 57: ["Bruine verglaçante dense", "🌧️", "🌧️"],
  61: ["Pluie faible", "🌦️", "🌧️"], 63: ["Pluie", "🌧️", "🌧️"], 65: ["Pluie forte", "🌧️", "🌧️"],
  66: ["Pluie verglaçante", "🌧️", "🌧️"], 67: ["Pluie verglaçante forte", "🌧️", "🌧️"],
  71: ["Neige faible", "🌨️", "🌨️"], 73: ["Neige", "❄️", "❄️"], 75: ["Neige forte", "❄️", "❄️"], 77: ["Grains de neige", "🌨️", "🌨️"],
  80: ["Averses faibles", "🌦️", "🌧️"], 81: ["Averses", "🌧️", "🌧️"], 82: ["Averses violentes", "🌧️", "🌧️"],
  85: ["Averses de neige", "🌨️", "🌨️"], 86: ["Fortes averses de neige", "❄️", "❄️"],
  95: ["Orage", "⛈️", "⛈️"], 96: ["Orage avec grêle", "⛈️", "⛈️"], 99: ["Orage avec forte grêle", "⛈️", "⛈️"],
};
export function weatherInfo(code, night = false) {
  const e = WMO[code];
  if (!e) return { label: "—", icon: "·" };
  return { label: e[0], icon: night ? e[2] : e[1] };
}

// Nuit d'après le lever/coucher du jour concerné (chaînes ISO locales, comparables telles quelles).
export function isNight(timeISO, daily) {
  const day = daily.find((d) => d.date === timeISO.slice(0, 10));
  const rise = day?.sunrise.value, set = day?.sunset.value;
  if (!rise || !set) return false;
  return timeISO < rise || timeISO > set;
}

// Lever et coucher du soleil d'un jour (YYYY-MM-DD), en heures locales du lieu ; « — » si non fourni.
// Open-Meteo code la nuit polaire par lever = coucher, et le soleil de minuit par minuit → minuit le lendemain.
export function sunTimes(date, daily) {
  const day = daily.find((d) => d.date === date);
  const rise = day?.sunrise.value ?? null, set = day?.sunset.value ?? null;
  if (rise && rise === set) return { polar: "Soleil couché toute la journée" };
  if (rise && set && rise.endsWith("T00:00") && set.endsWith("T00:00") && set > rise) return { polar: "Soleil levé toute la journée" };
  const hm = (iso) => (iso ? iso.slice(11, 16) : "—");
  return { polar: null, rise: hm(rise), set: hm(set) };
}

export const hourLabel = (timeISO) => `${parseInt(timeISO.slice(11, 13), 10)} h`;
// Heure (début de l'heure si `start`), précédée de « demain » quand elle tombe après `today` (YYYY-MM-DD local) :
// à 17 h, « entre 10 h et 16 h » se lirait comme une pluie déjà passée.
function outlookHour(timeISO, today, start = false) {
  const iso = start ? new Date(Date.parse(`${timeISO}:00Z`) - 3600000).toISOString().slice(0, 16) : timeISO; // heures locales traitées telles quelles
  return `${today && iso.slice(0, 10) > today ? "demain " : ""}${hourLabel(iso)}`;
}
// « entre 10 h et 16 h », « entre 22 h et demain 3 h », « entre demain 10 h et 16 h » (« demain » une seule fois).
export function outlookSpan(firstTime, lastTime, today) {
  const a = outlookHour(firstTime, today, true), b = outlookHour(lastTime, today);
  return `entre ${a} et ${a.startsWith("demain ") && b.startsWith("demain ") ? b.slice("demain ".length) : b}`;
}

export const RISK_PCT = 30; // 0 mm prévu mais « pluie possible » à partir de cette probabilité (écran, détail d'un jour, résumé)
export const LIKELY_PCT = 70; // « pluie probable » à partir de cette probabilité (28/11/2026, choix de l'utilisateur ; seuils propres à l'application)
export const probWord = (p) => (p >= LIKELY_PCT ? "probable" : "possible");
// Vent (26/11/2026) : d'où il vient, en 8 directions (« vent d'est »). La girouette, elle, pointe vers où il va, nord en haut.
const FROM8 = ["du nord", "du nord-est", "d'est", "du sud-est", "du sud", "du sud-ouest", "d'ouest", "du nord-ouest"];
export const windFrom = (deg) => (isNum(deg) ? FROM8[Math.round((((deg % 360) + 360) % 360) / 45) % 8] : null);
// Abrégé (tuile de Balade, 08/12/2026, demandé) : N, NE, E, SE, S, SO, O, NO (O = ouest, à la française) ; le lecteur d'écran dit windFrom.
const SHORT8 = ["N", "NE", "E", "SE", "S", "SO", "O", "NO"];
export const windShort = (deg) => (isNum(deg) ? SHORT8[Math.round((((deg % 360) + 360) % 360) / 45) % 8] : null);
// Girouette : flèche à empennage dessinée vers le sud, tournée de la direction d'où vient le vent (convention de la carte :
// la pointe va où va le vent ; nord en haut). Sans direction connue, rien n'est dessiné. Écran d'accueil, page, vue 12 h (28/11/2026).
const VANE = "M12 3.5v17M12 20.5l-3.5-4.5M12 20.5l3.5-4.5M12 3.5l-3-2.5M12 6.5l-3-2.5M12 3.5l3-2.5M12 6.5l3-2.5";
export function vane(dir, small = false) {
  if (!isNum(dir)) return null;
  const ns = "http://www.w3.org/2000/svg", svg = document.createElementNS(ns, "svg"), path = document.createElementNS(ns, "path");
  svg.setAttribute("viewBox", "0 0 24 24"); svg.setAttribute("class", `vane${small ? " is-small" : ""}`); svg.setAttribute("focusable", "false"); svg.setAttribute("aria-hidden", "true");
  path.setAttribute("d", VANE); path.style.transform = `rotate(${Math.round(dir)}deg)`; svg.append(path);
  return svg;
}

// Provenance d'un groupe de valeurs : un seul libellé si tous les champs viennent du même modèle, sinon détail par champ.
// Ligne « Modèles » (28/11/2026, vue unique) : chaque valeur affichée garde son modèle, en une ligne sous son bloc.
// models : modèle de chaque valeur, dans l'ordre (null = valeur absente, ignorée) ; at(i) = « au mar 01/12 », « à 14 h »…
export function modelRun(models, at) {
  const runs = [];
  models.forEach((m, i) => { if (!m) return; const last = runs.at(-1); if (last && last.m === m) last.i = i; else runs.push({ m, i }); });
  if (!runs.length) return "—";
  return runs.map((r, k) => (k < runs.length - 1 ? `${modelShort(r.m)} jusqu'${at(r.i)}` : modelShort(r.m))).join(", puis ");
}
// Une valeur non nulle reste visible (4 % minimum) ; un vrai zéro donne une barre vide.
export const minVisible = (pct) => (pct > 0 ? Math.max(pct, 4) : 0);

// Jours marqués d'une pastille rouge : seuils propres à l'application (pas une vigilance officielle), un sujet par onglet.
// Pluie : jusqu'à J+3 seulement (quantité non fiable au-delà, mesuré) ; température et vent : jusqu'à J+6, dernier jour affiché (page coupée à 7 jours le 28/11/2026).
// La valeur comparée est la valeur AFFICHÉE (arrondie), pour qu'un « 90 km/h » lu soit toujours marqué.
export const EXTREME = { rain: 50, gust: 90, hot: 35, cold: -10 };
export const EXTREME_UNTIL = 6;
export function extremeOf(d, tab) {
  const out = [];
  if (tab === "precip") {
    const v = d.precipSum.value;
    if (d.dayIndex <= RAIN_MM_UNTIL && isNum(v) && Math.round(v * 10) / 10 >= EXTREME.rain) {
      out.push({ name: "fortes précipitations", value: `${num1(v)} mm prévus`, rule: `Jour marqué à partir de ${EXTREME.rain} mm dans la journée.`, model: d.precipSum.model });
    }
  } else if (d.dayIndex <= EXTREME_UNTIL && tab === "wind") {
    const v = d.gustMax.value;
    if (isNum(v) && Math.round(v) >= EXTREME.gust) out.push({ name: "rafales très fortes", value: `Rafales jusqu'à ${num0(v)} km/h`, rule: `Jour marqué à partir de ${EXTREME.gust} km/h.`, model: d.gustMax.model });
  } else if (d.dayIndex <= EXTREME_UNTIL && tab === "temp") {
    const hot = d.tempMax.value, cold = d.tempMin.value;
    if (isNum(hot) && Math.round(hot) >= EXTREME.hot) out.push({ name: "forte chaleur", value: `Maximale de ${num0(hot)} °C`, rule: `Jour marqué à partir de ${EXTREME.hot} °C.`, model: d.tempMax.model });
    if (isNum(cold) && Math.round(cold) <= EXTREME.cold) out.push({ name: "grand froid", value: `Minimale de ${num0(cold)} °C`, rule: `Jour marqué à ${num0(EXTREME.cold)} °C ou moins.`, model: d.tempMin.model });
  }
  return out;
}
const EXTREME_LIMIT = {
  precip: "La quantité exacte à un endroit précis reste incertaine.",
  wind: "Valeur calculée par un modèle : le relief et l'exposition du lieu peuvent changer les rafales.",
  temp: "Température de l'air calculée par un modèle, pas le ressenti.",
};
// Encadré en tête du détail d'un jour (28/11/2026, remplace la fenêtre « Jour marqué ») : tous les sujets du jour, quel que soit
// l'onglet (la pastille rouge, elle, ne marque que le sujet de l'onglet affiché). Textes simples, testés sans page.
export function extremeDay(d) {
  const tabs = ["precip", "wind", "temp"].filter((tab) => extremeOf(d, tab).length);
  if (!tabs.length) return null;
  const found = tabs.flatMap((tab) => extremeOf(d, tab));
  const what = found.map((x) => x.name).join(", ");
  return {
    title: `Hors du commun\u00a0: ${what}`,
    lines: found.map((x) => ({ value: `${x.value}${x.model ? ` (${modelShort(x.model)})` : ""}.`, rule: x.rule })),
    note: `Seuil propre à l'application\u00a0: ce n'est pas une vigilance officielle. ${tabs.map((tab) => EXTREME_LIMIT[tab]).join(" ")}`,
  };
}
export function dayLabel(dateISO) {
  return new Intl.DateTimeFormat("fr-FR", { weekday: "short", day: "numeric", month: "numeric", timeZone: "UTC" })
    .format(new Date(`${dateISO}T12:00:00Z`)).replace(".", "");
}
export const formatLocal = (instant, tz, opts) => new Intl.DateTimeFormat("fr-FR", { timeZone: tz, ...opts }).format(instant);
// Modèles des seules valeurs affichées (le lever/coucher du soleil, non affiché, ne compte pas).
const DAILY_SHOWN = ["weatherCode", "tempMax", "tempMin", "precipSum", "precipProbMax", "windMax", "gustMax", "windDirDominant"];
const HOURLY_SHOWN = ["temp", "apparent", "precip", "precipProb", "wind", "gust", "weatherCode"];
export function modelsOf(items, keys) {
  const set = new Set();
  for (const it of items) for (const k of keys) if (it[k]?.model) set.add(it[k].model);
  return [...set];
}

// Modèles réellement affichés : 24 h + jours J à J+6.
export function displayedModels(data) {
  return [...new Set([...modelsOf(data.daily, DAILY_SHOWN), ...modelsOf(next24h(data), HOURLY_SHOWN)])];
}

// Dernier jour où la quantité de pluie est jugée correcte (mesure sur pluviomètres : au-delà, elle ne bat plus guère « toujours sec »).
// Les mm restent écrits ensuite (demande du 23/11/2026) ; l'aide les dit peu fiables.
export const RAIN_MM_UNTIL = 3;

// ---------- construction DOM ----------
function h(tag, props = {}, ...children) {
  const el = document.createElement(tag);
  for (const [k, v] of Object.entries(props)) {
    if (v === undefined || v === null || v === false) continue;
    if (k === "class") el.className = v;
    else if (k === "text") el.textContent = v;
    else if (k === "style") for (const [sk, sv] of Object.entries(v)) el.style.setProperty(sk, sv);
    else el.setAttribute(k, v);
  }
  for (const c of children.flat()) if (c !== null && c !== undefined && c !== false) el.append(c);
  return el;
}

// Épingle rouge = position actuelle de l'appareil, et rien d'autre (écran « Ici »).
export const buildPin = () => h("span", { class: "pin", "aria-hidden": "true", text: "📍" });
// Lieu à côté du rond ← (Balade, 12 h, détail d'un jour ; 10/12/2026, demandé) : épingle si c'est la position de l'appareil, nom, et
// coordonnées en petit dessous (Balade seulement).
export function fillBackName(node, name, { here = false, gps = null } = {}) {
  node.replaceChildren(h("span", { class: "back-n" }, here && name ? buildPin() : null, name), gps ? h("small", { class: "back-gps", text: gps }) : "");
}
// Barre de pluie en mm, même échelle partout (écran, Balade, détail d'un jour).
export const MINI_MM_FULL = 3; // barre de pluie (mm) : échelle fixe et proportionnelle de 0 à 3 mm ; au-delà, barre pleine et rouge (≈ 6 % des heures pluvieuses prévues en France, mesuré sur 8 villes)

// 7 jours en deux blocs (aujourd'hui à J+3, puis J+4 à J+6), séparés par une phrase (écran et détail d'un jour).
export const COMPACT_BLOCKS = [[0, 3], [4, 6]];
export const COMPACT_SEP_TEXT = `Dès J+${COMPACT_BLOCKS[1][0]} : fiabilité en baisse.`;
// Infobulle d'un bloc repliable : dit ce que fera le clic, selon l'état (« Déplier les explications », « Replier les explications »).
export function foldTip(details, what) {
  const summary = details.querySelector("summary");
  const tip = () => { summary.title = `${details.open ? "Replier" : "Déplier"} ${what}`; };
  tip();
  details.addEventListener("toggle", tip);
  return details;
}
// Cas observé à Montréal (GEM) : rafales max inférieures au vent max. Signalé, jamais retouché.
export const gustBelowWind = (d) => isNum(d.windMax.value) && isNum(d.gustMax.value) && d.gustMax.value < d.windMax.value;

// Bloc de transparence (cahier 13).
export function buildSources(data, warnings = null) {
  const tz = data.location.timezone, m = data.metadata;
  const models = displayedModels(data);
  const week = data.daily; // J à J+6
  const items = [];
  items.push(h("li", { text: `Consulté le ${formatLocal(new Date(m.fetchedAt), tz, { dateStyle: "full", timeStyle: "short" })} (heure de ${data.location.name}, ${tz}).` }));
  items.push(h("li", { text: "Mise à jour de la source : non publiée par l'API (aucune heure inventée)." }));
  for (const mod of models) {
    const dates = week.filter((d) => d.tempMax.model === mod).map((d) => d.date);
    const range = dates.length ? `températures du ${dates[0].slice(8)}/${dates[0].slice(5, 7)} au ${dates[dates.length - 1].slice(8)}/${dates[dates.length - 1].slice(5, 7)}` : "certaines valeurs seulement";
    items.push(h("li", { text: `${modelLabel(mod)} : ${range}.` }));
  }
  const gaps = [["probabilité de pluie", "precipProbMax"], ["rafales max", "gustMax"], ["vent max", "windMax"], ["pluie (mm)", "precipSum"]]
    .map(([l, k]) => [l, week.filter((d) => d[k].value === null).length]).filter(([, n]) => n > 0);
  items.push(h("li", { text: gaps.length ? `Données manquantes sur les 7 jours : ${gaps.map(([l, n]) => `${l} (${n} j)`).join(", ")}.` : "Aucune donnée manquante sur les 7 jours." }));
  items.push(h("li", { text: `Dès J+${COMPACT_BLOCKS[1][0]} (trait épais des 7 jours) : fiabilité en baisse ; un modèle plus grossier prend le relais et les mm sont peu fiables.` }));
  items.push(h("li", { text: "Le modèle est choisi pour chaque valeur : le premier de la liste de priorité qui fournit une donnée, sans moyenne de modèles." }));
  items.push(h("li", { text: "La résolution du modèle (1,5 à 25 km selon les cas) ne rend pas compte des microclimats locaux, notamment sur le littoral." }));

  return h("div", { class: "sources" }, h("ul", {}, items));
}

// Attributions obligatoires : toujours visibles, même quand « Sources et limites » est replié.
// Depuis le 09/12/2026 (audit) : sans le lien « Weather data by Open-Meteo.com », déjà dans le pied fixe de l'écran (il était écrit deux fois de suite).
export function buildAttribution(data, warnings = null) {
  const models = displayedModels(data);
  const attribution = h("p", { class: "attrib muted small" }, h("a", { href: "https://open-meteo.com/en/terms", rel: "noopener", text: "Conditions d'utilisation d'Open-Meteo" }));
  if (models.includes("meteofrance_seamless")) attribution.append(" · Source\u00a0: Météo\u2011France"); // insécables : « Météo- / France » se coupait
  if (warnings?.status === "confirmed") {
    attribution.append(` · ${ECCC_ATTRIBUTION} `, h("a", { href: ECCC_LICENCE_URL, rel: "noopener", text: "(licence)" }));
  }
  return attribution;
}

// Ligne d'état visible même quand « Vigilances » est replié : une alerte en vigueur ne doit jamais se cacher.
export function warningsStatus(data, warnings) {
  if (!warnings) return { text: "Vérification de la vigilance officielle en cours…", alert: false };
  if (warnings.status !== "confirmed") return { text: "Vigilance officielle : non confirmée", alert: false };
  const n = warnings.alerts.length;
  if (n) return { text: `⚠ ${n} alerte${n > 1 ? "s" : ""} en vigueur publiée${n > 1 ? "s" : ""} par ECCC : déplier pour le détail`, alert: true };
  const when = formatLocal(new Date(warnings.checkedAt), data.location.timezone, { hour: "2-digit", minute: "2-digit" });
  return { text: `Aucune alerte publiée par ECCC à ${when} (heure locale)`, alert: false };
}

// G. Vigilances : officielle seulement si vérifiée ; sinon « non confirmée » + lien. `warnings` null = vérification en cours.
export function buildWarnings(data, warnings) {
  const tz = data.location.timezone;
  const card = h("div", { class: "warnings" });
  if (!warnings) {
    card.append(h("p", { class: "muted", text: "Vérification de la vigilance officielle en cours…" }));
    return card;
  }
  const link = (href, text) => h("a", { href, rel: "noopener", text, class: "official" });

  if (warnings.status !== "confirmed") {
    card.append(h("p", { class: "w-status", text: "Vigilance officielle : non confirmée" }),
      h("p", { class: "muted small", text: warnings.reason }),
      h("p", { class: "w-links" }, link(warnings.link, `${warnings.linkName} ↗`), warnings.extra ? link(warnings.extra.url, `${warnings.extra.name} ↗`) : null), // côte à côte s'ils tiennent, sinon l'un sous l'autre (plus de « · » orphelin en bout de ligne, 07/12/2026)
      h("p", { class: "muted small", text: "Le beau temps prévu ne permet pas de conclure à l'absence de vigilance." }));
    return card;
  }
  const when = formatLocal(new Date(warnings.checkedAt), tz, { hour: "2-digit", minute: "2-digit" });
  if (!warnings.alerts.length) {
    card.append(h("p", { class: "w-status", text: `Aucune alerte publiée par ECCC pour ce lieu à ${when} (heure locale).` }),
      h("p", { class: "muted small", text: "Ceci ne remplace pas la consultation du site officiel." }));
  } else {
    card.append(h("p", { class: "w-status", text: `${warnings.alerts.length} alerte(s) en vigueur publiée(s) par ECCC (vérifié à ${when}, heure locale)` }));
    const list = h("ul", { class: "alerts" });
    for (const a of warnings.alerts) {
      const until = a.expiresAt ? formatLocal(new Date(a.expiresAt), tz, { dateStyle: "short", timeStyle: "short" }) : null;
      list.append(h("li", { class: `alert alert-${(a.colour ?? "").toLowerCase()}` },
        h("div", { class: "alert-head" }, h("strong", { text: a.name ?? "alerte" }), h("span", { class: "alert-colour", text: a.colour ? `niveau ${a.colour}` : "niveau non précisé" }),
          a.status ? h("span", { class: "tag", text: a.status }) : null),
        a.area ? h("div", { class: "muted small", text: a.area }) : null,
        until ? h("div", { class: "muted small", text: `Valable jusqu'au ${until} (heure locale)` }) : null,
        a.text ? foldTip(h("details", {}, h("summary", { text: "Texte officiel" }), h("p", { class: "alert-text", text: a.text })), "le texte officiel de l'alerte") : null));
    }
    card.append(list, h("p", { class: "muted small", text: "Alertes reproduites sans modification, telles que publiées par Environnement et Changement climatique Canada." }));
  }
  card.append(h("p", {}, link(warnings.link, `${warnings.linkName} ↗`)));
  return card;
}

// Bulle flottante au-dessus d'une réglette pendant le glissé (12/12/2026, demandé : « voir l'heure sélectionnée quand je glisse ») :
// box = l'élément au-dessus duquel elle flotte (positionné) ; show(principal, dessous, x de 0 à 1 = centre visé dans box), hide().
// Elle reste dans la largeur de box ; la petite pointe vise la place choisie. Cachée au lecteur d'écran (la réglette dit sa valeur).
// Toutes les réglettes : 24 heures (Ici / Ailleurs, Balade), carte (prévision, radar), 7 jours du détail d'un jour.
export function rulerBubble(box) {
  let b = box.querySelector(":scope > .home-rbubble");
  if (!b) { b = document.createElement("div"); b.className = "home-rbubble"; b.setAttribute("aria-hidden", "true"); box.append(b); }
  return {
    show(main, sub, x) {
      const m = document.createElement("b"); m.textContent = main;
      const s = document.createElement("small"); s.textContent = sub ?? "";
      b.replaceChildren(m, ...(sub ? [s] : []));
      b.classList.add("is-on");
      const W = box.clientWidth, w = b.offsetWidth, cx = x * W, left = Math.max(6, Math.min(W - w - 6, cx - w / 2)); // 6 px des bords
      b.style.left = `${left}px`; b.style.setProperty("--tip", `${Math.max(12, Math.min(w - 12, cx - left))}px`);
    },
    hide() { b.classList.remove("is-on"); },
  };
}
// Centre d'un élément (case de réglette), en fraction de la largeur de box.
export const centerIn = (box, node) => { const r = box.getBoundingClientRect(), c = node.getBoundingClientRect(); return (c.left + c.width / 2 - r.left) / Math.max(1, r.width); };
