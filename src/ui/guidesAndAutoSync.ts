/* ==========================================================================
   Modes d'emploi intégrés + Synchronisation dynamique de la tolérance :
   1. Calculateur · Coût unitaire réel du transport (Ar/kg)
   2. Automatiser le passage Décorticage → Transport
      - Synchronise la Tolérance (± %) avec la Moyenne cible (%) ou la Moyenne
        historique calculée (ex. 70 %).
      - Affiche une plage visuelle zoomée lisible (% et kg) avec bornes
        anti-collision, contexte global 0–100 %, et curseur range interactif.
   ========================================================================== */

const BOOK_ICON =
  '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M4 19.5A2.5 2.5 0 0 1 6.5 17H20"/><path d="M6.5 2H20v20H6.5A2.5 2.5 0 0 1 4 19.5v-15A2.5 2.5 0 0 1 6.5 2z"/><path d="M9 7h7M9 11h5"/></svg>';

const STORAGE_REF_KG = 'jcgs_ord_auto_ref_kg_v1';
const TOL_MIN = 0;
const TOL_MAX = 25;

let refWeightKg = 10000;
let rafId = 0;
let initialized = false;
let uidCounter = 0;
let isSliderDragging = false;
let pendingTolValue: number | null = null;

try {
  const saved = Number(localStorage.getItem(STORAGE_REF_KG));
  if (Number.isFinite(saved) && saved > 0 && saved <= 1_000_000) {
    refWeightKg = saved;
  }
} catch {
  // ignore storage errors
}

function clamp(v: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, v));
}

function parseFrNum(raw: string | null | undefined): number {
  const cleaned = String(raw ?? '')
    .replace(/\u202f|\u00a0|\s+/g, '')
    .replace(',', '.');
  const val = Number.parseFloat(cleaned);
  return Number.isFinite(val) ? val : NaN;
}

function fmtFr(val: number, maxDec = 2): string {
  if (!Number.isFinite(val)) return '—';
  return val.toLocaleString('fr-FR', {
    minimumFractionDigits: 0,
    maximumFractionDigits: maxDec,
  });
}

function fmtKg(val: number): string {
  if (!Number.isFinite(val)) return '—';
  return (
    val.toLocaleString('fr-FR', {
      minimumFractionDigits: 0,
      maximumFractionDigits: val < 10 ? 2 : val < 100 ? 1 : 0,
    }) + ' kg'
  );
}

function fmtTolInput(val: number): string {
  return val.toLocaleString('fr-FR', {
    minimumFractionDigits: 0,
    maximumFractionDigits: 2,
  });
}

function buildTransportGuideEl(): HTMLDetailsElement {
  const det = document.createElement('details');
  det.className = 'ug-panel';
  det.dataset.ugKey = 'trcalc';

  det.innerHTML =
    `<summary class="ug-sum">${BOOK_ICON}<span>Mode d’emploi · Calculateur de transport (Ar/kg)</span><small class="ug-hint">Afficher / masquer</small></summary>` +
    `<div class="ug-body">` +
      `<ol class="ug-steps">` +
        `<li><strong>Importer un lot (optionnel) :</strong> choisissez un lot dans la liste en haut à droite pour pré-remplir automatiquement la distance et le tonnage.</li>` +
        `<li><strong>Saisir la distance (km) :</strong> indiquez le trajet aller simple, puis cochez <b>A/R ×2</b> si le retour est inclus dans le coût carburant.</li>` +
        `<li><strong>Indiquer le tonnage chargé :</strong> saisissez le poids transporté et basculez entre <b>t</b> (tonnes) et <b>kg</b> (kilogrammes).</li>` +
        `<li><strong>Ajouter les frais réels :</strong> renseignez le montant du carburant et les péages ou frais annexes en Ariary (Ar).</li>` +
        `<li><strong>Lire &amp; appliquer :</strong> vérifiez le coût unitaire réel (<b>Ar/kg</b>, <b>Ar/t</b>, <b>Ar/km</b>) et l’écart avec le tarif Tiers. Cliquez sur <b>Appliquer au tarif Tiers</b> pour enregistrer ce coût.</li>` +
      `</ol>` +
      `<div class="ug-formula">` +
        `<strong>Formule :</strong> Coût réel (Ar/kg) = (Carburant + Péage &amp; autres frais) ÷ Tonnage total en kg` +
      `</div>` +
      `<p class="ug-ex"><strong>Exemple :</strong> Carburant 180 000 Ar + Péage 20 000 Ar pour 10 t (10 000 kg) ⇒ <b>20 Ar/kg</b> (soit 20 000 Ar/t).</p>` +
    `</div>`;
  return det;
}

function buildOrdAutoGuideEl(): HTMLDetailsElement {
  const det = document.createElement('details');
  det.className = 'ug-panel';
  det.dataset.ugKey = 'ordauto';

  det.innerHTML =
    `<summary class="ug-sum">${BOOK_ICON}<span>Mode d’emploi · Automatiser Décorticage → Transport</span><small class="ug-hint">Afficher / masquer</small></summary>` +
    `<div class="ug-body">` +
      `<ol class="ug-steps">` +
        `<li><strong>Activer la règle :</strong> cochez <b>Automatiser le passage Décorticage → Transport</b> pour déclencher le basculement à l’enregistrement d’un décorticage.</li>` +
        `<li><strong>Choisir la référence :</strong> utilisez la <b>Moyenne historique calculée</b> (basée sur les lots décortiqués) ou sélectionnez <b>Moyenne définie manuellement</b> pour saisir une cible personnalisée (%).</li>` +
        `<li><strong>Régler la tolérance (± %) :</strong> utilisez le champ numérique, le curseur ou les raccourcis. La plage zoomée en <b>%</b> et son équivalent exact en <b>kg</b> se mettent à jour instantanément.</li>` +
        `<li><strong>Contrôler le passage :</strong> si l’écart absolu <code>|Rendement réel − Référence| ≤ Tolérance</code>, le lot passe automatiquement à l’étape <b>Transport</b> (Reçu = Attendu, Freinte = 0 kg, Pertes = 0 kg). Sinon, le passage reste manuel.</li>` +
        `<li><strong>Lots déjà décortiqués :</strong> cliquez sur <b>Passer X lot(s) en Transport</b> lorsqu’il apparaît pour appliquer la règle aux lots éligibles en attente.</li>` +
      `</ol>` +
      `<div class="ug-formula">` +
        `<strong>Calcul en unités :</strong> Marge (kg) = Poids de base × (Tolérance ÷ 100) · Plage = [Poids × (Réf − Tol) ÷ 100 ; Poids × (Réf + Tol) ÷ 100]` +
      `</div>` +
      `<p class="ug-ex"><strong>Repères :</strong> ± 0,5 % à ± 1 % (contrôle strict) · ± 1,5 % à ± 2,5 % (usage courant) · ± 3 % à ± 5 % (lots hétérogènes).</p>` +
    `</div>`;
  return det;
}

function resolveOrdAutoState(section: HTMLElement, tolOverride?: number | null) {
  const modeSel = section.querySelector<HTMLSelectElement>('select[data-ord-auto-mode]');
  const avgInp = section.querySelector<HTMLInputElement>('input[data-ord-auto-avg]');
  const tolInp = section.querySelector<HTMLInputElement>('input[data-ord-auto-tol]');
  const isCustom = modeSel?.value === 'custom';

  // Extraire la moyenne historique depuis l'option du select (ex: "Moyenne historique calculée (70 %)")
  let histAvg = 70;
  const histOpt = modeSel?.querySelector<HTMLOptionElement>('option[value="hist"]');
  if (histOpt) {
    const match = (histOpt.textContent || '').match(/\(([\d\s.,]+)\s*%\)/);
    if (match) {
      const parsed = parseFrNum(match[1]);
      if (Number.isFinite(parsed) && parsed > 0 && parsed <= 100) {
        histAvg = parsed;
      }
    }
  }

  let refAvg = histAvg;
  if (isCustom && avgInp) {
    const parsedAvg = parseFrNum(avgInp.value);
    if (Number.isFinite(parsedAvg) && parsedAvg > 0 && parsedAvg <= 100) {
      refAvg = parsedAvg;
    }
  }

  let tolPct = 1.5;
  if (typeof tolOverride === 'number' && Number.isFinite(tolOverride)) {
    tolPct = clamp(tolOverride, TOL_MIN, TOL_MAX);
  } else if (tolInp) {
    const parsedTol = parseFrNum(tolInp.value);
    if (Number.isFinite(parsedTol) && parsedTol >= TOL_MIN && parsedTol <= TOL_MAX) {
      tolPct = parsedTol;
    }
  }

  const minPct = clamp(refAvg - tolPct, 0, 100);
  const maxPct = clamp(refAvg + tolPct, 0, 100);
  const targetKg = (refWeightKg * refAvg) / 100;
  const tolKg = (refWeightKg * tolPct) / 100;
  const minKg = (refWeightKg * minPct) / 100;
  const maxKg = (refWeightKg * maxPct) / 100;

  // Fenêtre zoomée dynamique pour que la plage acceptée reste toujours parfaitement lisible
  const halfSpan = clamp(Math.max(4, Math.ceil(tolPct * 2.1 + 1.5)), 4, 50);
  let winMin = refAvg - halfSpan;
  let winMax = refAvg + halfSpan;
  if (winMin < 0) {
    winMax = Math.min(100, winMax - winMin);
    winMin = 0;
  }
  if (winMax > 100) {
    winMin = Math.max(0, winMin - (winMax - 100));
    winMax = 100;
  }
  if (winMax - winMin < 1) {
    winMin = 0;
    winMax = 100;
  }

  return {
    isCustom,
    histAvg,
    refAvg,
    tolPct,
    minPct,
    maxPct,
    targetKg,
    tolKg,
    minKg,
    maxKg,
    winMin,
    winMax,
    tolInp,
    avgInp,
  };
}

function pctInWindow(val: number, winMin: number, winMax: number): number {
  const span = Math.max(0.0001, winMax - winMin);
  return clamp(((val - winMin) / span) * 100, 0, 100);
}

function syncOrdAutoLive(section: HTMLElement, tolOverride?: number | null) {
  const box = section.querySelector<HTMLElement>('.ug-tol-sync');
  if (!box) return;
  const st = resolveOrdAutoState(section, tolOverride);

  const setOut = (key: string, text: string) => {
    const el = box.querySelector<HTMLElement>(`[data-ug-out="${key}"]`);
    if (el) el.textContent = text;
  };

  setOut('ref', `${fmtFr(st.refAvg, 2)} % (${st.isCustom ? 'cible' : 'hist.'})`);
  setOut('tolPct', `± ${fmtFr(st.tolPct, 2)} pt`);
  setOut('tolUnit', `± ${fmtKg(st.tolKg)}`);
  setOut('rangePct', `${fmtFr(st.minPct, 2)} % → ${fmtFr(st.maxPct, 2)} %`);
  setOut('rangeKg', `${fmtKg(st.minKg)} → ${fmtKg(st.maxKg)}`);
  setOut('targetKg', fmtKg(st.targetKg));
  setOut('winTitle', `Échelle zoomée (${fmtFr(st.winMin, 1)} % – ${fmtFr(st.winMax, 1)} %)`);
  setOut('winSummary', st.tolPct === 0 ? `Exact : ${fmtFr(st.refAvg, 2)} % (${fmtKg(st.targetKg)})` : `Zone verte : ± ${fmtFr(st.tolPct, 2)} pt · ± ${fmtKg(st.tolKg)}`);

  // Bornes lues clairement sous la règle (sans chevauchement)
  setOut('boundMin', `${fmtFr(st.minPct, 2)} % · ${fmtKg(st.minKg)}`);
  setOut('boundRef', `Réf. ${fmtFr(st.refAvg, 2)} % · ${fmtKg(st.targetKg)}`);
  setOut('boundMax', `${fmtFr(st.maxPct, 2)} % · ${fmtKg(st.maxKg)}`);

  // Graduations de l'échelle zoomée (5 repères)
  const tickEls = box.querySelectorAll<HTMLElement>('[data-ug-tick]');
  tickEls.forEach((el, idx) => {
    const ratio = idx / Math.max(1, tickEls.length - 1);
    const tickVal = st.winMin + (st.winMax - st.winMin) * ratio;
    el.textContent = `${fmtFr(tickVal, tickVal % 1 === 0 ? 0 : 1)} %`;
  });

  // Position de la zone acceptée et du repère central sur la fenêtre zoomée
  const zoneEl = box.querySelector<HTMLElement>('[data-ug-out="zone"]');
  const refEl = box.querySelector<HTMLElement>('[data-ug-out="marker"]');
  const capL = box.querySelector<HTMLElement>('[data-ug-out="capL"]');
  const capR = box.querySelector<HTMLElement>('[data-ug-out="capR"]');
  const leftPos = pctInWindow(st.minPct, st.winMin, st.winMax);
  const rightPos = pctInWindow(st.maxPct, st.winMin, st.winMax);
  const refPos = pctInWindow(st.refAvg, st.winMin, st.winMax);
  const zoneWidth = Math.max(0, rightPos - leftPos);

  if (zoneEl) {
    zoneEl.style.left = `${leftPos}%`;
    zoneEl.style.width = `${zoneWidth}%`;
    zoneEl.classList.toggle('is-exact', st.tolPct === 0);
  }
  if (capL) capL.style.left = `${leftPos}%`;
  if (capR) capR.style.left = `${rightPos}%`;
  if (refEl) refEl.style.left = `${refPos}%`;

  // Masquer les doubles poignées quand la tolérance est 0 pour éviter tout artefact visuel
  if (capL && capR) {
    const showCaps = st.tolPct > 0;
    capL.hidden = !showCaps;
    capR.hidden = !showCaps;
  }

  // Contexte global 0 – 100 %
  const gWin = box.querySelector<HTMLElement>('[data-ug-out="gWin"]');
  const gZone = box.querySelector<HTMLElement>('[data-ug-out="gZone"]');
  const gRef = box.querySelector<HTMLElement>('[data-ug-out="gRef"]');
  if (gWin) {
    gWin.style.left = `${st.winMin}%`;
    gWin.style.width = `${Math.max(1, st.winMax - st.winMin)}%`;
  }
  if (gZone) {
    gZone.style.left = `${st.minPct}%`;
    gZone.style.width = `${Math.max(0.8, st.maxPct - st.minPct)}%`;
  }
  if (gRef) {
    gRef.style.left = `${st.refAvg}%`;
  }

  // Synchroniser le curseur tactile <input type="range">
  const slider = box.querySelector<HTMLInputElement>('[data-ug-tol-slider]');
  if (slider) {
    if (!isSliderDragging) {
      slider.value = String(st.tolPct);
    }
    const ratio = ((st.tolPct - TOL_MIN) / (TOL_MAX - TOL_MIN)) * 100;
    slider.style.setProperty('--ug-pct', `${clamp(ratio, 0, 100)}%`);
    slider.setAttribute(
      'aria-valuetext',
      `plus ou moins ${fmtFr(st.tolPct, 2)} pour cent, soit ${fmtKg(st.tolKg)}`
    );
  }
  setOut('sliderVal', `± ${fmtFr(st.tolPct, 2)} %`);

  // Bouton de synchro proportionnelle (2 % de la référence active)
  const pctOfRefBtn = box.querySelector<HTMLButtonElement>('[data-ug-tol-rel]');
  if (pctOfRefBtn) {
    const relTol = Math.min(TOL_MAX, Math.max(0, +(st.refAvg * 0.02).toFixed(2)));
    pctOfRefBtn.textContent = `2 % réf. (± ${fmtFr(relTol, 2)} %)`;
    pctOfRefBtn.dataset.ugTolRel = String(relTol);
    pctOfRefBtn.classList.toggle('is-on', Math.abs(relTol - st.tolPct) < 0.01);
  }

  // Marquer le bouton de preset actif
  box.querySelectorAll<HTMLButtonElement>('[data-ug-tol-preset]').forEach((btn) => {
    const v = Number(btn.dataset.ugTolPreset);
    btn.classList.toggle('is-on', Number.isFinite(v) && Math.abs(v - st.tolPct) < 0.01);
  });

  // Mettre à jour aussi le bandeau méta supérieur en temps réel (tolérance en % ET en kg)
  const metaEl = section.querySelector<HTMLElement>('.saas-ord-auto-meta');
  if (metaEl) {
    let unitTag = metaEl.querySelector<HTMLElement>('.ug-meta-unit');
    if (!unitTag) {
      unitTag = document.createElement('span');
      unitTag.className = 'ug-meta-unit';
      metaEl.appendChild(unitTag);
    }
    unitTag.innerHTML = ` · Équivalent : <b>± ${fmtKg(st.tolKg)}</b> (base ${fmtKg(refWeightKg)})`;
  }
}

function buildTolSyncBox(): HTMLDivElement {
  uidCounter += 1;
  const refInputId = `ug-ref-kg-${uidCounter}`;
  const sliderId = `ug-tol-rng-${uidCounter}`;

  const box = document.createElement('div');
  box.className = 'ug-tol-sync';
  box.setAttribute('aria-live', 'polite');

  box.innerHTML =
    `<div class="ug-tol-sync-hd">` +
      `<div class="ug-tol-title">` +
        `<strong>Plage de tolérance &amp; conversion en unités</strong>` +
        `<span class="ug-tol-sub">Synchronisée avec la référence active</span>` +
      `</div>` +
      `<div class="ug-tol-base">` +
        `<label class="ug-base-field" for="${refInputId}">` +
          `<span>Poids de base</span>` +
          `<span class="ug-base-inp-wrap">` +
            `<input id="${refInputId}" class="ug-ref-kg" type="number" min="1" max="1000000" step="100" value="${refWeightKg}" aria-label="Poids de référence en kg pour convertir la tolérance en unités">` +
            `<span class="ug-base-unit" aria-hidden="true">kg</span>` +
          `</span>` +
        `</label>` +
        `<div class="ug-tol-presets" role="group" aria-label="Raccourcis de tolérance">` +
          `<button type="button" class="ug-seg" data-ug-tol-preset="0.5">± 0,5 %</button>` +
          `<button type="button" class="ug-seg" data-ug-tol-preset="1">± 1 %</button>` +
          `<button type="button" class="ug-seg" data-ug-tol-preset="1.5">± 1,5 %</button>` +
          `<button type="button" class="ug-seg" data-ug-tol-preset="2">± 2 %</button>` +
          `<button type="button" class="ug-seg" data-ug-tol-preset="3">± 3 %</button>` +
          `<button type="button" class="ug-seg" data-ug-tol-rel="1.4">2 % réf.</button>` +
        `</div>` +
      `</div>` +
    `</div>` +

    `<div class="ug-tol-kpis">` +
      `<div class="ug-kpi"><span>Référence active</span><b data-ug-out="ref">—</b></div>` +
      `<div class="ug-kpi"><span>Poids théorique</span><b data-ug-out="targetKg">—</b></div>` +
      `<div class="ug-kpi"><span>Tolérance (points)</span><b data-ug-out="tolPct">—</b></div>` +
      `<div class="ug-kpi is-accent"><span>Marge en unités</span><b data-ug-out="tolUnit">—</b></div>` +
      `<div class="ug-kpi"><span>Plage acceptée (%)</span><b data-ug-out="rangePct">—</b></div>` +
      `<div class="ug-kpi"><span>Plage acceptée (kg)</span><b data-ug-out="rangeKg">—</b></div>` +
    `</div>` +

    `<div class="ug-range-panel">` +
      `<div class="ug-range-hd">` +
        `<span class="ug-range-title" data-ug-out="winTitle">Échelle zoomée</span>` +
        `<span class="ug-range-legend" data-ug-out="winSummary">—</span>` +
      `</div>` +

      `<div class="ug-scale-wrap" role="img" aria-label="Visualisation de la plage de rendement acceptée autour de la référence">` +
        `<div class="ug-scale-track">` +
          `<div class="ug-scale-grid" aria-hidden="true">` +
            `<span></span><span></span><span></span><span></span><span></span>` +
          `</div>` +
          `<div class="ug-scale-zone" data-ug-out="zone"></div>` +
          `<div class="ug-scale-cap is-l" data-ug-out="capL"></div>` +
          `<div class="ug-scale-cap is-r" data-ug-out="capR"></div>` +
          `<div class="ug-scale-ref" data-ug-out="marker"></div>` +
        `</div>` +
        `<div class="ug-scale-ticks" aria-hidden="true">` +
          `<span data-ug-tick="0">—</span>` +
          `<span data-ug-tick="1">—</span>` +
          `<span data-ug-tick="2">—</span>` +
          `<span data-ug-tick="3">—</span>` +
          `<span data-ug-tick="4">—</span>` +
        `</div>` +
      `</div>` +

      `<div class="ug-bounds">` +
        `<div class="ug-bound is-min"><span class="ug-bound-lbl">Borne min.</span><b data-ug-out="boundMin">—</b></div>` +
        `<div class="ug-bound is-ref"><span class="ug-bound-lbl">Cible / Référence</span><b data-ug-out="boundRef">—</b></div>` +
        `<div class="ug-bound is-max"><span class="ug-bound-lbl">Borne max.</span><b data-ug-out="boundMax">—</b></div>` +
      `</div>` +

      `<div class="ug-slider-row">` +
        `<label class="ug-slider-lbl" for="${sliderId}">Ajuster la tolérance</label>` +
        `<span class="ug-slider-edge" aria-hidden="true">0 %</span>` +
        `<input id="${sliderId}" class="ug-tol-slider" type="range" min="${TOL_MIN}" max="${TOL_MAX}" step="0.1" value="1.5" data-ug-tol-slider="1" aria-label="Curseur de tolérance d'écart en pourcentage">` +
        `<span class="ug-slider-edge" aria-hidden="true">25 %</span>` +
        `<output class="ug-slider-val" for="${sliderId}" data-ug-out="sliderVal">± 1,5 %</output>` +
      `</div>` +

      `<div class="ug-global-row" aria-hidden="true">` +
        `<span class="ug-global-lbl">Vue 0–100 %</span>` +
        `<div class="ug-global-track">` +
          `<div class="ug-global-win" data-ug-out="gWin"></div>` +
          `<div class="ug-global-zone" data-ug-out="gZone"></div>` +
          `<div class="ug-global-ref" data-ug-out="gRef"></div>` +
        `</div>` +
      `</div>` +
    `</div>`;
  return box;
}

function applyTolValueToInput(section: HTMLElement, val: number, commit: boolean) {
  const clamped = clamp(+val.toFixed(2), TOL_MIN, TOL_MAX);
  const tolInp = section.querySelector<HTMLInputElement>('input[data-ord-auto-tol]');
  if (tolInp) {
    tolInp.value = fmtTolInput(clamped);
    if (commit) {
      tolInp.dispatchEvent(new Event('input', { bubbles: true }));
      tolInp.dispatchEvent(new Event('change', { bubbles: true }));
    }
  }
  syncOrdAutoLive(section, clamped);
}

function injectEnhancements() {
  // 1. Mode d'emploi dans Calculateur · Coût unitaire réel du transport (Ar/kg)
  document.querySelectorAll<HTMLElement>('section.tiers-trcalc').forEach((sec) => {
    if (!sec.querySelector(':scope > details.ug-panel[data-ug-key="trcalc"]')) {
      const foot = sec.querySelector('.tiers-trcalc-foot');
      const guide = buildTransportGuideEl();
      if (foot) sec.insertBefore(guide, foot);
      else sec.appendChild(guide);
    }
  });

  // 2. Synchronisation dynamique + Plage visuelle + Mode d'emploi dans Automatiser Décorticage → Transport
  document.querySelectorAll<HTMLElement>('section.saas-ord-auto').forEach((sec) => {
    const existingBox = sec.querySelector<HTMLElement>(':scope > .ug-tol-sync');
    if (!existingBox) {
      const guide = sec.querySelector(':scope > details.ug-panel[data-ug-key="ordauto"]');
      const syncBox = buildTolSyncBox();
      if (guide) sec.insertBefore(syncBox, guide);
      else sec.appendChild(syncBox);
    }
    if (!sec.querySelector(':scope > details.ug-panel[data-ug-key="ordauto"]')) {
      sec.appendChild(buildOrdAutoGuideEl());
    }
    syncOrdAutoLive(sec, isSliderDragging ? pendingTolValue : null);
  });
}

function scheduleInject() {
  if (rafId) return;
  rafId = window.requestAnimationFrame(() => {
    rafId = 0;
    injectEnhancements();
  });
}

export function initGuidesAndAutoSync() {
  if (initialized) return;
  initialized = true;

  // Mise à jour fluide en temps réel pendant la saisie ou le glissement du curseur
  document.addEventListener('input', (ev) => {
    const t = ev.target as HTMLInputElement | null;
    if (!t) return;

    if (t.classList.contains('ug-ref-kg')) {
      const v = Number(t.value);
      if (Number.isFinite(v) && v > 0 && v <= 1_000_000) {
        refWeightKg = v;
        try {
          localStorage.setItem(STORAGE_REF_KG, String(v));
        } catch {
          // ignore
        }
        const sec = t.closest<HTMLElement>('section.saas-ord-auto');
        if (sec) syncOrdAutoLive(sec);
      }
      return;
    }

    if (t.matches('[data-ug-tol-slider]')) {
      const v = Number(t.value);
      if (Number.isFinite(v)) {
        isSliderDragging = true;
        pendingTolValue = v;
        const sec = t.closest<HTMLElement>('section.saas-ord-auto');
        if (sec) applyTolValueToInput(sec, v, false);
      }
      return;
    }

    if (t.matches('[data-ord-auto-avg], [data-ord-auto-tol]')) {
      const sec = t.closest<HTMLElement>('section.saas-ord-auto');
      if (sec) syncOrdAutoLive(sec);
    }
  });

  // Validation persistante au relâchement du curseur ou à la sortie du champ
  document.addEventListener('change', (ev) => {
    const t = ev.target as HTMLElement | null;
    if (!t) return;

    if (t.matches('[data-ug-tol-slider]')) {
      const v = Number((t as HTMLInputElement).value);
      isSliderDragging = false;
      pendingTolValue = null;
      const sec = t.closest<HTMLElement>('section.saas-ord-auto');
      if (sec && Number.isFinite(v)) applyTolValueToInput(sec, v, true);
      return;
    }

    if (t.matches('[data-ord-auto-mode], [data-ord-auto-avg], [data-ord-auto-tol]')) {
      const sec = t.closest<HTMLElement>('section.saas-ord-auto');
      if (sec) window.setTimeout(() => syncOrdAutoLive(sec), 25);
    }
  });

  // Sécurité : libérer l'état de drag si l'utilisateur relâche le pointeur ailleurs
  const endDrag = () => {
    if (!isSliderDragging) return;
    isSliderDragging = false;
    pendingTolValue = null;
  };
  document.addEventListener('pointerup', endDrag);
  document.addEventListener('pointercancel', endDrag);

  // Clics sur les raccourcis de tolérance & bouton "2 % réf."
  document.addEventListener('click', (ev) => {
    const t = ev.target as HTMLElement | null;
    if (!t || !t.closest) return;
    const presetBtn = t.closest<HTMLButtonElement>('[data-ug-tol-preset]');
    if (presetBtn) {
      const sec = presetBtn.closest<HTMLElement>('section.saas-ord-auto');
      const v = Number(presetBtn.dataset.ugTolPreset);
      if (sec && Number.isFinite(v)) applyTolValueToInput(sec, v, true);
      return;
    }
    const relBtn = t.closest<HTMLButtonElement>('[data-ug-tol-rel]');
    if (relBtn) {
      const sec = relBtn.closest<HTMLElement>('section.saas-ord-auto');
      const v = Number(relBtn.dataset.ugTolRel);
      if (sec && Number.isFinite(v)) applyTolValueToInput(sec, v, true);
    }
  });

  const mainEl = document.getElementById('m');
  if (mainEl) {
    const obs = new MutationObserver(() => scheduleInject());
    obs.observe(mainEl, { childList: true, subtree: true });
  }
  scheduleInject();
}
