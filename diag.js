// Carnet de diagnostic (17/12/2026, demandé : sur iPhone, des boutons ne répondent plus « pendant quelque temps »).
// Éteint par défaut : rien n'est enregistré. « ?diag » dans l'adresse l'allume (retenu dans localStorage, pour qu'il reste actif depuis
// l'icône de l'écran d'accueil, qui ouvre l'adresse sans paramètre) ; « ?diag=off » l'éteint et efface le carnet.
// L'icône de l'écran d'accueil a son propre stockage et pas de barre d'adresse : 5 touchers rapides sur le pied de l'aide
// (« Par CilMac et Claude… ») allument ou éteignent le carnet, après confirmation, puis rechargent l'appli.
// Il note, sans position ni coordonnées : les touchers (posé, levé, clic, et si le clic est allé au bout), l'élément touché, les fenêtres
// ouvertes, un bouton désactivé ou une zone inerte sous le doigt, les pauses de l'appli (fil principal bloqué), le passage en arrière-plan,
// les appels réseau lents ou en erreur (adresse sans paramètres), les erreurs JavaScript. 300 lignes au plus.
// L'aide montre alors un bouton « Envoyer le carnet de diagnostic » (feuille de partage, sinon téléchargement).

export const DIAG_KEY = "meteo.diag", DIAG_LOG_KEY = "meteo.diag.log";
export const DIAG_MAX = 300;
export const STALL_MS = 1000; // pause du fil principal notée au-delà
export const SLOW_FETCH_MS = 3000; // appel réseau noté au-delà (ou en erreur)

// ?diag → true, ?diag=off → false, sinon null (pas de changement)
export function diagSwitch(search) {
  const q = new URLSearchParams(search ?? "");
  if (!q.has("diag")) return null;
  return !/^(off|0|non|no)$/i.test(q.get("diag") ?? "");
}

// « button#home-switch.btn "Ailleurs" » : de quoi reconnaître l'élément, texte coupé à 30 caractères.
export function describe(node) {
  if (!node || node.nodeType !== 1) return String(node?.nodeName ?? "—");
  const tag = node.tagName.toLowerCase();
  const id = node.id ? `#${node.id}` : "";
  const cls = typeof node.className === "string" && node.className.trim() ? `.${node.className.trim().split(/\s+/).slice(0, 2).join(".")}` : "";
  const raw = (node.getAttribute?.("aria-label") || node.textContent || "").replace(/\s+/g, " ").trim();
  const txt = raw ? ` "${raw.length > 30 ? `${raw.slice(0, 29).trimEnd()}…` : raw}"` : "";
  return `${tag}${id}${cls}${txt}`;
}

// Adresse sans paramètres (les paramètres d'Open-Meteo contiennent les coordonnées) : « api.open-meteo.com/v1/forecast ».
export function cleanUrl(u) {
  try { const x = new URL(String(u), "https://x.invalid"); return `${x.host === "x.invalid" ? "" : x.host}${x.pathname}`; } catch { return "?"; }
}

// Heure locale de l'appareil, au millième : « 15:42:03.120 ».
export function stamp(ms) {
  const d = new Date(ms), p = (n, k = 2) => String(n).padStart(k, "0");
  return `${p(d.getHours())}:${p(d.getMinutes())}:${p(d.getSeconds())}.${p(d.getMilliseconds(), 3)}`;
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
      if (!confirm(on ? "Éteindre le carnet de diagnostic et l'effacer ?\n\nPour l'envoyer plutôt : Annuler, puis bouton « Envoyer le carnet de diagnostic », tout en bas du Guide." : "Allumer le carnet de diagnostic ? Il note vos touchers (sans position) jusqu'à ce que vous l'éteigniez. L'appli va se recharger.")) return;
      if (on) { store.removeItem(DIAG_KEY); store.removeItem(DIAG_LOG_KEY); } else store.setItem(DIAG_KEY, "1");
      location.replace(location.pathname); // sans « ?diag », qui le rallumerait
    });
  }
  const sw = diagSwitch(location.search);
  if (sw === true) store.setItem(DIAG_KEY, "1");
  if (sw === false) { store.removeItem(DIAG_KEY); store.removeItem(DIAG_LOG_KEY); }
  if (store.getItem(DIAG_KEY) !== "1") return;

  let lines = [];
  try { const old = JSON.parse(store.getItem(DIAG_LOG_KEY) ?? "[]"); if (Array.isArray(old)) lines = old.filter((x) => typeof x === "string"); } catch { /* carnet illisible : on repart de zéro */ }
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

  log(`— carnet ouvert · ${navigator.userAgent.replace(/^Mozilla\/5\.0 /, "")} · écran ${innerWidth}×${innerHeight}${matchMedia("(display-mode: standalone)").matches ? " · icône" : ""}`);

  // Touchers : posé / levé / clic, en capture (avant l'appli). Le clic est revu à la fin de son trajet : « clic arrêté » s'il n'y arrive pas.
  let pending = null;
  document.addEventListener("pointerdown", (e) => log(`posé ${e.pointerType} ${describe(e.target)}${context(e.target)} [fenêtres : ${dialogs()}]`), true);
  document.addEventListener("pointerup", (e) => log(`levé ${describe(e.target)}`), true);
  document.addEventListener("pointercancel", (e) => log(`ANNULÉ par le navigateur ${describe(e.target)}`), true);
  document.addEventListener("click", (e) => {
    log(`clic ${describe(e.target)}${context(e.target)}`);
    pending = e;
    setTimeout(() => { if (pending === e) { log(`  clic arrêté en route${e.defaultPrevented ? " (empêché)" : ""}`); pending = null; } }, 0);
  }, true);
  window.addEventListener("click", (e) => { if (pending === e) { if (e.defaultPrevented) log("  clic empêché"); pending = null; } });

  // Fenêtres, arrière-plan, retour
  document.addEventListener("visibilitychange", () => { log(document.hidden ? "— arrière-plan" : "— retour au premier plan"); if (document.hidden) flush(); });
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
      try {
        if (navigator.canShare?.({ files: [file] })) { await navigator.share({ files: [file], title: "Météo — carnet de diagnostic" }); return; }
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
