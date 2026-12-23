// Mise à jour automatique quand on revient dans l'application : décision seule, sans DOM ni réseau (tests Node).

export const STALE_MS = 30 * 60 * 1000;   // prévisions de la page principale : au-delà, elles sont relues au retour
export const TRY_GAP_MS = 60 * 1000;      // pas plus d'une tentative automatique par minute (aller-retour entre applications, panne de réseau)
export const RETRY_MS = 5 * 1000;         // le réseau peut manquer juste au réveil de l'appareil : une seconde tentative, une seule
export const QUIET_WAIT_MS = 8 * 1000;    // les anciennes valeurs restent à l'écran le temps que tout arrive, au plus ce délai

// Prévisions à relire : trop anciennes, d'une heure illisible ou dans le futur (horloge changée), ou commençant un autre jour que celui du lieu.
export function isOutdated({ fetchedAtMs, firstDay, today, now }) {
  const age = now - fetchedAtMs;
  if (!Number.isFinite(age) || age < 0) return true;
  return age > STALE_MS || firstDay !== today;
}

// Faut-il recharger maintenant ? Jamais pendant un chargement, jamais deux fois dans la même minute.
export function shouldRefresh({ hasData, busy, lastTryMs = null, now, ...rest }) {
  if (busy) return false;
  if (lastTryMs !== null && now >= lastTryMs && now - lastTryMs < TRY_GAP_MS) return false;
  return !hasData || isOutdated({ now, ...rest }); // rien d'affiché (premier chargement échoué) : nouvel essai
}

// Appli laissée ouverte à l'écran (23/12/2026) : relue dès que l'heure change (la colonne « Maintenant » serait fausse) ou après STALE_MS,
// mais jamais sous le doigt (IDLE_MS sans geste), et pas plus d'une tentative toutes les OPEN_GAP_MS si le réseau manque.
export const IDLE_MS = 60 * 1000;
export const OPEN_GAP_MS = 5 * 60 * 1000;
// hourAt, hourNow : « AAAA-MM-JJTHH » au lieu affiché, à la dernière lecture et maintenant.
export function isPastHour({ atMs, hourAt, hourNow, now }) {
  const age = now - atMs;
  return !Number.isFinite(age) || age < 0 || age > STALE_MS || hourAt !== hourNow;
}
export function shouldKeepFresh({ busy, idleMs, lastTryMs = null, now, ...rest }) {
  if (busy || idleMs < IDLE_MS) return false;
  if (lastTryMs !== null && now >= lastTryMs && now - lastTryMs < OPEN_GAP_MS) return false;
  return isPastHour({ now, ...rest });
}
