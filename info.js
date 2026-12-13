// Fenêtre d'information : <dialog> natif (focus, Échap, retour du focus), onglets accessibles (la date de dernière modification est écrite dans index.html par npm run version).
import { foldTip } from "./weather-render.js?v=838612d0";

const $ = (id) => {
  const el = document.getElementById(id);
  // Un élément absent signale presque toujours des fichiers publiés de versions différentes (index.html ancien avec app.js récent, par exemple).
  if (!el) throw new Error(`élément « #${id} » introuvable : les fichiers du site ne sont pas tous de la même version (republiez-les tous, puis rechargez avec Cmd+Maj+R)`);
  return el;
};

// homeTab : afficher l'onglet « Accueil » (légende de l'écran d'accueil), seulement là où cet écran existe ;
// fillHome : remplit cet onglet (appelé à chaque fois qu'il est montré). Renvoie openHome(bouton) : ouvrir l'aide sur cet onglet.
export function initInfo({ homeTab = false, fillHome = () => {} } = {}) {
  const dlg = $("info"), homeT = $("m-tab-home");
  homeT.hidden = !homeTab;
  const tabs = [...dlg.querySelectorAll('.m-tab[role="tab"]')].filter((t) => !t.hidden);
  let returnTo = $("home-info"); // le focus revient au bouton « i » qui a ouvert la fenêtre (celui de l'écran : la page n'existe plus, lot 4b)

  function selectTab(tab, focus = false) {
    if (tab === homeT) fillHome();
    for (const t of [...dlg.querySelectorAll('.m-tab[role="tab"]')]) {
      const on = t === tab;
      t.setAttribute("aria-selected", String(on));
      t.tabIndex = on ? 0 : -1;
      $(t.getAttribute("aria-controls")).hidden = !on;
    }
    dlg.querySelector(".modal-body").scrollTop = 0;
    if (focus) tab.focus();
  }
  tabs.forEach((t, i) => {
    t.addEventListener("click", () => selectTab(t));
    t.addEventListener("keydown", (e) => {
      const next = e.key === "ArrowRight" ? i + 1 : e.key === "ArrowLeft" ? i - 1 : e.key === "Home" ? 0 : e.key === "End" ? tabs.length - 1 : null;
      if (next === null) return;
      e.preventDefault();
      selectTab(tabs[(next + tabs.length) % tabs.length], true);
    });
  });
  // Mode d'emploi en accordéons (09/12/2026) : à chaque ouverture de l'aide, « En deux mots » seul ouvert
  const folds = [...$("m-panel-how").querySelectorAll("details.help-fold")];
  const titleOf = (d) => [...d.querySelector("summary").childNodes].filter((n) => n.nodeType === 3).map((n) => n.textContent).join("").trim(); // sans l'icône
  folds.forEach((d) => foldTip(d, `« ${titleOf(d)} »`));
  const under = $("help-under");
  foldTip(under, "« Sous le capot »");
  const resetFolds = () => { folds.forEach((d) => { d.open = d.id === "help-brief"; }); under.open = false; };
  // Ouvrir une rubrique (09/12/2026, demandé) : les autres du même niveau se replient, puis l'aide défile pour montrer en haut
  // le titre de la rubrique précédente (repliée) et, dessous, celle qu'on vient d'ouvrir. Écouteur sur le clic du titre
  // (Entrée et Espace en envoient un aussi) plutôt que sur « toggle », que les ouvertures faites par le code déclenchent également.
  const body = dlg.querySelector(".modal-body");
  for (const d of [...folds, under]) {
    d.querySelector("summary").addEventListener("click", () => requestAnimationFrame(() => {
      if (!d.open) return;
      for (const o of d.parentElement.children) if (o !== d && o.tagName === "DETAILS") o.open = false;
      let prev = d.previousElementSibling;
      while (prev && prev.tagName !== "DETAILS" && prev.tagName !== "SUMMARY") prev = prev.previousElementSibling;
      const top = (prev ?? d).getBoundingClientRect().top - body.getBoundingClientRect().top;
      body.scrollTo({ top: body.scrollTop + top - 6, behavior: "smooth" });
    }));
  }
  const open = (tab, from) => { returnTo = from; resetFolds(); selectTab(tab); dlg.showModal(); };

  $("info-close").addEventListener("click", () => dlg.close());
  dlg.addEventListener("close", () => returnTo.focus());
  // Clic sur le voile : fermeture. Seule la cible « le dialogue lui-même » compte : un bouton activé au clavier envoie
  // un clic de coordonnées (0, 0) qui ne doit surtout pas fermer la fenêtre.
  dlg.addEventListener("click", (e) => {
    if (e.target !== dlg) return;
    const r = dlg.getBoundingClientRect();
    const outside = e.clientX < r.left || e.clientX > r.right || e.clientY < r.top || e.clientY > r.bottom;
    if (outside) dlg.close();
  });
  return { openHome: (from) => { $("home-more").open = false; open(homeT, from); } }; // « Modèles et sources » toujours replié à l'ouverture
}
