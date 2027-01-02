// Fenêtre « Balade ? » : lit la pluie, la neige et le contexte à 15 minutes au lieu de l'écran (walk.js) et affiche le verdict.
// Plein écran (07/12/2026) : réglette des 24 heures de départ et glissement latéral, d'heure en heure. Tout le texte est écrit par textContent.
import { bestSlots, LEVEL_TONE, hourVerdicts, remarkTopics, fetchNextHour, walkAdvice, walkSources, walkWeather, walkHours, snowSummary, isSnowCm, isSnowStep, walkCells, walkSums, walkAhead, hourlyAt, probDisagree, mmPerHour, MAX_OFFSET_H, STEP_MS, SNOW_CM_PER_MM, GUST_WARN, WalkError } from "./walk.js?v=956ec484";
import { stormParts, precipParts } from "./observation.js?v=a48f589b";
import { formatCoords } from "./geo.js?v=31895dff";
import { modelShort } from "./weather-provider.js?v=34bc15bf";
import { ageText, aheadPhrase, durationText, rulerCells, rulerTicks, rulerBubble, DUSK_SOON_MIN, isExtremeGust } from "./home.js?v=e149c2c9";
import { fetchHumNormals, normFromCache, normIntoCache, readNormStore, saveNormStore, humVerdict, HUM_WORDS } from "./humnorm.js?v=fb028f12";
import { EXTREME, MINI_MM_FULL, RISK_PCT, LIKELY_PCT, foldTip, weatherInfo, windFrom, windShort, vane, num0, fillBackName } from "./weather-render.js?v=2506e362";

// Échelle de la frise : la même que la barre de pluie du tableau « Lieu actuel » (pleine à 3 mm dans l'heure),
// soit 0,75 mm par quart d'heure ; au-delà, bâton plein et rouge (choix de l'utilisateur, 22/11/2026).
const FULL_MMH = MINI_MM_FULL;

const ICON = { go: null, // « go » : icône du marcheur de l'appli (#ico-walk), plus l'emoji 🚶 (lexique, 28/11/2026)
  caution: "⚠️", short: "⏳", light: "🌂", wait: "⏸️", shower: "🌦️", mixed: "🌧️", no: "☔", storm: "⛈️", ice: "🧊", unknown: "❓" };
const CACHE_MS = 5 * 60 * 1000;
const HOUR_MS = 60 * 60 * 1000;
const nf1 = new Intl.NumberFormat("fr-FR", { maximumFractionDigits: 1 });
const nf2 = new Intl.NumberFormat("fr-FR", { maximumFractionDigits: 2 });
const el = (tag, cls, text) => { const e = document.createElement(tag); if (cls) e.className = cls; if (text !== undefined) e.textContent = text; return e; };

// Tuile de pluie (16/12/2026, maquette maquettes/balade-pluie-compacte.html, choix C2 ; avant : l'heure du départ seule, en grand, vide presque
// toujours) : l'heure du départ en plus large, encadrée de bleu, puis les 4 suivantes plus pâles. Quatre bâtons étroits si les quarts d'heure
// sont réels, un bloc sinon (walkAhead) ; plein à 3 mm/h, rouge au-delà, violet = neige. Chiffres : les mm de chaque quart d'heure sous
// l'heure du départ (total à côté de son heure), ceux de l'heure entière ailleurs. Départ en cours d'heure : la partie écoulée est pâlie.
function aheadTile(hours, fmtTime) {
  const wrap = el("div", "walk-ahead"), mmText = (v) => (v === null ? "—" : `${nf1.format(v)}\u00a0mm`), short = (v) => (v === null || v === undefined ? "—" : nf1.format(v));
  wrap.setAttribute("role", "img");
  wrap.setAttribute("aria-label", `Pluie prévue : ${hours.map((h) => `de ${fmtTime(h.from)} à ${fmtTime(h.to)}, ${h.mm === null ? "inconnue" : `${nf1.format(h.mm)} mm`}${h.block ? "" : ` (par quart d'heure : ${h.quarters.map((q) => short(q.mm)).join(", ")})`}`).join(" ; ")}`);
  const fill = (mmh, snowy) => {
    const bar = el("div", `walk-bar${mmh > FULL_MMH ? " is-over" : snowy ? " is-snow" : ""}`);
    bar.style.height = `${mmh > 0 ? Math.max(8, Math.min(100, (mmh / FULL_MMH) * 100)) : 0}%`;
    return bar;
  };
  hours.forEach((h, i) => {
    const hour = `${Number(fmtTime(h.from).slice(0, 2))}\u00a0h`, detail = i === 0 && !h.block;
    const col = el("div", `walk-ah${i === 0 ? " is-dep" : ""}`), name = el("span", `walk-ah-h${fmtTime(h.from) === "00:00" ? " is-mid" : ""}`, hour), box = el("div", "walk-ah-box");
    if (detail) name.append(" ", el("b", "", mmText(h.mm)));
    if (h.block) { const b = el("i"); b.append(fill(h.mm, isSnowCm(h.snow))); box.append(b); }
    else for (const q of h.quarters) { const b = el("i"); if (q.mm !== null) b.append(fill(mmPerHour(q.mm), isSnowStep(q))); box.append(b); }
    if (h.past > 0) { const p = el("u"); p.style.width = `${h.past * 100}%`; box.append(p); }
    col.title = `De ${fmtTime(h.from)} à ${fmtTime(h.to)} : ${mmText(h.mm)}`;
    col.append(name, box);
    if (detail) { const q = el("div", "walk-ah-q"); h.quarters.forEach((x) => q.append(el("b", x.mm > 0 ? "" : "is-dry", short(x.mm)))); col.append(q); }
    else col.append(el("b", `walk-ah-mm${h.mm > 0 ? "" : " is-dry"}`, mmText(h.mm)));
    wrap.append(col);
  });
  return wrap;
}

// Ligne « température et vent » sous le verdict (07/12/2026, maquette maquettes/balade-plein-ecran.html) : ciel et température au départ,
// ressenti le plus bas, vent et rafales max de l'heure, direction d'où vient le vent. Valeur absente : « — ».
// Tuile météo de Balade (08/12/2026, maquette maquettes/balade-marcheur.html, variante A, deux tuiles) : ligne 1 = ciel, température au
// départ, mot du ciel, thermomètre + ressenti le plus bas de l'heure ; ligne 2 = girouette, vent max et rafales max de l'heure, direction
// abrégée au départ (« SO » ; le lecteur d'écran dit « vent du sud-ouest »). L'humidité est dans la tuile suivante (humProbTile).
const THERMO = '<svg class="walk-wx-thermo" viewBox="0 0 24 24" aria-hidden="true" focusable="false"><path d="M10 4.5a2 2 0 0 1 4 0v9.3a4 4 0 1 1-4 0z"/><path d="M12 10v6"/><circle cx="12" cy="17.2" r="1.3"/></svg>';
// nowCode (02/01/2027) : départ maintenant, le ciel est celui du haut d'Ici / Ailleurs, pas celui du quart d'heure suivant.
function weatherLine(steps, nowCode = null) {
  const w0 = walkWeather(steps), w = { ...w0, code: nowCode ?? w0.code }, tile = el("div", "walk-wx");
  const sky = w.code === null ? null : weatherInfo(w.code, w.day === 0);
  const r1 = el("div", "walk-wx-row"), r2 = el("div", "walk-wx-row");
  const ico = el("span", "walk-wx-ico", sky ? sky.icon : "·");
  ico.setAttribute("aria-hidden", "true");
  const t = el("span", "walk-wx-t", w.temp === null ? "—" : `${num0(w.temp)}°`);
  t.setAttribute("aria-label", `${sky ? `${sky.label}, ` : ""}${w.temp === null ? "température inconnue" : `${num0(w.temp)} degrés au départ`}`);
  const feel = el("span", "walk-wx-feel");
  feel.append("ressenti ", el("b", "", w.feels === null ? "—" : `${num0(w.feels)}°`));
  // Deux moitiés égales séparées d'un trait (14/12/2026, demandé ; dessin de la tuile humidité | probabilité) :
  // à gauche le ciel (icône + libellé), à droite le thermomètre, la température et le ressenti.
  r1.classList.add("walk-wx-split");
  const left = el("span", "walk-wx-half"), right = el("span", "walk-wx-half"), sep = el("span", "walk-wx-sep");
  sep.setAttribute("aria-hidden", "true");
  left.append(ico);
  if (sky) { const lab = el("span", "walk-wx-lab", sky.label); lab.setAttribute("aria-hidden", "true"); left.append(lab); }
  const thermo = el("span", "walk-wx-th"); thermo.innerHTML = THERMO; // texte fixe du code
  right.classList.add("walk-wx-temp"); // une seule ligne à 402 px ; 7 caractères et plus (« -9° » et « -14° ») : un cran plus petit
  right.classList.toggle("is-long", t.textContent.length + feel.querySelector("b").textContent.length >= 7);
  right.append(thermo, t, feel);
  r1.append(left, sep, right);
  // Deux moitiés comme la ligne du ciel (14/12/2026, demandé) : à gauche la girouette et « vent de SO » (abrégé : « vent du sud-ouest »
  // ne tient pas à côté de la girouette dans une demi-tuile à 402 px ; en toutes lettres pour le lecteur d'écran et l'infobulle),
  // à droite « max 16 km/h raf. 35 », un seul texte.
  const from = windFrom(w.dir);
  r2.classList.add("walk-wx-split");
  const wl = el("span", "walk-wx-half"), wr = el("span", "walk-wx-half"), wsep = el("span", "walk-wx-sep");
  wsep.setAttribute("aria-hidden", "true");
  const dir = el("b", "", windShort(w.dir) ?? "—");
  dir.setAttribute("aria-label", from ? from.replace(/^(du|de l'|d')\s?/, "") : "inconnue");
  const dirTxt = el("span", "walk-wx-dir"); dirTxt.append("vent de\u00a0", dir); dirTxt.title = from ? `Vent ${from}` : "Direction inconnue";
  wl.append(vane(w.dir) ?? el("span", "walk-wx-novane"), dirTxt);
  const nums = el("span", "walk-wx-w");
  nums.append(el("span", "walk-wx-m", "max"), "\u00a0", el("b", "", `${num0(w.wind)}\u00a0km/h`), " ", el("span", "walk-wx-m", "raf."), "\u00a0", el("b", "", num0(w.gust))); // coupure seulement avant « raf. »
  wr.append(nums);
  r2.append(wl, wsep, wr);
  tile.append(mapTap(r1, "rain"), mapTap(r2, "wind"));
  return tile;
}

// Fenêtre « Les 24 prochaines heures » (07/12/2026, 12 heures ; 24 depuis le 12/12/2026, comme l'écran et les réglettes) : ouverte par la pastille « 24 h » de l'écran.
// Une ligne par heure (walkHours) : heure (pastille jaune de jour, bleutée de nuit, « demain » sur la première heure du lendemain), ciel,
// température et ressenti, pluie (barre pleine à 3 mm, rouge au-delà ; neige en cm), probabilité, girouette + vent max + rafales max.
// Lever ou coucher du soleil : une ligne à part, après l'heure qui le contient (getSun). En bas : seuils et modèles.
// « Meilleur moment » (13/12/2026, maquette maquettes/quand-sortir.html ; demandé : accordéon replié, première ligne = le verdict seul) :
// bestSlots sur la couleur de chaque ligne ; dedans, la raison, la plage suivante, la légende des couleurs et la limite de fiabilité.
const TONE_WORD = { green: "sec", yellow: "quelques gouttes ou pluie possible" }, capFirst = (t) => t.charAt(0).toUpperCase() + t.slice(1);
function bestBox(hours, { fmtTime, isTomorrow, getSun }) {
  const now = Date.now();
  const best = bestSlots(hours.map((h) => ({ start: h.start, tone: h.tone, day: h.day, sun: getSun(h.end) })), 2, now);
  const hr = (ms) => { const t = fmtTime(ms); return t.endsWith(":00") ? `${Number(t.slice(0, 2))}\u00a0h` : t; }; // « 15:27 » : vrai lever ou coucher du soleil
  // 13/12/2026 (constaté par l'utilisateur : « Ensuite : 17 h – 9 h » alors que cette plage commençait maintenant) : la première heure
  // s'écrit « maintenant », la fin prend « demain » si elle tombe le lendemain, et la seconde plage est dite « D'ici là » quand elle
  // vient avant la meilleure (le classement met le jour avant la nuit, pas l'ordre des heures).
  const range = (g) => {
    const a = g.from <= now ? "maintenant" : `${isTomorrow(g.from) ? "demain " : ""}${hr(g.from)}`;
    const b = `${isTomorrow(g.to) && !isTomorrow(g.from) ? "demain " : ""}${hr(g.to)}`;
    return `${a}\u00a0–\u2060\u00a0${b}`; // \u2060 : la plage ne se coupe pas après le tiret (« 9 h – » / « 17 h » à 402 px)
  };
  const why = (g) => `${TONE_WORD[g.tone]}${g.night ? ", mais de nuit" : ", de jour"}`;
  const box = el("details", `walk-verdict w12-best is-${best.length ? (best[0].tone === "green" ? "go" : "light") : "unknown"}`);
  const sum = el("summary");
  box.append(sum);
  sum.append(el("h3", "walk-title", best.length ? `Meilleur moment\u00a0: ${range(best[0])}` : "Pas de bon moment dans les 24\u00a0h"));
  const body = el("div", "w12-best-in");
  if (best.length) body.append(el("p", "", `${capFirst(why(best[0]))}.`));
  else body.append(el("p", "", "Aucune heure sèche ni presque sèche : toutes annoncent de la pluie, des averses ou un risque à attendre."));
  if (best[1]) body.append(el("p", "w12-other", `${best[1].from < best[0].from ? "D'ici là" : "Ensuite"}\u00a0: ${range(best[1])}, ${why(best[1])}.`));
  const key = el("p", "w12-key");
  for (const [tone, word] of [["green", "sec"], ["yellow", "quelques gouttes, pluie possible"], ["orange", "attendre, averses"], ["red", "pluie, orage, verglas"]])
    { const s = el("span"); s.append(el("i", `w12-dot tone-${tone}`), word); key.append(s); }
  // 13/12/2026 (demandé : « ce baratin bouffe une bonne partie de l'écran ») : l'explication derrière un « i » au bout de la légende.
  // Même jour (demandé) : un paragraphe par couleur, qui dit exactement comment walkAdvice (walk.js) l'attribue. Mots et seuils à tenir
  // à jour avec walkAdvice, rainLevel (WET_MM, LIGHT_MMH), RISK_PCT, HEAT_DANGER, COLD_DANGER, GUST_DANGER et LEVEL_TONE.
  const help = el("div", "muted small w12-key-help");
  // Même jour (demandé : « les critères objectifs d'attribution avec des données chiffrées… avec des tirets, structurés, indentés ») :
  // listes imbriquées, seuils de walkAdvice (walk.js) : WET_MM 0,1 mm / 15 min, LIGHT_MMH 1 mm/h, 30 min (short), RISK_PCT 30,
  // HEAT_DANGER 35, COLD_DANGER −10, GUST_DANGER 75, verglaçante dès 0,05 mm, neige WET_SNOW_CM 0,1 cm, LIGHT_SNOW_CMH 1 cm/h.
  // À tenir à jour si ces règles changent.
  const list = (items) => { const ul = el("ul"); for (const it of items) { const li = el("li"); if (Array.isArray(it)) { li.append(it[0], list(it[1])); } else li.append(it); ul.append(li); } return ul; };
  help.append(el("p", "", "Verdict de Balade pour un départ à cette heure, sur les quarts d'heure qui suivent. Un quart d'heure est pluvieux à partir de 0,1\u00a0mm (0,4\u00a0mm/h)."));
  for (const [tone, name, items] of [
    ["green", "Vert", ["aucun quart d'heure pluvieux (moins de 0,1\u00a0mm chacun)", "ni bruine ni gouttes annoncées", "probabilité de pluie de l'heure sous 30\u00a0%", ["rien de dangereux :", ["ressenti entre −10° et 35° (exclus)", "rafales sous 75\u00a0km/h"]]]],
    ["yellow", "Jaune", [["aucun quart d'heure pluvieux, mais :", ["bruine ou gouttes annoncées", "ou probabilité de 30\u00a0% ou plus", "ou (première heure) bruine, pluie ou neige affichée en haut de l'écran Ici ou Ailleurs", "ou (première heure) pluie signalée par une station d'aéroport proche"]], "ou pluie faible seulement : moins de 1\u00a0mm/h (0,25\u00a0mm par quart d'heure) partout", "ou pluie de 1\u00a0mm/h ou plus qui n'arrive qu'après 30\u00a0min ou plus, d'un seul tenant"]],
    ["orange", "Orange", [["pluie de 1\u00a0mm/h ou plus sur au moins un quart d'heure, mais passagère :", ["déjà là, et les 2 derniers quarts d'heure secs", "ou qui arrive dans moins de 30\u00a0min, et les 2 derniers quarts d'heure secs", "ou plusieurs averses séparées par des pauses"]], ["ou pas de pluie, mais un danger :", ["ressenti de 35° ou plus, ou de −10° ou moins", "ou rafales de 75\u00a0km/h ou plus", "ou (première heure) orage ou verglas affiché en haut de l'écran"]]]],
    ["red", "Rouge", ["pluie de 1\u00a0mm/h ou plus qui ne s'arrête pas : un des 2 derniers quarts d'heure pluvieux (déjà là, ou qui arrive dans moins de 30\u00a0min)", "ou orage annoncé par au moins un modèle", "ou pluie ou bruine verglaçante (dès 0,05\u00a0mm par quart d'heure)"]],
  ]) { const h = el("p", "w12-help-h"); h.append(el("i", `w12-dot tone-${tone}`), el("b", "", name)); help.append(h, list(items)); }
  help.append(el("p", "", "Neige : mêmes règles, en cm (0,1\u00a0cm par quart d'heure, faible sous 1\u00a0cm/h)."));
  help.hidden = true;
  const info = el("button", "mini-info-btn", "i");
  info.type = "button"; info.title = "Que veulent dire ces couleurs ?"; info.setAttribute("aria-label", "Explication des couleurs"); info.setAttribute("aria-expanded", "false");
  info.addEventListener("click", () => { help.hidden = !help.hidden; info.setAttribute("aria-expanded", String(!help.hidden)); });
  key.lastElementChild.append(info); // collé au dernier mot : il ne passe pas seul sur une ligne
  body.append(key, help);
  box.append(body);
  return box;
}
// Encadré de la neige au-dessus du tableau (14/12/2026, maquette maquettes/neige-evidence.html, choix B) : « Neige de 20 h à demain 14 h :
// 4,2 cm en tout », une ou deux pauses nommées (« sauf de 21 h à 22 h »), plus de deux : « par intervalles » ; dessous le plus fort.
function snowBox(hours, { fmtTime, isTomorrow }) {
  const s = snowSummary(hours);
  if (!s) return null;
  const now0 = hours[0]?.start;
  let prev = null;
  const at = (ms) => { const t = `${isTomorrow(ms) && (prev === null || !isTomorrow(prev)) ? "demain " : ""}${Number(fmtTime(ms).slice(0, 2))}\u00a0h`; prev = ms; return t; };
  const box = el("p", "w12-snowbox");
  box.setAttribute("role", "note");
  const ico = el("span", "w12-snowbox-ico", "❄️"); ico.setAttribute("aria-hidden", "true");
  const txt = el("span");
  const many = s.pauses.length > 2;
  txt.append(many ? "Neige par intervalles " : "Neige ");
  if (s.from === now0) { prev = s.from; txt.append("dès ", el("b", "", "maintenant"), ", jusqu'à "); }
  else txt.append("de ", el("b", "", at(s.from)), " à ");
  // « demain » écrit une seule fois, au premier moment du lendemain, dans l'ordre de la phrase lue (début, fin, pauses)
  const end = at(s.to);
  if (!many && s.pauses.length) { prev = s.from; const pz = s.pauses.map((p) => `de ${at(p.from)} à ${at(p.to)}`); txt.append(el("b", "", end), `, sauf ${pz.join(" et ")}`); }
  else txt.append(el("b", "", end));
  if (s.open) txt.append(" (et peut-être au-delà)");
  txt.append("\u00a0: ", el("b", "", `${s.partial ? "au moins " : ""}${nf1.format(s.cm)}\u00a0cm`), " en tout");
  // le plus fort, sauf s'il couvre toute la période (il ne dirait rien de plus)
  if (!(s.peak.from === s.from && s.peak.to === s.to)) {
    const pre = isTomorrow(s.peak.from) ? "demain " : ""; // « demain de 8 h à 10 h » plutôt que « de demain 8 h à 10 h »
    prev = pre ? s.peak.from : null;
    const several = s.peak.to - s.peak.from > HOUR_MS;
    txt.append(el("small", "", `Le plus fort\u00a0: ${pre}de ${at(s.peak.from)} à ${at(s.peak.to)} (${nf1.format(s.peak.cm)}\u00a0cm${several ? " par heure" : ""})`));
  }
  box.append(ico, txt);
  return box;
}
function hoursTable(hours, { fmtTime, isTomorrow, getSun }) {
  const grid = el("div", "w12-grid");
  grid.setAttribute("role", "table");
  grid.setAttribute("aria-label", "Les 24 prochaines heures");
  const head = el("div", "w12-row w12-head");
  head.setAttribute("role", "row");
  ["Heure", "Ciel", "Temp.", "Pluie", "Prob.", "Vent max"].forEach((t, i) => { const c = el("span", i === 1 ? "sr-only-cell" : "", i === 1 ? "" : t); c.setAttribute("role", "columnheader"); if (i === 1) c.setAttribute("aria-label", t); head.append(c); });
  grid.append(head);
  let prevTomorrow = false, n = 0, nextSun = true;
  for (const h of hours) {
    // 12/12/2026 (demandé) : fond pâle une ligne sur deux ; toute la ligne ouvre Balade à cette heure (même règle que les heures
    // de l'écran : la première ligne = départ dans l'heure, les suivantes = départ à l'heure écrite)
    const first = n === 0, row = el("div", `w12-row w12-go${n++ % 2 === 0 ? " is-alt" : ""}`);
    row.setAttribute("role", "row");
    if (first) row.dataset.now = "1"; else row.dataset.at = String(h.start); // départ au début du créneau (13/12/2026, choix B)
    const cell = (cls) => { const c = el("div", cls); c.setAttribute("role", "cell"); row.append(c); return c; };
    const tomorrow = isTomorrow(h.start), hourTxt = `${Number(fmtTime(h.start).slice(0, 2))} h`; // heure de début : « 10 h » = de 10 h à 11 h
    // Pastille d'heure teintée par le verdict de Balade pour un départ à cette heure (13/12/2026, maquette maquettes/quand-sortir.html,
    // choix C ; essayés puis abandonnés le même jour : point dans la pastille, point ou barre devant elle (maquettes/verdict-gauche.html) :
    // « la pastille colorée reste le plus lisible, tant pis pour jour / nuit »). Sans verdict : pastille neutre.
    const pill = el("button", `w12-pill tone-${h.tone ?? "none"}`);
    pill.type = "button";
    if (tomorrow && !prevTomorrow) pill.append(el("small", "", "demain"));
    pill.append(hourTxt);
    prevTomorrow = tomorrow;
    pill.setAttribute("aria-label", `${tomorrow ? "demain " : ""}${hourTxt}${h.verdict ? `, ${h.verdict}` : ""} : balade ? ${first ? "départ dans l'heure" : `départ à ${fmtTime(h.start)}`}`);
    pill.title = `${first ? "Balade ? Départ dans l'heure" : `Balade ? Départ à ${fmtTime(h.start)}`}${h.verdict ? ` : ${h.verdict}` : ""}`;
    const c0 = cell("w12-hour"); c0.append(pill);
    c0.title = `De ${fmtTime(h.end - HOUR_MS)} à ${fmtTime(h.end)}`;
    const sky = h.code === null ? null : weatherInfo(h.code, h.day === 0);
    const c1 = cell("w12-sky"); c1.textContent = sky ? sky.icon : "·"; c1.title = sky ? sky.label : "Ciel inconnu"; c1.setAttribute("aria-label", c1.title);
    const c2 = cell("w12-t"); c2.append(el("b", "", h.temp === null ? "—" : `${num0(h.temp)}°`), el("small", "", `ress. ${h.feels === null ? "—" : `${num0(h.feels)}°`}`));
    const c3 = cell("w12-r");
    const mm = h.mm === null ? null : Math.round(h.mm * 10) / 10; // au dixième affiché : pas de barre ni de gras devant « 0 mm »
    const snowy = isSnowCm(h.snow); // même règle que l'encadré de la neige
    const box = el("span", "w12-box"), bar = el("i", mm > FULL_MMH ? "is-over" : snowy ? "is-snow" : ""); // violet = neige, comme sur le radar
    bar.style.height = `${mm > 0 ? Math.max(8, Math.min(100, (mm / FULL_MMH) * 100)) : 0}%`;
    box.append(bar); box.setAttribute("aria-hidden", "true");
    const mmTxt = el("span", "w12-mm");
    mmTxt.append(el("b", mm ? "" : "is-dry", mm === null ? "—" : `${nf1.format(mm)} mm`));
    // Sur deux lignes, « dont 0,2 cm » / « de neige » (14/12/2026, demandé : sur une ligne, le tableau débordait sur iPhone)
    if (snowy) { const sn = el("small", "w12-snow"); sn.append(`dont ${nf1.format(h.snow)}\u00a0cm`, el("br"), "de neige"); mmTxt.append(sn); }
    c3.append(box, mmTxt);
    const c4 = cell(`w12-p${h.prob >= RISK_PCT ? " is-hi" : ""}`); c4.textContent = h.prob === null ? "—" : `${num0(h.prob)} %`;
    if (h.odd) { // « selon ECMWF » sous le % (17/12/2026, même repère qu'Ici) ; phrase entière en infobulle et pour le lecteur d'écran
      const p = modelShort(h.odd.prob), text = `Probabilité selon ${p}, qui ne voit pas la pluie de ${modelShort(h.odd.rain)}.`;
      const m = el("small", "w12-odd", `selon ${p}`); m.setAttribute("aria-hidden", "true");
      c4.classList.add("has-odd"); c4.title = text; c4.append(m, el("span", "sr-only", ` (${text})`));
    }
    const c5 = cell("w12-w"), v = vane(h.dir, true);
    if (v) c5.append(v);
    // 17/12/2026 (demandé) : rouge = « hors du commun » partout (≥ 90 km/h, comme l'écran et les 7 jours) ; dès 50 km/h, seulement en gras
    const gRed = isExtremeGust(h.gust), gHi = !gRed && Math.round(h.gust) >= GUST_WARN;
    c5.append(`${num0(h.wind)} `, el("span", `w12-g${gRed ? " is-extreme" : gHi ? " is-hi" : ""}`, `raf. ${num0(h.gust)}`));
    const from = windFrom(h.dir);
    c5.title = from ? `Vent ${from}` : "Direction inconnue";
    c5.setAttribute("aria-label", `Vent max ${num0(h.wind)} km/h, rafales ${num0(h.gust)} km/h${gRed ? " (hors du commun)" : ""}, ${from ? `vent ${from}` : "direction inconnue"}`);
    grid.append(row);
    // Lever ou coucher : après la ligne qui le contient (« 15 h » = de 15 h à 16 h : coucher à 15:27 dessous, 15/12/2026, demandé)
    const sun = getSun(h.end);
    if (sun) {
      const s = el("div", `w12-sun${sun.kind === "rise" ? " is-rise" : ""}`, `${sun.kind === "rise" ? "Lever" : "Coucher"} du soleil à ${sun.time}`);
      // Prochain lever ou coucher (12/12/2026, demandé) : « - dans 38 min » (format de la tuile du soleil) ; coucher dans l'heure :
      // gras orangé, même seuil et même couleur que la tuile du soleil de l'écran (DUSK_SOON_MIN)
      const left = Number.isFinite(sun.ms) ? Math.ceil((sun.ms - Date.now()) / 60000) : NaN;
      if (nextSun && left >= 1) {
        nextSun = false;
        s.append(`\u00a0-\u00a0dans ${durationText(left)}`);
        if (sun.kind === "set" && left <= DUSK_SOON_MIN) s.classList.add("is-soon");
      }
      s.setAttribute("role", "row");
      grid.append(s);
    }
  }
  return grid;
}

// Ouverture : seulement par openAt (marcheur de l'écran d'accueil, ou toucher une de ses heures ; la vue des 12 heures a été retirée le 06/12/2026) ; le bouton parapluie a été retiré le 23/11/2026.
// Tuile partagée humidité | pluie (08/12/2026, maquette maquettes/balade-humidite-proba-2.html, choix B : demi-cadrans à aiguille).
// À gauche, l'humidité au départ (modèle) sur un demi-cadran 0-100 % ; au-dessus de l'arc, en arc fin, ses valeurs habituelles ici à
// cette date et à cette heure (25e-75e centile, ERA5, humnorm.js) et un petit trait à la médiane. À droite, la probabilité de
// précipitations de l'heure de départ, sur un arc en trois teintes aux seuils de l'appli (30 et 70 %). Valeur absente : « — », sans aiguille.
const DROP = '<svg class="walk-hp-ico is-hum" viewBox="0 0 24 24" aria-hidden="true" focusable="false"><path d="M12 3.5C8.6 8 6.5 11 6.5 14.2a5.5 5.5 0 0 0 11 0C17.5 11 15.4 8 12 3.5z"/></svg>';
const UMBRELLA = '<svg class="walk-hp-ico is-rain" viewBox="0 0 24 24" aria-hidden="true" focusable="false"><path d="M3 12a9 9 0 0 1 18 0zM12 12v6.5a2 2 0 0 1-4 0M12 3v-1"/></svg>';
const isPct = (v) => typeof v === "number" && Number.isFinite(v) && v >= 0 && v <= 100;
function dialSvg(v, { zone = null, rain = false } = {}) {
  const P = (p, r) => { const t = Math.PI * (1 - p / 100); return [(60 + r * Math.cos(t)).toFixed(1), (60 - r * Math.sin(t)).toFixed(1)]; };
  const arc = (p0, p1, r) => { const [x0, y0] = P(p0, r), [x1, y1] = P(p1, r); return `M${x0} ${y0} A${r} ${r} 0 0 1 ${x1} ${y1}`; };
  let s = "";
  if (rain) {
    s += `<path class="seg is-low" d="${arc(0, RISK_PCT - 0.5, 46)}"/><path class="seg is-mid" d="${arc(RISK_PCT + 0.5, LIKELY_PCT - 0.5, 46)}"/><path class="seg is-hi" d="${arc(LIKELY_PCT + 0.5, 100, 46)}"/>`;
    for (const t of [RISK_PCT, LIKELY_PCT]) { const [x, y] = P(t, 31); s += `<text x="${x}" y="${y}" text-anchor="middle" dominant-baseline="middle">${t}</text>`; }
  } else {
    s += `<path class="seg is-hum" d="${arc(0, 100, 46)}"/>`;
    if (zone) { const [a, b] = P(zone.p50, 52), [c, d] = P(zone.p50, 60); s += `<path class="zone" d="${arc(zone.p25, Math.max(zone.p75, zone.p25 + 0.5), 56)}"/><line class="med" x1="${a}" y1="${b}" x2="${c}" y2="${d}"/>`; }
  }
  if (isPct(v)) { const [nx, ny] = P(v, 38); s += `<line class="needle" x1="60" y1="60" x2="${nx}" y2="${ny}"/><circle class="hub" cx="60" cy="60" r="4.5"/>`; }
  return `<svg class="walk-dial" viewBox="0 -2 120 68" aria-hidden="true" focusable="false">${s}</svg>`;
}
// Attributions obligatoires en bas de Balade (09/12/2026 : absentes depuis le plein écran du 07/12, règle « toujours visible ») :
// Open-Meteo toujours ; l'IEM (messages METAR) seulement quand une observation de station est affichée.
const link = (href, text) => Object.assign(document.createElement("a"), { href, rel: "noopener", textContent: text });
function attribution(withObs) {
  const p = el("p", "home-src walk-src");
  p.append(link("https://open-meteo.com/", "Weather data by Open-Meteo.com"));
  if (withObs) p.append(" · Observations : ", link("https://iem.weather.im/", "Iowa Environmental Mesonet"));
  return p;
}
// Zones qui ouvrent la carte (09/12/2026, demandé ; aucun indice visible au repos, seulement un enfoncement au toucher) :
// ligne du ciel et frise → calque « Pluie », ligne du vent → calque « Vent ». Bouton pour le clavier et le lecteur d'écran.
const MAP_TAP = { rain: "ouvre la carte de la pluie", wind: "ouvre la carte du vent" };
function mapTap(node, kind) {
  node.classList.add("walk-tap");
  node.dataset.map = kind;
  node.setAttribute("role", "button");
  node.tabIndex = 0;
  node.append(el("span", "sr-only", ` (${MAP_TAP[kind]})`));
  node.title = `Toucher : ${MAP_TAP[kind].replace(/^ouvre/, "ouvrir")}`;
  return node;
}
// Observation d'une station, version compacte (09/12/2026) : « 💧 Bruine, intensité faible — aéroport de …, relevé de 12:00 »,
// puis la mise en garde en petit gris (textes : stormParts / precipParts dans observation.js, testés).
function obsLine(cls, icon, p) {
  const line = el("p", `${cls} is-short`);
  line.append(`${icon} `, el("b", "", p.what), ` — ${p.where}`, el("span", "obs-note", "C'est une observation, pas une prévision."));
  return line;
}
const capWord = (t) => t.charAt(0).toUpperCase() + t.slice(1);
function humProbTile(hum, norm, prob, probHours, odd = null) {
  const tile = el("div", "walk-hp");
  const half = (icon, name, v, svg, word, sub, hi) => {
    const h = el("div", "walk-hp-half"), t = el("span", "walk-hp-t");
    t.innerHTML = icon; t.append(name); // icône : texte fixe du code
    const d = el("div", "walk-hp-dial"); d.innerHTML = svg; // nombres seulement
    h.append(t, d, el("b", "walk-hp-v", isPct(v) ? `${Math.round(v)}\u00a0%` : "—"));
    // Compact (09/12/2026, maquette maquettes/balade-compacte.html, C2 ; demandé : « uniquement le pourcentage sous ces graphiques ») :
    // le mot et la ligne du dessous ne s'affichent plus ; ils restent pour le lecteur d'écran et dans l'infobulle de la moitié.
    const extra = [word, sub].filter(Boolean).join(", ");
    if (extra) { h.append(el("span", "sr-only", `, ${extra}`)); h.title = h.title || extra; }
    return h;
  };
  const q = norm.q, verdict = humVerdict(hum, q);
  const humSub = q ? `habituel\u00a0: ${q.p25}\u00a0à\u00a0${q.p75}\u00a0%` : norm.state === "loading" ? "habituel\u00a0: …" : "habituel\u00a0: —";
  const left = half(DROP, "Humidité", hum, dialSvg(hum, { zone: q }), verdict ? HUM_WORDS[verdict] : null, humSub, false);
  if (q) left.title = `${verdict ? `${capWord(HUM_WORDS[verdict])}. ` : ""}Valeurs habituelles ici, à cette date et à cette heure : de ${q.p25} à ${q.p75} % (valeur médiane ${q.p50} %), sur les 10 dernières années (réanalyse ERA5).`;
  const pw = isPct(prob) ? (prob >= LIKELY_PCT ? "probable" : prob >= RISK_PCT ? "possible" : "peu probable") : null;
  const right = half(UMBRELLA, "Pluie\u00a0- probabilité", prob, dialSvg(prob, { rain: true }), pw, probHours ?? null, isPct(prob) && prob >= RISK_PCT);
  if (pw) right.title = `Probabilité de précipitations${probHours ? ` de ${probHours.replace("→", "à")}` : ""} : ${pw}.`;
  // Désaccord (17/12/2026, choix A) : le chiffre reste, une ligne grise dit qu'il vient d'un autre modèle que la pluie annoncée.
  if (odd) {
    const p = modelShort(odd.probModel), r = modelShort(odd.rainModel), de = /^[aeiouyéèêàâîôûAEIOUYÉ]/.test(r) ? "d'" : "de ";
    const why = el("span", "walk-hp-why", `${p} ne voit pas ${odd.word} ${de}`);
    why.append(el("span", "nowrap", r));
    right.append(why);
    right.title = `${right.title ? `${right.title.slice(0, -1)}, selon ${p}. ` : ""}${r} annonce pourtant ${odd.word === "la pluie" ? "de la pluie" : "des précipitations"} dans l'heure.`; // pas de mm : la tuile de pluie compte l'heure pile, le verdict jusqu'au quart d'heure qui suit
  }
  tile.append(left, el("i", "walk-hp-sep"), right);
  return tile;
}
// isTomorrow(ms) : l'instant tombe le lendemain, dans le fuseau du lieu (06/12/2026 : départ possible jusqu'à 24 h → « demain 14:00 »).
export function initWalk({ getHere, fmtTime, isTomorrow = () => false, getStorms = () => null, getPrecip = () => null, getNowCode = () => null, getSun = () => null, getSunBand = () => null, openMap = null, fallbackFocus = () => null }) {
  const $ = (id) => {
    const e = document.getElementById(id);
    if (!e) throw new Error(`élément « #${id} » introuvable : les fichiers du site ne sont pas tous de la même version (republiez-les tous, puis rechargez avec Cmd+Maj+R)`);
    return e;
  };
  const nowBtn = $("walk-now"), dlg = $("walk"), body = $("walk-body"), main = $("walk-main"), rest = $("walk-rest"), when = $("walk-when"), rt = $("walk-rtrack"), win = $("walk-rwin");
  let rlab = $("walk-rlab"); // heures au-dessus de la réglette, remplacées à chaque dessin
  // Départ : maintenant (anchor null) ou une heure pile du lieu (anchor, ms), choisie sur la réglette, en glissant ou en touchant une heure.
  let cache = null, seq = 0, anchor = null, tlHelpOpen = false, moreOpen = false, verdictOpen = false, stormHelpOpen = false; // l'explication de la frise reste ouverte d'un départ à l'autre
  const startMs = () => anchor ?? Date.now();

  // Réglette des départs : case 0 = maintenant, puis les 24 heures pile qui suivent (15/12/2026, demandé ; avant : maintenant + N heures,
  // donc 17:28, 18:28…, et presque toujours deux heures en bloc sur la frise). Même dessin que celle d'Ici : une case par heure, l'heure
  // écrite au début de sa case.
  const SLOTS = MAX_OFFSET_H + 1;
  let over12 = false; // Balade ouverte depuis une ligne du tableau des 24 heures (12/12/2026)
  let first = 0; // première heure pile (heure du lieu) après le dessin de la réglette = case 1
  const nextHour = (ms) => { // par quarts d'heure : fuseaux à la demi-heure ou aux trois quarts d'heure
    let t = (Math.floor(ms / 900000) + 1) * 900000;
    for (let i = 0; i < 4 && !fmtTime(t).endsWith(":00"); i++) t += 900000;
    return t;
  };
  const slotMs = (k) => first + (k - 1) * HOUR_MS; // k ≥ 1
  const slot = () => (anchor === null ? 0 : Math.max(0, Math.min(MAX_OFFSET_H, Math.round((anchor - first) / HOUR_MS) + 1)));
  // 25 cases (12/12/2026, maquette maquettes/reglettes-harmonisees.html) : la case bleue = celle du départ (calée, même pendant le glissé).
  const placeWin = (f) => { win.style.left = `${(Math.max(0, Math.min(MAX_OFFSET_H, Math.round(f))) / SLOTS) * 100}%`; };
  function drawRuler() {
    first = nextHour(Date.now());
    win.style.width = `${100 / SLOTS}%`;
    if (!win.firstChild) win.append(el("i"));
    rt.querySelector(".home-rcells")?.remove(); rt.prepend(rulerCells(SLOTS));
    rt.querySelectorAll(".home-rmid").forEach((m) => m.remove());
    const marks = []; // une heure toutes les 3 h ; trait à minuit
    for (let k = 1; k < SLOTS; k++) {
      const h = Number(fmtTime(slotMs(k)).slice(0, 2)), x = k / SLOTS;
      if (h % 3 === 0) marks.push({ x, text: `${h} h`, mid: h === 0 });
      if (h === 0) { const line = el("div", "home-rmid"); line.style.left = `${x * 100}%`; rt.append(line); }
    }
    rlab.replaceWith(rlab = Object.assign(rulerTicks(marks), { id: "walk-rlab" }));
  }
  // Balade restée ouverte au passage d'une heure pile : la réglette repart de maintenant ; un départ prévu à cette heure devient « maintenant ».
  function roll() {
    if (rd || g || first > Date.now()) return false;
    if (anchor !== null && anchor <= Date.now()) anchor = null;
    drawRuler(); load();
    return true;
  }

  function syncStepper(start) {
    const isNow = anchor === null;
    const day = isTomorrow(start) ? "demain " : "";
    // Sur la ligne du titre (07/12/2026) : « départ à 21:00 » ; le lieu est dans la pilule de retour, plus répété ici.
    when.textContent = isNow ? "départ dans l'heure" : `départ ${day}à ${fmtTime(start)}`;
    // Départ décalé (08/12/2026, demandé ; format de la tuile du soleil) : « départ à 19:04 - dans 1 h 02 min », en gris après l'heure.
    // Le minuteur ci-dessous le fait baisser.
    const left = isNow ? 0 : Math.ceil((anchor - Date.now()) / 60000);
    if (!isNow && left >= 1) when.append(el("span", "walk-left", `\u00a0-\u00a0dans ${durationText(left)}`));
    const place = getHere(), name = place?.name ?? "";
    // Ouverte depuis une ligne du tableau (12/12/2026, demandé) : il reste dessous, le retour y mène (« 24 h » + le lieu en petit) ;
    // sinon, le lieu de l'écran et ses coordonnées.
    if (over12) fillBackName($("walk-back-name"), "24 h", { gps: name || null });
    else fillBackName($("walk-back-name"), name, { here: place?.here, gps: place ? formatCoords(place.lat, place.lon) : null });
    $("walk-close").title = over12 ? "Retour aux 24 prochaines heures" : name ? `Retour à ${name}` : "Retour"; $("walk-close").setAttribute("aria-label", $("walk-close").title);
    placeWin(slot());
    rt.setAttribute("aria-valuenow", String(slot()));
    rt.setAttribute("aria-valuetext", when.textContent);
    nowBtn.hidden = isNow;
  }
  // Compte à rebours d'un départ fixé (heure touchée) : en-tête relu juste après chaque changement de minute, tant que Balade est ouvert.
  let tick = null;
  const tickLeft = () => { clearTimeout(tick); if (!dlg.open) return; tick = setTimeout(() => { if (dlg.open && !roll() && anchor !== null) syncStepper(startMs()); tickLeft(); }, 60000 - (Date.now() % 60000) + 50); };
  // Retour dans l'appli (13/12/2026) : le minuteur était suspendu pendant l'absence ; « dans 3 h 28 min » d'un départ fixé (heure touchée) est remis à l'heure tout de suite, comme le fait le minuteur.
  document.addEventListener("visibilitychange", () => { if (document.hidden || !dlg.open) return; if (!roll() && anchor !== null) syncStepper(startMs()); tickLeft(); });

  // Alerte orage : « i » à côté du titre, qui ouvre une explication sur sa fiabilité. Aucun taux inventé : il n'a pas été mesuré.
  function stormHelp(storm, title, verdict) {
    const info = el("button", "mini-info-btn walk-info-btn walk-storm-btn", "i");
    Object.assign(info, { type: "button", title: "Fiabilité de l'alerte orage" });
    info.setAttribute("aria-label", "Fiabilité de l'alerte orage");
    info.setAttribute("aria-controls", "walk-storm-help");
    info.setAttribute("aria-expanded", String(stormHelpOpen));
    title.append(" ", info);
    const help = el("ul", "compact-help walk-storm-help");
    help.id = "walk-storm-help";
    help.hidden = !stormHelpOpen;
    // « vient du choix automatique… », « vient d'ECMWF », « vient de Météo-France » (contraction et élision)
    const fromWho = (x) => (x === "best_match" ? "du choix automatique d'Open-Meteo" : /^[aeiouyéèêAEIOUYÉ]/.test(modelShort(x)) ? `d'${modelShort(x)}` : `de ${modelShort(x)}`);
    const who = storm.by.length ? storm.by.map(fromWho).join(" et ") : "des modèles";
    [
      "Les orages se prévoient mal à l'heure près et au kilomètre près : un modèle peut en annoncer un qui éclate à 20 km, ou en manquer un.",
      `Ici, l'alerte vient ${who}.${storm.onlyOther ? ` Le modèle principal (${modelShort(storm.main)}) n'en prévoit pas : l'alerte est plus incertaine, mais elle est donnée par prudence.` : ""}`,
      "JMA (Japon) et GEM (Canada) ne prévoient jamais d'orage, ECMWF presque jamais : l'appli consulte donc aussi le choix automatique d'Open-Meteo, au prix de quelques fausses alertes.",
      "Taux de fiabilité : non mesuré. Pas de chiffre plutôt qu'un chiffre inventé.",
      "En pratique : ciel qui noircit, tonnerre au loin → mettez-vous à l'abri, quelle que soit la prévision.",
    ].forEach((t) => help.append(el("li", "", t)));
    // Le « i » est dans le titre, donc dans le summary du verdict replié : il ne replie pas le verdict ; il le déplie pour montrer l'aide.
    info.addEventListener("click", (e) => {
      e.preventDefault();
      stormHelpOpen = help.hidden; help.hidden = !stormHelpOpen; info.setAttribute("aria-expanded", String(stormHelpOpen));
      if (stormHelpOpen) verdict.open = true;
    });
    return help;
  }

  function render(advice, at, sources, start, isNow, hp) {
    const snowy = advice.kind === "snow";
    // Verdict replié (09/12/2026, maquette maquettes/balade-compacte.html, C2 ; demandé : « tout lire en arrivant, dont les bâtons ») :
    // icône + titre visibles, le texte dans l'accordéon ; ouvert une fois, il le reste d'un départ à l'autre (comme « Modèles et précautions »).
    const verdict = el("details", `walk-verdict is-${advice.level}`);
    verdict.open = verdictOpen;
    verdict.addEventListener("toggle", () => { verdictOpen = verdict.open; });
    const sum = el("summary");
    const ico = el("span", "walk-ico", advice.level === "go" ? "" : ICON[advice.level] ?? "❓");
    if (advice.level === "go") ico.innerHTML = '<svg class="ico-walk" viewBox="0 0 24 24" aria-hidden="true" focusable="false"><use href="#ico-walk"/></svg>';
    const title = el("h3", "walk-title", advice.title);
    const head = el("div", "walk-vhead"), topics = remarkTopics(advice.remarks);
    head.append(title);
    if (topics) head.append(el("p", "walk-topics", topics)); // replié : les sujets d'« À savoir », pour que rien ne soit caché (10/12/2026)
    sum.append(ico, head);
    // Première ligne une fois déplié (10/12/2026, demandé) : le cumul de l'heure qui suit le départ, avec les heures qu'il couvre
    // vraiment (souvent un peu plus d'une heure) ; « — » s'il manque un quart d'heure.
    // Heures en bloc (15/12/2026) : un cumul par heure, jamais une part d'heure.
    const cells = walkCells(advice.steps, cache?.rows ?? advice.steps, (t) => fmtTime(t).endsWith(":00"));
    const cumul = el("div", "walk-cumul"), sums = walkSums(cells);
    cumul.append(snowy ? "Cumul (neige en eau)\u00a0: " : "Cumul de pluie\u00a0: ");
    for (const x of sums) { // plusieurs cumuls (heures en bloc) : un par ligne
      const parts = [el("strong", "", x.mm === null ? "—" : `${nf1.format(x.mm)}\u00a0mm`), " ", el("span", "", `de\u00a0${fmtTime(x.from)} à\u00a0${fmtTime(x.to)}`)];
      if (sums.length === 1) cumul.append(...parts); else { const line = el("div", "walk-cumul-l"); line.append(...parts); cumul.append(line); }
    }
    if (!sums.length) cumul.append("—");
    verdict.append(sum, cumul, el("p", "walk-text", advice.text));
    foldTip(verdict, "le conseil");
    if (advice.storm) verdict.append(stormHelp(advice.storm, title, verdict)); // « i » du titre : fiabilité de l'alerte orage
    if (advice.remarks?.length) { // « À savoir » dans le même dépliable, séparé par un trait (10/12/2026, demandé ; avant : tout en bas de l'écran)
      const know = el("div", "walk-know"), ul = el("ul", "walk-remarks");
      for (const r of advice.remarks) { const li = el("li", `is-${r.sev}`); li.append(el("span", "walk-r-ico", r.icon), el("span", "", r.text)); ul.append(li); }
      know.append(el("h4", "walk-h", "À savoir"), ul);
      verdict.append(know);
    }
    const kids = [verdict];
    if (advice.level !== "unknown") kids.push(weatherLine(advice.steps, isNow ? getNowCode() : null), humProbTile(walkWeather(advice.steps).hum, hp.norm, hp.prob, hp.probHours, probDisagree(advice.steps, hp.prob, hp.probModel)));
    // Observations des stations (orage, pluie) : sous la frise depuis le 09/12/2026 (d'abord la prévision, puis ce qui est observé à côté).
    // Seulement pour un départ dans l'heure (10/12/2026, demandé) : un relevé de 19:00 ne dit presque rien d'un départ à 22:18.
    const obs = [];
    const storm = isNow ? stormParts(getStorms(), fmtTime) : null; // orage OBSERVÉ par une station d'aéroport proche, en ce moment
    if (storm) obs.push(obsLine("walk-obs-storm", "⚡", storm));
    const wet = isNow ? precipParts(getPrecip(), fmtTime) : null; // pluie, bruine ou neige OBSERVÉE par une station proche, en ce moment
    if (wet) obs.push(obsLine("walk-obs-precip", "💧", wet));
    if (advice.steps.length >= 3 && advice.level !== "unknown") {
      // légende + « i » à droite : explication courte de la frise, ouverte ou fermée d'un toucher
      const head = el("div", "walk-sub-row");
      const info = el("button", "mini-info-btn walk-info-btn", "i");
      Object.assign(info, { type: "button", title: "Comment lire cette tuile ?" });
      info.setAttribute("aria-label", "Comment lire cette tuile ?");
      info.setAttribute("aria-controls", "walk-tl-help");
      info.setAttribute("aria-expanded", String(tlHelpOpen));
      const isHour = (t) => fmtTime(t).endsWith(":00"), rows = cache?.rows ?? advice.steps, hours = walkAhead(rows, start, isHour);
      const ahead = hours.flatMap((h) => h.quarters).filter((q) => q.t > start); // à partir du départ : la partie écoulée ne compte pas
      const probs = hours.map((h) => hourlyAt(cache?.hourly, h.from).prob).filter((p) => p !== null);
      const sub = el("p", "walk-sub");
      sub.innerHTML = UMBRELLA.replace("walk-hp-ico is-rain", "walk-hp-ico is-rain walk-sub-ico"); // parapluie de la tuile humidité | pluie (08/12/2026, demandé)
      // Gouttes avant / après l'épisode (17/12/2026, demandé) : sur une 2e ligne grise, le titre ne tenant pas sur une ligne à 402 px
      const [main, more] = aheadPhrase(ahead, fmtTime, probs.length ? Math.max(...probs) : null, isNow ? getNowCode() : null).split(" · ");
      const txt = el("span", "walk-sub-txt", main);
      if (more) { txt.append(el("span", "sr-only", ", ")); txt.append(el("span", "walk-sub-more", more)); }
      sub.append(txt);
      head.append(sub, info);
      const help = el("ul", "compact-help walk-tl-help");
      help.id = "walk-tl-help";
      help.hidden = !tlHelpOpen;
      const lines = [
        "En bleu : l'heure du départ ; puis les 4 suivantes. Le verdict ne juge que l'heure qui suit le départ.",
        "Bâton étroit = un vrai quart d'heure ; bloc = l'heure entière. Partie pâlie : déjà passée.",
        `Plein = ${FULL_MMH} mm/h (${nf2.format(FULL_MMH / 4)} mm en 15 min) ; rouge = davantage ; violet = neige.`,
      ];
      if (hours.some((h) => isSnowCm(h.snow))) lines.push(`Neige comptée en eau : 1 mm d'eau ≈ ${nf1.format(SNOW_CM_PER_MM)} cm de neige.`);
      lines.forEach((t) => help.append(el("li", "", t)));
      info.addEventListener("click", () => { tlHelpOpen = help.hidden; help.hidden = !tlHelpOpen; info.setAttribute("aria-expanded", String(tlHelpOpen)); });
      const rain = el("section", "walk-rain"); // même cadre que la tuile météo (08/12/2026, demandé)
      rain.append(head, help, aheadTile(hours, fmtTime));
      kids.push(mapTap(rain, "rain"));
    }
    kids.push(...obs);
    const after = []; // sous la réglette
    // Soleil au moment du départ (08/12/2026) : la tuile des écrans Ici / Ailleurs, sous la réglette ; compte à rebours seulement pour un
    // départ dans l'heure (sinon : heures seules, sans ambiguïté entre « depuis maintenant » et « depuis le départ »).
    if (advice.level !== "unknown") { const band = getSunBand(start, isNow); if (band) after.push(band); }
    if (advice.facts.length) { const ul = el("ul", "walk-facts"); advice.facts.forEach((f) => ul.append(el("li", "", f))); after.push(ul); }
    // Modèles et précautions : repliés (demande de l'utilisateur, 22/11/2026) ; l'état ouvert/fermé est gardé d'un départ à l'autre
    const more = el("details", "howto walk-more");
    more.open = moreOpen;
    more.addEventListener("toggle", () => { moreOpen = more.open; });
    more.append(el("summary", "", "Modèles et précautions"));
    foldTip(more, "les modèles utilisés et les précautions");
    if (sources) more.append(el("p", "small walk-sources", sources));
    more.append(el("p", "muted small walk-note", `Actualisé à ${fmtTime(at)} (${ageText(at, Date.now())}) avec les valeurs des modèles d'Open-Meteo (pas un radar), choisies valeur par valeur dans le même ordre que pour l'écran (modèles ci-dessus), ${getHere()?.here === false ? "pour le lieu choisi, arrondi à 1 km" : "pour votre position arrondie à 1 km"}. Selon la région, les valeurs à 15 minutes sont interpolées à partir de valeurs horaires. Un aperçu à prendre avec prudence : une averse locale peut échapper aux modèles, et plus le départ est lointain, moins la prévision est sûre.`));
    after.push(more, attribution(obs.length > 0));
    main.replaceChildren(...kids); rest.replaceChildren(...after); // la réglette, entre les deux, n'est jamais retirée (elle garde le focus)
  }

  // Humidité habituelle (humnorm.js) : 24 heures locales pour le lieu et la date ; lue une fois, gardée dans le navigateur. Pendant la
  // lecture, la tuile dit « habituel : … » ; quand elle arrive, l'écran est redessiné (même départ). Échec : « habituel : — ».
  const norms = new Map(); // clé lieu|date → { state: "loading" | "error", q24 } (en mémoire, pour cette session)
  const localParts = (ms, tz) => {
    const p = Object.fromEntries(new Intl.DateTimeFormat("en-CA", { timeZone: tz, year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", hourCycle: "h23" }).formatToParts(new Date(ms)).map((x) => [x.type, x.value]));
    return { date: `${p.year}-${p.month}-${p.day}`, hour: Number(p.hour) };
  };
  function normAt(start) {
    const here = getHere();
    if (!here?.tz) return { state: "error", q: null };
    const { date, hour } = localParts(start, here.tz), key = `${here.lat.toFixed(1)},${here.lon.toFixed(1)}|${date}`;
    const stored = normFromCache(readNormStore(), here.lat, here.lon, date);
    if (stored) return { state: "ok", q: stored[hour] ?? null };
    const e = norms.get(key);
    if (e) return { state: e.state, q: e.q24?.[hour] ?? null };
    norms.set(key, { state: "loading" });
    fetchHumNormals({ lat: here.lat, lon: here.lon, tz: here.tz, date })
      .then((q24) => { norms.set(key, { state: "ok", q24 }); saveNormStore(normIntoCache(readNormStore(), here.lat, here.lon, date, q24)); })
      .catch(() => norms.set(key, { state: "error" }))
      .finally(() => { if (dlg.open && cache) show(); });
    return { state: "loading", q: null };
  }

  // Affiche le verdict de l'heure qui suit le départ, à partir des données en mémoire.
  function show() {
    const start = startMs();
    syncStepper(start);
    const at = hourlyAt(cache.hourly, start);
    const ctx = { ...at, probModel: at.src?.prob ?? null, depart: anchor !== null ? fmtTime(start) : null, departTomorrow: isTomorrow(start) };
    // pluie observée EN CE MOMENT par une station proche (pas « dans l'heure passée ») : ne vaut que pour un départ maintenant
    ctx.observedWet = ctx.depart === null && (getPrecip() ?? []).some((p) => !p.code.startsWith("RE"));
    ctx.nowCode = ctx.depart === null ? getNowCode() : null; // ciel du haut de l'écran : idem
    const advice = walkAdvice(cache.rows, { ...ctx, fmtTime }, start);
    // grandeurs de la probabilité / neige au sol / UV : citées seulement si la valeur sert (fait ou remarque)
    const used = { prob: at.prob !== null ? at.src.prob : null, depth: at.depth >= 0.01 ? at.src.depth : null, uv: at.uv >= 6 ? at.src.uv : null };
    // heure de la probabilité : l'entrée horaire qui se termine dans l'heure suivant le départ (hourlyAt), « 17 h → 18 h »
    const pe = (cache.hourly ?? []).find((e) => e.t > start && e.t <= start + HOUR_MS);
    const hh = (ms) => `${Number(fmtTime(ms).slice(0, 2))}\u00a0h`;
    const probHours = pe && at.prob !== null ? `${hh(pe.t - HOUR_MS)}\u00a0→\u00a0${hh(pe.t)}` : null;
    render(advice, cache.at, advice.level === "unknown" ? null : walkSources(advice.steps, used), start, anchor === null, { prob: at.prob, probModel: at.src?.prob ?? null, probHours, norm: normAt(start) });
  }

  const say = (p) => { main.replaceChildren(p); rest.replaceChildren(); };
  async function load() {
    const here = getHere();
    if (!here) { say(el("p", "walk-msg is-err", "Position ou lieu indisponible : attendez que l'écran ait chargé sa météo, puis réessayez.")); return; }
    const key = `${here.lat.toFixed(3)},${here.lon.toFixed(3)},${(here.models ?? []).join("+")}`;
    if (cache && Date.now() - cache.at < CACHE_MS && cache.key === key) { show(); return; }
    const id = ++seq;
    syncStepper(startMs());
    say(el("p", "walk-msg", "Lecture des prévisions à 15 minutes…"));
    try {
      const now = Date.now();
      const { rows, hourly } = await fetchNextHour(here, { now });
      if (id !== seq || !dlg.open) return;
      cache = { at: now, key, rows, hourly };
      show();
    } catch (e) {
      if (id !== seq) return;
      say(el("p", "walk-msg is-err", `Prévisions à 15 minutes indisponibles : ${e instanceof WalkError ? e.message : "erreur inattendue"}. Réessayez dans un moment.`));
    }
  }

  // Va à la case k de la réglette (0 = maintenant). Renvoie false si rien ne change (bout atteint).
  const goSlot = (k) => {
    k = Math.max(0, Math.min(MAX_OFFSET_H, k));
    if (k === slot()) return false;
    anchor = k && slotMs(k) > Date.now() ? slotMs(k) : null;
    load();
    return true;
  };
  const step = (d) => goSlot(slot() + d);

  // Glisser le contenu (comme l'écran et le détail d'un jour) : il suit le doigt ; lâché au-delà d'un quart de la largeur,
  // ou d'un geste vif, il sort d'un côté et le départ suivant (ou précédent) entre de l'autre. Au bout, il revient en place.
  let dragEnd = 0, anim = 0;
  const SWIPE_PX = () => Math.min(body.clientWidth / 4, 90); // seuil d'un changement d'heure : un quart de la largeur, 90 px au plus (Mac : la fenêtre est large)
  // Seuls les contenus glissent ; la réglette, entre les deux, reste en place (10/12/2026).
  const paint = (transition, x, opacity) => { for (const p of [main, rest]) { p.style.transition = transition; p.style.transform = x ? `translateX(${x}px)` : ""; p.style.opacity = opacity; } };
  const slideBack = () => paint("transform .2s ease-out, opacity .2s", 0, "");
  const slide = (d) => { // d = +1 : départ plus tard (le contenu part à gauche)
    const id = ++anim, w = body.clientWidth;
    paint("transform .14s ease-in, opacity .14s", -d * w * 0.4, "0");
    setTimeout(() => {
      if (id !== anim) return;
      if (!step(d)) { slideBack(); return; }
      paint("none", d * w * 0.4, "0"); // le défilement vertical est gardé, comme sur Ici
      void body.offsetWidth;
      slideBack();
    }, 140);
  };
  const canStep = (d) => (d < 0 ? slot() > 0 : slot() < MAX_OFFSET_H);
  let g = null;
  body.addEventListener("pointerdown", (e) => { if (e.button) return; g = { x: e.clientX, y: e.clientY, on: false, id: e.pointerId, lx: e.clientX, lt: performance.now(), vx: 0 }; });
  body.addEventListener("pointermove", (e) => {
    if (!g || e.pointerId !== g.id) return;
    const dx = e.clientX - g.x;
    if (!g.on) {
      if (Math.abs(e.clientY - g.y) > 10 && Math.abs(e.clientY - g.y) > Math.abs(dx)) { g = null; return; } // geste vertical : défilement normal
      if (Math.abs(dx) <= 6) return;
      g.on = true; ++anim; try { body.setPointerCapture(e.pointerId); } catch { /* pointeur déjà relâché */ }
    }
    const t = performance.now(); g.vx = (e.clientX - g.lx) / Math.max(1, t - g.lt); g.lx = e.clientX; g.lt = t;
    const blocked = !canStep(dx < 0 ? 1 : -1), f = blocked ? 0.25 : 1; // résistance au bout
    paint("none", dx * f, String(1 - Math.min(0.5, Math.abs(dx * f) / body.clientWidth)));
  });
  const gEnd = (e) => {
    if (!g) return;
    const { x, on, vx } = g; g = null;
    if (!on) return;
    dragEnd = performance.now();
    const dx = e.clientX - x, d = dx < 0 ? 1 : -1;
    if ((Math.abs(dx) > SWIPE_PX() || (Math.abs(vx) > 0.5 && Math.abs(dx) > 20)) && canStep(d)) slide(d); else slideBack();
  };
  body.addEventListener("pointerup", gEnd); body.addEventListener("pointercancel", gEnd);
  // iPhone : sens décidé aux 5 premiers px ; horizontal = le contenu ne défile pas verticalement pendant le geste (règle de l'écran).
  let touch = null;
  body.addEventListener("touchstart", (e) => { const t = e.touches[0]; touch = e.touches.length === 1 ? { x: t.clientX, y: t.clientY, h: null } : null; }, { passive: true });
  body.addEventListener("touchmove", (e) => {
    if (!touch || e.touches.length > 1) return;
    const t = e.touches[0], dx = Math.abs(t.clientX - touch.x), dy = Math.abs(t.clientY - touch.y);
    if (touch.h === null && Math.max(dx, dy) >= 5) touch.h = dx > dy;
    if (touch.h && e.cancelable) e.preventDefault();
  }, { passive: false });
  body.addEventListener("touchend", () => { touch = null; }); body.addEventListener("touchcancel", () => { touch = null; });
  body.addEventListener("click", (e) => { if (performance.now() - dragEnd < 400) { e.stopPropagation(); e.preventDefault(); } }, true); // un glissé n'ouvre ni « i » ni le repli
  // Trackpad à deux doigts (refait le 07/12/2026, « ne fonctionne pas terrible ») : le contenu suit les doigts comme au toucher ;
  // dès un quart de la largeur (90 px au plus), le départ change d'une heure, puis le reste du geste et l'élan du trackpad sont ignorés
  // (un départ par geste) jusqu'à 250 ms sans mouvement. Geste lâché avant le quart : le contenu revient en place.
  let ws = 0, wt = 0, wState = null; // null = libre ; "on" = suit les doigts ; "done" = départ changé, on attend la fin du geste
  body.addEventListener("wheel", (e) => {
    const horiz = Math.abs(e.deltaX) > Math.abs(e.deltaY);
    if (wState === null && !horiz) return; // défilement vertical : normal
    e.preventDefault();
    clearTimeout(wt);
    if (wState === "done") { wt = setTimeout(() => { wState = null; }, 250); return; }
    if (wState === null) { wState = "on"; ws = 0; ++anim; }
    ws += e.deltaX;
    const d = ws > 0 ? 1 : -1, w = body.clientWidth;
    if (Math.abs(ws) > SWIPE_PX() && canStep(d)) { wState = "done"; ws = 0; slide(d); wt = setTimeout(() => { wState = null; }, 250); return; }
    const f = canStep(d) ? 1 : 0.25; // résistance au bout
    paint("none", -ws * f, String(1 - Math.min(0.5, Math.abs(ws * f) / w)));
    wt = setTimeout(() => { wState = null; ws = 0; slideBack(); }, 160);
  }, { passive: false });

  // Réglette : toucher ou faire glisser ; clavier : flèches (1 h), Page préc./suiv. (4 h), Début, Fin.
  const fromX = (cx) => { const r = rt.getBoundingClientRect(); return Math.max(0, Math.min(MAX_OFFSET_H, ((cx - r.left) / r.width) * SLOTS - 0.5)); };
  let rd = false;
  for (const t of ["pointerdown", "touchstart"]) rt.addEventListener(t, (e) => e.stopPropagation(), { passive: true }); // la réglette est dans le contenu : la tirer ne le fait pas glisser
  // Bulle pendant le glissé (12/12/2026, demandé) : l'heure de départ de la case sous le doigt, disparaît au lâcher.
  const bubble = rulerBubble(rt.parentNode);
  const drag = (cx) => {
    const f = fromX(cx), k = Math.round(f), dep = slotMs(k);
    placeWin(f);
    if (k === 0) bubble.show("Maintenant", "départ dans l'heure", 0.5 / SLOTS);
    else bubble.show(`départ à ${fmtTime(dep)}`, `${isTomorrow(dep) ? "demain · " : ""}dans ${durationText(Math.max(1, Math.ceil((dep - Date.now()) / 60000)))}`, (k + 0.5) / SLOTS);
  };
  rt.addEventListener("pointerdown", (e) => { if (e.button) return; rd = true; try { rt.setPointerCapture(e.pointerId); } catch { /* idem */ } drag(e.clientX); });
  rt.addEventListener("pointermove", (e) => { if (rd) drag(e.clientX); });
  const rUp = (e) => { if (!rd) return; rd = false; bubble.hide(); if (!goSlot(Math.round(fromX(e.clientX)))) syncStepper(startMs()); };
  rt.addEventListener("pointerup", rUp); rt.addEventListener("pointercancel", rUp);
  rt.addEventListener("keydown", (e) => {
    const k = { ArrowRight: 1, ArrowUp: 1, ArrowLeft: -1, ArrowDown: -1, PageUp: 4, PageDown: -4 }[e.key];
    const to = k ? slot() + k : e.key === "Home" ? 0 : e.key === "End" ? MAX_OFFSET_H : null;
    if (to !== null) { e.preventDefault(); goSlot(to); }
  });

  // Tableau des 24 heures : les mêmes données que Balade (en mémoire, ou relues si elles ont plus de 5 min ou concernent un autre lieu).
  const d12 = $("walk12"), b12 = $("walk12-body"), sub12 = $("walk12-sub"); // plein écran depuis le 10/12/2026
  let seq12 = 0, from12 = null, tick12 = null; // from12 : pastille « 24 h » de l'écran Ici / Ailleurs qui a ouvert le tableau
  async function open12(from = null) {
    const here = getHere(), id = ++seq12;
    from12 = from;
    const back = $("walk12-close"), backTo = `Retour à ${here?.name ?? "l'écran"}`;
    back.title = backTo; back.setAttribute("aria-label", backTo);
    fillBackName($("walk12-name"), here?.name ?? "", { here: here?.here }); // le lieu de l'écran (avec l'épingle si c'est Ici)
    sub12.textContent = "";
    if (!d12.open) d12.showModal();
    b12.scrollTop = 0;
    if (!here) { b12.replaceChildren(el("p", "walk-msg is-err", "Position ou lieu indisponible : attendez que l'écran ait chargé sa météo, puis réessayez.")); return; }
    const key = `${here.lat.toFixed(3)},${here.lon.toFixed(3)},${(here.models ?? []).join("+")}`;
    if (!(cache && Date.now() - cache.at < CACHE_MS && cache.key === key)) {
      b12.replaceChildren(el("p", "walk-msg", "Lecture des prévisions…"));
      try {
        const now = Date.now(), { rows, hourly } = await fetchNextHour(here, { now });
        if (id !== seq12) return;
        cache = { at: now, key, rows, hourly };
      } catch (e) {
        if (id !== seq12) return;
        b12.replaceChildren(el("p", "walk-msg is-err", `Prévisions indisponibles : ${e instanceof WalkError ? e.message : "erreur inattendue"}. Réessayez dans un moment.`));
        return;
      }
    }
    const hours = walkHours(cache.rows, cache.hourly, Date.now(), (t) => fmtTime(t).endsWith(":00"), 24);
    // Même ligne que l'écran (12/12/2026, demandé) : « Actualisé à 18:56 · il y a 5 min », relue chaque minute tant que le tableau est ouvert
    const at12 = cache.at, paint12 = () => { sub12.textContent = `Actualisé à ${fmtTime(at12)} · ${ageText(at12, Date.now())}`; };
    paint12(); clearInterval(tick12); tick12 = setInterval(paint12, 30000);
    if (!hours.length) { b12.replaceChildren(el("p", "walk-msg is-err", "Prévisions heure par heure indisponibles pour ce lieu.")); return; }
    // Verdict de Balade pour chaque départ (13/12/2026) : même calcul que Balade, sur les données déjà lues (aucun appel en plus) ;
    // première ligne = départ maintenant (avec la pluie observée près d'ici), les suivantes = départ au début de l'heure.
    const t0 = Date.now(), wetNow = (getPrecip() ?? []).some((p) => !p.code.startsWith("RE"));
    hourVerdicts(cache.rows, cache.hourly, hours.map((h) => h.start), { now: t0, wetNow, nowCode: getNowCode() }).forEach((v, i) => { hours[i].tone = v.tone; hours[i].verdict = v.title; });
    const notes = el("ul", "w12-notes");
    notes.append(el("li", "", `Pluie : barre pleine à ${FULL_MMH} mm dans l'heure, rouge au-delà. Probabilité en gras dès ${RISK_PCT} %. Rafales en gras dès ${GUST_WARN} km/h, en rouge dès ${EXTREME.gust} (hors du commun).`));
    const steps = hours.flatMap((h) => h.steps).map((s) => ({ src: { ...s.src, vis: null, hum: null } })); // visibilité et humidité : pas affichées ici
    const models = walkSources(steps, { prob: hours.find((h) => h.probSrc)?.probSrc ?? null });
    if (models) notes.append(el("li", "", models));
    b12.replaceChildren(...[bestBox(hours, { fmtTime, isTomorrow, getSun }), snowBox(hours, { fmtTime, isTomorrow })].filter(Boolean), hoursTable(hours, { fmtTime, isTomorrow, getSun }), notes);
  }
  $("walk12-close").addEventListener("click", () => d12.close());
  d12.addEventListener("close", () => { seq12++; clearInterval(tick12); if (from12) (from12.isConnected ? from12 : document.querySelector("#home .home-12h-btn"))?.focus(); }); // écran redessiné entre-temps : la nouvelle pastille

  let returnFocus = null;
  const start = (at) => { // départ à l'instant `at` (ms) ; passé ou déjà commencé : « dans l'heure »
    anchor = Number.isFinite(at) && at > Date.now() ? at : null;
    ++anim; paint("none", 0, "");
    drawRuler();
  };
  const open = (at, from, under12 = false) => {
    over12 = under12;
    start(at);
    returnFocus = from ?? null;
    dlg.showModal(); body.scrollTop = 0; load(); tickLeft();
  };
  // Une ligne du tableau touchée (12/12/2026) : Balade à cette heure, par-dessus le tableau ; la fermer rend le focus à la ligne.
  b12.addEventListener("click", (e) => {
    const row = e.target.closest(".w12-go"); if (!row) return;
    const at = row.dataset.now ? null : Number(row.dataset.at);
    open(at, row.querySelector(".w12-pill"), true); // Balade par-dessus le tableau, retour vers la ligne touchée
  });
  $("walk-close").addEventListener("click", () => dlg.close());
  // Carte depuis une tuile (09/12/2026) : à l'heure du départ (null = « dans l'heure » : maintenant). Le « i » de la frise garde son rôle ;
  // un toucher juste après un glissé est déjà avalé (écouteur en phase de capture plus haut).
  const mapFrom = (z) => { if (openMap) openMap(z.dataset.map, anchor === null ? null : startMs(), z); };
  body.addEventListener("click", (e) => { const z = e.target.closest("[data-map]"); if (z && !e.target.closest("button, a, summary")) mapFrom(z); });
  body.addEventListener("keydown", (e) => { const z = e.target.closest?.("[data-map]"); if (z && e.target === z && (e.key === "Enter" || e.key === " ")) { e.preventDefault(); mapFrom(z); } });
  // « ↺ Maintenant » (08/12/2026) : retour d'un coup au départ dans l'heure ; le focus passe à la réglette (le bouton disparaît).
  nowBtn.addEventListener("click", () => { goSlot(0); rt.focus({ preventScroll: true }); });
  dlg.addEventListener("close", () => {
    seq++; clearTimeout(tick);
    const to = returnFocus?.isConnected ? returnFocus : fallbackFocus();
    if (over12) setTimeout(() => to?.focus(), 0); // le tableau dessous redevient actif juste après : sinon le navigateur met le curseur sur son retour
    else to?.focus(); // le curseur revient sur l'heure touchée
  });
  // Comme les autres fenêtres : seul un clic dont la cible est le dialogue lui-même, hors de son cadre, le ferme.
  dlg.addEventListener("click", (e) => {
    if (e.target !== dlg) return;
    const r = dlg.getBoundingClientRect();
    if (e.clientX < r.left || e.clientX > r.right || e.clientY < r.top || e.clientY > r.bottom) dlg.close();
  });
  // Ouvre la fenêtre pour un départ à l'instant `at` (ms) ; passé ou déjà commencé : « Dans l'heure ».
  return { openAt: (at, from) => open(at, from), open12: (from) => open12(from) };
}
