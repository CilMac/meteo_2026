// Écran d'accueil (25/11/2026) : l'essentiel des 4 heures à venir à la position de l'appareil. Calculs (testés) puis construction de l'écran.
// Tout le texte est écrit par textContent ; une donnée absente est « — », jamais 0.
import { STEP_MS, stepKind, mmPerHour, GUST_WARN, LEVEL_WORD, localToMs, isSnowCm, isSnowStep, stepsKind, DROPS_WORDS, dropsIn, modelHour, splitHours, probOdd, nowWetWord, dropsRisk } from "./walk.js?v=956ec484";
import { trendSign } from "./barometer.js?v=f58dbfb8";
import { next24h, modelShort, firstWeek } from "./weather-provider.js?v=34bc15bf";
import { rulerBubble, EXTREME, MINI_MM_FULL, RISK_PCT, LIKELY_PCT, probWord, vane, windFrom, minVisible, outlookSpan, isNum, num0, num1, deg, weatherInfo, isNight, sunTimes, hourLabel, extremeOf, modelsOf, dayLabel, extremeDay, modelRun, gustBelowWind, COMPACT_BLOCKS, COMPACT_SEP_TEXT } from "./weather-render.js?v=2506e362";

export const HOME_HOURS = 4;
export const HOME_STEPS = HOME_HOURS * 4; // pas de 15 minutes
// 24 heures (6 × 4). Depuis le 07/12/2026 (maquette maquettes/defilement-continu.html), la pluie et les heures défilent ensemble
// en continu, toujours 4 heures entières affichées plus le début de la suivante (PEEK), calées sur l'heure entière au lâcher.
export const HOME_PAGES = 6;
export const PEEK = 0.25; // part de la 5e heure visible à droite : elle montre qu'il y a une suite

// Bâtons calés sur les colonnes d'heure (07/12/2026) : la 1re colonne couvre l'heure en cours entière, la pluie commence au quart
// d'heure en cours. lead = quarts d'heure déjà passés dans cette heure (0 à 3), dessinés grisés devant les bâtons.
export function stepLead(steps, fmtTime) {
  const m = steps?.length ? Number(fmtTime(steps[0].t - STEP_MS).slice(-2)) : 0;
  return Number.isFinite(m) ? Math.max(0, Math.min(3, Math.floor(m / 15))) : 0;
}
// Quarts d'heure des 4 heures commençant au décalage off : maintenant → fin de la 4e colonne ; plus tard, 4 heures pile.
export const windowSteps = (steps, off, lead) => (off === 0 ? steps.slice(0, HOME_STEPS - lead) : steps.slice(off * 4 - lead, off * 4 - lead + HOME_STEPS));

// Colonnes d'heure de la pluie (15/12/2026, maquette maquettes/heure-en-bloc.html, choix A) : les quarts d'heure ne sont dessinés que
// s'ils sont réels (step.split) ou si l'un d'eux manque (« — ») ; sinon l'heure entière est un seul bloc, avec ses mm.
// { steps, lead (quarts déjà passés, 1re heure seulement), block, mm, snow (cm) } ; mm et snow : l'heure entière, seulement pour un bloc.
export function hourGroups(steps, lead) {
  const out = [];
  for (let i = 0; i < steps.length;) {
    const past = out.length ? 0 : lead, g = steps.slice(i, i + 4 - past);
    i += g.length;
    const block = g.every((s) => isNum(s.mm) && !s.split);
    // Heure entamée : ses quarts sont égaux, l'heure vaut quatre fois leur moyenne.
    const hour = (k) => (g.every((s) => isNum(s[k])) ? (g.reduce((a, s) => a + s[k], 0) * 4) / g.length : null);
    out.push({ steps: g, lead: past, block, mm: block ? hour("mm") : null, snow: block ? hour("snow") : null });
  }
  return out;
}
// Ce que montrent les bâtons des heures affichées. « ou par heure » seulement si un bloc pluvieux côtoie de vrais quarts d'heure.
export function barsTitle(groups) {
  const firstSplit = groups.findIndex((g) => !g.block), wet = groups.map((g, i) => (g.block && g.mm > 0 ? i : -1)).filter((i) => i >= 0);
  if (firstSplit < 0) return "Pluie par heure";
  if (!wet.length) return "Pluie par quart d'heure";
  return wet[0] > firstSplit ? "Pluie par quart d'heure, puis par heure" : "Pluie par quart d'heure ou par heure";
}

// Ligne de repère au-dessus du titre de la pluie : où sont les 4 heures affichées par rapport à maintenant (07/12/2026, demandé :
// « il faut qu'on sache où on en est par rapport à l'heure actuelle »). hours : homeHours (time = fin du créneau ; la colonne « 14 h » finit à 15:00) ;
// off : décalage en heures. « Maintenant, jusqu'à 15:00 » ; « Dans 3 h : de 14:00 à 18:00 » ; « Dans 15 h : demain de 02:00 à 06:00 » ;
// à cheval sur minuit : « de 22:00 à 02:00 demain » ; une fin à minuit s'écrit « minuit ».
export function windowLabel(hours, off) {
  const end = hours[Math.min(hours.length, off + HOME_HOURS) - 1];
  if (!end) return "";
  const hm = (x) => x.time.slice(11, 16), endMidnight = hm(end) === "00:00";
  const endText = endMidnight ? "minuit" : hm(end);
  if (off === 0) return `Maintenant, jusqu'à ${endText}${end.endNext && !endMidnight ? " demain" : ""}`;
  // « 0 h » (minuit) appartient déjà au lendemain : une fenêtre qui commence à minuit est « demain de 00:00 à 04:00 ».
  const start = hours[off - 1], startTomorrow = start.endNext, endTomorrow = end.endNext && !endMidnight;
  const range = startTomorrow ? `demain de ${hm(start)} à ${endText}` : `de ${hm(start)} à ${endText}${endTomorrow ? " demain" : ""}`;
  return `Dans ${off}\u00a0h\u00a0: ${range}`;
}

export { rulerBubble }; // dessinée par weather-render.js (commune à toutes les réglettes)
// Bulle de la réglette pendant le glissé (12/12/2026, demandé : « voir l'heure sélectionnée quand je glisse ») : { main, sub }.
// Maintenant : « Maintenant » / « jusqu'à 15:00 » ; ensuite « 14:00 → 18:00 » / « dans 3 h » (« demain · dans 15 h » si elle commence demain).
export function windowBubble(hours, off) {
  const end = hours[Math.min(hours.length, off + HOME_HOURS) - 1];
  if (!end) return { main: "", sub: "" };
  const hm = (x) => x.time.slice(11, 16), endMidnight = hm(end) === "00:00", endText = endMidnight ? "minuit" : hm(end);
  if (off === 0) return { main: "Maintenant", sub: `jusqu'à ${endText}${end.endNext && !endMidnight ? " demain" : ""}` };
  const start = hours[off - 1];
  return { main: `${hm(start)} → ${endText}`, sub: `${start.endNext ? "demain · " : ""}dans ${off}\u00a0h` };
}
// Au lancement : « go » (écran, position cherchée aussitôt), « ask » (écran d'invitation : la demande de position ne surgit qu'au toucher
// d'un bouton, pour qui n'a jamais donné sa position), « none » (page habituelle : position refusée ou déclinée sur cet appareil).
// Sur tous les appareils (28/11/2026, avant : téléphone et iOS seulement). flag : « ok » | « no » | null (meteo.home) ; used : la position a déjà servi ici (relevés, « Ma position ») ; forced : adresse « ?accueil ».
export const HOME_KEY = "meteo.home";
export function homeMode({ forced = false, flag = null, used = false } = {}) {
  if (forced) return "go";
  if (flag === "no") return "none";
  return flag === "ok" || used ? "go" : "ask";
}

// Les quarts d'heure à partir de celui en cours (16 par page). Une case manquante reste (mm inconnu) : rien n'est décalé ni deviné.
export function homeSteps(rows, now, count = HOME_STEPS) {
  const first = (Math.floor(now / STEP_MS) + 1) * STEP_MS; // fin du quart d'heure en cours
  const byT = new Map((rows ?? []).map((r) => [r.t, r]));
  const split = splitHours(rows); // jugé sur les 4 quarts de l'heure, passés compris
  return Array.from({ length: count }, (_, i) => {
    const t = first + i * STEP_MS, r = byT.get(t);
    return r ? { ...r, split: split.has(modelHour(t)) } : { t, mm: null };
  });
}

// Épisodes de pluie ou de neige : [début, fin[ en numéros de pas ; un seul quart d'heure sec entre deux n'en fait pas deux épisodes.
export function wetRuns(steps) {
  const runs = [];
  steps.forEach((s, i) => {
    if (stepKind(s).level === 0) return;
    const last = runs[runs.length - 1];
    if (last && i - last[1] < 2) last[1] = i + 1; else runs.push([i, i + 1]);
  });
  return runs;
}

const WET_CODE = 51; // types de temps OMM à partir de 51 : bruine, pluie, neige… (le modèle peut annoncer de la bruine avec 0 mm : ne pas dire « sec »)
const cap = (t) => t[0].toUpperCase() + t.slice(1);
// « pluie faible », « neige modérée à forte », « pluie verglaçante », « pluie et neige ».
function wetWords(steps) {
  const wet = steps.map(stepKind).filter((k) => k.level > 0);
  const kinds = new Set(wet.map((k) => k.kind));
  if (kinds.has("freezing")) return "pluie verglaçante";
  if (kinds.size > 1) return "pluie et neige";
  const levels = wet.map((k) => k.level), lo = Math.min(...levels), hi = Math.max(...levels);
  return `${kinds.has("snow") ? "neige" : "pluie"} ${LEVEL_WORD[lo]}${hi > lo ? ` à ${LEVEL_WORD[hi]}` : ""}`;
}

// La phrase de l'écran : un titre et une précision. Les heures sont celles d'un modèle par quart d'heure, pas d'un radar : « vers ».
// Jamais « avant 15:45 » ni « jusqu'à 15:45 » pour la fin des 4 heures : on lirait que la pluie commence à ce moment-là.
// nowCode : type de temps affiché en haut ; s'il annonce de la bruine, la phrase ne dit pas « sec » juste dessous.
// risk : { pct, text } de homeRisk, ou null ; 0 mm mais une probabilité notable : « Sec, mais pluie possible » (ou « probable » dès LIKELY_PCT).
// later : les 4 heures ne commencent pas maintenant (défilement, 07/12/2026) : « avant » / « jusque-là », jamais « d'ici là ».
export function rainPhrase(steps, fmtTime, nowCode = null, risk = null, later = false) {
  const total = rainTotal(steps);
  if (total === null) return { tone: "unknown", title: "Pluie inconnue sur ces 4 heures", detail: "Données incomplètes." };
  const runs = wetRuns(steps), n = steps.length;
  const at = (i) => fmtTime(steps[i].t - STEP_MS), end4 = fmtTime(steps[n - 1].t), mm = `${num1(total)}\u00a0mm`, s = Math.round(total * 10) / 10 >= 2 ? "s" : ""; // at : début du pas i
  if (!runs.length) {
    return nowCode >= WET_CODE || steps.some((x) => x.mm > 0 || x.code >= WET_CODE)
      ? { tone: "dry", title: risk ? dropsRisk(stepsKind(steps, [nowCode]), risk.pct) : DROPS_WORDS[stepsKind(steps, [nowCode])], detail: `${mm} prévu${s} en 4 heures.${risk ? ` ${risk.text}` : ""}` }
      : risk ? { tone: "dry", title: `Sec, mais pluie ${probWord(risk.pct)}`, detail: `0\u00a0mm prévu de ${at(0)} à ${end4}. ${risk.text}` }
      : { tone: "dry", title: "Sec pendant 4 heures", detail: `Aucune pluie prévue de ${at(0)} à ${end4}.` };
  }
  const what = wetWords(steps), start = runs[0][0], end = runs[runs.length - 1][1], until = end < n ? at(end) : null;
  const sum = `${mm} prévu${s} en 4 heures`;
  // Avant ou après l'épisode : « sec » seulement à 0 mm (15/12/2026), sinon « au plus quelques gouttes ».
  const before = steps.slice(0, start), after = steps.slice(end), nowWet = nowCode >= WET_CODE;
  const dropsBefore = start > 0 && (nowWet || dropsIn(before, steps)) ? DROPS_WORDS[stepsKind(before, [nowCode])] : null;
  const dropsAfter = until && dropsIn(after, steps) ? DROPS_WORDS[stepsKind(after)].toLowerCase() : null;
  if (runs.length > 1) { // fin non vue dans les 4 heures : on ne dit pas quand cela s'arrête
    const when = start && until ? `De ${at(start)} à ${until} environ` : start ? `À partir de ${at(start)} environ` : until ? `Jusque vers ${until}` : null;
    return { tone: "wet", title: `${cap(what)} par moments`, detail: when ? `${when}, ${sum}.` : `${cap(sum)}.` };
  }
  if (!start && !until) return { tone: "wet", title: `${cap(what)} pendant 4 heures`, detail: `${cap(sum)}.` };
  if (!start && dropsAfter) return { tone: "wet", title: `${cap(what)} jusque vers ${until}`, detail: `Puis ${dropsAfter}, ${mm} en tout.` };
  if (!start) return { tone: "wet", title: `Sec vers ${until}`, detail: `${cap(what)} ${later ? "jusque-là" : "d'ici là"} (${mm}), puis sec le reste des 4 heures.` };
  if (!until) return { tone: "wet", title: `${cap(what)} vers ${at(start)}`, detail: `${dropsBefore ?? "Sec"} ${later ? "avant" : "d'ici là"}, ${dropsBefore ? `${mm} en tout` : sum}.` };
  return { tone: "wet", title: `${cap(what)} vers ${at(start)}`, detail: `Jusque vers ${until}, ${sum}.` };
}

// Titre de la tuile de pluie de Balade (16/12/2026, choix C2) : les heures montrées, à partir du départ, en une phrase courte. Mêmes mots et
// mêmes règles que rainPhrase (« sec » = 0 mm et aucune goutte annoncée ; probabilité dès RISK_PCT). pct : la plus forte de ces heures.
// nowCode : ciel affiché en haut, pour un départ maintenant seulement (02/01/2027) : « Bruine, puis sec · jusqu'à 14 h au moins ».
export function aheadPhrase(steps, fmtTime, pct = null, nowCode = null) {
  if (rainTotal(steps) === null) return "Pluie inconnue sur ces heures";
  const hm = (t) => (fmtTime(t) === "00:00" ? "minuit" : fmtTime(t).replace(/^0/, "").replace(":00", "\u00a0h"));
  const n = steps.length, at = (i) => hm(steps[i].t - STEP_MS), last = hm(steps[n - 1].t), runs = wetRuns(steps);
  if (!runs.length) {
    const now = nowWetWord(nowCode), risky = isNum(pct) && pct >= RISK_PCT;
    if (steps.some((x) => x.mm > 0 || x.code >= WET_CODE)) return risky ? `${dropsRisk(stepsKind(steps), pct)} (${num0(pct)}\u00a0%)` : DROPS_WORDS[stepsKind(steps)];
    if (now) return risky ? `${now}, puis pluie ${probWord(pct)} (${num0(pct)}\u00a0%)` : `${now}, puis sec · jusqu'à ${last} au moins`;
    return risky ? `Sec, mais pluie ${probWord(pct)} (${num0(pct)}\u00a0%)` : `Sec jusqu'à ${last} au moins`;
  }
  const what = cap(wetWords(steps)), start = runs[0][0], end = runs[runs.length - 1][1], until = end < n ? at(end) : null;
  if (runs.length > 1) return `${what} par moments`;
  // Quelques gouttes avant ou après l'épisode (17/12/2026, demandé : « Sec » = 0 mm, comme sur Ici depuis le 15/12/2026)
  const pre = steps.slice(0, start), post = steps.slice(end), before = dropsIn(pre, steps), after = dropsIn(post, steps);
  const drops = before || after ? DROPS_WORDS[stepsKind([...(before ? pre : []), ...(after ? post : [])])].replace(/^Au plus /, "") : "";
  const tail = before && after ? ` · ${drops} avant et après` : before ? ` · ${drops} avant` : after ? ` · puis ${drops}` : "";
  if (!start) return (until ? `${what} jusque vers ${until}` : `${what} jusqu'à ${last} au moins`) + tail;
  return (until ? `${what} de ${at(start)} à ${until}` : `${what} à partir de ${at(start)}`) + tail;
}

const num2 = (v) => v.toLocaleString("fr-FR"); // 0,75

// Cumul des pas ; un seul pas inconnu : pas de total.
export const rainTotal = (steps) => (steps.length && steps.every((s) => isNum(s.mm)) ? steps.reduce((a, s) => a + s.mm, 0) : null);

// Glissement des pages : page d'arrivée après un geste de dx px (négatif = vers la gauche, donc page suivante) en ms millisecondes,
// sur une tuile de w px. Plus d'un quart de la largeur, ou un geste vif d'au moins 20 px : page voisine ; sinon, retour à la page de départ.
export function swipeTarget(cur, dx, w, ms, pages) {
  const fast = ms > 0 && Math.abs(dx) / ms > 0.4;
  const move = Math.abs(dx) > w * 0.25 || (fast && Math.abs(dx) > 20) ? -Math.sign(dx) : 0;
  return Math.max(0, Math.min(pages - 1, cur + move));
}

// Avertissements, seulement s'il y a lieu : orage prévu, fortes rafales, jour à pastille rouge (l'orage observé s'ajoute en tête à l'affichage).
export function homeAlerts(data, steps, fmtTime) {
  const out = [];
  const storm = steps.find((s) => s.storm);
  if (storm) out.push(`Orage possible vers ${fmtTime(storm.t - STEP_MS)}${storm.storm.hail ? ", avec grêle" : ""} (${storm.storm.by.map(modelShort).join(", ")}).`);
  const day = data.daily[0], extremes = day ? ["precip", "wind", "temp"].flatMap((tab) => extremeOf(day, tab)) : [];
  const gusts = next24h(data).slice(0, HOME_HOURS).map((x) => x.gust.value).filter(isNum), gust = Math.max(...gusts);
  if (gusts.length && Math.round(gust) >= GUST_WARN) out.push(`Vent fort : rafales jusqu'à ${num0(gust)} km/h dans les 4 heures.`);
  for (const x of extremes) out.push(`Aujourd'hui : ${x.name}. ${x.value}${x.model ? ` (${modelShort(x.model)})` : ""}, ce n'est pas une vigilance officielle.`);
  return out;
}

// { pct: 57, text: « Probabilité la plus forte entre 14 h et 15 h (57 %). » } si l'une des 4 heures de la page atteint RISK_PCT
// (même seuil et mêmes mots que le détail d'un jour, lexique du 28/11/2026).
export function homeRisk(data, off = 0) { // off : décalage en heures des 4 heures affichées (07/12/2026 ; avant : numéro de page)
  const best = next24h(data).slice(off, off + HOME_HOURS).filter((x) => isNum(x.precipProb?.value)).reduce((m, x) => (!m || x.precipProb.value > m.precipProb.value ? x : m), null);
  if (!best || best.precipProb.value < RISK_PCT) return null;
  const pct = best.precipProb.value;
  return { pct, text: `Probabilité la plus forte ${outlookSpan(best.time, best.time, data.current.time ? data.current.time.slice(0, 10) : null)} (${num0(pct)}\u00a0%).` };
}

// Valeur hors du commun (en rouge) : mêmes seuils que la pastille rouge des jours, comparés à la valeur affichée (arrondie).
export const isExtremeTemp = (v) => isNum(v) && (Math.round(v) >= EXTREME.hot || Math.round(v) <= EXTREME.cold);
export const isExtremeGust = (v) => isNum(v) && Math.round(v) >= EXTREME.gust;

// Les prochaines heures, 4 par défaut. Étiquette = heure de DÉBUT (13/12/2026, analyse d'Astra, maquette maquettes/heure-creneau.html,
// choix B) : « 10 h » = pluie, probabilité et rafales de 10 h à 11 h (l'entrée horaire d'Open-Meteo datée 11:00), température et
// direction du vent à 10 h (l'entrée datée 10:00) ; la toucher lance Balade à 10:00, qui montre donc les mêmes valeurs.
// Avant : « 11 h » (fin) pour le même créneau, et le départ à 11:00 regardait l'heure suivante.
// time = fin du créneau (clé des données horaires), start = début (heure affichée, départ de Balade).
// next : le créneau commence le lendemain (date locale du lieu après celle de maintenant) ; « 0 h » = de minuit à 1 h.
// Jauge verticale des mm (convention de l'appli : verticale = mm) : % de hauteur, 10 au moins dès 0,1 mm, 0 = vide, null = donnée absente.
export const gaugeOf = (mm, full) => ({ gauge: isNum(mm) ? (mm > 0 ? Math.max(10, Math.min(100, Math.round((mm / full) * 100))) : 0) : null, gaugeOver: isNum(mm) && mm > full });
// skyAt(début de l'heure) → type de temps dominant de ses quarts d'heure (hourSky, 02/01/2027), ou null : la valeur horaire, celle de la fin.
// Soleil ou lune : au début du créneau, comme le tableau des 24 h.
export function homeHours(data, count = HOME_HOURS, skyAt = null) {
  const today = typeof data.current?.time === "string" ? data.current.time.slice(0, 10) : null;
  const byTime = new Map(data.hourly.map((h, i) => [h.time, i]));
  return next24h(data).slice(0, count).map((x) => {
    const s = data.hourly[byTime.get(x.time) - 1]; // entrée du début du créneau (absente : température et direction « — »)
    const start = s?.time ?? null, hEnd = Number(x.time.slice(11, 13));
    const w = weatherInfo((start && skyAt?.(start)) ?? x.weatherCode.value, isNight(start ?? x.time, data.daily));
    return {
      time: x.time, start, hour: start ? hourLabel(start) : `${(hEnd + 23) % 24} h`, icon: w.icon, sky: w.label, temp: deg(s?.temp.value),
      mm: isNum(x.precip.value) ? `${num1(x.precip.value)} mm` : "— mm", wet: isNum(x.precip.value) && x.precip.value > 0,
      snowy: isSnowCm(x.snow?.value), // jauge violette (14/12/2026)
      ...gaugeOf(x.precip.value, MINI_MM_FULL), // pleine à 3 mm dans l'heure, rouge au-delà (10/12/2026, demandé ; échelle du détail d'un jour et des 12 h)
      // désaccord (17/12/2026, même règle que Balade) : mm d'un modèle, probabilité < 30 % d'un autre → nom du modèle de la probabilité
      odd: probOdd(x.precip.value, x.precip.model, x.precipProb?.value, x.precipProb?.model) ? { prob: modelShort(x.precipProb.model), rain: modelShort(x.precip.model) } : null,
      pct: isNum(x.precipProb?.value) ? x.precipProb.value : null, prob: isNum(x.precipProb?.value) ? `${num0(x.precipProb.value)}\u00a0%` : "—\u00a0%",
      gust: isNum(x.gust.value) ? num0(x.gust.value) : "—", dir: isNum(s?.windDir?.value) ? s.windDir.value : null,
      tempRed: isExtremeTemp(s?.temp.value), gustRed: isExtremeGust(x.gust.value), sun: hourSun(x.time, data.daily),
      next: today !== null && start !== null && start.slice(0, 10) > today,
      endNext: today !== null && x.time.slice(0, 10) > today, // la fin du créneau tombe le lendemain (repère bleu et bulle de la réglette)
    };
  });
}

// 7 jours (06/12/2026, lot 3 de la refonte « Ici / Ailleurs », maquette maquettes/ici-ailleurs.html) : une ligne par jour, les
// valeurs du jour telles que la page les donne (modèle retenu valeur par valeur) : ciel, min / max, mm et %, vent max et rafales max.
// sep : la ligne ouvre le bloc « fiabilité en baisse » (J+4). alert : sujets hors du commun du jour (nom en rouge, expliqués dans le détail).
// Jauge des mm d'un jour dans les 7 jours (09/12/2026, demandé) : verticale = mm (convention de l'appli), échelle fixe, pleine à 10 mm
// (limite pluie modérée / forte, même seuil que l'ancienne jauge des 15 jours) ; au-delà, pleine et rouge ; 0 mm : vide ; absent : pas de jauge.
export const WEEK_MM_FULL = 10;
export function weekRows(data) {
  return firstWeek(data).map((d) => {
    const w = weatherInfo(d.weatherCode.value, false), x = extremeDay(d), mm = d.precipSum.value, p = d.precipProbMax?.value;
    return {
      i: d.dayIndex, label: d.dayIndex === 0 ? "Auj." : dayLabel(d.date), date: d.date, icon: w.icon, sky: w.label,
      tmin: deg(d.tempMin.value), tmax: deg(d.tempMax.value), minRed: isExtremeTemp(d.tempMin.value), maxRed: isExtremeTemp(d.tempMax.value),
      mm: isNum(mm) ? `${num1(mm)}\u00a0mm` : "—\u00a0mm", wet: isNum(mm) && mm > 0,
      snowy: isSnowCm(d.snowSum?.value), // jauge violette dès 0,1 cm de neige dans le jour (14/12/2026)
      ...gaugeOf(mm, WEEK_MM_FULL), prob: isNum(p) ? `${num0(p)}\u00a0%` : "—\u00a0%",
      wind: isNum(d.windMax.value) ? `${num0(d.windMax.value)}\u00a0km/h` : "—\u00a0km/h", gust: isNum(d.gustMax.value) ? num0(d.gustMax.value) : "—",
      // pOdd (17/12/2026, maquette maquettes/sept-jours-proba.html, choix A) : même règle que les heures (probOdd) ; dès J+4, mm et % d'ECMWF : jamais
      pOdd: probOdd(mm, d.precipSum.model, p, d.precipProbMax?.model) ? { prob: modelShort(d.precipProbMax.model), rain: modelShort(d.precipSum.model) } : null,
      gustRed: isExtremeGust(d.gustMax.value), odd: gustBelowWind(d), dir: isNum(d.windDirDominant?.value) ? d.windDirDominant.value : null,
      alert: x ? x.title.replace(/^Hors du commun\u00a0: /, "") : null, sep: d.dayIndex === COMPACT_BLOCKS[1][0],
      look: dayLook(data, d), night: x ? null : nightWet(data, d), // jour hors du commun : le fond rouge l'emporte, pas de « pluie la nuit »
    };
  });
}

// La journée sera-t-elle belle ? (22/12/2026, demandé ; maquette maquettes/sept-jours-bulletin.html, choix B : le nom du jour dans une
// pastille colorée). Bulletin de la journée, pas un conseil de balade : seules les heures de jour comptent (créneau qui touche la
// période lever → coucher), avec le modèle des mm du jour (pluie et type de temps de ce modèle, rafales des heures retenues).
//   Moche (rouge)     : 5 mm ou plus de jour, ou pluie (≥ 0,1 mm) plus de la moitié des heures de jour avec au moins 1 mm,
//                       ou orage (type de temps ≥ 95), ou ressenti de 35° et plus ou de −10° et moins sur la journée ;
//   Médiocre (orange) : 1 mm ou plus de jour, ou pluie plus de la moitié des heures de jour même sous 1 mm (bruine, demandé le
//                       22/12/2026), ou rafales d'au moins 75 km/h ;
//   Mitigé (jaune)    : un peu de pluie (moins de 1 mm), ou ciel dégagé à peu nuageux (types 0 à 2) moins de la moitié des heures ;
//   Beau (vert)       : 0 mm de jour et ciel dégagé à peu nuageux au moins la moitié des heures.
// Données manquantes (lever, coucher, modèle des mm, aucune pluie lue) : null, pas de couleur. Seuils propres à l'appli, sans source.
export const DAY_LOOK = { green: "Beau", yellow: "Mitigé", orange: "Médiocre", red: "Moche" };
export const DAY_LOOK_SAID = { green: "belle journée", yellow: "journée mitigée", orange: "journée médiocre", red: "journée moche" };
export function dayLook(data, d) {
  const m = d.precipSum?.model, rise = d.sunrise?.value, set = d.sunset?.value, ser = m ? data.hourlyByModel?.[m] : null;
  if (!ser || typeof rise !== "string" || typeof set !== "string") return null;
  const at = (iso) => Date.parse(`${iso.slice(0, 16)}:00Z`), H = 3600000, S = at(rise), E = at(set); // repères dans le même fuseau
  if (!(E > S)) return null; // nuit polaire, soleil de minuit : pas de jugement
  let n = 0, read = 0, mm = 0, wet = 0, codes = 0, bright = 0, storm = false, gust = 0;
  data.hourly.forEach((h, i) => {
    const end = at(h.time);
    if (!(end > S && end - H < E)) return;
    n++;
    const p = ser.precip?.[i], c = ser.weatherCode?.[i], g = h.gust?.value;
    if (isNum(p)) { read++; mm += p; if (p >= 0.1) wet++; }
    if (isNum(c)) { codes++; if (c <= 2) bright++; if (c >= 95) storm = true; }
    if (isNum(g)) gust = Math.max(gust, g);
  });
  if (!read) return null;
  mm = Math.round(mm * 10) / 10;
  const feels = (isNum(d.apparentMax?.value) && Math.round(d.apparentMax.value) >= EXTREME.hot) || (isNum(d.apparentMin?.value) && Math.round(d.apparentMin.value) <= EXTREME.cold);
  const tone = mm >= 5 || (wet > n / 2 && mm >= 1) || storm || feels ? "red"
    : mm >= 1 || wet > n / 2 || Math.round(gust) >= 75 ? "orange"
    : mm > 0 || bright < codes / 2 ? "yellow" : "green";
  return { tone, word: DAY_LOOK[tone] };
}
// « ☾ pluie la nuit » sous la pastille du jour (22/12/2026, demandé ; maquette maquettes/pluie-nuit.html, choix A) : seulement si les mm du
// jour entier, avec les seuils de mm de dayLook (plus de 0, 1, 5), auraient donné une couleur moins bonne. Mêmes heures de jour que dayLook.
// « la nuit » = soleil couché, avant le lever comme après le coucher (« le soir » refusé : 18 h à minuit dans le détail d'un jour, parfois en plein
// jour). Une nuit de pluie peut donc marquer deux jours, de part et d'autre de minuit. « neige » dès 0,1 cm de nuit.
const LOOK_RANK = ["green", "yellow", "orange", "red"];
export function nightWet(data, d) {
  const look = dayLook(data, d), total = d.precipSum?.value, ser = data.hourlyByModel?.[d.precipSum?.model];
  if (!look || !isNum(total)) return null;
  if ((total >= 5 ? 3 : total >= 1 ? 2 : total > 0 ? 1 : 0) <= LOOK_RANK.indexOf(look.tone)) return null;
  const at = (iso) => Date.parse(`${iso.slice(0, 16)}:00Z`), H = 3600000, S = at(d.sunrise.value), E = at(d.sunset.value), D = at(`${d.date}T00:00`);
  let mm = 0, snow = 0;
  data.hourly.forEach((h, i) => {
    const end = at(h.time);
    if (end <= D || end > D + 24 * H || (end > S && end - H < E)) return; // autre jour, ou heure de jour
    const p = ser.precip?.[i], s = ser.snow?.[i];
    if (isNum(p)) mm += p;
    if (isNum(s)) snow += s;
  });
  if (Math.round(mm * 10) < 1) return null;
  return { snow: isSnowCm(snow), text: `${isSnowCm(snow) ? "neige" : "pluie"} la nuit` };
}
// Ligne « Modèles » des 7 jours : chaque valeur garde son modèle ; champs regroupés quand leur suite de modèles est la même
// (« Modèles : températures, mm, vent Météo-France jusqu'au mar 08/12, puis ECMWF · % ECMWF »).
export function weekModels(data) {
  const days = firstWeek(data), at = (i) => `au ${dayLabel(days[i].date)}`, groups = new Map();
  for (const [label, key] of [["températures", "tempMax"], ["mm", "precipSum"], ["%", "precipProbMax"], ["vent", "gustMax"]]) {
    const run = modelRun(days.map((d) => d[key]?.model ?? null), at);
    groups.set(run, [...(groups.get(run) ?? []), label]);
  }
  if (groups.size === 1) { const run = [...groups.keys()][0]; return `${run.includes(", puis ") ? "Modèles" : "Modèle"} : ${run}`; }
  return `Modèles : ${[...groups].map(([run, labels]) => `${labels.join(", ")} ${run}`).join(" · ")}`;
}

// Vent : windFrom et la girouette (vane) sont dans weather-render.js depuis le 28/11/2026, communs à toutes les vues.
export { windFrom };

// Lever ou coucher du soleil compris dans l'heure qui s'achève à `time` (même convention que la pluie : la colonne « 16 h » (13/12/2026 ; « 17 h » avant) couvre
// 16 h → 17 h, donc un coucher à 16:48 y tombe). Heures locales du lieu, comparées comme textes « AAAA-MM-JJTHH:MM ».
// Nuit polaire et soleil de minuit (lever = coucher à 00:00, ou coucher le lendemain à 00:00) : pas d'événement.
export function hourSun(time, daily) {
  if (!time || !daily) return null;
  const prev = new Date(Date.parse(`${time}:00Z`) - 3600000).toISOString().slice(0, 16);
  for (const d of daily) { // tous les jours : hors du fuseau du lieu, un lever peut être rangé sous la date voisine (vérifié : Sydney vu depuis Paris)
    if (sunTimes(d.date, daily).polar) continue;
    for (const [kind, t] of [["rise", d.sunrise?.value], ["set", d.sunset?.value]]) if (t && t > prev && t <= time) return { kind, time: t.slice(11, 16), iso: t }; // iso : heure locale complète (compte à rebours du tableau des 24 h)
  }
  return null;
}

// Heure locale « AAAA-MM-JJTHH:MM » d'un instant dans un fuseau IANA (fuseau illisible : null). Inverse de localToMs (walk.js).
export function localIso(ms, tz) {
  try {
    const p = Object.fromEntries(new Intl.DateTimeFormat("en-US", { timeZone: tz, hourCycle: "h23", year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit" })
      .formatToParts(new Date(ms)).map((x) => [x.type, x.value]));
    return `${p.year}-${p.month}-${p.day}T${String(+p.hour % 24).padStart(2, "0")}:${p.minute}`;
  } catch { return null; }
}

// Durée en minutes → « 43 min », « 3 h » (heure pile), « 5 h 08 min » (27/11/2026).
// Ancienneté des données sous le lieu (12/12/2026, demandé, maquette maquettes/actualise-depuis.html, variante D) :
// moins d'une minute (ou horloge reculée) : « à l'instant », sinon « il y a 12 min », « il y a 1 h 05 min ». Heure illisible : null.
export function ageText(atMs, now) {
  const min = Math.floor((now - atMs) / 60000);
  if (!Number.isFinite(min)) return null;
  return min < 1 ? "à l'instant" : `il y a ${durationText(min)}`;
}

export function durationText(min) {
  if (!Number.isFinite(min) || min < 0) return "—";
  const h = Math.floor(min / 60), m = min % 60;
  return h ? `${h}\u00a0h${m ? `\u00a0${String(m).padStart(2, "0")}\u00a0min` : ""}` : `${m}\u00a0min`;
}

// Soleil de la carte du bas à l'heure réelle `now` (« AAAA-MM-JJTHH:MM », heure locale du fuseau `data.location.timezone`), 27/11/2026 :
// - avant le lever : « à 08:05 » + `left` (minutes jusqu'au lever) et « à 16:48 » ;
// - dans la journée : « depuis 08:05 » et « à 16:48 » + `left` (minutes jusqu'au coucher), `day` = part du jour écoulée (0 à 1) ;
// - après le coucher, jusqu'à minuit : prochain lever « demain 08:06 » (« à » s'il tombe le même jour), sans compte à rebours,
//   et `night` = minutes depuis le coucher (le coucher lui-même n'est plus affiché). Après minuit, c'est « avant le lever ».
// `nightBar` (soir et avant le lever) : part de la nuit qui reste, du coucher au lever (1 au coucher, 0 au lever).
// Heure absente = « — » sans mot ; nuit polaire / soleil de minuit en toutes lettres. Minutes comptées d'instant à instant (changement d'heure compris).
export function sunNow(data, now) {
  const today = now ? now.slice(0, 10) : data.daily[0]?.date, i = data.daily.findIndex((x) => x.date === today);
  if (i < 0) return null;
  const d = data.daily[i], sun = sunTimes(d.date, data.daily);
  if (sun.polar) return { polar: sun.polar };
  const tz = data.location?.timezone;
  const mins = (a, b) => { const x = localToMs(a, tz), y = localToMs(b, tz); return x === null || y === null ? null : Math.round((y - x) / 60000); };
  const r = d.sunrise?.value, s = d.sunset?.value, item = (word, time) => (time && time !== "—" ? { word, time } : { word: "", time: "—" });
  if (now && s && now >= s) { // prochain lever : le premier après maintenant (hors du fuseau du lieu, Open-Meteo le range parfois sous un autre jour : vérifié, Sydney vu de Paris)
    const next = data.daily.filter((x) => !sunTimes(x.date, data.daily).polar).map((x) => x.sunrise?.value).filter((t) => t && t > now).sort()[0];
    return { polar: null, rise: next ? item(next.slice(0, 10) > today ? "demain" : "à", next.slice(11, 16)) : item("", null), night: mins(s, now), setTime: s.slice(11, 16), nightBar: next ? share(mins(now, next), mins(s, next)) : null };
  }
  if (now && r && now >= r) {
    const span = s ? mins(r, s) : null, gone = mins(r, now);
    return { polar: null, rise: item("depuis", sun.rise), set: { ...item("à", sun.set), left: s ? mins(now, s) : null }, day: span > 0 && gone !== null ? Math.min(1, gone / span) : null };
  }
  // Avant le lever : la nuit a commencé au coucher de la veille, absent des données (elles partent d'aujourd'hui). Il est estimé :
  // coucher d'aujourd'hui moins l'écart entre ceux de demain et d'aujourd'hui (quelques secondes d'erreur ; sans demain, 24 h).
  // Sert seulement au dessin de la barre, jamais à un texte (choix de l'utilisateur, 27/11/2026).
  let nightBar = null;
  const prev = data.daily[i - 1], after = data.daily[i + 1], at = (x) => (x ? localToMs(x, tz) : null);
  const sMs = at(s), rMs = at(r), nowMs = at(now);
  let startMs = prev && !sunTimes(prev.date, data.daily).polar ? at(prev.sunset?.value) : null;
  if (startMs === null && sMs !== null) {
    const s2 = after && !sunTimes(after.date, data.daily).polar ? at(after.sunset?.value) : null;
    startMs = s2 !== null ? sMs - (s2 - sMs) : sMs - 86400000;
  }
  if (startMs !== null && rMs !== null && nowMs !== null) nightBar = share((rMs - nowMs) / 60000, (rMs - startMs) / 60000);
  return { polar: null, rise: { ...item("à", sun.rise), left: now && r ? mins(now, r) : null }, set: item("à", sun.set), nightBar };
}
// Part restante (0 à 1) ; illisible : null.
const share = (left, span) => (Number.isFinite(left) && Number.isFinite(span) && span > 0 ? Math.max(0, Math.min(1, left / span)) : null);

// « Heures : Météo-France. Probabilité : ECMWF. Quarts d'heure : Météo-France. » (les 24 heures des 6 pages)
export function homeSources(data, steps) {
  const names = (ms) => [...new Set(ms.filter(Boolean).map(modelShort))].join(", ") || "modèle indisponible", hours = next24h(data).slice(0, HOME_HOURS * HOME_PAGES);
  return `Heures\u00a0: ${names(modelsOf(hours, ["weatherCode", "temp", "precip", "gust"]))}. Probabilité\u00a0: ${names(modelsOf(hours, ["precipProb"]))}. Quarts d'heure\u00a0: ${names(steps.map((s) => s.src?.mm))}.`;
}

// ── Construction ─────────────────────────────────────────────────────────────────────────────────────────────────────────────
const el = (tag, cls, ...children) => {
  const e = document.createElement(tag);
  if (cls) e.className = cls;
  for (const c of children) if (c !== null && c !== undefined) e.append(c);
  return e;
};
const hidden = (e) => { e.setAttribute("aria-hidden", "true"); return e; };
const link = (href, text) => { const a = el("a", "", text); a.href = href; a.rel = "noopener"; return a; };

// Légende des bâtons : ce qu'ils mesurent, et ce que vaut un bâton plein (ou le rouge, dès qu'il y en a un).
function barsCaption(steps) { // en mm/h : vrai pour un quart d'heure comme pour une heure en bloc
  const full = `${MINI_MM_FULL}\u00a0mm/h`, over = steps?.some((s) => isNum(s.mm) && mmPerHour(s.mm) > MINI_MM_FULL);
  return el("div", "home-cap", el("span", "home-cap-t", ""), el("span", "", hidden(el("i", over ? "is-over" : "")), over ? `plus de ${full}` : `plein\u00a0: ${full}`));
}
// Bâtons sur fond gris (le maximum dessiné) : même échelle que « Balade ? » (plein à 3 mm dans l'heure, rouge au-delà).
// Depuis le 07/12/2026 : une seule piste pour tous les quarts d'heure, qui défile dans une fenêtre (.home-view) ; le lecteur d'écran
// reçoit la description des seules heures affichées (stripUpdate).
const stepText = (s, fmtTime) => `${fmtTime(s.t - STEP_MS)}, ${isNum(s.mm) ? `${num1(s.mm)} mm` : "inconnu"}`;
const blockSpan = (g, fmtTime) => [fmtTime(g.steps[0].t - (g.lead + 1) * STEP_MS), fmtTime(g.steps[g.steps.length - 1].t)];
const groupText = (g, fmtTime) => { if (!g.block) return g.steps.map((s) => stepText(s, fmtTime)).join(" ; "); const [a, b] = blockSpan(g, fmtTime); return `de ${a} à ${b}, ${num1(g.mm)} mm`; };
// Une barre : hauteur d'après l'intensité (mm/h), donc la même échelle pour un quart d'heure et pour une heure.
function rainBar(mmh, snowy) {
  const fill = el("div", `home-bar${mmh > MINI_MM_FULL ? " is-over" : snowy ? " is-snow" : ""}`); // violet = neige (14/12/2026)
  fill.style.height = `${Math.max(8, Math.min(100, (mmh / MINI_MM_FULL) * 100))}%`;
  return fill;
}
function bars(groups, fmtTime) {
  const wrap = el("div", "home-bars home-view"), cols = el("div", "home-cols home-strip"), axis = hidden(el("div", "home-axis home-strip"));
  wrap.setAttribute("role", "img");
  for (const g of groups) {
    const start = fmtTime(g.steps[0].t - (g.lead + 1) * STEP_MS);
    axis.append(el("span", start.startsWith("00:") ? "is-mid" : "", start)); // minuit en bleu
    if (g.block) {
      const [a, b] = blockSpan(g, fmtTime), n = g.lead + g.steps.length, box = el("div", "home-track is-hour");
      box.style.setProperty("--n", n);
      if (g.mm > 0) box.append(rainBar(g.mm, isSnowCm(g.snow)));
      if (g.lead) { const past = el("i", "home-past"); past.style.width = `${(g.lead / n) * 100}%`; box.append(past); } // partie déjà passée, pâlie
      box.title = `De ${a} à ${b} : ${num1(g.mm)} mm`;
      cols.append(box);
      continue;
    }
    for (let i = 0; i < g.lead; i++) cols.append(el("div", "home-track is-past"));
    for (const s of g.steps) {
      const mmh = isNum(s.mm) ? mmPerHour(s.mm) : null;
      const b = el("div", `home-track${mmh === null ? " is-missing" : ""}`, mmh === null ? "—" : null);
      if (mmh > 0) b.append(rainBar(mmh, isSnowStep(s)));
      b.title = `De ${fmtTime(s.t - STEP_MS)} à ${fmtTime(s.t)} : ${isNum(s.mm) ? `${num1(s.mm)} mm` : "inconnu"}`;
      cols.append(b);
    }
  }
  wrap.append(cols, axis);
  return wrap;
}
// Barre horizontale = probabilité (convention de toute l'appli : verticale = mm).
function probBar(pct) {
  const box = hidden(el("div", "hbar-box home-h-bar"));
  if (isNum(pct)) { const b = el("div", "hbar"); b.style.width = `${minVisible(Math.max(0, Math.min(100, pct)))}%`; box.append(b); }
  return box;
}
const RED = () => said("Hors du commun : "); // le rouge ne se voit pas à l'oreille
const said = (text) => el("span", "sr-only", text); // lu par les lecteurs d'écran, à la place du dessin

// Haut de l'écran : la situation à l'instant T, à la position de l'appareil.
// Dessous : pression (bouton du baromètre) et vent (girouette, vitesse, rafales, d'où il vient).
// Icône du ciel (06/12/2026, demandé) : bouton qui ouvre la carte plein écran, calque « Pluie » allumé (écouteur délégué dans app.js).
// Même allure qu'avant : pas de cadre, l'emoji seul ; le ciel en mots reste dit à côté (home-desc).
function skyBtn(info) {
  const b = el("button", "home-icon", hidden(el("span", "", info.icon)));
  b.type = "button";
  b.title = "Toucher pour ouvrir la carte de la pluie";
  b.setAttribute("aria-label", "Carte de la pluie");
  return b;
}
// Ligne repliée du haut (07/12/2026) : ciel et température de maintenant, en bref.
export function homeMiniText(data) {
  const c = data.current, info = weatherInfo(c.weatherCode, c.time ? isNight(c.time, data.daily) : false);
  return { icon: info.icon, label: info.label, temp: deg(c.temp) };
}
export function buildHomeNow(data, pressureEl) {
  const c = data.current, info = weatherInfo(c.weatherCode, c.time ? isNight(c.time, data.daily) : false), from = windFrom(c.windDir);
  const out = document.createDocumentFragment();
  out.append(el("div", "home-now",
    skyBtn(info),
    el("span", `home-temp${isExtremeTemp(c.temp) ? " is-extreme" : ""}`, isExtremeTemp(c.temp) ? RED() : null, deg(c.temp)),
    el("div", "home-desc", el("strong", "", info.label), el("span", "", `Ressenti ${deg(c.apparent)}`))));
  // Bouton (27/11/2026) : ouvre la carte plein écran, calque « Vent » (barbules) allumé (écouteur délégué dans app.js).
  const wind = el("button", "home-wind", vane(c.windDir),
    el("span", "", said("Vent : "), el("b", "", isNum(c.wind) ? `${num0(c.wind)}\u00a0km/h` : "—\u00a0km/h"), " ",
      el("small", isExtremeGust(c.gust) ? "is-extreme" : "", isExtremeGust(c.gust) ? RED() : null, "raf.\u00a0", isNum(c.gust) ? num0(c.gust) : "—"),
      el("br"), el("small", "", from ? `vent ${from}` : "direction —")));
  wind.type = "button";
  wind.title = "Vent actuel (la flèche pointe vers où il va, nord en haut) : toucher pour ouvrir la carte du vent";
  out.append(el("div", "home-chips", pressureEl, wind));
  return out;
}

// Carte du bas (27/11/2026) : lever et coucher précédés de « à », « depuis » ou « demain », compte à rebours vers le prochain
// événement (« - dans 5 h 48 min », en gras orangé la dernière heure avant le coucher), barre du jour du lever au coucher ;
// le soir, croissant bleu et « depuis 2 h 42 min » à la place du coucher ; barre de nuit bleue qui se vide du coucher au lever. `nowMs` : heure réelle (minuteur dans app.js).
export const DUSK_SOON_MIN = 60;
const MOON = '<svg class="home-moon" viewBox="0 0 26 24" focusable="false"><path d="M16.5 3.2a9 9 0 1 0 6.3 13.9A7.3 7.3 0 0 1 16.5 3.2z"/></svg>';
// countdown (08/12/2026, Balade) : faux pour un départ plus tard que dans l'heure : heures seules, sans « dans … » ni « depuis 2 h … »
// (ambigu : depuis maintenant ou depuis le départ ?) ; la nuit dit alors « couché à 16:43 ». La barre est placée à l'instant donné.
export function buildSunBand(data, nowMs, { countdown = true, bar: withBar = true } = {}) {
  const sun = sunNow(data, localIso(nowMs, data.location?.timezone) ?? data.current.time);
  if (!sun) return null;
  const left = (min, soon) => (countdown && Number.isFinite(min) && min >= 0 ? el("span", `home-sun-left${soon ? " is-soon" : ""}`, " -\u00a0", `dans ${durationText(min)}`) : null);
  const part = (kind, word, x, soon) => el("span", "home-sun-item", el("span", `sun sun-${kind}`, said(`${word} : `), x.word ? el("span", "home-sun-w", x.word) : null, x.time), left(x.left, soon));
  if (sun.polar) return el("section", "home-zone home-today", el("div", "home-tm-row", el("span", "home-tm-val", sun.polar)));
  const items = [part("rise", "Lever du soleil", sun.rise, false)];
  if (sun.set) items.push(part("set", "Coucher du soleil", sun.set, sun.set.left <= DUSK_SOON_MIN));
  else if (Number.isFinite(sun.night) && sun.night >= 0) { const moon = hidden(el("span", "home-moon-box")); moon.innerHTML = MOON; items.push(el("span", "home-sun-item", moon, countdown ? el("span", "home-sun-w", said("Soleil couché "), `depuis ${durationText(sun.night)}`) : el("span", "", el("span", "home-sun-w", "couché à"), sun.setTime))); }
  const out = el("section", "home-zone home-today", el("div", "home-tm-row", ...items));
  // Barre du jour : se remplit de gauche à droite. Barre de nuit : pleine au coucher, se vide de gauche à droite (la partie bleue est
  // la nuit qui reste, accrochée à droite) ; dégradé fixe sur toute la longueur, bleu du croissant à gauche, bleu pâle de l'aube à droite.
  const bar = (cls, frac) => {
    const fill = el("span", ""), pct = frac * 100;
    fill.style.width = `${pct.toFixed(1)}%`;
    if (cls === "is-night" && pct > 0) fill.style.backgroundSize = `${(10000 / pct).toFixed(1)}% 100%`; // dégradé à l'échelle de la barre entière
    out.append(hidden(el("div", `home-day ${cls}`, fill))); out.classList.add("has-bar");
  };
  if (!withBar) return out; // Balade : sans barre (08/12/2026, demandé)
  if (Number.isFinite(sun.day)) bar("is-day", sun.day);
  else if (Number.isFinite(sun.nightBar)) bar("is-night", sun.nightBar);
  return out;
}

// Lever ou coucher du soleil (22/12/2026, maquette maquettes/ici-pastilles.html, choix B ; A, « soleil au-dessus », codé puis jugé
// « pas terrible » à l'affichage) : dans la pastille teintée de la colonne qui le contient, l'icône du lever ou du coucher (celle de la
// tuile du soleil, en petit) + l'heure exacte, à la place de l'heure ronde. Remplace la pastille jaune paille / bleu ciel.
export function sunMark(sun) {
  // Flèche dans un rond blanc (22/12/2026, maquette maquettes/soleil-fleches.html, choix A) : l'icône du soleil était illisible à cette taille.
  const ico = hidden(el("span", `home-h-sun is-${sun.kind}`));
  ico.innerHTML = `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="3.2" stroke-linecap="round" stroke-linejoin="round"><path d="${sun.kind === "rise" ? "M12 20V5M6 11l6-6 6 6" : "M12 4v15M6 13l6 6 6-6"}"/></svg>`;
  const m = el("span", "home-h-sunp", ico, sun.time);
  m.title = `${sun.kind === "rise" ? "Lever" : "Coucher"} du soleil à ${sun.time}`;
  return m;
}

// L'heure en tête de colonne (22/12/2026, demandé) : pastille du tableau des 24 h, teintée par le verdict de Balade pour un départ au
// début de l'heure (vert, jaune, orange, rouge ; sans verdict : neutre), sans soulignement. Toucher = « Balade ? » pour ce départ ;
// la toute première colonne (heure en cours) = « Dans l'heure ». Le clic est traité dans app.js (data-time, data-now).
function hourBtn(x, first) {
  const label = first ? "Départ maintenant" : `Départ ${x.next ? "demain " : ""}à ${x.hour}`, v = x.verdict?.title ?? null;
  const sunTxt = x.sun ? `${x.sun.kind === "rise" ? "lever" : "coucher"} du soleil à ${x.sun.time}` : "";
  const b = el("button", "home-h-walk", el("span", `home-h-hour home-h-pill tone-${x.verdict?.tone ?? "none"}`, x.sun ? sunMark(x.sun) : x.hour));
  b.type = "button"; b.dataset.time = x.start ?? ""; if (first) b.dataset.now = "1"; // départ au début du créneau (13/12/2026)
  b.title = `Balade ? ${label}${v ? ` : ${v}` : ""}${sunTxt ? ` (${sunTxt})` : ""}`;
  b.setAttribute("aria-label", `${x.hour}${x.next ? " demain" : ""}${v ? `, ${v}` : ""} : balade ? ${label.toLowerCase()}${sunTxt ? `, ${sunTxt}` : ""}`);
  return b;
}

// Désaccord pluie / probabilité (17/12/2026, demandé après la version A de Balade : « à 11 h, 0,4 mm et 0 %, pas cohérent ») :
// à la place de la barre (même hauteur, les lignes restent alignées), « selon ECMWF » en petit gris ; la phrase entière en infobulle
// et pour le lecteur d'écran. Une phrase sous la tuile ne suivrait pas les heures affichées (défilement continu).
export const oddMark = (o, cls = "home-h-odd") => { // cls : « home-wk-odd » dans les 7 jours (sous le %)
  const text = `Probabilité selon ${o.prob}, qui ne voit pas la pluie de ${o.rain}.`;
  const m = el("span", cls, hidden(el("span", null, `selon ${o.prob}`)), said(` (${text})`));
  m.title = text;
  return m;
};
// Une heure du tableau (colonne).
// Heures du lendemain (06/12/2026) : « demain » au-dessus de l'heure ; une page qui en contient réserve la ligne dans chaque colonne.
const hourCol = (x, first) => el("div", "home-hour",
  hidden(el("span", "home-h-day", x.next ? "demain" : "")), hourBtn(x, first), hidden(el("span", "home-h-icon", x.icon)), el("span", "sr-only", x.sky), el("span", `home-h-temp${x.tempRed ? " is-extreme" : ""}`, x.tempRed ? RED() : null, x.temp),
  el("span", "home-h-rain", mmGauge(x), el("span", `home-h-mm${x.wet ? " is-wet" : ""}`, x.mm)),
  el("span", "home-h-prob", said("Probabilité de pluie : "), x.prob), x.odd ? oddMark(x.odd) : probBar(x.pct), el("span", `home-h-gust${x.gustRed ? " is-extreme" : ""}`, vane(x.dir, true), x.dir === null ? null : said(`vent ${windFrom(x.dir)}, `), x.gustRed ? RED() : null, "raf. ", x.gust));
const pageMark = (page, pages) => el("span", "home-page-n", said("Page "), `${page + 1}/${pages}`);
// Pages côte à côte dans une piste ; seule la page affichée est lisible et atteignable (les autres sont inertes).
export function pager(pages, page) {
  const slide = el("div", "home-slide", ...pages.map((p, n) => { const box = el("div", "home-page", ...p); if (n !== page) box.inert = true; return box; }));
  slide.style.width = `${pages.length * 100}%`;
  slide.style.transform = `translateX(${(-page * 100) / pages.length}%)`;
  return el("div", "home-pager", slide);
}

// Avertissements (29/11/2026, demandé) : sur téléphone (moins de 700 px) et sur tout appareil iOS, iPad compris (classe is-ios, styles.css), une seule ligne ; s'ils en prennent
// davantage, une flèche à droite déplie le reste et le replie. La flèche n'apparaît que si le texte dépasse (mesuré à chaque
// changement de taille). Dépliés une fois, ils le restent jusqu'au prochain lancement (`alertsOpen`), même si l'écran est redessiné.
let alertsOpen = false;
export function alertsZone(alerts) {
  const text = el("div", "home-alerts-text", ...alerts.map((t) => el("p", "", t)));
  const btn = el("button", "home-alerts-more");
  btn.type = "button"; btn.hidden = true;
  const ns = "http://www.w3.org/2000/svg", svg = document.createElementNS(ns, "svg"), path = document.createElementNS(ns, "path");
  svg.setAttribute("viewBox", "0 0 24 24"); svg.setAttribute("aria-hidden", "true"); svg.setAttribute("focusable", "false");
  path.setAttribute("d", "M5 8.5l7 7 7-7"); svg.append(path); btn.append(svg);
  const zone = el("section", "home-zone home-alerts", text, btn);
  const show = () => {
    zone.classList.toggle("is-open", alertsOpen);
    const t = alertsOpen ? "Replier" : "Lire la suite";
    btn.title = t; btn.setAttribute("aria-label", t); btn.setAttribute("aria-expanded", String(alertsOpen));
  };
  // Dépasse-t-il une ligne ? Mesuré replié (la classe est retirée le temps de la mesure, sans dessin intermédiaire).
  const measure = () => {
    const open = zone.classList.contains("is-open");
    zone.classList.remove("is-open");
    const over = text.scrollHeight > text.clientHeight + 1 || [...text.children].some((p) => p.scrollWidth > p.clientWidth + 1); // ligne coupée (…) ou ligne suivante cachée
    zone.classList.toggle("is-open", open);
    btn.hidden = !over; zone.classList.toggle("is-long", over);
  };
  btn.addEventListener("click", () => { alertsOpen = !alertsOpen; show(); });
  show();
  if (typeof ResizeObserver !== "undefined") new ResizeObserver(measure).observe(zone);
  return zone;
}

// Réglette des 24 heures sous les heures (07/12/2026, maquette maquettes/defilement-continu.html) : la barre bleue = les 4 heures
// affichées, le trait = minuit. Toucher ou faire glisser ; clavier : flèches (1 h), Page préc./suiv. (4 h), Début, Fin. Réglée par wireHomeStrip.
// 24 cases (12/12/2026, maquette maquettes/reglettes-harmonisees.html, variante B) : une case par heure comme la réglette des 7 jours,
// les heures affichées en bleu épais ; au-dessus, « maint. » puis une heure toutes les 3 h, minuit (« 0 h ») en bleu.
// rulerCells(n) : n cases ; rulerTicks(marques) : [{ x (0 à 1), text, mid }] ; aussi pour la réglette de Balade (walkui.js).
export function rulerCells(n) { const c = el("div", "home-rcells"); for (let k = 0; k < n; k++) c.append(el("i")); return c; }
export function rulerTicks(marks) {
  const t = hidden(el("div", "home-rticks", el("span", "is-first", "maint.")));
  for (const m of marks) {
    if (m.x < 0.17 || m.x > 0.96) continue; // trop près de « maint. » ou du bout (0,12 avant le 17/12/2026 : « maint. » et « 18 h » se touchaient, 3 cases plus loin)
    const s = el("span", m.mid ? "is-mid" : "", m.text), tick = el("i");
    s.style.left = tick.style.left = `${m.x * 100}%`; t.append(s, tick);
  }
  return t;
}
function ruler(hours) {
  const n = hours.length, hm = (x) => x.time.slice(11, 16);
  const track = el("div", "home-rtrack"), win = el("div", "home-rwin");
  track.tabIndex = 0; track.setAttribute("role", "slider"); track.setAttribute("aria-label", "Heures affichées, sur 24 heures");
  track.setAttribute("aria-valuemin", "0"); track.setAttribute("aria-valuemax", String(Math.max(0, n - HOME_HOURS)));
  win.style.width = `${(HOME_HOURS / n) * 100}%`; win.append(...rulerCells(HOME_HOURS).children);
  track.append(rulerCells(n));
  const mid = hours.findIndex((x, i) => i < n - 1 && hm(x) === "00:00"); // minuit à l'intérieur des 24 heures (fin de cette colonne)
  if (mid >= 0) {
    const x = ((mid + 1) / n) * 100, line = el("div", "home-rmid");
    line.style.left = `${x}%`; track.append(line);
  }
  track.append(win);
  // heure écrite au début de sa colonne (13/12/2026 : la colonne « 12 h » va de 12 h à 13 h)
  const marks = hours.flatMap((x, i) => { const t = x.start; if (!t) return []; const h = Number(t.slice(11, 13)); return t.slice(14, 16) === "00" && h % 3 === 0 ? [{ x: i / n, text: `${h} h`, mid: h === 0 }] : []; });
  return el("div", "home-ruler", rulerTicks(marks), track);
}

// Zones : avertissements s'il y en a, pluie, heures (24 heures qui défilent ensemble, 07/12/2026), réglette, soleil du jour, 7 jours.
// steps : undefined = en cours de lecture, null = illisibles. off : décalage en heures des 4 heures affichées (0 = maintenant).
export function buildHome({ data, steps, alerts, fmtTime, verdicts = null, skyAt = null, off = 0, now = Date.now() }) {
  const hours = homeHours(data, HOME_HOURS * HOME_PAGES, skyAt), out = document.createDocumentFragment();
  // verdicts(débuts des heures) → [{ tone, title }] : couleur de la pastille de chaque heure (app.js, verdict de Balade)
  const vs = verdicts ? verdicts(hours.map((x) => x.start)) : [];
  hours.forEach((x, i) => { x.verdict = vs[i] ?? null; });
  const max = Math.max(0, hours.length - HOME_HOURS);
  off = Math.max(0, Math.min(max, off));
  if (alerts.length) out.append(alertsZone(alerts));
  const where = el("span", "home-where"), nowBtn = el("button", "home-now-btn", hidden(el("span", "", "↺ ")), "Maintenant");
  nowBtn.type = "button"; nowBtn.title = "Revenir aux 4 prochaines heures";
  // « 12 h » (12/12/2026, demandé, maquette maquettes/douze-heures-ici.html, choix A) : le tableau des 12 prochaines heures, aussi depuis l'écran
  const b12 = el("button", "home-now-btn home-12h-btn", "24 h"); // 24 h depuis le 12/12/2026 (12 avant)
  b12.type = "button"; b12.title = "Les 24 prochaines heures, heure par heure"; b12.setAttribute("aria-haspopup", "dialog");
  const lead = stepLead(steps, fmtTime), groups = steps ? hourGroups(steps, lead) : null, cap = steps ? barsCaption(steps) : null;
  const title = el("h2", ""), detail = el("p", ""), barsBox = steps ? bars(groups, fmtTime) : steps === undefined ? el("div", "home-bars is-wait") : null; // pendant la lecture, la place est gardée : rien ne saute
  const rain = el("section", "home-zone home-rain", el("div", "home-where-row", where, nowBtn, hours.length ? b12 : null), title, detail, cap, barsBox);
  const strip = hours.length ? el("div", `home-hstrip home-strip${hours.some((x) => x.next) ? " has-next" : ""}`, ...hours.map((x, i) => hourCol(x, i === 0))) : null;
  // Textes, état « Maintenant » et parties atteignables pour les 4 heures commençant à o (appelé aussi par wireHomeStrip au calage).
  rain.stripMax = max; rain.stripHours = hours.length; rain.stripBubble = (o) => windowBubble(hours, o);
  rain.stripUpdate = (o) => {
    where.textContent = windowLabel(hours, o);
    nowBtn.hidden = o === 0;
    const st = steps ? windowSteps(steps, o, lead) : steps;
    const phrase = st?.length === (o === 0 ? HOME_STEPS - lead : HOME_STEPS) ? rainPhrase(st, fmtTime, o === 0 ? data.current.weatherCode : null, homeRisk(data, o), o > 0)
      : st ? { tone: "unknown", title: "Pluie inconnue sur ces 4 heures", detail: "Données incomplètes." }
      : { tone: "unknown", title: st === undefined ? "Lecture de la pluie…" : "Pluie des prochaines heures indisponible", detail: st === undefined ? "Sur 4 heures." : "Les heures ci-dessous restent valables." };
    title.className = `is-${phrase.tone}`; title.textContent = phrase.title; detail.textContent = phrase.detail;
    if (steps) {
      const shown = groups.slice(o, o + HOME_HOURS), t = barsTitle(shown); // une heure par groupe
      cap.querySelector(".home-cap-t").textContent = t;
      barsBox.setAttribute("aria-label", `${t} : ${shown.map((g) => groupText(g, fmtTime)).join(" ; ")}`);
    }
    strip?.querySelectorAll(".home-hour").forEach((c, i) => { c.inert = i < o || i >= o + HOME_HOURS; }); // le bout de la 5e heure n'est pas atteignable
    const rt = rain.parentNode?.querySelector(".home-rtrack"); // réglette voisine (dans le fragment, puis dans l'écran)
    if (rt) { rt.setAttribute("aria-valuenow", String(o)); rt.setAttribute("aria-valuetext", where.textContent); }
  };
  out.append(rain);
  if (strip) {
    out.append(el("section", "home-zone home-hours", el("div", "home-view", strip)));
    if (max > 0) out.append(ruler(hours));
  } else out.append(el("p", "home-zone muted", "Données horaires indisponibles."));
  rain.stripUpdate(off);
  const band = buildSunBand(data, now);
  if (band) out.append(band);
  if (data.daily?.length) out.append(buildWeek(data));
  return out;
}

// Carte des 7 jours (06/12/2026, lot 3) : le nom de chaque jour ouvre son détail, à la position (écouteur délégué dans app.js),
// dans une pastille teintée par dayLook (22/12/2026), sur fond rouge plein si le jour est hors du commun. Séparateur « fiabilité en baisse » avant J+4,
// puis la ligne Modèles, l'écart des rafales (⚠, jamais corrigé). Plus de résumé de la semaine (07/12/2026 : il répétait les lignes).
const LONG_DAY = new Intl.DateTimeFormat("fr-FR", { weekday: "long", day: "numeric", month: "long", timeZone: "UTC" });
// Nom du jour dans une pastille teintée par dayLook (22/12/2026, choix B), sans soulignement ; jour hors du commun : fond rouge plein, qui l'emporte.
function weekDayBtn(r) {
  const look = r.look ? `, ${DAY_LOOK_SAID[r.look.tone]}` : "";
  const b = el("button", `day-open ${r.alert ? "day-alert" : `home-h-pill tone-${r.look?.tone ?? "none"}`}`, r.label, said(`${look}, détail du jour${r.alert ? `, hors du commun : ${r.alert}` : ""}`));
  b.type = "button"; b.dataset.day = r.i; b.setAttribute("aria-haspopup", "dialog");
  b.title = `Détail du ${LONG_DAY.format(new Date(`${r.date}T12:00:00Z`))}${r.look ? ` : ${r.look.word.toLowerCase()}` : ""}${r.alert ? ` (${r.alert})` : ""}`;
  return b;
}
function nightMark(n) { // croissant bleu = pluie, violet = neige
  const s = el("span", `home-wk-night${n.snow ? " is-snow" : ""}`), moon = hidden(el("span", ""));
  moon.innerHTML = MOON; s.append(moon, n.text); s.title = "Quand le soleil est couché : ne compte pas dans la couleur du jour";
  return s;
}
const redIf = (red, text) => el("span", red ? "is-extreme" : "", red ? RED() : null, text);
export function mmGauge(r) { // 7 jours, heures et 4 moments du détail d'un jour
  const g = el("span", "home-wk-gauge");
  g.setAttribute("aria-hidden", "true"); // le chiffre à côté dit déjà les mm
  if (r.gauge === null) { g.classList.add("is-missing"); return g; }
  const fill = el("span", r.gaugeOver ? "is-over" : r.snowy ? "is-snow" : ""); // violet = neige (14/12/2026)
  fill.style.height = `${r.gauge}%`;
  g.append(fill);
  return g;
}
function buildWeek(data) {
  const rows = weekRows(data), grid = el("div", "home-wk-grid");
  grid.append(hidden(el("div", "home-wk-row is-hd", el("span", ""), el("span", ""), ...["Temp.", "Pluie", "Vent max"].map((t) => el("span", "", t)))));
  for (const r of rows) {
    grid.append(el("div", `home-wk-row${r.sep ? " is-later" : ""}`, // is-later : trait épais au-dessus (12/12/2026, remplace le bandeau « Dès J+4 »)
      el("span", "home-wk-name", weekDayBtn(r), r.night ? nightMark(r.night) : null),
      el("span", "home-wk-icon", hidden(el("span", "", r.icon)), said(`${r.sky}, `)),
      el("span", "home-wk-t", said("minimale "), redIf(r.minRed, r.tmin), " / ", said("maximale "), redIf(r.maxRed, r.tmax)),
      el("span", "home-wk-r", mmGauge(r), el("span", "", el("b", r.wet ? "is-wet" : "", r.mm), el("br"), said("probabilité de pluie "), r.prob, r.pOdd ? oddMark(r.pOdd, "home-wk-odd") : null)),
      el("span", "home-wk-w", el("span", "nw", vane(r.dir, true), r.dir === null ? null : said(`vent ${windFrom(r.dir)}, `), said("vent max "), r.wind), el("br"),
        el("span", `nw${r.gustRed ? " is-extreme" : ""}`, r.gustRed ? RED() : null, "raf.\u00a0", r.gust,
          r.odd ? el("span", "gust-warn", "\u00a0⚠") : null))));
  }
  const odd = rows.filter((r) => r.odd);
  // Titre « Sur 7 jours » et « i » : ouvre la fenêtre #week-look (couleur des jours, trait épais ; écouteur délégué dans app.js).
  // 22/12/2026, demandé : remplace le triangle orange et le texte déplié sous le titre. data-later : jour du trait épais, écrit dans la fenêtre.
  const later = rows.find((r) => r.sep), title = el("h2", "", "Sur 7 jours"), info = el("button", "mini-info-btn home-wk-i", "i");
  info.type = "button"; info.title = "Couleur des jours et trait épais"; info.setAttribute("aria-haspopup", "dialog");
  info.setAttribute("aria-label", "Explications : couleur des jours et trait épais");
  if (later) info.dataset.later = `${later.label} (J+${COMPACT_BLOCKS[1][0]})`;
  title.append(info);
  return el("section", "home-zone home-week", title, grid,
    el("p", "muted small models-line", weekModels(data)),
    odd.length ? el("p", "muted small gust-note", `⚠ ${odd.map((r) => r.label).join(", ")} : rafales max inférieures au vent max (écart de la source, non corrigé).`) : null);
}

// Glissement (27/11/2026) : un seul numéro de page pour les deux tuiles. Pendant le geste, les deux pistes suivent le doigt ensemble ;
// au lâcher, elles se calent sur une page entière (swipeTarget). Trackpad : glisser à deux doigts. onPage(n) : page affichée.
export function wireHomePages(root, page, onPage) {
  const slides = [...root.querySelectorAll(".home-slide")], boxes = slides.map((s) => s.parentElement);
  const pages = slides[0]?.children.length ?? 1;
  if (pages < 2) return;
  let cur = page, drag = null, wheelSum = 0, wheelLock = 0, dragEnd = 0;
  const place = (frac, snap) => slides.forEach((s) => { s.classList.toggle("is-snapping", snap); s.style.transform = `translateX(${(-(cur + frac) * 100) / pages}%)`; });
  const go = (n) => {
    cur = Math.max(0, Math.min(pages - 1, n)); place(0, true);
    slides.forEach((s) => [...s.children].forEach((p, i) => { p.inert = i !== cur; }));
    root.querySelectorAll(".home-chev").forEach((b) => {
      const off = b.dataset.dir === "prev" ? cur === 0 : cur === pages - 1;
      if (off && b === document.activeElement) root.querySelector(`.home-chev:not([data-dir="${b.dataset.dir}"])`)?.focus(); // clavier : le focus ne se perd pas
      b.disabled = off;
    });
    root.querySelector(".home-page-n")?.replaceWith(pageMark(cur, pages));
    onPage(cur);
  };
  boxes.forEach((b) => {
    b.addEventListener("pointerdown", (e) => { if (e.button) return; drag = { x: e.clientX, y: e.clientY, w: b.clientWidth, t: performance.now(), dx: 0, on: false, id: e.pointerId }; });
    b.addEventListener("pointermove", (e) => {
      if (!drag || e.pointerId !== drag.id) return;
      drag.dx = e.clientX - drag.x;
      if (!drag.on) {
        if (Math.abs(e.clientY - drag.y) > 10 && Math.abs(e.clientY - drag.y) > Math.abs(drag.dx)) { drag = null; return; } // geste vertical : pas un glissement
        if (Math.abs(drag.dx) <= 6) return;
        drag.on = true; b.setPointerCapture(e.pointerId);
      }
      let f = -drag.dx / drag.w;
      if (cur + f < 0 || cur + f > pages - 1) f *= 0.3; // résistance aux deux bouts
      place(f, false);
    });
    const end = () => {
      if (!drag) return;
      const { dx, w, t, on } = drag; drag = null;
      if (on) { dragEnd = performance.now(); go(swipeTarget(cur, dx, w, performance.now() - t, pages)); }
    };
    b.addEventListener("pointerup", end); b.addEventListener("pointercancel", end);
    // iPhone (28/11/2026) : dans une fenêtre qui défile (détail d'un jour), Safari prenait la main dès que le doigt partait un peu
    // en biais (défilement vertical, pointercancel) : glissement « aléatoire ». Le sens est décidé aux premiers 5 px ; plutôt
    // horizontal, le défilement de la page est bloqué pour tout le geste ; plutôt vertical, la page défile normalement.
    let touch = null;
    b.addEventListener("touchstart", (e) => { const t = e.touches[0]; touch = e.touches.length === 1 ? { x: t.clientX, y: t.clientY, h: null } : null; }, { passive: true });
    b.addEventListener("touchmove", (e) => {
      if (!touch || e.touches.length > 1) return;
      const t = e.touches[0], dx = Math.abs(t.clientX - touch.x), dy = Math.abs(t.clientY - touch.y);
      if (touch.h === null && Math.max(dx, dy) >= 5) touch.h = dx > dy;
      if (touch.h && e.cancelable) e.preventDefault();
    }, { passive: false });
    b.addEventListener("touchend", () => { touch = null; }); b.addEventListener("touchcancel", () => { touch = null; });
    b.addEventListener("click", (e) => { if (performance.now() - dragEnd < 400) { e.stopPropagation(); e.preventDefault(); } }, true); // un glissement n'ouvre pas « Balade ? »
    b.addEventListener("wheel", (e) => {
      if (Math.abs(e.deltaX) <= Math.abs(e.deltaY)) return;
      e.preventDefault();
      if (performance.now() < wheelLock) return;
      wheelSum += e.deltaX;
      if (Math.abs(wheelSum) > 40) { go(cur + Math.sign(wheelSum)); wheelSum = 0; wheelLock = performance.now() + 600; }
    }, { passive: false });
  });
  root.querySelectorAll(".home-chev").forEach((b) => b.addEventListener("click", () => go(cur + (b.dataset.dir === "prev" ? -1 : 1))));
  return go; // pour d'autres boutons (détail d'un jour : ‹ › du haut)
}

// Défilement continu (07/12/2026) : les deux fenêtres (.home-view) suivent le doigt ensemble, au quart d'heure près ; au lâcher,
// elles se calent sur l'heure entière la plus proche, élan compris. Trackpad : glisser à deux doigts (calé 140 ms après le dernier
// mouvement). Réglette et « Maintenant » : voir buildHome. onOff(o) : décalage affiché. Renvoie go(o).
export function wireHomeStrip(root, off, onOff) {
  const rain = root.querySelector(".home-rain"), views = [...root.querySelectorAll(".home-view")];
  if (!rain?.stripUpdate) return () => {};
  const max = rain.stripMax, n = rain.stripHours, rt = root.querySelector(".home-rtrack"), win = root.querySelector(".home-rwin");
  let cur = Math.max(0, Math.min(max, off)), dragEnd = 0;
  const colW = (v) => v.clientWidth / (HOME_HOURS + PEEK);
  const place = (f, snap) => {
    views.forEach((v) => { v.classList.toggle("is-snapping", snap); v.classList.toggle("is-end", f >= max - 0.01); v.style.setProperty("--off", String(f)); });
    if (win) win.style.left = `${(Math.max(0, Math.min(max, Math.round(f))) / n) * 100}%`; // calée sur les cases, même pendant le glissé
  };
  const go = (o) => {
    cur = Math.max(0, Math.min(max, Math.round(o)));
    const nowBtn = rain.querySelector(".home-now-btn"), hadFocus = nowBtn === document.activeElement;
    place(cur, true); rain.stripUpdate(cur);
    if (hadFocus && nowBtn.hidden) rt?.focus(); // le bouton disparaît : le focus ne se perd pas
    onOff(cur);
  };
  const soft = (f) => (f < 0 ? f * 0.3 : f > max ? max + (f - max) * 0.3 : f); // résistance aux deux bouts
  // Bulle au-dessus de la réglette (12/12/2026, demandé) : pendant un glissé de la réglette ou un balayage de la pluie et des heures.
  const bubble = rt ? rulerBubble(rt.parentNode) : null;
  const tell = (f) => { if (!bubble) return; const k = Math.max(0, Math.min(max, Math.round(f))), t = rain.stripBubble(k); bubble.show(t.main, t.sub, (k + HOME_HOURS / 2) / n); };
  place(cur, false);
  views.forEach((v) => {
    let d = null;
    v.addEventListener("pointerdown", (e) => { if (e.button) return; const t = performance.now(); d = { x: e.clientX, y: e.clientY, c: colW(v), on: false, id: e.pointerId, lx: e.clientX, lt: t, vx: 0 }; });
    v.addEventListener("pointermove", (e) => {
      if (!d || e.pointerId !== d.id) return;
      const dx = e.clientX - d.x;
      if (!d.on) {
        if (Math.abs(e.clientY - d.y) > 10 && Math.abs(e.clientY - d.y) > Math.abs(dx)) { d = null; return; } // geste vertical : pas un glissement
        if (Math.abs(dx) <= 6) return;
        d.on = true; try { v.setPointerCapture(e.pointerId); } catch { /* pointeur déjà relâché */ }
      }
      const t = performance.now(); d.vx = (e.clientX - d.lx) / Math.max(1, t - d.lt); d.lx = e.clientX; d.lt = t;
      const f = soft(cur - dx / d.c); place(f, false); tell(f);
    });
    const end = (e) => {
      if (!d) return;
      const { x, c, on, vx } = d; d = null;
      if (on) { dragEnd = performance.now(); bubble?.hide(); go(cur - (e.clientX - x) / c - (vx * 180) / c); }
    };
    v.addEventListener("pointerup", end); v.addEventListener("pointercancel", end);
    // iPhone : même règle que wireHomePages (sens décidé aux 5 premiers px ; horizontal = la fenêtre ne défile pas pendant le geste).
    let touch = null;
    v.addEventListener("touchstart", (e) => { const t = e.touches[0]; touch = e.touches.length === 1 ? { x: t.clientX, y: t.clientY, h: null } : null; }, { passive: true });
    v.addEventListener("touchmove", (e) => {
      if (!touch || e.touches.length > 1) return;
      const t = e.touches[0], dx = Math.abs(t.clientX - touch.x), dy = Math.abs(t.clientY - touch.y);
      if (touch.h === null && Math.max(dx, dy) >= 5) touch.h = dx > dy;
      if (touch.h && e.cancelable) e.preventDefault();
    }, { passive: false });
    v.addEventListener("touchend", () => { touch = null; }); v.addEventListener("touchcancel", () => { touch = null; });
    v.addEventListener("click", (e) => { if (performance.now() - dragEnd < 400) { e.stopPropagation(); e.preventDefault(); } }, true); // un glissement n'ouvre pas « Balade ? »
    let ws = 0, wt = 0;
    v.addEventListener("wheel", (e) => {
      if (Math.abs(e.deltaX) <= Math.abs(e.deltaY)) return;
      e.preventDefault();
      ws += e.deltaX; const f = soft(cur + ws / colW(v)); place(f, false); tell(f);
      clearTimeout(wt); wt = setTimeout(() => { const f = cur + ws / colW(v); ws = 0; bubble?.hide(); go(f); }, 140);
    }, { passive: false });
  });
  if (rt) {
    const fromX = (x) => { const r = rt.getBoundingClientRect(); return Math.max(0, Math.min(max, ((x - r.left) / r.width) * n - HOME_HOURS / 2)); };
    let rd = false;
    const drag = (x) => { const f = fromX(x); place(f, false); tell(f); };
    rt.addEventListener("pointerdown", (e) => { if (e.button) return; rd = true; try { rt.setPointerCapture(e.pointerId); } catch { /* idem */ } drag(e.clientX); });
    rt.addEventListener("pointermove", (e) => { if (rd) drag(e.clientX); });
    const up = (e) => { if (rd) { rd = false; bubble.hide(); go(fromX(e.clientX)); } };
    rt.addEventListener("pointerup", up); rt.addEventListener("pointercancel", up);
    rt.addEventListener("keydown", (e) => {
      const k = { ArrowRight: 1, ArrowUp: 1, ArrowLeft: -1, ArrowDown: -1, PageUp: HOME_HOURS, PageDown: -HOME_HOURS }[e.key];
      const to = k ? cur + k : e.key === "Home" ? 0 : e.key === "End" ? max : null;
      if (to !== null) { e.preventDefault(); go(to); }
    });
  }
  rain.querySelector(".home-now-btn")?.addEventListener("click", () => go(0));
  return go;
}

// Fenêtre « i » : légende technique. Rubriques { title, note, rows: [{ sym, text, sub }] } (sym : clé de SYMBOLS), puis notes [sujet, texte] de l'accordéon.
export function homeLegend(data, steps) {
  const time = data?.current?.time?.slice(11, 16), full = `${num2(MINI_MM_FULL / 4)}\u00a0mm`;
  return {
    sections: [
      { title: "Situation actuelle", note: `valeurs de modèle${time ? `, ${time}` : ""}`, rows: [
        { sym: "temp", text: "Température de l'air et ressenti, au lieu de l'écran", sub: "Toucher l'icône du ciel\u00a0: carte, calque «\u00a0Pluie\u00a0» allumé." },
        { sym: "baro", text: "Pression au niveau de la mer, station la plus proche", sub: "«\u00a0≈\u00a0»\u00a0: valeur de modèle. Ouvre le baromètre." },
        { sym: "trend", text: "Tendance sur 3\u00a0h environ\u00a0: hausse, stabilité, baisse" },
        { sym: "wind", text: "Vent actuel\u00a0: vitesse, rafales, direction d'où il vient", sub: "Girouette\u00a0: pointe vers où va le vent, nord en haut. Petite girouette des heures\u00a0: direction à l'heure dite. Toucher la pastille du vent\u00a0: carte, calque «\u00a0Vent\u00a0» allumé." } ] },
      { title: "Pluie par quart d'heure ou par heure", note: "24 heures, 4 à la fois", rows: [
        { sym: "bars", text: `Échelle fixe\u00a0: barre pleine = ${MINI_MM_FULL}\u00a0mm/h (${full} par quart d'heure)`, sub: "Grise\u00a0: 0\u00a0mm. Rouge\u00a0: échelle dépassée. Violette\u00a0: il neige (au moins 0,1\u00a0cm par heure, pluie mêlée comprise)\u00a0; même code sur toutes les barres de pluie de l'appli, comme sur le radar. «\u00a0—\u00a0»\u00a0: donnée absente. Quatre barres fines dans l'heure\u00a0: vrais quarts d'heure (Météo-France, en France, sur environ 5\u00a0h). Un seul bloc large\u00a0: seule la pluie de l'heure est connue, ou l'heure est sèche." },
        { sym: "risk", text: `«\u00a0Sec, mais pluie possible\u00a0»\u00a0: cumul prévu nul, probabilité d'au moins ${RISK_PCT}\u00a0% dans l'une des 4\u00a0heures affichées`, sub: `«\u00a0probable\u00a0» à partir de ${LIKELY_PCT}\u00a0%. «\u00a0Sec\u00a0» seulement avec 0\u00a0mm à chaque quart d'heure et aucune bruine annoncée\u00a0; sinon «\u00a0Au plus quelques gouttes\u00a0».` }] },
      { title: "Prévision horaire", note: "24 prochaines heures, 4 à la fois", rows: [
        { sym: "swipe", text: "Réglette des 24\u00a0heures, sous les heures\u00a0: une case par heure, les 4\u00a0heures affichées en bleu, une heure écrite toutes les 3\u00a0h, le trait = minuit", sub: "Balayer la pluie ou les heures les fait défiler ensemble, heure par heure\u00a0; toucher ou faire glisser la réglette aussi. Le début de l'heure suivante dépasse à droite. Au-dessus du titre de la pluie, en bleu, la place de ces 4\u00a0heures\u00a0: «\u00a0Maintenant, jusqu'à 15:00\u00a0», «\u00a0Dans 3\u00a0h\u00a0: de 14:00 à 18:00\u00a0», «\u00a0Dans 15\u00a0h\u00a0: demain de 02:00 à 06:00\u00a0»\u00a0; «\u00a0↺ Maintenant\u00a0» y revient. Partie déjà passée de l'heure en cours\u00a0: pâlie. Heures du lendemain\u00a0: «\u00a0demain\u00a0» au-dessus de l'heure." },
        { sym: "hour", text: "Colonne «\u00a016\u00a0h\u00a0»\u00a0: de 16\u00a0h à\u00a017\u00a0h. Température et direction du vent à 16\u00a0h\u00a0; ciel, précipitations, probabilité et rafales de 16\u00a0h à\u00a017\u00a0h", sub: "Ciel\u00a0: pluie, bruine ou neige si l'heure en annonce, sinon le ciel le plus fréquent de ses quatre quarts d'heure. Toucher la colonne (n'importe où) ouvre «\u00a0Balade\u00a0?\u00a0» pour un départ à cette heure-là, qui montre donc les mêmes valeurs (première colonne\u00a0: départ maintenant)." },
        { sym: "mm", text: "Cumul de précipitations", sub: `Jauge à gauche\u00a0: pleine à ${MINI_MM_FULL}\u00a0mm, rouge au-delà, vide à 0\u00a0mm.` },
        { sym: "prob", text: "Probabilité de précipitations", sub: "Seuil\u00a0: au moins 0,1\u00a0mm dans l'heure. «\u00a0selon ECMWF\u00a0» à la place de la barre\u00a0: de la pluie est annoncée par un autre modèle (Météo-France), mais la probabilité, d'ECMWF, reste sous 30\u00a0%." },
        { sym: "gust", text: "Rafale maximale, en km/h" },
        { sym: "tone", text: "Couleur de la pastille de l'heure\u00a0: verdict de «\u00a0Balade\u00a0?\u00a0» pour un départ au début de l'heure (première colonne\u00a0: maintenant), comme dans le tableau des 24\u00a0heures", sub: "Vert\u00a0: sec. Jaune\u00a0: quelques gouttes, pluie possible ou, maintenant, bruine ou pluie affichée en haut. Orange\u00a0: attendre, averses, conditions difficiles. Rouge\u00a0: pluie, orage, verglas. Blanche\u00a0: pas de verdict (quarts d'heure pas encore lus ou données manquantes)." },
        { sym: "sun", text: "Lever ou coucher du soleil\u00a0: flèche montante orange au lever, descendante bleue au coucher, et son heure exacte dans la pastille, à la place de l'heure de la colonne qui le contient", sub: "Seulement s'il tombe dans les heures affichées\u00a0: un coucher à 16:48 va dans la colonne «\u00a016\u00a0h\u00a0» (de 16\u00a0h à 17\u00a0h)." }] },
      { title: "Soleil", rows: [
        { sym: "sunday", text: "Lever et coucher du soleil", sub: "«\u00a0à\u00a0»\u00a0: à venir\u00a0; «\u00a0depuis\u00a0»\u00a0: déjà passé\u00a0; «\u00a0- dans\u00a0…\u00a0»\u00a0: temps restant avant le prochain, à l'heure réelle, mis à jour chaque minute." },
        { sym: "dusk", text: "Dernière heure avant le coucher", sub: "Barre\u00a0: part du jour écoulée, du lever au coucher." },
        { sym: "moon", text: "Nuit\u00a0: temps écoulé depuis le coucher, jusqu'à minuit", sub: "Le croissant ne montre pas la phase de la lune. Après minuit\u00a0: compte à rebours du lever. Barre bleue\u00a0: nuit qui reste, pleine au coucher, vide au lever." }] },
      { title: "Sur 7 jours", note: "au lieu de l'écran", rows: [
        { sym: "dayname", text: "Couleur de la pastille du jour\u00a0: la journée sera-t-elle belle\u00a0? Seules les heures de jour comptent (du lever au coucher)", sub: "Vert, beau\u00a0: 0\u00a0mm et ciel dégagé à peu nuageux au moins la moitié des heures. Jaune, mitigé\u00a0: gris, ou moins de 1\u00a0mm. Orange, médiocre\u00a0: 1 à 5\u00a0mm, ou pluie (même faible) plus de la moitié des heures, ou rafales d'au moins 75\u00a0km/h. Rouge, moche\u00a0: 5\u00a0mm ou plus, ou pluie plus de la moitié des heures avec au moins 1\u00a0mm, ou orage, ou ressenti de 35° et plus ou de −10° et moins. La pluie de la nuit ne compte pas\u00a0: le «\u00a0i\u00a0» à droite du titre l'explique. Toucher la ligne ouvre le détail du jour (nuit, matin, après-midi, soir)." },
        { sym: "night", text: "Sous la pastille\u00a0: pluie (croissant bleu) ou neige (croissant violet) quand le soleil est couché", sub: "Une même nuit peut apparaître sur deux jours, avant et après minuit. Affiché seulement si, une fois comptés, ces mm auraient donné une couleur moins bonne." },
        { sym: "dayred", text: "Fond rouge plein\u00a0: jour hors du commun, qui l'emporte sur la couleur de la journée", sub: `Seuils\u00a0: ≥\u00a0${EXTREME.rain}\u00a0mm jusqu'à J+3, ≥\u00a0${EXTREME.hot}\u00a0°C, ≤\u00a0−${num0(-EXTREME.cold)}\u00a0°C, rafales ≥\u00a0${EXTREME.gust}\u00a0km/h\u00a0; expliqué en tête du détail.` },
        { sym: "minmax", text: "Température minimale / maximale du jour" },
        { sym: "mmday", text: "Cumul du jour (de 0\u00a0h à minuit), puis probabilité horaire maximale du jour", sub: `Jauge à gauche\u00a0: pleine à ${WEEK_MM_FULL}\u00a0mm, rouge au-delà, vide à 0\u00a0mm. «\u00a0selon ECMWF\u00a0» sous le %\u00a0: Météo-France annonce de la pluie ce jour-là, mais la probabilité, d'ECMWF, reste sous 30\u00a0%. Trait épais entre deux jours\u00a0: dès J+4, fiabilité en baisse, mm peu fiables («\u00a0i\u00a0» à droite du titre).` },
        { sym: "wind", text: "Vent max et rafales max du jour, en km/h", sub: "Girouette\u00a0: direction dominante du jour\u00a0; la pointe va où va le vent. ⚠\u00a0: rafales inférieures au vent, écart de la source, non corrigé." }] },
      { title: "Boutons", note: "détails dans le mode d'emploi", rows: [
        { sym: "refresh", text: "Actualiser\u00a0: relire la météo (et, sur Ici, la position)" },
        { sym: "switch", text: "Passer d'Ici à Ailleurs, et retour", sub: "Dessous, en petit\u00a0: le lieu que l'autre écran montrera." },
        { sym: "star", text: "Ailleurs\u00a0: le nom du lieu, en haut, ouvre «\u00a0Choisir un lieu\u00a0»", sub: "Recherche d'une ville, favoris ★ en tête, Mes lieux, lieux proposés." },
        { sym: "week", text: "Aller aux 7 jours", sub: "L'écran défile jusqu'à la carte des 7 jours. Une fois dessus, le même bouton devient une flèche ↑ et ramène en haut." },
        { sym: "walk", text: "«\u00a0Balade\u00a0?\u00a0»\u00a0: faut-il partir maintenant, ou à une autre heure\u00a0?" },
        { sym: "map", text: "Carte plein écran", sub: "Nuages, pluie et vent prévus, radar, fonds relief et satellite, stations d'aéroport." },
        { sym: "top", text: "Revenir en haut de l'écran", sub: "Le bouton «\u00a07\u00a0», une fois sur les 7 jours. En défilant, une ligne fixe garde le lieu, le ciel, la température, ↻ et «\u00a0i\u00a0»." }] },
      { title: "Valeurs signalées", note: "hors vigilance officielle", rows: [
        { sym: "red", text: `Hors du commun\u00a0: ≥\u00a0${EXTREME.hot}\u00a0°C, ≤\u00a0−${num0(-EXTREME.cold)}\u00a0°C, rafales ≥\u00a0${EXTREME.gust}\u00a0km/h` },
        { sym: "alert", text: `Orage, rafales ≥\u00a0${GUST_WARN}\u00a0km/h ou jour hors du commun` }] },
    ],
    notes: [
      ...(data ? [["Modèles", homeSources(data, steps ?? [])]] : []),
      ["Quarts d'heure", "heures issues d'un modèle, non d'un radar, d'où «\u00a0vers\u00a0»."],
      ["«\u00a0Au plus quelques gouttes\u00a0»", "bruine ou gouttes prévues, cumul négligeable («\u00a0quelques flocons\u00a0» s'il neige). Avec une probabilité d'au moins 30\u00a0%\u00a0: «\u00a0Quelques gouttes, pluie possible\u00a0», ou «\u00a0probable\u00a0» dès 70\u00a0%."],
      ["Probabilité", "maille d'environ 9\u00a0km\u00a0; une bruine fine peut lui échapper. Indépendante du cumul, souvent issue d'un autre modèle."],
    ],
  };
}

// Symboles de la légende, tels qu'ils apparaissent à l'écran. Un dessin est masqué aux lecteurs d'écran (la définition suffit).
const draw = (...parts) => hidden(el("span", "hl-sym", ...parts)), text = (t) => el("span", "hl-sym is-text", t);
const track = (pct, over, snow = false) => { const b = el("i", `home-bar${over ? " is-over" : snow ? " is-snow" : ""}`), t = el("span", "home-track", pct ? b : null); b.style.height = `${pct}%`; return t; };
const SYMBOLS = {
  temp: () => { const s = text("4°"); s.classList.add("is-big"); return s; },
  bars: () => draw(track(0), track(45), track(60, false, true), track(100, true)),
  risk: () => { const s = draw("?"); s.classList.add("is-big"); return s; },
  hour: () => draw(el("span", "home-h-pill tone-green", "16\u00a0h")), mm: () => text("1,1\u00a0mm"), gust: () => text("raf.\u00a035"),
  prob: () => { const s = text("88\u00a0%"); s.append(probBar(88)); return s; },
  sun: () => { const s = draw(...[["rise", "08:05", "yellow"], ["set", "16:48", "green"]].map(([kind, time, t]) => el("span", `home-h-pill tone-${t}`, sunMark({ kind, time })))); s.classList.add("is-stack"); return s; },
  tone: () => { const s = draw(...["green", "yellow", "orange", "red"].map((t) => el("span", `home-h-pill tone-${t}`, "9\u00a0h"))); s.classList.add("is-tones"); return s; },
  baro: () => { const s = draw(); s.innerHTML = '<svg class="mini-svg hl-baro" viewBox="0 0 24 24" focusable="false"><use href="#ico-baro"/></svg>'; return s; },
  trend: () => draw(trendSign("up"), trendSign("steady"), trendSign("down")),
  wind: () => draw(vane(250)),
  swipe: () => { const s = draw(); s.innerHTML = '<span class="hl-ruler"><i></i></span>'; return s; }, // réglette des 24 heures en petit
  sunday: () => draw(el("span", "sun sun-rise"), el("span", "sun sun-set")),
  dusk: () => { const s = text("43\u00a0min"); s.classList.add("is-dusk"); return s; },
  moon: () => { const s = draw(); s.innerHTML = MOON; s.classList.add("is-moon"); return s; },
  map: () => { const s = draw(); s.innerHTML = '<svg class="mini-svg hl-baro" viewBox="0 0 24 24" focusable="false"><path d="M9 4 3.5 6v14L9 18l6 2 5.5-2V4L15 6 9 4zM9 4v14M15 6v14"/></svg>'; return s; },
  red: () => { const s = text("105"); s.classList.add("is-red"); s.prepend(said("En rouge, comme ")); return s; },
  dayname: () => { const s = draw(...["green", "yellow", "orange", "red"].map((t) => el("span", `home-h-pill tone-${t}`, "lun"))); s.classList.add("is-tones"); return s; },
  night: () => { const s = draw(nightMark({ snow: false, text: "pluie" }), nightMark({ snow: true, text: "neige" })); s.classList.add("is-stack"); return s; },
  dayred: () => draw(el("span", "day-open day-alert", "lun 07/12")), minmax: () => text("2°\u00a0/\u00a06°"),
  mmday: () => { const s = text("1\u00a0mm"); s.append(el("span", "", "44\u00a0%")); return s; },
  alert: () => { const s = el("span", "hl-sym", el("span", "hl-frame", said("Encadré jaune"))); return s; },
  refresh: () => { const s = draw(); s.innerHTML = '<svg class="mini-svg hl-baro" viewBox="0 0 24 24" focusable="false"><path d="M20 12a8 8 0 1 1-2.6-5.9M20 4v5h-5"/></svg>'; return s; },
  switch: () => { const s = text("Ici"); s.append(el("span", "", "Ailleurs")); return s; },
  star: () => { const s = draw("★"); s.insertAdjacentHTML("beforeend", '<svg class="mini-svg hl-baro" viewBox="0 0 24 24" focusable="false"><circle cx="10.5" cy="10.5" r="6"/><path d="M15 15l5 5"/></svg>'); return s; },
  week: () => { const s = draw(); s.innerHTML = '<svg class="mini-svg ico-week hl-baro" viewBox="0 0 24 24" focusable="false"><rect x="3.5" y="5" width="17" height="15.5" rx="2.5"/><path d="M3.5 9.5h17M8 3v4M16 3v4"/><text x="12" y="18.3" text-anchor="middle">7</text></svg>'; return s; }, // bouton « 7 jours »
  walk: () => { const s = draw(); s.innerHTML = '<svg class="ico-walk hl-baro" viewBox="0 0 24 24" focusable="false"><use href="#ico-walk"/></svg>'; return s; },
  top: () => { const s = text("↑"); s.classList.add("is-big"); return s; }, // bouton « 7 jours » une fois sur les 7 jours (13/12/2026)
};
export function buildLegend(sections) {
  const out = document.createDocumentFragment();
  for (const s of sections) out.append(
    el("h3", "hl-title", s.title, s.note ? el("span", "", s.note) : null),
    el("ul", "hl-rows", ...s.rows.map((r) => el("li", "", SYMBOLS[r.sym](), el("span", "hl-text", r.text, r.sub ? el("span", "hl-sub", r.sub) : null)))));
  return out;
}
