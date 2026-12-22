// Détail d'un jour (28/11/2026, maquette maquettes/detail-jour.html validée) : écran plein écran, dans le style de l'écran
// d'accueil, ouvert en touchant le nom d'un jour de la page. Calculs purs (testés sous Node), puis construction du DOM.
// La journée est résumée en 4 moments : au-delà de J+1, ECMWF donne la pluie par blocs de 3 à 6 h (vérifié le 28/11/2026 :
// six heures de suite à 1,0 mm). Les bâtons heure par heure (maquette maquettes/detail-jour-v2.html, tuile à part, choisie le
// 28/11/2026) montrent ces blocs tels quels : bâtons égaux qui se suivent.
import { modelShort } from "./weather-provider.js?v=34bc15bf";
import { isNum, num0, num1, deg, MINI_MM_FULL, weatherInfo, isNight, sunTimes, vane, windFrom, minVisible, RISK_PCT, probWord, dayLabel, extremeDay, COMPACT_BLOCKS, COMPACT_SEP_TEXT } from "./weather-render.js?v=2506e362";
import { isSnowCm, precipKind, DROPS_WORDS, probOdd } from "./walk.js?v=2dee29df";
import { isExtremeTemp, isExtremeGust, gaugeOf, mmGauge, WEEK_MM_FULL, oddMark } from "./home.js?v=05fbaf7d";

export const MOMENTS = [
  { name: "Nuit", from: 0, to: 6 }, { name: "Matin", from: 6, to: 12 },
  { name: "Après-midi", from: 12, to: 18 }, { name: "Soir", from: 18, to: 24 },
];
const nextDate = (iso) => new Date(Date.parse(`${iso}T12:00:00Z`) + 864e5).toISOString().slice(0, 10);
const stamp = (date, h) => (h === 24 ? `${nextDate(date)}T00:00` : `${date}T${String(h).padStart(2, "0")}:00`);

// Chaque champ horaire reprend le modèle de la valeur du jour qu'il détaille : le bandeau (min / max, mm, rafales) et les moments
// viennent du même modèle et ne se contredisent pas. Un jour de relais (Météo-France s'arrête à 13 h à J+4), tout vient donc d'ECMWF.
const SOURCE = { precip: "precipSum", temp: "tempMax", weatherCode: "weatherCode", gust: "gustMax", windDir: "gustMax", precipProb: "precipProbMax", snow: "precipSum" };
export function daySeries(data, d, field) {
  const m = d[SOURCE[field]]?.model, col = m ? data.hourlyByModel?.[m]?.[field] : null;
  return col ?? data.hourly.map((r) => r[field]?.value ?? null); // valeur du jour absente : valeurs horaires habituelles
}

// Les 4 moments d'un jour. Même convention que partout : pluie, probabilité et rafales de la ligne « 6 h » portent sur 5 h → 6 h
// (lignes dont l'heure de FIN est dans le moment) ; température et ciel sont des instants (lignes du moment).
// Pluie : somme des 6 heures, « — » s'il en manque une (le soir du dernier jour : minuit n'est pas fourni). `now` : heure locale du
// lieu (« 2026-11-28T16:15 ») ; moments finis = past, moment en cours = current.
export function dayMoments(data, i, now = null) {
  const d = data.daily[i], times = data.hourly.map((r) => r.time);
  const s = Object.fromEntries(Object.keys(SOURCE).map((f) => [f, daySeries(data, d, f)]));
  const rainModel = d[SOURCE.precip]?.model ?? null, probModel = d[SOURCE.precipProb]?.model ?? null;
  return MOMENTS.map(({ name, from, to }) => {
    const a = stamp(d.date, from), b = stamp(d.date, to), ends = [], inst = [];
    times.forEach((t, k) => { if (t > a && t <= b) ends.push(k); if (t >= a && t < b) inst.push(k); });
    const rain = ends.map((k) => s.precip[k]), snows = ends.map((k) => s.snow[k]).filter(isNum);
    const sum = ends.length === to - from && rain.every(isNum) ? Math.round(rain.reduce((x, y) => x + y, 0) * 10) / 10 : null;
    const nums = (f, ks) => ks.map((k) => s[f][k]).filter(isNum);
    const probs = nums("precipProb", ends), temps = nums("temp", inst), codes = nums("weatherCode", inst);
    let gust = null, dir = null;
    for (const k of ends) if (isNum(s.gust[k]) && (gust === null || s.gust[k] > gust)) { gust = s.gust[k]; dir = s.windDir[k]; }
    return {
      name, from, to, sum, snow: snows.length ? Math.round(snows.reduce((x, y) => x + y, 0) * 10) / 10 : null,
      prob: probs.length ? Math.max(...probs) : null,
      // désaccord (17/12/2026, même règle qu'Ici et Balade) : mm d'un modèle, probabilité max < 30 % d'un autre
      odd: probOdd(sum, rainModel, probs.length ? Math.max(...probs) : null, probModel) ? { prob: modelShort(probModel), rain: modelShort(rainModel) } : null,
      tmin: temps.length ? Math.min(...temps) : null, tmax: temps.length ? Math.max(...temps) : null,
      code: codes.length ? Math.max(...codes) : null, // le plus marqué du moment (comme le ciel du jour d'Open-Meteo)
      night: isNight(stamp(d.date, Math.floor((from + to) / 2)), data.daily),
      gust, dir: isNum(dir) ? dir : null,
      past: Boolean(now) && b <= now, current: Boolean(now) && a <= now && now < b,
    };
  });
}

// Pluie (mm) et probabilité heure par heure du jour : 24 lignes, de « 1 h » (0 h → 1 h) à « 24 h » (23 h → minuit, ligne 00:00 du lendemain), du
// modèle de la pluie du jour (comme les moments). `past` : heure finie (`now`, heure locale du lieu). Absente = null, jamais 0.
export function dayHours(data, i, now = null) {
  const d = data.daily[i], col = daySeries(data, d, "precip"), byEnd = new Map(data.hourly.map((r, k) => [r.time, col[k]]));
  const pcol = daySeries(data, d, "precipProb"), byEndProb = new Map(data.hourly.map((r, k) => [r.time, pcol[k]]));
  const scol = daySeries(data, d, "snow"), byEndSnow = new Map(data.hourly.map((r, k) => [r.time, scol[k]])); // neige du modèle de la pluie
  return Array.from({ length: 24 }, (_, h) => {
    const end = stamp(d.date, h + 1), v = byEnd.get(end);
    const p = byEndProb.get(end);
    const sn = byEndSnow.get(end);
    return { from: h, to: h + 1, mm: isNum(v) ? v : null, snow: isNum(sn) ? sn : null, prob: isNum(p) ? p : null, past: Boolean(now) && end <= now };
  });
}

// Note sous les bâtons quand la pluie du jour vient d'ECMWF à partir de J+2 : ses bâtons égaux qui se suivent sont un bloc de
// plusieurs heures réparti également, pas une pluie régulière (vérifié le 28/11/2026). Remise à la demande de l'utilisateur.
export const BLOCK_NOTE = "ECMWF : pluie connue par blocs de plusieurs heures.";
export const blockNote = (d) => (d.precipSum?.model === "ecmwf_ifs" && d.dayIndex >= 2 ? BLOCK_NOTE : null);

// Phrase de pluie du jour, lexique commun (28/11/2026) : « Sec » = 0 mm et pas de bruine annoncée ; dès 0,1 mm, au moins
// « quelques gouttes » ; probabilité : « possible » dès 30 %, « probable » dès 70 %, toujours avec son chiffre.
const PART = ["la nuit", "le matin", "l'après-midi", "le soir"];
// Quand la probabilité est la plus forte (mots de l'écran d'accueil) : première suite d'heures qui l'atteignent, « 69 % de 20 h
// à 21 h », « de 23 h à minuit ». `hours` : dayHours. Sans heures ou à 0 % : pas d'heure (elle ne dirait rien).
// « Max : 90 % de 21 h à 22 h (ECMWF). » (17/12/2026, demandé : « Probabilité la plus forte » puis « Probabilité max »
// avec « (ECMWF) » passaient sur deux lignes à 402 px ; le symbole % en tête de ligne dit déjà « probabilité »).
// `model` (17/12/2026, demandé) : modèle de la probabilité, « (ECMWF) » en fin de ligne ; la pluie, juste dessous, peut venir d'un autre.
export function peakText(pct, hours = [], model = null) {
  if (!isNum(pct)) return "Probabilité : —.";
  const src = model ? ` (${modelShort(model)})` : "";
  const k = hours.findIndex((x) => x.prob === pct);
  if (pct === 0 || k < 0) return `Max : ${num0(pct)} %${src}.`;
  let e = k; while (e + 1 < hours.length && hours[e + 1].prob === pct) e++;
  const to = hours[e].to === 24 ? "minuit" : `${hours[e].to} h`;
  return `Max\u00a0: ${num0(pct)}\u00a0% de ${hours[k].from} h à ${to}${src}.`; // chiffre d'abord (audit du 09/12/2026 : « entre 15 h et 22 h (100 %) » se lisait mal)
}
// Neige (28/11/2026, maquette maquettes/detail-jour-soleil.html, variante N1) : une ligne de plus, les jours où il en tombe.
// « surtout … » seulement si ce n'est pas déjà dit pour la pluie (même moment).
export function snowLine(d, moments, rainWhen = null) {
  const cm = d.snowSum?.value;
  if (!isNum(cm) || cm < 0.1) return null;
  const top = moments.reduce((best, m) => (m.snow > 0 && (!best || m.snow > best.snow) ? m : best), null);
  const when = top ? PART[moments.indexOf(top)] : null;
  return `Dont ${num1(cm)} cm de neige fraîche${when && when !== rainWhen ? `, surtout ${when}` : ""}.`;
}
// Ensoleillement (choix 1 de l'utilisateur, 28/11/2026) : aujourd'hui et demain seulement (au-delà, Météo-France et ECMWF se
// contredisent du tout au tout : Paris, lundi 30/11, 35 min contre 4 h 29 ; fiabilité non mesurée), arrondi au quart d'heure,
// écrit court pour tenir sur la ligne de la durée du jour : « soleil 30 min / 8 h 36 ».
export const SUN_UNTIL = 1;
const hm = (min) => { const m = Math.round(min); return `${Math.floor(m / 60)} h${m % 60 ? ` ${String(m % 60).padStart(2, "0")}` : ""}`; };
export function sunshineText(seconds, dayMinutes) {
  if (!isNum(seconds) || !isNum(dayMinutes)) return null;
  const len = hm(dayMinutes);
  if (seconds === 0) return `pas de soleil / ${len}`;
  const q = Math.min(Math.round(seconds / 900) * 15, Math.round(dayMinutes));
  return q === 0 ? `soleil < 15 min / ${len}` : `soleil ${q < 60 ? `${q} min` : hm(q)} / ${len}`;
}
// Phrase de pluie : titre, puis deux lignes (29/11/2026, demandé « pour plus de clarté », chacune précédée d'une icône) :
// `prob` (probabilité, toujours) et `amount` (mm : quand il tombe le plus, ou « 0 mm » ; null si rien à dire),
// plus la ligne de neige (`snow`, null s'il n'en tombe pas).
export function dayRain(d, moments, hours = []) {
  const known = moments.filter((m) => isNum(m.sum)), top = known.reduce((best, m) => (m.sum > 0 && (!best || m.sum > best.sum) ? m : best), null);
  return { ...rainCore(d, moments, hours), snow: snowLine(d, moments, top && known.length > 1 ? PART[moments.indexOf(top)] : null) };
}
function rainCore(d, moments, hours) {
  const total = d.precipSum.value, pct = d.precipProbMax.value, drizzle = d.weatherCode.value >= 51;
  const pctTxt = peakText(pct, hours, d.precipProbMax.model);
  const known = moments.filter((m) => isNum(m.sum));
  const top = known.reduce((best, m) => (m.sum > 0 && (!best || m.sum > best.sum) ? m : best), null);
  const rainWhen = top && known.length > 1 ? PART[moments.indexOf(top)] : null;
  const when = rainWhen ? `Surtout ${rainWhen} (${num1(top.sum)} mm).` : null;
  const risky = isNum(pct) && pct >= RISK_PCT;
  if (!isNum(total)) return { title: "Pluie inconnue ce jour-là", prob: pctTxt, amount: null, unknown: true };
  // Neige, pluie ou les deux (14/12/2026) : mêmes règles que les écrans (precipKind) ; avec de la neige, « mm d'eau » (la neige comptée
  // fondue : 5,1 mm d'eau ≈ 3,6 cm, dit par la ligne au flocon juste dessous).
  const kind = precipKind(total, d.snowSum?.value, [d.weatherCode.value]);
  const NOUN = { rain: "Pluie", snow: "Neige", mixed: "Pluie et neige" }[kind], pl = kind === "mixed" ? "s" : "";
  const water = kind === "rain" ? "" : " d'eau";
  if (total === 0 && !drizzle) {
    return risky ? { title: `Sec, mais pluie ${probWord(pct)} (${num0(pct)} %)`, prob: pctTxt, amount: "0 mm prévu sur la journée." }
      : { title: "Sec toute la journée", prob: pctTxt, amount: "0 mm." };
  }
  const mm = `${num1(total)} mm${water}`;
  if (total < 1) {
    if (risky) return { title: total > 0 ? `${NOUN} ${probWord(pct)}${pl} : ${mm} sur la journée` : `${DROPS_WORDS[kind]}, ${NOUN.toLowerCase()} ${probWord(pct)}${pl}`, prob: pctTxt, amount: when };
    return { title: total > 0 ? `${DROPS_WORDS[kind]} (${mm})` : DROPS_WORDS[kind], prob: pctTxt, amount: when };
  }
  const word = !isNum(pct) ? NOUN : risky ? `${NOUN} ${probWord(pct)}${pl}` : `${NOUN} peu probable${pl}`;
  return { title: `${word} : ${mm} sur la journée`, prob: pctTxt, amount: when };
}

// Ligne « Modèles » : les valeurs regroupées par modèle (les moments viennent des mêmes, voir SOURCE).
export function dayModels(d) {
  const groups = new Map();
  const keys = [["températures", "tempMax"], ["mm", "precipSum"], ["%", "precipProbMax"], ["vent", "gustMax"]];
  if (d.dayIndex <= SUN_UNTIL && isNum(d.sunshine?.value)) keys.push(["soleil", "sunshine"]);
  for (const [label, key] of keys) {
    const name = modelShort(d[key].model) ?? "—";
    groups.set(name, [...(groups.get(name) ?? []), label]);
  }
  if (groups.size === 1) return `Modèle : ${[...groups.keys()][0]}`;
  return `Modèles : ${[...groups].map(([name, labels]) => `${labels.join(", ")} ${name}`).join(" · ")}`;
}
export const dayRelative = (i) => ["aujourd'hui", "demain"][i] ?? `dans ${i} jours`;
export const tempRange = (m) => (!isNum(m.tmin) ? "—" : num0(m.tmin) === num0(m.tmax) ? deg(m.tmin) : `${deg(m.tmin)} à ${deg(m.tmax)}`);
// Réglette des jours (07/12/2026) : « Auj. », puis le jour de la semaine en 3 lettres (« Mar »).
export const dayShort = (iso, i) => (i === 0 ? "Auj." : new Intl.DateTimeFormat("fr-FR", { weekday: "short", timeZone: "UTC" }).format(new Date(`${iso}T12:00:00Z`)).replace(/\.$/, "").replace(/^./, (c) => c.toUpperCase()));
// Ligne repliée du détail d'un jour (07/12/2026) : « Ven. 11 déc. », ciel et minimale / maximale.
export function dayMiniText(data, i) {
  const d = data.daily[i], info = weatherInfo(d.weatherCode.value, false);
  const date = new Intl.DateTimeFormat("fr-FR", { weekday: "short", day: "numeric", month: "short", timeZone: "UTC" }).format(new Date(`${d.date}T12:00:00Z`)).replace(/^./, (c) => c.toUpperCase());
  return { date, icon: info.icon, label: info.label, temps: `${deg(d.tempMin.value)} / ${deg(d.tempMax.value)}` };
}
export const longDay = (iso) => new Intl.DateTimeFormat("fr-FR", { weekday: "long", day: "numeric", month: "long", timeZone: "UTC" }).format(new Date(`${iso}T12:00:00Z`));
const cap = (s) => s.charAt(0).toUpperCase() + s.slice(1);
export const dayButton = (data, i) => (i === 0 ? "Auj." : cap(dayLabel(data.daily[i].date)));

// ── Construction ─────────────────────────────────────────────────────────────────────────────────────────────────────────────
const el = (tag, cls, ...children) => {
  const e = document.createElement(tag);
  if (cls) e.className = cls;
  for (const c of children) if (c !== null && c !== undefined) e.append(c);
  return e;
};
const hidden = (e) => { e.setAttribute("aria-hidden", "true"); return e; };
const said = (text) => el("span", "sr-only", text);
const RED = () => said("Hors du commun : ");

// Durée du jour, et l'ensoleillement aujourd'hui et demain (SUN_UNTIL) : « soleil 30 min / 8 h 36 ».
function sunSmall(d, len) {
  const txt = d.dayIndex <= SUN_UNTIL ? sunshineText(d.sunshine?.value, len) : null;
  if (!txt) return el("small", "", `${Math.floor(len / 60)} h ${String(Math.round(len % 60)).padStart(2, "0")} de jour`);
  const s = el("small", "day-sunshine", txt);
  s.title = `Durée prévue d'ensoleillement (${modelShort(d.sunshine.model)}), arrondie au quart d'heure, sur la durée du jour. Valeur peu sûre : les modèles se contredisent souvent.`;
  return s;
}

// Bandeau du haut : ciel, min / max, ressenti ; pastilles soleil et vent (maxima du jour, jamais des moyennes).
export function buildDayTop(data, i) {
  const d = data.daily[i], info = weatherInfo(d.weatherCode.value, false), s = sunTimes(d.date, data.daily), dir = d.windDirDominant.value;
  const t = (v) => el("span", isExtremeTemp(v) ? "is-extreme" : "", isExtremeTemp(v) ? RED() : null, deg(v));
  const out = document.createDocumentFragment();
  out.append(el("div", "home-now",
    hidden(el("span", "home-icon", info.icon)),
    el("span", "home-temp day-temp", said("Minimale "), t(d.tempMin.value), hidden(el("span", "day-slash", "/")), said(", maximale "), t(d.tempMax.value)),
    el("div", "home-desc", el("strong", "", info.label), el("span", "", `Ressenti ${deg(d.apparentMin.value)} / ${deg(d.apparentMax.value)}`))));
  let sun;
  if (s.polar) sun = el("div", "home-wind day-sun", el("span", "", s.polar));
  else {
    const len = d.sunrise.value && d.sunset.value ? (Date.parse(`${d.sunset.value}Z`) - Date.parse(`${d.sunrise.value}Z`)) / 6e4 : null;
    sun = el("div", "home-wind day-sun", el("span", "",
      el("span", "sun sun-rise", said("Lever du soleil : "), s.rise), " ", el("span", "sun sun-set", said("Coucher du soleil : "), s.set),
      len === null ? null : el("br"), len === null ? null : sunSmall(d, len)));
  }
  const gustRed = isExtremeGust(d.gustMax.value);
  const wind = el("div", "home-wind", vane(dir),
    el("span", "", said("Vent max : "), el("b", "", `${isNum(d.windMax.value) ? num0(d.windMax.value) : "—"} km/h`), " ",
      el("small", gustRed ? "is-extreme" : "", gustRed ? RED() : null, "raf. ", isNum(d.gustMax.value) ? num0(d.gustMax.value) : "—"),
      el("br"), el("small", "", windFrom(dir) ? `vent ${windFrom(dir)}` : "direction —")));
  wind.title = "Vent max et rafales max de la journée ; flèche : direction dominante (elle pointe vers où va le vent)";
  out.append(el("div", "home-chips day-chips", sun, wind));
  return out;
}

function probBar(pct) {
  const fill = el("div", "hbar");
  fill.style.width = `${minVisible(isNum(pct) ? Math.max(0, Math.min(100, pct)) : 0)}%`;
  return hidden(el("div", "hbar-box home-h-bar", fill));
}
function momentCol(m) {
  const w = weatherInfo(m.code, m.night), tRed = isExtremeTemp(m.tmin) || isExtremeTemp(m.tmax), gRed = isExtremeGust(m.gust);
  const col = el("div", `home-hour day-mom${m.past ? " is-past" : ""}`,
    el("span", "day-mom-name", m.past ? said("Passé : ") : null, m.name),
    el("span", "home-h-hour day-mom-h", m.current ? "en cours" : `${m.from}-${m.to} h`),
    hidden(el("span", "home-h-icon", w.icon)), said(w.label),
    el("span", `home-h-temp${tRed ? " is-extreme" : ""}`, tRed ? RED() : null, tempRange(m)),
    // Jauge des mm du moment (10/12/2026, demandé) : même échelle que le jour dans les 7 jours, pleine à 10 mm, rouge au-delà.
    el("span", "home-h-rain", mmGauge({ ...gaugeOf(m.sum, WEEK_MM_FULL), snowy: isSnowCm(m.snow) }), el("span", `home-h-mm${m.sum > 0 ? " is-wet" : ""}`, isNum(m.sum) ? `${num1(m.sum)} mm` : "—")),
    el("span", "home-h-prob", said("Probabilité de pluie : "), isNum(m.prob) ? `${num0(m.prob)} %` : "—"), m.odd ? oddMark(m.odd) : probBar(m.prob),
    el("span", `home-h-gust${gRed ? " is-extreme" : ""}`, vane(m.dir, true), m.dir === null ? null : said(`vent ${windFrom(m.dir)}, `), gRed ? RED() : null,
      "raf. ", isNum(m.gust) ? num0(m.gust) : "—"));
  return col;
}

// Tuile des bâtons : même dessin que l'écran d'accueil, une heure par bâton, plein à 3 mm (MINI_MM_FULL, échelle de la vue 12 h),
// rouge au-delà ; petit écart entre les moments ; heures passées pâlies. Lecteur d'écran : les heures de pluie seulement.
function rainHours(hours, note) {
  const over = hours.some((x) => x.mm > MINI_MM_FULL);
  const cap = el("div", "home-cap", el("span", "", "Pluie en mm par heure"),
    el("span", "", hidden(el("i", over ? "is-over" : "")), over ? `plus de ${MINI_MM_FULL}\u00a0mm` : `plein\u00a0: ${MINI_MM_FULL}\u00a0mm`));
  const wrap = el("div", "home-bars day-bars"), cols = el("div", "home-cols day-cols");
  const span = (x) => `de ${x.from} h à ${x.to} h`;
  const wet = hours.filter((x) => x.mm === null || x.mm > 0).map((x) => `${span(x)}, ${x.mm === null ? "inconnu" : `${num1(x.mm)} mm`}`);
  wrap.setAttribute("role", "img");
  wrap.setAttribute("aria-label", `Pluie heure par heure : ${wet.length ? wet.join(" ; ") : "aucune heure de pluie"}`);
  for (const x of hours) {
    const b = el("div", `home-track${x.mm === null ? " is-missing" : ""}${x.past ? " is-past" : ""}`, x.mm === null ? "—" : null);
    if (x.mm > 0) {
      const fill = el("div", `home-bar${x.mm > MINI_MM_FULL ? " is-over" : isSnowCm(x.snow) ? " is-snow" : ""}`); // violet = neige (14/12/2026)
      fill.style.height = `${Math.max(8, Math.min(100, (x.mm / MINI_MM_FULL) * 100))}%`;
      b.append(fill);
    }
    b.title = `De ${x.from} h à ${x.to} h : ${x.mm === null ? "inconnu" : `${num1(x.mm)} mm`}`;
    cols.append(b);
  }
  const axis = hidden(el("div", "home-axis", ...[0, 6, 12, 18, 24].map((h) => el("span", "", `${h} h`))));
  wrap.append(cols, axis);
  return el("section", "home-zone day-rain-h", cap, wrap, note ? el("p", "day-block-note", note) : null);
}

// Lignes sous le titre de la pluie (29/11/2026) : petite icône en tête (%, goutte, flocon), décorative (le texte dit tout).
const LINE_ICONS = {
  pct: '<circle cx="7.5" cy="7.5" r="2.6"/><circle cx="16.5" cy="16.5" r="2.6"/><path d="M18 5.5L6 18.5"/>',
  drop: '<path d="M12 3.5C8.6 8 6.5 11 6.5 14.2a5.5 5.5 0 0 0 11 0C17.5 11 15.4 8 12 3.5z"/>',
  snow: '<path d="M12 3v18M4.2 7.5l15.6 9M4.2 16.5l15.6-9M9.5 4.5L12 7l2.5-2.5M9.5 19.5L12 17l2.5 2.5"/>',
};
function rainLine(kind, text, cls = "") {
  const ns = "http://www.w3.org/2000/svg", svg = document.createElementNS(ns, "svg");
  svg.setAttribute("viewBox", "0 0 24 24"); svg.setAttribute("aria-hidden", "true"); svg.setAttribute("focusable", "false");
  svg.setAttribute("class", `day-line-ico is-${kind}`);
  svg.innerHTML = LINE_ICONS[kind]; // texte fixe du code, jamais une donnée
  // Ligne %, « Max : 90 % … » à l'écran : « Probabilité » lu par VoiceOver seulement (17/12/2026, demandé ; l'icône est cachée).
  const lead = kind === "pct" && /^Max/.test(text) ? said("Probabilité ") : null;
  return el("p", `day-line ${cls}`.trim(), svg, el("span", "", lead, text));
}

// Corps : encadré « hors du commun » s'il y a lieu, pluie (phrase, puis bâtons heure par heure), 4 moments, fiabilité (dès J+4), modèles. `official` : lien officiel du pays.
export function buildDayBody(data, i, { now = null, official = [] } = {}) {
  const d = data.daily[i], moments = dayMoments(data, i, now), hours = dayHours(data, i, now), rain = dayRain(d, moments, hours), x = extremeDay(d);
  const out = document.createDocumentFragment();
  if (x) {
    const links = official.map((s) => { const a = el("a", "", s.name); a.href = s.url; a.rel = "noopener"; return a; });
    out.append(el("section", "home-zone home-alerts day-alerts", el("p", "", el("strong", "", x.title)),
      ...x.lines.map((l) => el("p", "", el("strong", "", l.value), ` ${l.rule}`)), el("p", "", x.note), links.length ? el("p", "day-links", ...links) : null));
  }
  out.append(el("section", "home-zone home-rain", el("h2", rain.unknown ? "is-unknown" : "", rain.title),
    rainLine("pct", rain.prob), rain.amount ? rainLine("drop", rain.amount) : null, rain.snow ? rainLine("snow", rain.snow, "day-snow") : null));
  out.append(rainHours(hours, blockNote(d)));
  out.append(el("section", "home-zone home-hours", el("div", "home-hgrid", ...moments.map(momentCol))));
  if (d.dayIndex >= COMPACT_BLOCKS[1][0]) out.append(el("p", "compact-sep day-sep", `${COMPACT_SEP_TEXT} Les mm sont peu fiables.`));
  out.append(el("p", "muted small models-line day-models", dayModels(d)));
  return out;
}
