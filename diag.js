// Carnet de diagnostic (17/12/2026, demandé : sur iPhone, des boutons ne répondent plus « pendant quelque temps »).
// Éteint par défaut : rien n'est enregistré. « ?diag » dans l'adresse l'allume (retenu dans localStorage, pour qu'il reste actif depuis
// l'icône de l'écran d'accueil, qui ouvre l'adresse sans paramètre) ; « ?diag=off » l'éteint et efface le carnet.
// L'icône de l'écran d'accueil a son propre stockage et pas de barre d'adresse : 5 touchers rapides sur le pied de l'aide
// (« Par CilMac et Claude… ») allument ou éteignent le carnet, après confirmation, puis rechargent l'appli.
// Il note, sans coordonnées géographiques : les touchers (posé, levé, clic, et si le clic est allé au bout), l'élément touché, les fenêtres
// ouvertes, un bouton désactivé ou une zone inerte sous le doigt, les pauses de l'appli (fil principal bloqué), le passage en arrière-plan,
// les appels réseau lents ou en erreur (adresse sans paramètres), les erreurs JavaScript. 1500 lignes au plus.
// 22/12/2026 (un blocage noté : les touchers tombaient sous les boutons) : position du doigt à l'écran, bouton le plus proche quand le toucher
// en manque un, et mesures de l'écran à chaque changement. Coordonnées géographiques masquées dans les textes ; les noms de lieux restent.
// L'aide montre alors un bouton « Envoyer le carnet de diagnostic » (feuille de partage, sinon téléchargement).

export const DIAG_KEY = "meteo.diag", DIAG_LOG_KEY = "meteo.diag.log";
export const DIAG_MAX = 1500;
export const STALL_MS = 1000; // pause du fil principal notée au-delà
export const SLOW_FETCH_MS = 3000; // appel réseau noté au-delà (ou en erreur)

// ?diag → true, ?diag=off → false, sinon null (pas de changement)
export function diagSwitch(search) {
  const q = new URLSearchParams(search ?? "");
  if (!q.has("diag")) return null;
  return !/^(off|0|non|no)$/i.test(q.get("diag") ?? "");
}

// Coordonnées géographiques masquées (« 48,7176° N » → « …° N ») : l'en-tête de Balade et de la carte les affiche. Températures (entières) gardées.
export const maskCoords = (s) => String(s).replace(/\d{1,3}[,.]\d{2,}(?=\s*°|…)/g, "…");

// Bouton le plus proche d'un point : { i, dx, dy } = écart du point au bord du bouton (dy > 0 : le doigt est au-dessous), null s'il n'y en a pas.
export function nearestRect(x, y, rects) {
  let best = null;
  rects.forEach((r, i) => {
    const dx = x < r.left ? x - r.left : x > r.right ? x - r.right : 0, dy = y < r.top ? y - r.top : y > r.bottom ? y - r.bottom : 0;
    const d = Math.hypot(dx, dy);
    if (!best || d < best.d) best = { i, dx: Math.round(dx), dy: Math.round(dy), d };
  });
  return best && { i: best.i, dx: best.dx, dy: best.dy };
}
export function gapText({ dx, dy }) {
  const v = dy ? `${Math.abs(dy)} px ${dy > 0 ? "au-dessous" : "au-dessus"}` : "", h = dx ? `${Math.abs(dx)} px à ${dx > 0 ? "droite" : "gauche"}` : "";
  return v || h ? `${[v, h].filter(Boolean).join(" et ")} de` : "sur";
}

// « button#home-switch.btn "Ailleurs" » : de quoi reconnaître l'élément, texte coupé à 30 caractères.
export function describe(node) {
  if (!node || node.nodeType !== 1) return String(node?.nodeName ?? "—");
  const tag = node.tagName.toLowerCase();
  const id = node.id ? `#${node.id}` : "";
  const cls = typeof node.className === "string" && node.className.trim() ? `.${node.className.trim().split(/\s+/).slice(0, 2).join(".")}` : "";
  const raw = maskCoords(node.getAttribute?.("aria-label") || node.textContent || "").replace(/\s+/g, " ").trim();
  const txt = raw ? ` "${raw.length > 30 ? `${raw.slice(0, 29).trimEnd()}…` : raw}"` : "";
  return `${tag}${id}${cls}${txt}`;
}

// Adresse sans paramètres (les paramètres d'Open-Meteo contiennent les coordonnées) : « api.open-meteo.com/v1/forecast ».
export function cleanUrl(u) {
  try { const x = new URL(String(u), "https://x.invalid"); return `${x.host === "x.invalid" ? "" : x.host}${x.pathname}`; } catch { return "?"; }
}

// Date et heure locales de l'appareil, au millième : « 17/12 15:42:03.120 ».
export function stamp(ms) {
  const d = new Date(ms), p = (n, k = 2) => String(n).padStart(k, "0");
  return `${p(d.getDate())}/${p(d.getMonth() + 1)} ${p(d.getHours())}:${p(d.getMinutes())}:${p(d.getSeconds())}.${p(d.getMilliseconds(), 3)}`;
}

// Ajoute une ligne en gardant les `max` dernières.
export function pushLine(lines, line, max = DIAG_MAX) {
  const out = [...lines, line];
  return out.length > max ? out.slice(out.length - max) : out;
}

// 5 touchers à moins de 600 ms l'un de l'autre : true.
export function tapCounter(n = 5, gapMs = 600) {
  let count = 0, last = -Infinity;
  return (t) => { count = t - last <= gapMs ? count + 1 : 1; last = t; if (count >= n) { count = 0; return true; } return false; };
}

export function initDiag({ shareButton, foot } = {}) {
  let store;
  try { store = window.localStorage; } catch { return; }
  if (foot) {
    const hit = tapCounter();
    foot.addEventListener("click", () => {
      if (!hit(Date.now())) return;
      const on = store.getItem(DIAG_KEY) === "1";
      if (!confirm(on ? "Éteindre le carnet de diagnostic et l'effacer ?\n\nPour l'envoyer plutôt : Annuler, puis bouton « Envoyer le carnet de diagnostic », tout en bas du Guide." : "Allumer le carnet de diagnostic ? Il note vos touchers et les mesures de l'écran (sans coordonnées, mais les noms des lieux affichés peuvent y figurer) jusqu'à ce que vous l'éteigniez. L'appli va se recharger.")) return;
      if (on) { store.removeItem(DIAG_KEY); store.removeItem(DIAG_LOG_KEY); } else store.setItem(DIAG_KEY, "1");
      location.replace(location.pathname); // sans « ?diag », qui le rallumerait
    });
  }
  const sw = diagSwitch(location.search);
  if (sw === true) store.setItem(DIAG_KEY, "1");
  if (sw === false) { store.removeItem(DIAG_KEY); store.removeItem(DIAG_LOG_KEY); }
  if (store.getItem(DIAG_KEY) !== "1") return;

  let lines = [];
  try { const old = JSON.parse(store.getItem(DIAG_LOG_KEY) ?? "[]"); if (Array.isArray(old)) lines = old.filter((x) => typeof x === "string").map(maskCoords); } catch { /* carnet illisible : on repart de zéro */ }
  let saveTimer = 0;
  const write = () => { if (store.getItem(DIAG_KEY) !== "1") return; try { store.setItem(DIAG_LOG_KEY, JSON.stringify(lines)); } catch { /* stockage plein */ } }; // éteint entre-temps : plus rien d'écrit
  const save = () => { clearTimeout(saveTimer); saveTimer = setTimeout(write, 300); };
  const log = (text) => { lines = pushLine(lines, `${stamp(Date.now())} ${text}`); save(); };
  const flush = () => { clearTimeout(saveTimer); write(); };

  const dialogs = () => [...document.querySelectorAll("dialog[open]")].map((d) => d.id || "?").join(",") || "aucune";
  const context = (t) => {
    const bits = [];
    const btn = t?.closest?.("button, [role=button], [role=slider], summary, a");
    if (btn && btn !== t) bits.push(`dans ${describe(btn)}`);
    if (btn?.disabled) bits.push("DÉSACTIVÉ");
    if (t?.closest?.("[inert]")) bits.push("INERTE");
    return bits.length ? ` (${bits.join(", ")})` : "";
  };

  // Mesures de l'écran : notées à l'ouverture, puis seulement quand elles changent. Zones réservées lues par un élément sans taille.
  const probe = document.createElement("div");
  probe.setAttribute("aria-hidden", "true");
  probe.style.cssText = "position:absolute;width:0;height:0;overflow:hidden;visibility:hidden;pointer-events:none;padding:0;border:0;margin-top:env(safe-area-inset-top);margin-bottom:env(safe-area-inset-bottom)";
  document.body.append(probe);
  const topDialog = () => { const all = [...document.querySelectorAll("dialog[open]")]; return all.filter((d) => d.contains(document.activeElement)).pop() ?? all.pop() ?? null; };
  const measure = () => {
    const v = window.visualViewport, c = getComputedStyle(probe), r = Math.round, h = document.getElementById("home")?.getBoundingClientRect();
    return [`page ${innerWidth}×${innerHeight}`, `écran ${screen.width}×${screen.height}`,
      v ? `visible ${r(v.width)}×${r(v.height)} décalé de ${r(v.offsetLeft)},${r(v.offsetTop)} zoom ${v.scale.toFixed(2)}` : "visible ?",
      `défilement ${r(scrollX)},${r(scrollY)}`, `zones haut ${parseInt(c.marginTop, 10) || 0} bas ${parseInt(c.marginBottom, 10) || 0}`,
      h?.height ? `accueil de ${r(h.top)} à ${r(h.bottom)}` : "accueil fermé"].join(" · ");
  };
  let lastMeasure = "";
  const checkScreen = (why) => { const m = measure(); if (m !== lastMeasure) { lastMeasure = m; log(`ÉCRAN (${why}) ${m}`); } };
  // Point touché, dans la page (@) et sur l'écran ; hors d'un bouton : le bouton visible le plus proche de la même fenêtre.
  const where = (e) => {
    const r = Math.round, at = ` @${r(e.clientX)},${r(e.clientY)} écran ${r(e.screenX)},${r(e.screenY)}`;
    if (e.target?.closest?.("button, [role=button], [role=slider], summary, a")) return at;
    const root = e.target?.closest?.("dialog[open]") ?? topDialog() ?? document;
    const btns = [...root.querySelectorAll("button, summary, a")].map((b) => ({ b, r: b.getBoundingClientRect() })).filter(({ r: q }) => q.width && q.height && q.bottom > 0 && q.top < innerHeight && q.right > 0 && q.left < innerWidth);
    const n = nearestRect(e.clientX, e.clientY, btns.map((q) => q.r));
    return n ? `${at} · ${gapText(n)} ${describe(btns[n.i].b)}` : at;
  };

  log(`— carnet ouvert · ${navigator.userAgent.replace(/^Mozilla\/5\.0 /, "")} · écran ${innerWidth}×${innerHeight}${matchMedia("(display-mode: standalone)").matches ? " · icône" : ""}`);

  checkScreen("ouverture");
  window.addEventListener("resize", () => checkScreen("taille"));
  window.visualViewport?.addEventListener("resize", () => checkScreen("zone visible"));
  window.visualViewport?.addEventListener("scroll", () => checkScreen("zone visible"));
  setInterval(() => { if (!document.hidden) checkScreen("contrôle"); }, 1000);

  // Page remise en place (device.js, 29/12/2026) : décalage trouvé, puis ce qu'il en reste.
  window.addEventListener("meteo:recale", ({ detail: { from, to } }) => { log(`RECALÉE : décalage ${from.map(Math.round)} → ${to.map(Math.round)}`); checkScreen("recalée"); });

  // Touchers : posé / levé / clic, en capture (avant l'appli). Le clic est revu à la fin de son trajet : « clic arrêté » s'il n'y arrive pas.
  let pending = null;
  document.addEventListener("pointerdown", (e) => { checkScreen("toucher"); log(`posé ${e.pointerType} ${describe(e.target)}${context(e.target)}${where(e)} [fenêtres : ${dialogs()}]`); }, true);
  document.addEventListener("pointerup", (e) => log(`levé ${describe(e.target)}`), true);
  document.addEventListener("pointercancel", (e) => log(`ANNULÉ par le navigateur ${describe(e.target)}`), true);
  document.addEventListener("click", (e) => {
    log(`clic ${describe(e.target)}${context(e.target)}`);
    pending = e;
    setTimeout(() => { if (pending === e) { log(`  clic arrêté en route${e.defaultPrevented ? " (empêché)" : ""}`); pending = null; } }, 0);
  }, true);
  window.addEventListener("click", (e) => { if (pending === e) { if (e.defaultPrevented) log("  clic empêché"); pending = null; } });

  // Fenêtres, arrière-plan, retour
  document.addEventListener("visibilitychange", () => { log(document.hidden ? "— arrière-plan" : "— retour au premier plan"); if (document.hidden) flush(); else checkScreen("retour"); });
  window.addEventListener("pageshow", (e) => log(`— page affichée${e.persisted ? " (depuis le cache)" : ""}`));
  window.addEventListener("pagehide", flush);
  for (const d of document.querySelectorAll("dialog")) d.addEventListener("close", () => log(`fenêtre fermée : ${d.id || "?"}`));

  // Pauses du fil principal (un calcul ou un dessin qui bloque tout) : intervalle de 250 ms qui arrive en retard, appli au premier plan.
  let last = performance.now();
  setInterval(() => {
    const now = performance.now(), gap = now - last; last = now;
    if (!document.hidden && gap > STALL_MS + 250) log(`PAUSE de l'appli : ${Math.round(gap - 250)} ms`);
  }, 250);
  document.addEventListener("visibilitychange", () => { last = performance.now(); });

  // Réseau : appels lents ou en erreur
  const realFetch = window.fetch.bind(window);
  window.fetch = async (input, init) => {
    const t0 = performance.now(), where = cleanUrl(input?.url ?? input);
    try {
      const r = await realFetch(input, init);
      const ms = Math.round(performance.now() - t0);
      if (!r.ok || ms > SLOW_FETCH_MS) log(`réseau ${where} : ${r.status} en ${ms} ms`);
      return r;
    } catch (err) {
      log(`réseau ${where} : ÉCHEC après ${Math.round(performance.now() - t0)} ms (${err?.name ?? "erreur"})`);
      throw err;
    }
  };

  // Erreurs
  window.addEventListener("error", (e) => log(`ERREUR ${e.message} (${cleanUrl(e.filename)}:${e.lineno})`));
  window.addEventListener("unhandledrejection", (e) => log(`ERREUR (promesse) ${e.reason?.message ?? e.reason}`));

  // Bouton d'envoi, dans l'aide
  if (shareButton) {
    shareButton.hidden = false;
    shareButton.addEventListener("click", async () => {
      flush();
      const name = `meteo-diag-${new Date().toISOString().slice(0, 16).replace(/[:T]/g, "-")}.txt`;
      const file = new File([lines.join("\n") + "\n"], name, { type: "text/plain" });
      try { // pas de titre : iOS en fait un second fichier, « texte.txt », pris pour le carnet (21/12/2026)
        if (navigator.canShare?.({ files: [file] })) { await navigator.share({ files: [file] }); return; }
        const url = URL.createObjectURL(file);
        const a = Object.assign(document.createElement("a"), { href: url, download: name });
        document.body.append(a); a.click(); a.remove();
        setTimeout(() => URL.revokeObjectURL(url), 60000);
      } catch (err) {
        if (err?.name !== "AbortError") alert("Le carnet n'a pas pu être envoyé.");
      }
    });
  }
}
