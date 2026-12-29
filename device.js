// Particularités de l'appareil. Détection d'iOS (pour l'aide sur l'autorisation de position). Le choix de vue a disparu le 28/11/2026 (une seule vue).

export function isIOS(nav = globalThis.navigator) {
  const ua = nav?.userAgent ?? "";
  if (/iPhone|iPod|iPad/.test(ua)) return true;
  // iPadOS en mode « site pour ordinateur » se présente comme un Mac, mais il a un écran tactile ; un vrai Mac n'en a pas.
  return nav?.platform === "MacIntel" && (nav.maxTouchPoints ?? 0) > 1;
}

// Page restée décalée (29/12/2026) : sur iPhone (iOS 27, appli de l'écran d'accueil), au retour du paysage au portrait, même très bref,
// iOS laisse la page défilée de la hauteur de la barre d'état (62 px). L'écran paraît normal, mais les touchers tombent 62 px trop bas :
// plus aucun bouton ne répond (carnet du 29/12 : 10 retours en portrait, 10 décalages). La page ne défile jamais d'elle-même (tout est
// dans des fenêtres) : un décalage est donc toujours une erreur, sauf pendant une saisie (clavier) ou un zoom, où iOS la déplace exprès.
export function isPageStuck({ x = 0, y = 0, scale = 1, editing = false, dialogOpen = true }) {
  return dialogOpen && !editing && Math.abs(scale - 1) < 0.01 && (Math.abs(x) >= 1 || Math.abs(y) >= 1);
}

const RECHECK_MS = [0, 150, 600, 1500]; // le décalage arrive jusqu'à 0,3 s après la rotation
const MAX_RESETS = 8, RESETS_MS = 5000; // au plus 8 remises en 5 s : jamais de lutte sans fin avec iOS
const TEXT_FIELD = "textarea, [contenteditable], input:not([type=button], [type=checkbox], [type=radio], [type=range])";

// Surveille la page et la remet à zéro. Chaque remise est annoncée par l'événement « meteo:recale » (carnet de diagnostic).
export function keepPageInPlace(win = window) {
  const doc = win.document, vv = win.visualViewport;
  const read = () => {
    const far = (...v) => v.reduce((a, b) => (Math.abs(b) > Math.abs(a) ? b : a), 0);
    return {
      x: far(win.scrollX, vv?.offsetLeft ?? 0), y: far(win.scrollY, vv?.offsetTop ?? 0), scale: vv?.scale ?? 1,
      editing: Boolean(doc.activeElement?.matches?.(TEXT_FIELD)), dialogOpen: Boolean(doc.querySelector("dialog[open]")),
    };
  };
  let timers = [], resets = [];
  const check = () => {
    const before = read();
    if (!isPageStuck(before)) return;
    const now = Date.now();
    resets = resets.filter((t) => now - t < RESETS_MS);
    if (resets.length >= MAX_RESETS) return;
    resets.push(now);
    win.scrollTo(0, 0);
    const after = read();
    win.dispatchEvent(new win.CustomEvent("meteo:recale", { detail: { from: [before.x, before.y], to: [after.x, after.y] } }));
  };
  const schedule = () => { timers.forEach((t) => win.clearTimeout(t)); timers = RECHECK_MS.map((ms) => win.setTimeout(check, ms)); };
  for (const type of ["resize", "orientationchange", "scroll", "pageshow"]) win.addEventListener(type, schedule);
  for (const type of ["resize", "scroll"]) vv?.addEventListener(type, schedule);
  doc.addEventListener("visibilitychange", schedule);
  doc.addEventListener("focusout", schedule); // clavier refermé
  doc.addEventListener("close", schedule, true); // fenêtre fermée (« Choisir un lieu », où l'on saisit)
  doc.addEventListener("pointerup", schedule, true); // filet de sécurité : un toucher raté suffit à recaler
  schedule();
}
