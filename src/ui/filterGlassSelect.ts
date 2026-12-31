/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 *
 * Accessible glassmorphism select enhancer for "Recherche et filtres" menus.
 * Progressively enhances native <select> elements inside filter/search bars
 * without altering filtering logic, option values, or existing event listeners.
 *
 * Supports:
 * - Single & multiple selection (compact removable tags in multiple mode)
 * - Hierarchical <optgroup> sections preserving logical order
 * - Internal search box automatically enabled on long lists (> 6 options)
 * - Clear action button, SVG checkmark, rotating chevron, empty state
 * - Full keyboard navigation (Arrows, Home, End, Enter, Space, Escape, Tab)
 * - Complete ARIA roles/states + polite aria-live announcements
 * - Portaled glassmorphism panel (backdrop-filter: blur(15px)) with viewport
 *   clamping, flip-up, and full-width mobile fallback
 */

const TARGET_SELECT_SEL = [
  'main#m section.saas-ord-filt select',
  'main#m .saas-bud-ctl select',
  'main#m .co-fg select',
  'main#m .saas-toolbar select',
  'main#m .bar.sb select',
].join(', ');

const SEARCH_THRESHOLD = 6;
const PANEL_GAP = 6;
const VIEWPORT_PAD = 12;
const MOBILE_BREAKPOINT = 640;

const CHEVRON_SVG =
  '<svg class="fms-ico-chev" width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.1" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M6 9l6 6 6-6"/></svg>';

const CHECK_SVG =
  '<svg class="fms-ico-chk" width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M20 6L9 17l-5-5"/></svg>';

const CLEAR_SVG =
  '<svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.3" stroke-linecap="round" aria-hidden="true"><path d="M6 6l12 12M18 6L6 18"/></svg>';

const SEARCH_SVG =
  '<svg class="fms-ico-srch" width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><circle cx="11" cy="11" r="7"/><path d="m20 20-3.5-3.5"/></svg>';

const EMPTY_SVG =
  '<svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><circle cx="11" cy="11" r="7"/><path d="m20 20-3.5-3.5M8.5 11h5"/></svg>';

interface SelectInstance {
  select: HTMLSelectElement;
  wrap: HTMLDivElement;
  trigger: HTMLButtonElement;
  valueBox: HTMLSpanElement;
  clearBtn: HTMLButtonElement;
  chevBox: HTMLSpanElement;
  listboxId: string;
  labelText: string;
  isOpen: boolean;
  activeIdx: number;
  searchQuery: string;
  typeAhead: string;
  typeAheadTimer: number;
  optionEls: HTMLElement[];
  optionObserver: MutationObserver;
  lastSig: string;
}

let initialized = false;
let uidCounter = 0;
let liveRegion: HTMLDivElement | null = null;
let openInstance: SelectInstance | null = null;
let panelEl: HTMLDivElement | null = null;
let searchWrapEl: HTMLDivElement | null = null;
let searchInputEl: HTMLInputElement | null = null;
let searchClearBtn: HTMLButtonElement | null = null;
let listEl: HTMLDivElement | null = null;
let panelHeadEl: HTMLDivElement | null = null;
let panelTitleEl: HTMLSpanElement | null = null;
let panelCountEl: HTMLSpanElement | null = null;
let closeTimer = 0;
let domObserver: MutationObserver | null = null;
let scanRaf = 0;

const instances = new WeakMap<HTMLSelectElement, SelectInstance>();
const allInstances = new Set<SelectInstance>();

function normalizeText(value: string): string {
  return value
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .trim();
}

function getViewportBox() {
  const vv = window.visualViewport;
  if (vv && vv.width > 0 && vv.height > 0) {
    return {
      left: vv.offsetLeft,
      top: vv.offsetTop,
      width: vv.width,
      height: vv.height,
      right: vv.offsetLeft + vv.width,
      bottom: vv.offsetTop + vv.height,
    };
  }
  const w = Math.max(0, Math.min(document.documentElement.clientWidth || window.innerWidth, window.innerWidth));
  const h = Math.max(0, Math.min(document.documentElement.clientHeight || window.innerHeight, window.innerHeight));
  return { left: 0, top: 0, width: w, height: h, right: w, bottom: h };
}

function ensureLiveRegion(): HTMLDivElement {
  if (liveRegion && liveRegion.isConnected) return liveRegion;
  liveRegion = document.createElement('div');
  liveRegion.id = 'fms-live-region';
  liveRegion.className = 'fms-sr';
  liveRegion.setAttribute('aria-live', 'polite');
  liveRegion.setAttribute('aria-atomic', 'true');
  document.body.appendChild(liveRegion);
  return liveRegion;
}

function announce(message: string): void {
  const region = ensureLiveRegion();
  region.textContent = '';
  window.requestAnimationFrame(() => {
    region.textContent = message;
  });
}

function extractLabelText(select: HTMLSelectElement): string {
  const aria = select.getAttribute('aria-label');
  if (aria && aria.trim()) return aria.trim();
  const label = select.closest('label');
  if (label) {
    let txt = '';
    label.childNodes.forEach((node) => {
      if (node.nodeType === Node.TEXT_NODE) {
        txt += node.nodeValue || '';
      }
    });
    const cleaned = txt.replace(/\s+/g, ' ').trim();
    if (cleaned) return cleaned;
  }
  if (select.id) {
    const extLabel = document.querySelector(`label[for="${CSS.escape(select.id)}"]`);
    if (extLabel && extLabel.textContent) {
      const cleaned = extLabel.textContent.replace(/\s+/g, ' ').trim();
      if (cleaned) return cleaned;
    }
  }
  return 'Sélectionner une option';
}

function getDefaultOption(select: HTMLSelectElement): HTMLOptionElement | null {
  const opts = Array.from(select.options);
  if (!opts.length) return null;
  const emptyOpt = opts.find((o) => !o.disabled && o.value === '');
  if (emptyOpt) return emptyOpt;
  const allOpt = opts.find((o) => !o.disabled && o.value === 'all');
  if (allOpt) return allOpt;
  return null;
}

function getPlaceholderText(select: HTMLSelectElement): string {
  const explicit = select.getAttribute('data-placeholder') || select.getAttribute('placeholder');
  if (explicit && explicit.trim()) return explicit.trim();
  const def = getDefaultOption(select);
  if (def && def.textContent && def.textContent.trim()) return def.textContent.trim();
  return 'Choisir…';
}

function hasActiveSelection(select: HTMLSelectElement): boolean {
  if (select.multiple) {
    return Array.from(select.selectedOptions).length > 0;
  }
  const def = getDefaultOption(select);
  if (def) {
    return select.value !== def.value;
  }
  return false;
}

function getOptionsSignature(select: HTMLSelectElement): string {
  const parts: string[] = [
    select.disabled ? 'D' : 'E',
    select.multiple ? 'M' : 'S',
    select.value,
  ];
  for (let i = 0; i < select.options.length; i++) {
    const o = select.options[i];
    parts.push(`${i}:${o.value}:${o.selected ? 1 : 0}:${o.disabled ? 1 : 0}:${o.textContent || ''}`);
  }
  return parts.join('|');
}

function shouldShowSearch(select: HTMLSelectElement): boolean {
  if (select.dataset.searchable === 'true') return true;
  if (select.dataset.searchable === 'false') return false;
  return select.options.length > SEARCH_THRESHOLD;
}

function emitNativeChange(select: HTMLSelectElement): void {
  select.dispatchEvent(new Event('input', { bubbles: true }));
  select.dispatchEvent(new Event('change', { bubbles: true }));
}

function isSortSelect(select: HTMLSelectElement): boolean {
  return select.matches('[data-sort]') || select.dataset.mtF === 'sort' || select.hasAttribute('data-bud-sort');
}

function syncTrigger(inst: SelectInstance): void {
  const { select, trigger, valueBox, clearBtn, wrap } = inst;
  if (!select.isConnected) return;

  const isDisabled = select.disabled;
  trigger.disabled = isDisabled;
  trigger.setAttribute('aria-disabled', isDisabled ? 'true' : 'false');
  wrap.classList.toggle('is-disabled', isDisabled);
  wrap.classList.toggle('is-multiple', select.multiple);
  wrap.classList.toggle('is-sort', isSortSelect(select));

  const active = hasActiveSelection(select);
  wrap.classList.toggle('has-value', active);

  // Sync ARIA label if changed externally
  inst.labelText = extractLabelText(select);
  trigger.setAttribute('aria-label', inst.labelText);

  valueBox.innerHTML = '';

  if (select.multiple) {
    const selected = Array.from(select.selectedOptions);
    if (!selected.length) {
      const ph = document.createElement('span');
      ph.className = 'fms-placeholder';
      ph.textContent = getPlaceholderText(select);
      valueBox.appendChild(ph);
      trigger.removeAttribute('title');
    } else {
      const maxVisible = 2;
      const tagsWrap = document.createElement('span');
      tagsWrap.className = 'fms-tags';
      selected.slice(0, maxVisible).forEach((opt) => {
        const tag = document.createElement('span');
        tag.className = 'fms-tag';
        const txt = document.createElement('span');
        txt.className = 'fms-tag-txt';
        txt.textContent = (opt.textContent || opt.value).trim();
        tag.appendChild(txt);
        if (!isDisabled) {
          const rm = document.createElement('button');
          rm.type = 'button';
          rm.className = 'fms-tag-rm';
          rm.tabIndex = -1;
          rm.setAttribute('aria-label', `Retirer ${txt.textContent}`);
          rm.innerHTML = CLEAR_SVG;
          rm.addEventListener('click', (e) => {
            e.preventDefault();
            e.stopPropagation();
            opt.selected = false;
            emitNativeChange(select);
            syncTrigger(inst);
            if (inst.isOpen) renderPanelOptions(inst);
            announce(`${txt.textContent} retiré`);
          });
          tag.appendChild(rm);
        }
        tagsWrap.appendChild(tag);
      });
      if (selected.length > maxVisible) {
        const more = document.createElement('span');
        more.className = 'fms-tag fms-tag-more';
        more.textContent = `+${selected.length - maxVisible}`;
        tagsWrap.appendChild(more);
      }
      valueBox.appendChild(tagsWrap);
      trigger.title = selected.map((o) => (o.textContent || o.value).trim()).join(', ');
    }
  } else {
    const selectedOpt = select.options[select.selectedIndex] || null;
    const displayText = selectedOpt ? (selectedOpt.textContent || selectedOpt.value).trim() : getPlaceholderText(select);
    const valSpan = document.createElement('span');
    const isPlaceholder = !active;
    valSpan.className = isPlaceholder ? 'fms-placeholder' : 'fms-val-txt';
    valSpan.textContent = displayText;
    valueBox.appendChild(valSpan);
    // Always expose full text via title so truncated labels remain readable
    trigger.title = displayText;
  }

  // Clear button only when a non-default selection exists and select is enabled
  const canClear = active && !isDisabled && (select.multiple || getDefaultOption(select) !== null);
  clearBtn.hidden = !canClear;
  clearBtn.setAttribute('aria-hidden', canClear ? 'false' : 'true');
  wrap.classList.toggle('has-clear', canClear);

  // Sync active filter attribute on wrapper for CSS highlight
  if (select.hasAttribute('data-filt-active') || active) {
    wrap.toggleAttribute('data-filt-active', active);
  } else {
    wrap.removeAttribute('data-filt-active');
  }

  inst.lastSig = getOptionsSignature(select);
}

function ensurePanel(): HTMLDivElement {
  if (panelEl && panelEl.isConnected) return panelEl;

  panelEl = document.createElement('div');
  panelEl.id = 'fms-panel';
  panelEl.className = 'fms-pop';
  panelEl.hidden = true;
  panelEl.innerHTML =
    '<div class="fms-pop-hd">' +
      '<span class="fms-pop-title"></span>' +
      '<span class="fms-pop-cnt" aria-live="polite"></span>' +
    '</div>' +
    '<div class="fms-search" hidden>' +
      SEARCH_SVG +
      '<input type="text" class="fms-search-in" role="searchbox" autocomplete="off" spellcheck="false" placeholder="Rechercher une option…" aria-label="Rechercher dans les options" />' +
      '<button type="button" class="fms-search-clr" aria-label="Effacer la recherche" hidden>' + CLEAR_SVG + '</button>' +
    '</div>' +
    '<div class="fms-list" role="listbox" tabindex="-1"></div>';

  document.body.appendChild(panelEl);

  panelHeadEl = panelEl.querySelector('.fms-pop-hd');
  panelTitleEl = panelEl.querySelector('.fms-pop-title');
  panelCountEl = panelEl.querySelector('.fms-pop-cnt');
  searchWrapEl = panelEl.querySelector('.fms-search');
  searchInputEl = panelEl.querySelector('.fms-search-in');
  searchClearBtn = panelEl.querySelector('.fms-search-clr');
  listEl = panelEl.querySelector('.fms-list');

  searchInputEl!.addEventListener('input', () => {
    if (!openInstance) return;
    openInstance.searchQuery = searchInputEl!.value;
    if (searchClearBtn) searchClearBtn.hidden = !openInstance.searchQuery;
    openInstance.activeIdx = 0;
    renderPanelOptions(openInstance);
    positionPanel(openInstance);
  });

  searchInputEl!.addEventListener('keydown', (e) => {
    if (!openInstance) return;
    handleNavigationKey(e, openInstance, true);
  });

  searchClearBtn!.addEventListener('click', (e) => {
    e.preventDefault();
    e.stopPropagation();
    if (!openInstance || !searchInputEl) return;
    searchInputEl.value = '';
    openInstance.searchQuery = '';
    searchClearBtn!.hidden = true;
    openInstance.activeIdx = 0;
    renderPanelOptions(openInstance);
    searchInputEl.focus({ preventScroll: true });
    positionPanel(openInstance);
  });

  listEl!.addEventListener('keydown', (e) => {
    if (!openInstance) return;
    handleNavigationKey(e, openInstance, false);
  });

  panelEl.addEventListener('pointerdown', (e) => {
    // Keep focus stable inside the panel
    const target = e.target as HTMLElement | null;
    if (target && target !== searchInputEl && !target.closest('.fms-search-in')) {
      e.preventDefault();
    }
  });

  return panelEl;
}

function setActiveOption(inst: SelectInstance, idx: number, scrollIntoView = true): void {
  const opts = inst.optionEls.filter((el) => el.getAttribute('aria-disabled') !== 'true');
  if (!opts.length) {
    inst.activeIdx = -1;
    inst.trigger.removeAttribute('aria-activedescendant');
    return;
  }
  const bounded = ((idx % opts.length) + opts.length) % opts.length;
  inst.activeIdx = bounded;

  inst.optionEls.forEach((el) => el.classList.remove('is-active'));
  const target = opts[bounded];
  target.classList.add('is-active');
  if (target.id) {
    inst.trigger.setAttribute('aria-activedescendant', target.id);
    if (searchInputEl && !searchWrapEl?.hidden) {
      searchInputEl.setAttribute('aria-activedescendant', target.id);
    }
  }
  if (scrollIntoView) {
    try {
      target.scrollIntoView({ block: 'nearest' });
    } catch {
      // Ignore unsupported options
    }
  }
}

function selectOption(inst: SelectInstance, optEl: HTMLElement): void {
  const idxStr = optEl.dataset.fmsIdx;
  if (idxStr == null) return;
  const optIndex = Number.parseInt(idxStr, 10);
  const nativeOpt = inst.select.options[optIndex];
  if (!nativeOpt || nativeOpt.disabled) return;

  const optLabel = (nativeOpt.textContent || nativeOpt.value).trim();

  if (inst.select.multiple) {
    nativeOpt.selected = !nativeOpt.selected;
    emitNativeChange(inst.select);
    syncTrigger(inst);
    renderPanelOptions(inst);
    announce(`${optLabel} ${nativeOpt.selected ? 'sélectionné' : 'retiré'}`);
  } else {
    const changed = inst.select.selectedIndex !== optIndex;
    inst.select.selectedIndex = optIndex;
    if (changed) {
      emitNativeChange(inst.select);
    }
    syncTrigger(inst);
    closePanel(true);
    if (changed) {
      announce(`${inst.labelText} : ${optLabel}`);
    }
  }
}

function renderPanelOptions(inst: SelectInstance): void {
  if (!listEl) return;
  const { select, searchQuery } = inst;
  const q = normalizeText(searchQuery);

  listEl.innerHTML = '';
  listEl.id = inst.listboxId;
  listEl.setAttribute('aria-label', inst.labelText);
  if (select.multiple) listEl.setAttribute('aria-multiselectable', 'true');
  else listEl.removeAttribute('aria-multiselectable');

  inst.optionEls = [];
  let visibleCount = 0;
  let globalOptIdx = 0;
  let selectedPosInVisible = -1;

  const createOptionButton = (opt: HTMLOptionElement, nativeIdx: number): HTMLElement | null => {
    const label = (opt.textContent || opt.value).trim();
    if (q && !normalizeText(label).includes(q)) return null;

    const btn = document.createElement('div');
    btn.className = 'fms-opt';
    btn.id = `${inst.listboxId}-opt-${nativeIdx}`;
    btn.setAttribute('role', 'option');
    btn.setAttribute('aria-selected', opt.selected ? 'true' : 'false');
    if (opt.disabled) btn.setAttribute('aria-disabled', 'true');
    btn.dataset.fmsIdx = String(nativeIdx);
    btn.title = label;

    const isDefaultPlaceholder = !select.multiple && opt === getDefaultOption(select);
    if (opt.selected) btn.classList.add('is-selected');
    if (opt.disabled) btn.classList.add('is-disabled');
    if (isDefaultPlaceholder) btn.classList.add('is-default');

    if (select.multiple) {
      const box = document.createElement('span');
      box.className = 'fms-opt-box';
      box.setAttribute('aria-hidden', 'true');
      if (opt.selected) box.innerHTML = CHECK_SVG;
      btn.appendChild(box);
    }

    const txt = document.createElement('span');
    txt.className = 'fms-opt-txt';
    txt.textContent = label;
    btn.appendChild(txt);

    if (!select.multiple) {
      const chk = document.createElement('span');
      chk.className = 'fms-opt-chk';
      chk.setAttribute('aria-hidden', 'true');
      if (opt.selected) chk.innerHTML = CHECK_SVG;
      btn.appendChild(chk);
    }

    btn.addEventListener('pointerenter', () => {
      if (opt.disabled) return;
      const enabled = inst.optionEls.filter((el) => el.getAttribute('aria-disabled') !== 'true');
      const pos = enabled.indexOf(btn);
      if (pos >= 0) setActiveOption(inst, pos, false);
    });

    btn.addEventListener('click', (e) => {
      e.preventDefault();
      e.stopPropagation();
      if (opt.disabled) return;
      selectOption(inst, btn);
    });

    if (opt.selected && !opt.disabled && selectedPosInVisible < 0) {
      selectedPosInVisible = inst.optionEls.filter((el) => el.getAttribute('aria-disabled') !== 'true').length;
    }

    inst.optionEls.push(btn);
    visibleCount++;
    return btn;
  };

  // Preserve exact DOM order including hierarchical <optgroup>
  const children = Array.from(select.children);
  children.forEach((child) => {
    if (child.tagName === 'OPTGROUP') {
      const grp = child as HTMLOptGroupElement;
      const grpOpts = Array.from(grp.children).filter((c): c is HTMLOptionElement => c.tagName === 'OPTION');
      const grpEl = document.createElement('div');
      grpEl.className = 'fms-group';
      grpEl.setAttribute('role', 'group');
      const grpLblId = `${inst.listboxId}-grp-${globalOptIdx}`;
      grpEl.setAttribute('aria-labelledby', grpLblId);

      const grpHd = document.createElement('div');
      grpHd.className = 'fms-group-lbl';
      grpHd.id = grpLblId;
      grpHd.textContent = grp.label || '';
      grpEl.appendChild(grpHd);

      let grpVisible = 0;
      grpOpts.forEach((opt) => {
        const el = createOptionButton(opt, globalOptIdx++);
        if (el) {
          grpEl.appendChild(el);
          grpVisible++;
        }
      });

      if (grpVisible > 0) {
        listEl!.appendChild(grpEl);
      }
    } else if (child.tagName === 'OPTION') {
      const el = createOptionButton(child as HTMLOptionElement, globalOptIdx++);
      if (el) listEl!.appendChild(el);
    }
  });

  if (panelCountEl) {
    panelCountEl.textContent = q
      ? `${visibleCount} / ${select.options.length}`
      : `${select.options.length}`;
  }

  if (visibleCount === 0) {
    const empty = document.createElement('div');
    empty.className = 'fms-empty';
    empty.setAttribute('role', 'status');
    empty.innerHTML =
      EMPTY_SVG +
      '<span>Aucun résultat ne correspond</span>' +
      (q ? `<small>Essayer un autre terme que « ${searchQuery.replace(/[<>&"]/g, '')} »</small>` : '');
    listEl.appendChild(empty);
    inst.activeIdx = -1;
    inst.trigger.removeAttribute('aria-activedescendant');
    return;
  }

  const targetIdx = selectedPosInVisible >= 0 && !q ? selectedPosInVisible : 0;
  setActiveOption(inst, targetIdx, !q);
}

function positionPanel(inst: SelectInstance): void {
  if (!panelEl) return;
  const vp = getViewportBox();
  const rect = inst.trigger.getBoundingClientRect();
  const isMobile = vp.width <= MOBILE_BREAKPOINT;

  panelEl.classList.remove('is-flip-up', 'is-full-w');

  if (isMobile) {
    const width = Math.max(200, vp.width - VIEWPORT_PAD * 2);
    panelEl.classList.add('is-full-w');
    panelEl.style.left = `${Math.round(vp.left + VIEWPORT_PAD)}px`;
    panelEl.style.right = 'auto';
    panelEl.style.width = `${Math.round(width)}px`;

    const maxH = Math.max(200, Math.min(420, Math.round(vp.height * 0.62)));
    panelEl.style.maxHeight = `${maxH}px`;

    const spaceBelow = vp.bottom - rect.bottom - PANEL_GAP - VIEWPORT_PAD;
    const spaceAbove = rect.top - vp.top - PANEL_GAP - VIEWPORT_PAD;
    const panelH = Math.min(panelEl.scrollHeight || 260, maxH);

    let top = rect.bottom + PANEL_GAP;
    if (spaceBelow < Math.min(200, panelH) && spaceAbove > spaceBelow) {
      panelEl.classList.add('is-flip-up');
      const avail = Math.max(160, Math.min(maxH, spaceAbove));
      panelEl.style.maxHeight = `${Math.round(avail)}px`;
      top = Math.max(vp.top + VIEWPORT_PAD, rect.top - Math.min(panelH, avail) - PANEL_GAP);
    } else {
      const avail = Math.max(160, Math.min(maxH, spaceBelow));
      panelEl.style.maxHeight = `${Math.round(avail)}px`;
      top = Math.max(vp.top + VIEWPORT_PAD, Math.min(top, vp.bottom - avail - VIEWPORT_PAD));
    }
    panelEl.style.top = `${Math.round(top)}px`;
    return;
  }

  // Desktop / tablet: match trigger width (at least 220px for readability)
  const minDesired = Math.max(rect.width, 220);
  const availWidth = vp.width - VIEWPORT_PAD * 2;
  const fullFallback = availWidth < 260 || minDesired > availWidth;
  const width = fullFallback ? availWidth : Math.min(Math.max(rect.width, 228), Math.min(380, availWidth));

  if (fullFallback) panelEl.classList.add('is-full-w');

  let left = rect.left;
  if (left + width > vp.right - VIEWPORT_PAD) {
    left = vp.right - VIEWPORT_PAD - width;
  }
  left = Math.max(vp.left + VIEWPORT_PAD, left);

  panelEl.style.width = `${Math.round(width)}px`;
  panelEl.style.left = `${Math.round(left)}px`;
  panelEl.style.right = 'auto';

  const spaceBelow = vp.bottom - rect.bottom - PANEL_GAP - VIEWPORT_PAD;
  const spaceAbove = rect.top - vp.top - PANEL_GAP - VIEWPORT_PAD;
  const maxDesktop = Math.min(360, Math.max(180, vp.height - VIEWPORT_PAD * 2));

  panelEl.style.maxHeight = `${Math.round(maxDesktop)}px`;
  const naturalH = panelEl.scrollHeight || 260;

  let top = rect.bottom + PANEL_GAP;
  if (spaceBelow < Math.min(220, naturalH) && spaceAbove > spaceBelow) {
    panelEl.classList.add('is-flip-up');
    const avail = Math.max(140, Math.min(maxDesktop, spaceAbove));
    panelEl.style.maxHeight = `${Math.round(avail)}px`;
    top = Math.max(vp.top + VIEWPORT_PAD, rect.top - Math.min(naturalH, avail) - PANEL_GAP);
  } else {
    const avail = Math.max(140, Math.min(maxDesktop, spaceBelow));
    panelEl.style.maxHeight = `${Math.round(avail)}px`;
  }

  panelEl.style.top = `${Math.round(top)}px`;
}

function openPanel(inst: SelectInstance): void {
  if (inst.select.disabled) return;
  if (openInstance && openInstance !== inst) {
    closePanel(false);
  }
  if (closeTimer) {
    window.clearTimeout(closeTimer);
    closeTimer = 0;
  }

  const panel = ensurePanel();
  openInstance = inst;
  inst.isOpen = true;
  inst.searchQuery = '';
  inst.wrap.classList.add('is-open');
  inst.trigger.setAttribute('aria-expanded', 'true');
  inst.trigger.setAttribute('aria-controls', inst.listboxId);

  const searchable = shouldShowSearch(inst.select);
  if (panelHeadEl && panelTitleEl) {
    panelTitleEl.textContent = inst.labelText;
    panelHeadEl.hidden = false;
  }
  if (searchWrapEl && searchInputEl && searchClearBtn) {
    searchWrapEl.hidden = !searchable;
    searchInputEl.value = '';
    searchClearBtn.hidden = true;
    searchInputEl.setAttribute('aria-controls', inst.listboxId);
  }

  renderPanelOptions(inst);
  panel.hidden = false;
  panel.classList.remove('is-open');
  positionPanel(inst);

  window.requestAnimationFrame(() => {
    if (openInstance !== inst || !panelEl) return;
    positionPanel(inst);
    panelEl.classList.add('is-open');
    if (searchable && searchInputEl) {
      try {
        searchInputEl.focus({ preventScroll: true });
      } catch {
        // Ignore focus error
      }
    }
  });
}

function closePanel(restoreFocus: boolean): void {
  const inst = openInstance;
  if (!inst) return;
  openInstance = null;
  inst.isOpen = false;
  inst.wrap.classList.remove('is-open');
  inst.trigger.setAttribute('aria-expanded', 'false');
  inst.trigger.removeAttribute('aria-activedescendant');

  if (panelEl) {
    panelEl.classList.remove('is-open');
    const reduced = window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    if (reduced) {
      panelEl.hidden = true;
    } else {
      if (closeTimer) window.clearTimeout(closeTimer);
      closeTimer = window.setTimeout(() => {
        closeTimer = 0;
        if (!openInstance && panelEl) panelEl.hidden = true;
      }, 150);
    }
  }

  if (restoreFocus && inst.trigger.isConnected) {
    try {
      inst.trigger.focus({ preventScroll: true });
    } catch {
      // Ignore
    }
  }
}

function handleNavigationKey(e: KeyboardEvent, inst: SelectInstance, inSearch: boolean): void {
  const enabled = inst.optionEls.filter((el) => el.getAttribute('aria-disabled') !== 'true');

  switch (e.key) {
    case 'ArrowDown':
      e.preventDefault();
      e.stopPropagation();
      if (!inst.isOpen) {
        openPanel(inst);
        return;
      }
      setActiveOption(inst, inst.activeIdx + 1, true);
      return;
    case 'ArrowUp':
      e.preventDefault();
      e.stopPropagation();
      if (!inst.isOpen) {
        openPanel(inst);
        return;
      }
      setActiveOption(inst, inst.activeIdx - 1, true);
      return;
    case 'Home':
      if (inSearch && searchInputEl && searchInputEl.value) return;
      e.preventDefault();
      if (inst.isOpen) setActiveOption(inst, 0, true);
      return;
    case 'End':
      if (inSearch && searchInputEl && searchInputEl.value) return;
      e.preventDefault();
      if (inst.isOpen && enabled.length) setActiveOption(inst, enabled.length - 1, true);
      return;
    case 'Enter':
      e.preventDefault();
      e.stopPropagation();
      if (!inst.isOpen) {
        openPanel(inst);
        return;
      }
      if (inst.activeIdx >= 0 && enabled[inst.activeIdx]) {
        selectOption(inst, enabled[inst.activeIdx]);
      }
      return;
    case ' ':
      if (inSearch) return;
      e.preventDefault();
      e.stopPropagation();
      if (!inst.isOpen) {
        openPanel(inst);
        return;
      }
      if (inst.activeIdx >= 0 && enabled[inst.activeIdx]) {
        selectOption(inst, enabled[inst.activeIdx]);
      }
      return;
    case 'Escape':
      if (inst.isOpen) {
        e.preventDefault();
        e.stopPropagation();
        closePanel(true);
      }
      return;
    case 'Tab':
      if (inst.isOpen) {
        closePanel(false);
      }
      return;
    default:
      if (!inSearch && e.key.length === 1 && !e.ctrlKey && !e.metaKey && !e.altKey) {
        if (!inst.isOpen) openPanel(inst);
        window.clearTimeout(inst.typeAheadTimer);
        inst.typeAhead += normalizeText(e.key);
        inst.typeAheadTimer = window.setTimeout(() => {
          inst.typeAhead = '';
        }, 500);
        const matchIdx = enabled.findIndex((el) => normalizeText(el.textContent || '').startsWith(inst.typeAhead));
        if (matchIdx >= 0) {
          setActiveOption(inst, matchIdx, true);
        }
      }
  }
}

function enhanceSelect(select: HTMLSelectElement): void {
  if (instances.has(select)) {
    const existing = instances.get(select)!;
    const sig = getOptionsSignature(select);
    if (sig !== existing.lastSig) {
      syncTrigger(existing);
      if (existing.isOpen) renderPanelOptions(existing);
    }
    return;
  }

  if (select.dataset.noFms === '1' || select.classList.contains('vw-sel')) return;
  if (select.closest('#fms-panel, .vwbar, dialog, #stwin, .win')) return;

  uidCounter += 1;
  const listboxId = `fms-lb-${uidCounter}`;

  const wrap = document.createElement('div');
  wrap.className = 'fms-wrap';

  const trigger = document.createElement('button');
  trigger.type = 'button';
  trigger.className = 'fms-trigger';
  trigger.setAttribute('role', 'combobox');
  trigger.setAttribute('aria-haspopup', 'listbox');
  trigger.setAttribute('aria-expanded', 'false');
  trigger.setAttribute('aria-controls', listboxId);

  const valueBox = document.createElement('span');
  valueBox.className = 'fms-value';

  const clearBtn = document.createElement('button');
  clearBtn.type = 'button';
  clearBtn.className = 'fms-clear';
  clearBtn.hidden = true;
  clearBtn.setAttribute('aria-hidden', 'true');
  clearBtn.setAttribute('aria-label', 'Effacer la sélection');
  clearBtn.title = 'Effacer la sélection';
  clearBtn.innerHTML = CLEAR_SVG;

  const chevBox = document.createElement('span');
  chevBox.className = 'fms-chev';
  chevBox.setAttribute('aria-hidden', 'true');
  chevBox.innerHTML = CHEVRON_SVG;

  trigger.appendChild(valueBox);
  trigger.appendChild(chevBox);

  wrap.appendChild(trigger);
  wrap.appendChild(clearBtn);

  // Keep native select in the exact same parent/label so existing DOM queries keep working
  select.classList.add('fms-native');
  select.tabIndex = -1;
  select.setAttribute('aria-hidden', 'true');
  select.insertAdjacentElement('afterend', wrap);

  const optionObserver = new MutationObserver(() => {
    if (!select.isConnected) return;
    const sig = getOptionsSignature(select);
    if (sig !== inst.lastSig) {
      syncTrigger(inst);
      if (inst.isOpen) renderPanelOptions(inst);
    }
  });
  optionObserver.observe(select, {
    childList: true,
    subtree: true,
    attributes: true,
    attributeFilter: ['disabled', 'selected', 'value', 'label', 'aria-label', 'data-filt-active'],
    characterData: true,
  });

  const inst: SelectInstance = {
    select,
    wrap,
    trigger,
    valueBox,
    clearBtn,
    chevBox,
    listboxId,
    labelText: extractLabelText(select),
    isOpen: false,
    activeIdx: -1,
    searchQuery: '',
    typeAhead: '',
    typeAheadTimer: 0,
    optionEls: [],
    optionObserver,
    lastSig: '',
  };

  instances.set(select, inst);
  allInstances.add(inst);

  trigger.addEventListener('click', (e) => {
    e.preventDefault();
    e.stopPropagation();
    if (inst.isOpen) closePanel(true);
    else openPanel(inst);
  });

  trigger.addEventListener('keydown', (e) => {
    handleNavigationKey(e, inst, false);
  });

  clearBtn.addEventListener('click', (e) => {
    e.preventDefault();
    e.stopPropagation();
    if (select.disabled) return;
    if (select.multiple) {
      Array.from(select.options).forEach((o) => {
        o.selected = false;
      });
    } else {
      const def = getDefaultOption(select);
      if (!def) return;
      select.value = def.value;
    }
    emitNativeChange(select);
    syncTrigger(inst);
    if (inst.isOpen) renderPanelOptions(inst);
    announce(`${inst.labelText} effacé`);
    try {
      trigger.focus({ preventScroll: true });
    } catch {
      // Ignore
    }
  });

  // Clicking the wrapping <label> should toggle the enhanced combobox instead of hidden select
  const parentLabel = select.closest('label');
  if (parentLabel && !parentLabel.dataset.fmsLblBound) {
    parentLabel.dataset.fmsLblBound = '1';
    parentLabel.addEventListener('click', (e) => {
      const t = e.target as HTMLElement | null;
      if (t && (t.closest('.fms-wrap') || t.closest('button, input, a'))) return;
      e.preventDefault();
      trigger.focus({ preventScroll: true });
      if (!select.disabled) {
        if (inst.isOpen) closePanel(false);
        else openPanel(inst);
      }
    });
  }

  select.addEventListener('change', () => {
    syncTrigger(inst);
    if (inst.isOpen) renderPanelOptions(inst);
  });

  syncTrigger(inst);
}

function cleanupDisconnected(): void {
  allInstances.forEach((inst) => {
    if (!inst.select.isConnected || !inst.wrap.isConnected) {
      if (openInstance === inst) closePanel(false);
      inst.optionObserver.disconnect();
      if (inst.wrap.parentNode && !inst.select.isConnected) {
        inst.wrap.parentNode.removeChild(inst.wrap);
      }
      allInstances.delete(inst);
      instances.delete(inst.select);
    }
  });
}

function scanFilters(): void {
  scanRaf = 0;
  cleanupDisconnected();
  const selects = document.querySelectorAll<HTMLSelectElement>(TARGET_SELECT_SEL);
  for (let i = 0; i < selects.length; i++) {
    enhanceSelect(selects[i]);
  }
}

function scheduleScan(): void {
  if (scanRaf) return;
  scanRaf = window.requestAnimationFrame(scanFilters);
}

export function initFilterGlassSelects(): void {
  if (initialized || typeof document === 'undefined') return;
  initialized = true;

  // Outside click closes open panel
  document.addEventListener(
    'pointerdown',
    (e) => {
      if (!openInstance) return;
      const target = e.target as HTMLElement | null;
      if (!target) return;
      if (panelEl && panelEl.contains(target)) return;
      if (openInstance.wrap.contains(target)) return;
      closePanel(false);
    },
    true,
  );

  // Sync position on resize / scroll (except scrolling inside the options list itself)
  const syncPos = () => {
    if (!openInstance) return;
    if (!openInstance.select.isConnected || !openInstance.trigger.isConnected) {
      closePanel(false);
      return;
    }
    positionPanel(openInstance);
  };

  window.addEventListener('resize', syncPos, { passive: true });
  document.addEventListener(
    'scroll',
    (e) => {
      if (!openInstance) return;
      const t = e.target as Node | null;
      if (t && panelEl && panelEl.contains(t)) return;
      syncPos();
    },
    true,
  );
  if (window.visualViewport) {
    window.visualViewport.addEventListener('resize', syncPos, { passive: true });
    window.visualViewport.addEventListener('scroll', syncPos, { passive: true });
  }

  // Global Escape fallback
  document.addEventListener(
    'keydown',
    (e) => {
      if (e.key === 'Escape' && openInstance) {
        e.preventDefault();
        e.stopPropagation();
        closePanel(true);
      }
    },
    true,
  );

  // Observe main#m for dynamic view re-renders while ignoring our own DOM changes
  domObserver = new MutationObserver((mutations) => {
    let relevant = false;
    for (let i = 0; i < mutations.length; i++) {
      const m = mutations[i];
      if (m.type === 'childList') {
        const tgt = m.target as HTMLElement | null;
        if (tgt && (tgt.closest('#fms-panel') || tgt.classList?.contains('fms-wrap') || tgt.classList?.contains('fms-value') || tgt.classList?.contains('fms-tags'))) {
          continue;
        }
        relevant = true;
        break;
      }
    }
    if (relevant) scheduleScan();
  });

  const mainEl = document.getElementById('m') || document.body;
  domObserver.observe(mainEl, { childList: true, subtree: true });

  // Also refresh on global change events (e.g., reset buttons modifying select.value silently)
  document.addEventListener('click', (e) => {
    const t = e.target as HTMLElement | null;
    if (!t) return;
    if (t.closest('[data-filt-rm-idx], [data-ord-reset], [data-liv-reset], [data-av-reset], [data-mt-reset], [data-bud-reset], [data-co="rst"], .ord-hd-rst, .vdo-filt-rst')) {
      window.setTimeout(() => {
        allInstances.forEach((inst) => {
          if (inst.select.isConnected) syncTrigger(inst);
        });
      }, 20);
    }
  });

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', scheduleScan, { once: true });
  } else {
    scheduleScan();
  }
}
