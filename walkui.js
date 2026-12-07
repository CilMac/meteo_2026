// Fenêtre « Balade ? » : lit la pluie, la neige et le contexte à 15 minutes au lieu de l'écran (walk.js) et affiche le verdict.
// Plein écran (07/12/2026) : réglette des 24 heures de départ et glissement latéral, d'heure en heure. Tout le texte est écrit par textContent.
import { fetchNextHour, walkAdvice, walkSources, walkWeather, walkHours, hourlyAt, mmPerHour, MAX_OFFSET_H, STEP_MS, SNOW_CM_PER_MM, GUST_WARN, WalkError } from "./walk.js?v=ca4689e0";
import { stormText, precipText } from "./observation.js?v=9b23b237";
import { modelShort } from "./weather-provider.js?v=cbbf652c";
import { MINI_MM_FULL, RISK_PCT, foldTip, weatherInfo, windFrom, vane, num0 } from "./weather-render.js?v=597f8b1e";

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

// Petite frise : un bâton par quart d'heure (hauteur proportionnelle aux mm, plein à 0,75 mm, soit 3 mm/h comme le tableau ; rouge au-delà), le chiffre = mm
// tombés pendant ce quart d'heure (ils s'additionnent : cumul de la fenêtre, lignes du tableau) ; dessous, un axe avec les heures
// placées ENTRE les bâtons : chaque bâton est visiblement compris entre son heure de début et son heure de fin.
function timeline(steps, fmtTime) {
  const n = steps.length;
  const bounds = [steps[0].t - STEP_MS, ...steps.map((s) => s.t)]; // n + 1 limites
  const wrap = el("div", "walk-tl");
  wrap.setAttribute("role", "img");
  wrap.setAttribute("aria-label", `Pluie prévue par quart d'heure : ${steps.map((s, i) => `de ${fmtTime(bounds[i])} à ${fmtTime(s.t)}, ${nf1.format(s.mm)} mm`).join(" ; ")}`);
  const cols = el("div", "walk-cols");
  cols.style.setProperty("--n", String(n));
  steps.forEach((s, i) => {
    const mmh = mmPerHour(s.mm), over = mmh > FULL_MMH;
    const col = el("div", "walk-col");
    const box = el("div", "walk-bar-box");
    const bar = el("div", `walk-bar${over ? " is-over" : ""}`);
    bar.style.height = `${mmh > 0 ? Math.max(4, Math.min(100, (mmh / FULL_MMH) * 100)) : 0}%`;
    box.append(bar);
    col.title = `De ${fmtTime(bounds[i])} à ${fmtTime(s.t)} : ${nf1.format(s.mm)} mm`;
    col.append(box, el("div", "walk-val", nf1.format(s.mm)));
    cols.append(col);
  });
  const axis = el("div", "walk-axis");
  axis.setAttribute("aria-hidden", "true");
  bounds.forEach((t, i) => {
    const tick = el("span", "walk-tick", fmtTime(t));
    tick.style.left = `${(i / n) * 100}%`;
    axis.append(tick);
  });
  wrap.append(cols, axis);
  return wrap;
}

// Ligne « température et vent » sous le verdict (07/12/2026, maquette maquettes/balade-plein-ecran.html) : ciel et température au départ,
// ressenti le plus bas, vent et rafales max de l'heure, direction d'où vient le vent. Valeur absente : « — ».
function weatherLine(steps) {
  const w = walkWeather(steps), line = el("div", "walk-wx");
  const sky = w.code === null ? null : weatherInfo(w.code, w.day === 0);
  const ico = el("span", "walk-wx-ico", sky ? sky.icon : "·");
  ico.setAttribute("aria-hidden", "true");
  const t = el("span", "walk-wx-t", w.temp === null ? "—" : `${num0(w.temp)}°`);
  t.setAttribute("aria-label", `${sky ? `${sky.label}, ` : ""}${w.temp === null ? "température inconnue" : `${num0(w.temp)} degrés au départ`}`);
  const wind = el("span", "walk-wx-w");
  wind.append(`vent max ${num0(w.wind)} km/h `, el("span", "walk-wx-m", "raf."), ` ${num0(w.gust)}`);
  const from = windFrom(w.dir);
  line.append(ico, t, el("span", "walk-wx-m", `ressenti ${w.feels === null ? "—" : `${num0(w.feels)}°`}`), wind, el("span", "walk-wx-m", from ? `vent ${from}` : "direction —"));
  return line;
}

// Fenêtre « Les 12 prochaines heures » (bouton « 12 h » de Balade, 07/12/2026, maquette maquettes/balade-12h.html) : affichage seul.
// Une ligne par heure (walkHours) : heure (pastille jaune de jour, bleutée de nuit, « demain » sur la première heure du lendemain), ciel,
// température et ressenti, pluie (barre pleine à 3 mm, rouge au-delà ; neige en cm), probabilité, girouette + vent max + rafales max.
// Lever ou coucher du soleil : une ligne à part, avant l'heure qui le contient (getSun). En bas : seuils et modèles.
function hoursTable(hours, { fmtTime, isTomorrow, getSun }) {
  const grid = el("div", "w12-grid");
  grid.setAttribute("role", "table");
  grid.setAttribute("aria-label", "Les 12 prochaines heures");
  const head = el("div", "w12-row w12-head");
  head.setAttribute("role", "row");
  ["Heure", "Ciel", "Temp.", "Pluie", "Prob.", "Vent max"].forEach((t, i) => { const c = el("span", i === 1 ? "sr-only-cell" : "", i === 1 ? "" : t); c.setAttribute("role", "columnheader"); if (i === 1) c.setAttribute("aria-label", t); head.append(c); });
  grid.append(head);
  let prevTomorrow = false;
  for (const h of hours) {
    const sun = getSun(h.end);
    if (sun) {
      const s = el("div", `w12-sun${sun.kind === "rise" ? " is-rise" : ""}`, `${sun.kind === "rise" ? "Lever" : "Coucher"} du soleil à ${sun.time}`);
      s.setAttribute("role", "row");
      grid.append(s);
    }
    const row = el("div", "w12-row");
    row.setAttribute("role", "row");
    const cell = (cls) => { const c = el("div", cls); c.setAttribute("role", "cell"); row.append(c); return c; };
    const tomorrow = isTomorrow(h.end), hourTxt = `${Number(fmtTime(h.end).slice(0, 2))} h`;
    const pill = el("span", `w12-pill${h.day === 0 ? " is-night" : ""}`);
    if (tomorrow && !prevTomorrow) pill.append(el("small", "", "demain"));
    pill.append(hourTxt);
    prevTomorrow = tomorrow;
    const c0 = cell("w12-hour"); c0.append(pill);
    c0.title = `De ${fmtTime(h.end - HOUR_MS)} à ${fmtTime(h.end)}`;
    const sky = h.code === null ? null : weatherInfo(h.code, h.day === 0);
    const c1 = cell("w12-sky"); c1.textContent = sky ? sky.icon : "·"; c1.title = sky ? sky.label : "Ciel inconnu"; c1.setAttribute("aria-label", c1.title);
    const c2 = cell("w12-t"); c2.append(el("b", "", h.temp === null ? "—" : `${num0(h.temp)}°`), el("small", "", `ress. ${h.feels === null ? "—" : `${num0(h.feels)}°`}`));
    const c3 = cell("w12-r");
    const box = el("span", "w12-box"), bar = el("i", h.mm > FULL_MMH ? "is-over" : "");
    bar.style.height = `${h.mm > 0 ? Math.max(8, Math.min(100, (h.mm / FULL_MMH) * 100)) : 0}%`;
    box.append(bar); box.setAttribute("aria-hidden", "true");
    const mmTxt = el("span", "w12-mm");
    mmTxt.append(el("b", h.mm ? "" : "is-dry", h.mm === null ? "—" : `${nf1.format(h.mm)} mm`));
    if (h.snow > 0) mmTxt.append(el("small", "", `dont ${nf1.format(h.snow)} cm de neige`));
    c3.append(box, mmTxt);
    const c4 = cell(`w12-p${h.prob >= RISK_PCT ? " is-hi" : ""}`); c4.textContent = h.prob === null ? "—" : `${num0(h.prob)} %`;
    const c5 = cell("w12-w"), v = vane(h.dir, true);
    if (v) c5.append(v);
    c5.append(`${num0(h.wind)} `, el("span", `w12-g${h.gust >= GUST_WARN ? " is-hi" : ""}`, `raf. ${num0(h.gust)}`));
    const from = windFrom(h.dir);
    c5.title = from ? `Vent ${from}` : "Direction inconnue";
    c5.setAttribute("aria-label", `Vent max ${num0(h.wind)} km/h, rafales ${num0(h.gust)} km/h, ${from ? `vent ${from}` : "direction inconnue"}`);
    grid.append(row);
  }
  return grid;
}

// Ouverture : seulement par openAt (marcheur de l'écran d'accueil, ou toucher une de ses heures ; la vue des 12 heures a été retirée le 06/12/2026) ; le bouton parapluie a été retiré le 23/11/2026.
// isTomorrow(ms) : l'instant tombe le lendemain, dans le fuseau du lieu (06/12/2026 : départ possible jusqu'à 24 h → « demain 14:00 »).
export function initWalk({ getHere, fmtTime, isTomorrow = () => false, getStorms = () => null, getPrecip = () => null, getSun = () => null, fallbackFocus = () => null }) {
  const $ = (id) => {
    const e = document.getElementById(id);
    if (!e) throw new Error(`élément « #${id} » introuvable : les fichiers du site ne sont pas tous de la même version (republiez-les tous, puis rechargez avec Cmd+Maj+R)`);
    return e;
  };
  const dlg = $("walk"), body = $("walk-body"), when = $("walk-when"), rt = $("walk-rtrack"), win = $("walk-rwin"), rlab = $("walk-rlab");
  // Départ : « maintenant + offset heures », ou une heure fixe (anchor, ms) choisie en touchant une heure de « Lieu actuel ».
  let cache = null, seq = 0, offset = 0, anchor = null, tlHelpOpen = false, moreOpen = false, stormHelpOpen = false; // l'explication de la frise reste ouverte d'un départ à l'autre
  const startMs = () => anchor ?? Date.now() + offset * HOUR_MS;
  const latestMs = () => Date.now() + MAX_OFFSET_H * HOUR_MS;

  // Réglette des 24 heures de départ (07/12/2026, comme celle de l'écran) : 25 cases d'une heure à partir de l'ouverture
  // (case 0 = « dans l'heure », case 24 = départ dans 24 h) ; la barre bleue = l'heure de départ, le trait = minuit.
  const SLOTS = MAX_OFFSET_H + 1;
  let t0 = Date.now(); // début de la réglette : l'ouverture de la fenêtre
  const pos = (start) => Math.max(0, Math.min(MAX_OFFSET_H, (start - t0) / HOUR_MS)); // place du départ, en heures (fractionnaire pour une heure touchée)
  const slot = () => (anchor === null ? offset : Math.floor(pos(anchor)));
  const placeWin = (f, live) => { win.classList.toggle("is-live", live); win.style.left = `${(f / SLOTS) * 100}%`; };
  function drawRuler() {
    win.style.width = `${100 / SLOTS}%`;
    rt.querySelectorAll(".home-rmid").forEach((m) => m.remove());
    const lab = [el("span", "", "maint.")];
    // minuit dans le fuseau du lieu : premier instant « demain » (isTomorrow est monotone), à la minute près
    const end = t0 + SLOTS * HOUR_MS;
    if (isTomorrow(end)) {
      let lo = t0, hi = end;
      while (hi - lo > 60000) { const m = (lo + hi) / 2; if (isTomorrow(m)) hi = m; else lo = m; }
      const x = ((hi - t0) / (SLOTS * HOUR_MS)) * 100, line = el("div", "home-rmid");
      line.style.left = `${x}%`; rt.prepend(line);
      if (x > 14 && x < 70) { const t = el("span", "is-mid", "demain"); t.style.left = `calc(${x}% + 4px)`; lab.push(t); } // trop près d'un bout : le trait suffit
    }
    const last = t0 + MAX_OFFSET_H * HOUR_MS;
    lab.push(el("span", "is-end", `${isTomorrow(last) ? "demain " : ""}${fmtTime(last)}`));
    rlab.replaceChildren(...lab);
  }

  function syncStepper(start) {
    const isNow = anchor === null && offset === 0;
    const day = isTomorrow(start) ? "demain " : "";
    // Sur la ligne du titre (07/12/2026) : « départ à 21:00 » ; le lieu est dans la pilule de retour, plus répété ici.
    when.textContent = isNow ? "départ dans l'heure" : `départ ${day}à ${fmtTime(start)}`;
    const name = getHere()?.name ?? "";
    $("walk-back-name").textContent = name; // le lieu de l'écran (à côté du rond ←, en texte : où l'on est)
    $("walk-close").title = name ? `Retour à ${name}` : "Retour"; $("walk-close").setAttribute("aria-label", $("walk-close").title);
    placeWin(anchor === null ? offset : pos(anchor), false);
    rt.setAttribute("aria-valuenow", String(slot()));
    rt.setAttribute("aria-valuetext", when.textContent);
  }

  // Alerte orage : « i » à côté du titre, qui ouvre une explication sur sa fiabilité. Aucun taux inventé : il n'a pas été mesuré.
  function stormHelp(storm, title) {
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
    info.addEventListener("click", () => { stormHelpOpen = help.hidden; help.hidden = !stormHelpOpen; info.setAttribute("aria-expanded", String(stormHelpOpen)); });
    return help;
  }

  function render(advice, at, sources) {
    const snowy = advice.kind === "snow";
    const verdict = el("div", `walk-verdict is-${advice.level}`);
    const ico = el("div", "walk-ico", advice.level === "go" ? "" : ICON[advice.level] ?? "❓");
    if (advice.level === "go") ico.innerHTML = '<svg class="ico-walk" viewBox="0 0 24 24" aria-hidden="true" focusable="false"><use href="#ico-walk"/></svg>';
    verdict.append(ico);
    const txt = el("div", "walk-txt");
    const title = el("h3", "walk-title", advice.title);
    txt.append(title, el("p", "walk-text", advice.text));
    verdict.append(txt);
    const kids = [verdict];
    if (advice.level !== "unknown") kids.push(weatherLine(advice.steps));
    if (advice.storm) kids.push(stormHelp(advice.storm, title)); // « i » du titre : fiabilité de l'alerte orage
    const observed = stormText(getStorms(), fmtTime); // orage OBSERVÉ par une station d'aéroport proche, en ce moment
    if (observed) kids.push(el("p", "walk-obs-storm", `${observed} C'est une observation, pas une prévision.`));
    const wet = precipText(getPrecip(), fmtTime); // pluie, bruine ou neige OBSERVÉE par une station proche, en ce moment
    if (wet) kids.push(el("p", "walk-obs-precip", `${wet} C'est une observation, pas une prévision.`));
    if (advice.steps.length >= 3 && advice.level !== "unknown") {
      // légende + « i » à droite : explication courte de la frise, ouverte ou fermée d'un toucher
      const head = el("div", "walk-sub-row");
      const info = el("button", "mini-info-btn walk-info-btn", "i");
      Object.assign(info, { type: "button", title: "Comment lire cette frise ?" });
      info.setAttribute("aria-label", "Comment lire cette frise ?");
      info.setAttribute("aria-controls", "walk-tl-help");
      info.setAttribute("aria-expanded", String(tlHelpOpen));
      head.append(el("p", "walk-sub", snowy ? "Précipitations en mm d'eau par quart d'heure" : "Pluie en mm par quart d'heure"), info);
      const help = el("ul", "compact-help walk-tl-help");
      help.id = "walk-tl-help";
      help.hidden = !tlHelpOpen;
      const lines = [
        "Un bâton = un quart d'heure, entre les deux heures de l'axe.",
        "Le chiffre = les mm d'eau tombés pendant ce quart d'heure : additionnés, ils donnent le cumul.",
        `Bâton plein = ${nf2.format(FULL_MMH / 4)} mm en 15 min (${FULL_MMH} mm/h, même échelle que les bâtons de l'écran) ; rouge = davantage.`,
      ];
      if (snowy) lines.push(`Neige comptée en eau : 1 mm d'eau ≈ ${nf1.format(SNOW_CM_PER_MM)} cm de neige.`);
      lines.forEach((t) => help.append(el("li", "", t)));
      info.addEventListener("click", () => { tlHelpOpen = help.hidden; help.hidden = !tlHelpOpen; info.setAttribute("aria-expanded", String(tlHelpOpen)); });
      kids.push(head, help, timeline(advice.steps, fmtTime));
    }
    if (advice.remarks?.length) {
      const ul = el("ul", "walk-remarks");
      for (const r of advice.remarks) { const li = el("li", `is-${r.sev}`); li.append(el("span", "walk-r-ico", r.icon), el("span", "", r.text)); ul.append(li); }
      kids.push(el("h4", "walk-h", "À savoir"), ul);
    }
    if (advice.facts.length) { const ul = el("ul", "walk-facts"); advice.facts.forEach((f) => ul.append(el("li", "", f))); kids.push(ul); }
    // Modèles et précautions : repliés (demande de l'utilisateur, 22/11/2026) ; l'état ouvert/fermé est gardé d'un départ à l'autre
    const more = el("details", "howto walk-more");
    more.open = moreOpen;
    more.addEventListener("toggle", () => { moreOpen = more.open; });
    more.append(el("summary", "", "Modèles et précautions"));
    foldTip(more, "les modèles utilisés et les précautions");
    if (sources) more.append(el("p", "small walk-sources", sources));
    more.append(el("p", "muted small walk-note", `Calculé à ${fmtTime(at)} avec les valeurs des modèles d'Open-Meteo (pas un radar), choisies valeur par valeur dans le même ordre que pour l'écran (modèles ci-dessus), ${getHere()?.here === false ? "pour le lieu choisi, arrondi à 1 km" : "pour votre position arrondie à 1 km"}. Selon la région, les valeurs à 15 minutes sont interpolées à partir de valeurs horaires. Un aperçu à prendre avec prudence : une averse locale peut échapper aux modèles, et plus le départ est lointain, moins la prévision est sûre.`));
    kids.push(more);
    body.replaceChildren(...kids);
  }

  // Affiche le verdict de l'heure qui commence à « maintenant + offset heures », à partir des données en mémoire.
  function show() {
    const start = startMs();
    syncStepper(start);
    const at = hourlyAt(cache.hourly, start);
    const ctx = { ...at, depart: anchor !== null || offset > 0 ? fmtTime(start) : null, departTomorrow: isTomorrow(start) };
    // pluie observée EN CE MOMENT par une station proche (pas « dans l'heure passée ») : ne vaut que pour un départ maintenant
    ctx.observedWet = ctx.depart === null && (getPrecip() ?? []).some((p) => !p.code.startsWith("RE"));
    const advice = walkAdvice(cache.rows, ctx, start);
    // grandeurs de la probabilité / neige au sol / UV : citées seulement si la valeur sert (fait ou remarque)
    const used = { prob: at.prob !== null ? at.src.prob : null, depth: at.depth >= 0.01 ? at.src.depth : null, uv: at.uv >= 6 ? at.src.uv : null };
    render(advice, cache.at, advice.level === "unknown" ? null : walkSources(advice.steps, used));
  }

  async function load() {
    const here = getHere();
    if (!here) { body.replaceChildren(el("p", "walk-msg is-err", "Position ou lieu indisponible : attendez que l'écran ait chargé sa météo, puis réessayez.")); return; }
    const key = `${here.lat.toFixed(2)},${here.lon.toFixed(2)},${(here.models ?? []).join("+")}`;
    if (cache && Date.now() - cache.at < CACHE_MS && cache.key === key) { show(); return; }
    const id = ++seq;
    syncStepper(startMs());
    body.replaceChildren(el("p", "walk-msg", "Lecture des prévisions à 15 minutes…"));
    try {
      const now = Date.now();
      const { rows, hourly } = await fetchNextHour(here, { now });
      if (id !== seq || !dlg.open) return;
      cache = { at: now, key, rows, hourly };
      show();
    } catch (e) {
      if (id !== seq) return;
      body.replaceChildren(el("p", "walk-msg is-err", `Prévisions à 15 minutes indisponibles : ${e instanceof WalkError ? e.message : "erreur inattendue"}. Réessayez dans un moment.`));
    }
  }

  // Avance ou recule le départ de d heures (borné : maintenant … 24 h). Renvoie false si rien ne change (bout atteint).
  const step = (d) => {
    if (!d) return false;
    if (anchor === null) {
      const o = Math.min(MAX_OFFSET_H, Math.max(0, offset + d));
      if (o === offset) return false;
      offset = o;
    } else {
      let t = anchor + d * HOUR_MS;
      if (t <= Date.now()) { anchor = null; offset = 0; } // l'heure est déjà commencée : on part « maintenant »
      else {
        while (t > latestMs() + 60000) t -= HOUR_MS; // une minute de marge : la dernière heure reste atteignable
        if (t === anchor) return false;
        anchor = t;
      }
    }
    load();
    return true;
  };
  // Va à la case k de la réglette (0 = dans l'heure).
  const goSlot = (k) => {
    if (k > 0) return step(Math.min(MAX_OFFSET_H, k) - slot());
    if (anchor === null && offset === 0) return false;
    anchor = null; offset = 0; load();
    return true;
  };

  // Glisser le contenu (comme l'écran et le détail d'un jour) : il suit le doigt ; lâché au-delà d'un quart de la largeur,
  // ou d'un geste vif, il sort d'un côté et le départ suivant (ou précédent) entre de l'autre. Au bout, il revient en place.
  let dragEnd = 0, anim = 0;
  const SWIPE_PX = () => Math.min(body.clientWidth / 4, 90); // seuil d'un changement d'heure : un quart de la largeur, 90 px au plus (Mac : la fenêtre est large)
  const slideBack = () => { body.style.transition = "transform .2s ease-out, opacity .2s"; body.style.transform = ""; body.style.opacity = ""; };
  const slide = (d) => { // d = +1 : départ plus tard (le contenu part à gauche)
    const id = ++anim, w = body.clientWidth;
    body.style.transition = "transform .14s ease-in, opacity .14s"; body.style.transform = `translateX(${-d * w * 0.4}px)`; body.style.opacity = "0";
    setTimeout(() => {
      if (id !== anim) return;
      if (!step(d)) { slideBack(); return; }
      body.scrollTop = 0;
      body.style.transition = "none"; body.style.transform = `translateX(${d * w * 0.4}px)`;
      void body.offsetWidth;
      slideBack();
    }, 140);
  };
  const canStep = (d) => (d < 0 ? anchor !== null || offset > 0 : startMs() + HOUR_MS <= latestMs() + 60000);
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
    body.style.transition = "none"; body.style.transform = `translateX(${dx * f}px)`; body.style.opacity = String(1 - Math.min(0.5, Math.abs(dx * f) / body.clientWidth));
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
    body.style.transition = "none"; body.style.transform = `translateX(${-ws * f}px)`; body.style.opacity = String(1 - Math.min(0.5, Math.abs(ws * f) / w));
    wt = setTimeout(() => { wState = null; ws = 0; slideBack(); }, 160);
  }, { passive: false });

  // Réglette : toucher ou faire glisser ; clavier : flèches (1 h), Page préc./suiv. (4 h), Début, Fin.
  const fromX = (cx) => { const r = rt.getBoundingClientRect(); return Math.max(0, Math.min(MAX_OFFSET_H, ((cx - r.left) / r.width) * SLOTS - 0.5)); };
  let rd = false;
  rt.addEventListener("pointerdown", (e) => { if (e.button) return; rd = true; try { rt.setPointerCapture(e.pointerId); } catch { /* idem */ } placeWin(fromX(e.clientX), true); });
  rt.addEventListener("pointermove", (e) => { if (rd) placeWin(fromX(e.clientX), true); });
  const rUp = (e) => { if (!rd) return; rd = false; if (!goSlot(Math.round(fromX(e.clientX)))) syncStepper(startMs()); };
  rt.addEventListener("pointerup", rUp); rt.addEventListener("pointercancel", rUp);
  rt.addEventListener("keydown", (e) => {
    const k = { ArrowRight: 1, ArrowUp: 1, ArrowLeft: -1, ArrowDown: -1, PageDown: 4, PageUp: -4 }[e.key];
    const to = k ? slot() + k : e.key === "Home" ? 0 : e.key === "End" ? MAX_OFFSET_H : null;
    if (to !== null) { e.preventDefault(); goSlot(to); }
  });

  // « 12 h » : les mêmes données que Balade (en mémoire, ou relues si elles ont plus de 5 min ou concernent un autre lieu).
  const d12 = $("walk12"), b12 = $("walk12-body"), sub12 = $("walk12-sub");
  let seq12 = 0;
  async function open12() {
    const here = getHere(), id = ++seq12;
    sub12.textContent = here?.name ?? "";
    if (!d12.open) d12.showModal();
    b12.scrollTop = 0;
    if (!here) { b12.replaceChildren(el("p", "walk-msg is-err", "Position ou lieu indisponible : attendez que l'écran ait chargé sa météo, puis réessayez.")); return; }
    const key = `${here.lat.toFixed(2)},${here.lon.toFixed(2)},${(here.models ?? []).join("+")}`;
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
    const hours = walkHours(cache.rows, cache.hourly, Date.now(), (t) => fmtTime(t).endsWith(":00"), 12);
    sub12.textContent = `${here.name ?? ""}${here.name ? " · " : ""}calculé à ${fmtTime(cache.at)}`;
    if (!hours.length) { b12.replaceChildren(el("p", "walk-msg is-err", "Prévisions heure par heure indisponibles pour ce lieu.")); return; }
    const notes = el("ul", "w12-notes");
    notes.append(el("li", "", `Pluie : barre pleine à ${FULL_MMH} mm dans l'heure, rouge au-delà. Probabilité en gras dès ${RISK_PCT} %. Rafales en rouge dès ${GUST_WARN} km/h.`));
    const steps = hours.flatMap((h) => h.steps).map((s) => ({ src: { ...s.src, vis: null } })); // la visibilité n'est pas affichée ici
    const models = walkSources(steps, { prob: hours.find((h) => h.probSrc)?.probSrc ?? null });
    if (models) notes.append(el("li", "", models));
    b12.replaceChildren(hoursTable(hours, { fmtTime, isTomorrow, getSun }), notes);
  }
  $("walk-12h").addEventListener("click", open12);
  $("walk12-close").addEventListener("click", () => d12.close());
  d12.addEventListener("close", () => { seq12++; if (dlg.open) $("walk-12h").focus(); });
  d12.addEventListener("click", (e) => {
    if (e.target !== d12) return;
    const r = d12.getBoundingClientRect();
    if (e.clientX < r.left || e.clientX > r.right || e.clientY < r.top || e.clientY > r.bottom) d12.close();
  });

  let returnFocus = null;
  const open = (at, from) => {
    t0 = Date.now();
    anchor = Number.isFinite(at) && at > t0 ? Math.min(at, latestMs()) : null; offset = 0;
    returnFocus = from ?? null;
    ++anim; body.style.transition = "none"; body.style.transform = ""; body.style.opacity = "";
    drawRuler();
    dlg.showModal(); body.scrollTop = 0; load();
  };
  $("walk-close").addEventListener("click", () => dlg.close());
  dlg.addEventListener("close", () => { seq++; (returnFocus?.isConnected ? returnFocus : fallbackFocus())?.focus(); }); // le curseur revient sur l'heure touchée
  // Comme les autres fenêtres : seul un clic dont la cible est le dialogue lui-même, hors de son cadre, le ferme.
  dlg.addEventListener("click", (e) => {
    if (e.target !== dlg) return;
    const r = dlg.getBoundingClientRect();
    if (e.clientX < r.left || e.clientX > r.right || e.clientY < r.top || e.clientY > r.bottom) dlg.close();
  });
  // Ouvre la fenêtre pour un départ à l'instant `at` (ms) ; passé ou déjà commencé : « Dans l'heure ».
  return { openAt: (at, from) => open(at, from) };
}
