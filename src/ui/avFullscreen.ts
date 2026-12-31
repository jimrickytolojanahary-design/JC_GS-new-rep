/* ==========================================================================
   Plein écran accessible & glassmorphism (blur 15px) pour les blocs :
   - Achats · Commandes fournisseurs
   - Ventes · Commandes clients & livraisons

   Déplace le nœud DOM vivant dans un <dialog aria-modal="true"> via une
   ancre de commentaire afin de conserver filtres, tri, sélections et actions
   sans duplication ni re-rendu inutile.
   ========================================================================== */

type PanelKey = 'buy' | 'sell';

interface PanelMeta {
  key: PanelKey;
  title: string;
}

const EXPAND_ICON =
  '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M15 3h6v6M9 21H3v-6M21 3l-7 7M3 21l7-7"/></svg>';
const CLOSE_ICON =
  '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M18 6 6 18M6 6l12 12"/></svg>';

let activeDlg: HTMLDialogElement | null = null;
let activeBody: HTMLDivElement | null = null;
let activeKey: PanelKey | null = null;
let activePanel: HTMLElement | null = null;
let anchorNode: Comment | null = null;
let lastTriggerBtn: HTMLButtonElement | null = null;
let rafId = 0;
let initialized = false;

function detectPanelMeta(panel: HTMLElement): PanelMeta | null {
  const label = (panel.getAttribute('aria-label') || '').toLowerCase();
  if (label.includes('achats') && label.includes('fournisseurs')) {
    return {key: 'buy', title: 'Achats · Commandes fournisseurs'};
  }
  if (label.includes('commandes clients') && label.includes('ventes')) {
    return {key: 'sell', title: 'Ventes · Commandes clients & livraisons'};
  }
  const h3 = panel.querySelector('h3')?.textContent?.toLowerCase() || '';
  if (h3.includes('commandes fournisseurs')) {
    return {key: 'buy', title: 'Achats · Commandes fournisseurs'};
  }
  if (h3.includes('commandes clients')) {
    return {key: 'sell', title: 'Ventes · Commandes clients & livraisons'};
  }
  return null;
}

function findPanelInMain(key: PanelKey): HTMLElement | null {
  const panels = document.querySelectorAll<HTMLElement>('main#m section.av-panel');
  for (let i = 0; i < panels.length; i += 1) {
    const p = panels[i];
    const meta = detectPanelMeta(p);
    if (meta && meta.key === key) return p;
  }
  return null;
}

function ensureButtons() {
  const panels = document.querySelectorAll<HTMLElement>('section.av-panel');
  panels.forEach((panel) => {
    const meta = detectPanelMeta(panel);
    if (!meta) return;
    panel.dataset.avFsKey = meta.key;

    const hd = panel.querySelector<HTMLElement>('.saas-tw-hd');
    if (!hd) return;
    const actionsWrap = hd.querySelector<HTMLElement>(':scope > div:last-child');
    if (!actionsWrap) return;

    let btn = actionsWrap.querySelector<HTMLButtonElement>(':scope > button.av-fs-btn');
    if (!btn) {
      btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'av-fs-btn';
      btn.dataset.avFsTrigger = meta.key;
      btn.setAttribute('aria-label', `Voir ${meta.title} en plein écran`);
      btn.setAttribute('title', 'Voir en plein écran');
      btn.setAttribute('aria-expanded', activeKey === meta.key ? 'true' : 'false');
      btn.innerHTML = `${EXPAND_ICON}<span>Plein écran</span>`;
      btn.addEventListener('click', (ev) => {
        ev.preventDefault();
        openFullscreen(meta.key, meta.title, btn as HTMLButtonElement);
      });
      actionsWrap.appendChild(btn);
    } else {
      btn.setAttribute('aria-expanded', activeKey === meta.key ? 'true' : 'false');
    }
  });
}

function restorePanelToAnchor() {
  if (activePanel && anchorNode && anchorNode.parentNode) {
    try {
      anchorNode.parentNode.insertBefore(activePanel, anchorNode);
    } catch {
      // ignore if container was replaced by view re-render
    }
  }
  if (anchorNode && anchorNode.parentNode) {
    anchorNode.parentNode.removeChild(anchorNode);
  }
  anchorNode = null;
  activePanel = null;
}

function syncTriggerExpanded(key: PanelKey | null) {
  document.querySelectorAll<HTMLButtonElement>('button.av-fs-btn').forEach((btn) => {
    const expanded = key !== null && btn.dataset.avFsTrigger === key;
    btn.setAttribute('aria-expanded', expanded ? 'true' : 'false');
  });
}

function closeFullscreen() {
  const closingKey = activeKey;
  restorePanelToAnchor();

  if (activeDlg) {
    try {
      activeDlg.close();
    } catch {
      // ignore
    }
    activeDlg.remove();
    activeDlg = null;
  }
  activeBody = null;
  activeKey = null;
  document.documentElement.classList.remove('av-fs-lock');
  syncTriggerExpanded(null);

  // Restaurer le focus sur le bouton d'origine (ou sa version rafraîchie après re-rendu)
  let targetBtn = lastTriggerBtn;
  if ((!targetBtn || !targetBtn.isConnected) && closingKey) {
    targetBtn = document.querySelector<HTMLButtonElement>(
      `main#m button.av-fs-btn[data-av-fs-trigger="${closingKey}"]`,
    );
  }
  if (targetBtn && targetBtn.isConnected) {
    try {
      targetBtn.focus({preventScroll: true});
    } catch {
      // ignore
    }
  }
  lastTriggerBtn = null;
}

function openFullscreen(key: PanelKey, title: string, triggerBtn: HTMLButtonElement) {
  const panel = findPanelInMain(key);
  if (!panel) return;

  if (activeDlg) {
    closeFullscreen();
  }

  lastTriggerBtn = triggerBtn;
  activeKey = key;

  // Créer le dialogue plein écran glassmorphism
  const dlg = document.createElement('dialog');
  dlg.className = 'av-fs-dlg';
  dlg.setAttribute('role', 'dialog');
  dlg.setAttribute('aria-modal', 'true');
  const titleId = `av-fs-title-${key}`;
  dlg.setAttribute('aria-labelledby', titleId);

  const hd = document.createElement('div');
  hd.className = 'av-fs-hd';
  const h2 = document.createElement('h2');
  h2.id = titleId;
  h2.textContent = title;

  const closeBtn = document.createElement('button');
  closeBtn.type = 'button';
  closeBtn.className = 'av-fs-close';
  closeBtn.setAttribute('aria-label', 'Fermer le mode plein écran');
  closeBtn.innerHTML = `${CLOSE_ICON}<span>Fermer</span>`;
  closeBtn.addEventListener('click', closeFullscreen);

  hd.append(h2, closeBtn);

  const body = document.createElement('div');
  body.className = 'av-fs-body';

  // Insérer une ancre à la position d'origine avant de déplacer le panneau vivant
  anchorNode = document.createComment(`av-fs-anchor:${key}`);
  if (panel.parentNode) {
    panel.parentNode.insertBefore(anchorNode, panel);
  }
  activePanel = panel;
  body.appendChild(panel);

  dlg.append(hd, body);
  dlg.addEventListener('cancel', (ev) => {
    ev.preventDefault();
    closeFullscreen();
  });
  dlg.addEventListener('click', (ev) => {
    if (ev.target === dlg) closeFullscreen();
  });

  document.body.appendChild(dlg);
  activeDlg = dlg;
  activeBody = body;
  document.documentElement.classList.add('av-fs-lock');
  syncTriggerExpanded(key);

  dlg.showModal();
  ensureButtons();
  closeBtn.focus({preventScroll: true});
}

// Si un filtre/tri/action déclenche un re-rendu de main#m pendant que le plein écran est ouvert,
// réinjecter automatiquement la version à jour du bloc dans la modale sans fermer celle-ci.
function syncOpenFullscreenAfterRender() {
  if (!activeDlg || !activeBody || !activeKey) return;
  const freshPanel = findPanelInMain(activeKey);
  if (!freshPanel) return;

  // Remettre l'ancre à la position du nouveau bloc dans main#m
  if (anchorNode && anchorNode.parentNode) {
    anchorNode.parentNode.removeChild(anchorNode);
  }
  anchorNode = document.createComment(`av-fs-anchor:${activeKey}`);
  if (freshPanel.parentNode) {
    freshPanel.parentNode.insertBefore(anchorNode, freshPanel);
  }

  activeBody.innerHTML = '';
  activeBody.appendChild(freshPanel);
  activePanel = freshPanel;
  ensureButtons();
}

function scheduleSync() {
  if (rafId) return;
  rafId = window.requestAnimationFrame(() => {
    rafId = 0;
    ensureButtons();
    syncOpenFullscreenAfterRender();
  });
}

export function initAvFullscreen() {
  if (initialized) return;
  initialized = true;

  // Écouteur Escape de secours en phase capture
  document.addEventListener(
    'keydown',
    (ev) => {
      if (ev.key === 'Escape' && activeDlg) {
        ev.preventDefault();
        closeFullscreen();
      }
    },
    true,
  );

  // Observer les re-rendus de main#m
  const mainEl = document.getElementById('m');
  if (mainEl) {
    const obs = new MutationObserver(() => {
      scheduleSync();
    });
    obs.observe(mainEl, {childList: true, subtree: true});
  } else {
    const bodyObs = new MutationObserver(() => {
      const m = document.getElementById('m');
      if (m) {
        bodyObs.disconnect();
        const obs = new MutationObserver(() => scheduleSync());
        obs.observe(m, {childList: true, subtree: true});
        scheduleSync();
      }
    });
    bodyObs.observe(document.body, {childList: true, subtree: true});
  }

  scheduleSync();
}
