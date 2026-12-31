/* ==========================================================================
   Corbeille complète — Gestionnaire unifié, restauration avec contrôle de
   dépendances, suppression définitive vérifiée côté serveur (code admin
   scrypt + verrouillage progressif), politique de purge & journal d'audit.
   ========================================================================== */

export type TrashCategory =
  | 'agenda'
  | 'ord'
  | 'liv'
  | 'fc'
  | 'doc'
  | 'bud'
  | 'cat'
  | 'param'
  | 'custom'
  | 'other';

export interface TrashItem {
  uid: string;
  id: string;
  kind: 'agenda' | 'deliv' | 'aud' | 'extra';
  category: TrashCategory;
  typeLabel: string;
  ent?: string;
  title: string;
  note: string;
  deleted_at: number;
  deleted_by: string;
  delete_reason: string;
  dateStr: string;
  originTab: string;
  originLabel: string;
  restored: boolean;
  restored_at: number;
  restored_by: string;
  metadata?: Record<string, unknown>;
  relations?: string[];
  payload?: unknown;
}

interface TrashPolicy {
  autoPurgeDays: number | null;
  updatedAt: string;
  updatedBy: string;
}

interface TrashLockout {
  locked: boolean;
  retryAfterSec: number;
  failedAttempts: number;
  lockoutUntil: number;
}

interface TrashStatusResponse {
  ok: boolean;
  codeConfigured: boolean;
  setupRequired: boolean;
  source: 'env' | 'store' | 'none';
  policy: TrashPolicy;
  lockout: TrashLockout;
  auditCount: number;
}

interface TrashAuditEntry {
  id: string;
  ts: string;
  action: string;
  actor: string;
  role: string;
  itemCount: number;
  items: {uid: string; type: string; title: string}[];
  reason?: string;
  status: 'ok' | 'denied';
}

interface TrashBridge {
  getState?: () => WinExt['S'];
  getCU?: () => string;
  getView?: () => Record<string, () => string>;
  save?: () => unknown;
  render?: (anim?: boolean) => void;
  audRsOf?: (a: Record<string, unknown>) => {ts: number; by: string} | undefined;
  availStock?: (o: Record<string, unknown>) => number;
  lotN?: (o: Record<string, unknown>) => string;
  permRole?: () => string;
  getAgendaTrashArr: () => Record<string, unknown>[];
  getAgendaArr: () => Record<string, unknown>[];
  restoreAgendaFromTrash: (id: string) => boolean;
  purgeAgendaFromTrash: (id: string) => boolean;
  saveAgendaStore: () => void;
  recordAgendaAudit: (
    act: string,
    title: string,
    changes: unknown[],
    opts?: Record<string, unknown>,
  ) => void;
  fmtFr?: (d: string) => string;
}

interface DependencyCheckResult {
  ok: boolean;
  errors: string[];
  warnings: string[];
  relatedCount: number;
}

interface WinExt extends Window {
  S?: Record<string, unknown> & {
    aud?: Record<string, unknown>[];
    audRs?: Record<string, {ts: number; by: string}>;
    delivTrash?: Record<string, unknown>[];
    deliv?: Record<string, unknown>[];
    orders?: Record<string, unknown>[];
    clients?: Record<string, unknown>[];
    sup?: Record<string, unknown>[];
    trips?: Record<string, unknown>[];
    trashExtra?: TrashExtraRecord[];
    users?: {name: string; role?: string}[];
  };
  CU?: string;
  save?: () => unknown;
  R?: (anim?: boolean) => void;
  view?: Record<string, () => string>;
  audRsOf?: (a: Record<string, unknown>) => {ts: number; by: string} | undefined;
  availStock?: (o: Record<string, unknown>) => number;
  lotN?: (o: Record<string, unknown>) => string;
  permRole?: () => string;
  isConsultMode?: () => boolean;
  saasToast?: (msg: string, type?: string, ms?: number, action?: {label: string; onClick?: () => void; href?: string}) => void;
  formatDateTime?: (ts: number) => string;
  __getTrashCount?: () => number;
  __restoreDelivFromTrash?: (id: string) => boolean;
  __purgeDelivFromTrash?: (id: string) => boolean;
  __trashBridge?: TrashBridge;
  __trashManager?: TrashManagerApi;
  __authSession?: {
    authFetch: (input: RequestInfo | URL, init?: RequestInit) => Promise<Response>;
    getUser: () => {username: string; role: string} | null;
    isAuthenticated: () => boolean;
  };
}

interface TrashExtraRecord {
  uid: string;
  id: string;
  category: TrashCategory;
  typeLabel: string;
  title: string;
  note?: string;
  deleted_at: number;
  deleted_by: string;
  delete_reason: string;
  originTab?: string;
  originLabel?: string;
  metadata?: Record<string, unknown>;
  relations?: string[];
  payload?: unknown;
  restored?: boolean;
  restored_at?: number;
  restored_by?: string;
}

export interface SoftDeleteInput {
  id?: string;
  category: TrashCategory;
  typeLabel: string;
  title: string;
  note?: string;
  reason?: string;
  originTab?: string;
  originLabel?: string;
  metadata?: Record<string, unknown>;
  relations?: string[];
  payload?: unknown;
  onRestore?: (item: TrashItem) => void;
}

interface TrashManagerApi {
  list: (includeRestored?: boolean) => TrashItem[];
  count: () => number;
  softDelete: (input: SoftDeleteInput) => TrashItem;
  restore: (uid: string, opts?: {silent?: boolean}) => boolean;
  restoreMany: (uids: string[]) => {restored: number; failed: string[]};
  restoreAll: () => {restored: number; failed: string[]};
  openPermanentDeleteDialog: (items: TrashItem[], mode?: 'selected' | 'empty') => void;
  openPreviewDialog: (uid: string) => void;
  openPolicyAuditDialog: () => void;
  checkDependencies: (item: TrashItem) => DependencyCheckResult;
  syncNavBadge: () => void;
  renderView: () => string;
}

const win = window as WinExt;

const TRASH_CAT_MAP: Record<string, TrashCategory> = {
  orders: 'ord',
  deliv: 'liv',
  trips: 'liv',
  clients: 'fc',
  sup: 'fc',
  products: 'cat',
  trans: 'other',
  disp: 'doc',
  eng: 'doc',
  sdisp: 'doc',
  sev: 'doc',
  bud: 'bud',
  tx: 'bud',
  param: 'param',
  filt: 'param',
  cat: 'cat',
  event: 'agenda',
  task: 'agenda',
  agenda: 'agenda',
  custom: 'custom',
};

const TRASH_ENT_LABEL: Record<string, string> = {
  orders: 'Commande / lot',
  deliv: 'Livraison',
  trips: 'Tournée',
  clients: 'Client',
  sup: 'Fournisseur',
  products: 'Produit',
  trans: 'Camion / chauffeur',
  disp: 'Dossier client',
  eng: 'Engagement client',
  sdisp: 'Dossier fournisseur',
  sev: 'Évaluation fournisseur',
  agenda: 'Calendrier & Agenda',
  bud: 'Budget',
  tx: 'Transaction',
  param: 'Paramètre',
  filt: 'Filtre',
  cat: 'Catégorie',
  doc: 'Document',
  custom: 'Contenu personnalisé',
};

const TRASH_ORIGIN_MAP: Record<string, {tab: string; label: string}> = {
  orders: {tab: 'ord', label: 'Commandes & lots'},
  deliv: {tab: 'liv', label: 'Livraisons'},
  trips: {tab: 'mt', label: 'Manutention & Transport'},
  clients: {tab: 'fc', label: 'Clients'},
  sup: {tab: 'sup', label: 'Fournisseurs'},
  products: {tab: 'prod', label: 'Produits'},
  trans: {tab: 'mt', label: 'Transporteurs'},
  disp: {tab: 'fc', label: 'Dossiers clients'},
  eng: {tab: 'fc', label: 'Engagements clients'},
  sdisp: {tab: 'sup', label: 'Dossiers fournisseurs'},
  sev: {tab: 'sup', label: 'Évaluations fournisseurs'},
  agenda: {tab: 'cal', label: 'Calendrier & Agenda'},
};

const CAT_CHIPS: [string, string][] = [
  ['all', 'Tout'],
  ['agenda', 'Événements & tâches'],
  ['ord', 'Commandes & lots'],
  ['liv', 'Livraisons'],
  ['fc', 'Contacts & tiers'],
  ['doc', 'Documents'],
  ['bud', 'Budgets & transactions'],
  ['cat', 'Catégories & produits'],
  ['param', 'Paramètres & filtres'],
  ['custom', 'Personnalisés'],
  ['other', 'Autres'],
  ['restored', 'Restaurés'],
];

const AUDIT_ACTION_LABEL: Record<string, string> = {
  soft_delete: 'Mise en corbeille',
  restore: 'Restauration',
  permanent_delete: 'Suppression définitive',
  empty_trash: 'Vidage de la corbeille',
  auto_purge: 'Purge automatique',
  policy_update: 'Politique de purge modifiée',
  admin_code_setup: 'Code admin configuré',
  admin_code_failed: 'Tentative code invalide',
};

const restoreCallbacks = new Map<string, (item: TrashItem) => void>();

const state = {
  q: '',
  cat: 'all',
  datePreset: 'all' as 'all' | 'today' | '7d' | '30d' | 'custom',
  dateFrom: '',
  dateTo: '',
  sortDir: 'desc' as 'desc' | 'asc',
  selected: new Set<string>(),
  policy: {autoPurgeDays: null, updatedAt: '', updatedBy: ''} as TrashPolicy,
  codeConfigured: false,
  setupRequired: true,
  codeSource: 'none' as 'env' | 'store' | 'none',
  statusLoaded: false,
  lastPurgeCheckAt: 0,
};

let activeDialog: HTMLDialogElement | null = null;
let lastFocusedEl: HTMLElement | null = null;
let lockoutTimer = 0;
let undoToastTimer = 0;
let initDone = false;

function esc(value: unknown): string {
  return String(value ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function getS(): WinExt['S'] {
  if (typeof win.__trashBridge?.getState === 'function') {
    return win.__trashBridge.getState();
  }
  return win.S;
}

function saveAppState() {
  if (typeof win.__trashBridge?.save === 'function') {
    win.__trashBridge.save();
  } else if (typeof win.save === 'function') {
    win.save();
  }
}

function getActor(): string {
  const sessionUser = win.__authSession?.getUser()?.username;
  if (sessionUser) return sessionUser;
  const cu = typeof win.__trashBridge?.getCU === 'function' ? win.__trashBridge.getCU() : win.CU;
  if (typeof cu === 'string' && cu.trim()) return cu.trim();
  return 'Utilisateur';
}

function getRole(): string {
  const sessionRole = win.__authSession?.getUser()?.role;
  if (sessionRole) return sessionRole;
  try {
    const fn = win.__trashBridge?.permRole || win.permRole;
    if (typeof fn === 'function') return fn() || 'admin';
  } catch {
    // ignore
  }
  return 'admin';
}

function isReadOnly(): boolean {
  try {
    return typeof win.isConsultMode === 'function' && win.isConsultMode();
  } catch {
    return false;
  }
}

async function apiFetch(url: string, init: RequestInit = {}): Promise<Response> {
  if (win.__authSession && typeof win.__authSession.authFetch === 'function') {
    return win.__authSession.authFetch(url, init);
  }
  return fetch(url, init);
}

function fmtDateTime(ts: number): string {
  if (!ts) return '—';
  try {
    if (typeof win.formatDateTime === 'function') return win.formatDateTime(ts);
    const d = new Date(ts);
    if (Number.isNaN(d.getTime())) return '—';
    return d.toLocaleString('fr-FR', {
      day: '2-digit',
      month: '2-digit',
      year: 'numeric',
      hour: '2-digit',
      minute: '2-digit',
    });
  } catch {
    return '—';
  }
}

function rerender() {
  const rFn = win.__trashBridge?.render || win.R;
  if (typeof rFn === 'function') {
    rFn();
  }
  syncNavBadge();
}

function notifyToast(msg: string, tone: 'ok' | 'wa' | 'no' = 'ok', ms = 3600) {
  if (typeof win.saasToast === 'function') {
    win.saasToast(msg, tone, ms);
    return;
  }
  const el = document.createElement('div');
  el.className = 'tr-undo-toast';
  el.setAttribute('role', 'status');
  el.setAttribute('aria-live', 'polite');
  el.textContent = msg;
  document.body.appendChild(el);
  window.setTimeout(() => el.remove(), ms);
}

function showUndoToast(message: string, onUndo: () => void) {
  const prev = document.getElementById('tr-undo-toast');
  if (prev) prev.remove();
  if (undoToastTimer) {
    window.clearTimeout(undoToastTimer);
    undoToastTimer = 0;
  }

  const toast = document.createElement('div');
  toast.id = 'tr-undo-toast';
  toast.className = 'tr-undo-toast';
  toast.setAttribute('role', 'status');
  toast.setAttribute('aria-live', 'polite');

  const text = document.createElement('span');
  text.textContent = message;
  toast.appendChild(text);

  const undoBtn = document.createElement('button');
  undoBtn.type = 'button';
  undoBtn.className = 'btn s';
  undoBtn.textContent = 'Annuler';
  undoBtn.addEventListener('click', () => {
    toast.remove();
    if (undoToastTimer) {
      window.clearTimeout(undoToastTimer);
      undoToastTimer = 0;
    }
    onUndo();
  });
  toast.appendChild(undoBtn);

  const closeBtn = document.createElement('button');
  closeBtn.type = 'button';
  closeBtn.className = 'btn g s';
  closeBtn.setAttribute('aria-label', 'Fermer la notification');
  closeBtn.textContent = '×';
  closeBtn.addEventListener('click', () => {
    toast.remove();
    if (undoToastTimer) {
      window.clearTimeout(undoToastTimer);
      undoToastTimer = 0;
    }
  });
  toast.appendChild(closeBtn);

  document.body.appendChild(toast);
  undoToastTimer = window.setTimeout(() => {
    toast.remove();
    undoToastTimer = 0;
  }, 6500);
}

function logServerAudit(
  action: 'soft_delete' | 'restore' | 'auto_purge',
  items: TrashItem[],
  reason?: string,
) {
  void apiFetch('/api/trash/audit', {
    method: 'POST',
    headers: {'Content-Type': 'application/json'},
    body: JSON.stringify({
      action,
      actor: getActor(),
      role: getRole(),
      reason,
      items: items.slice(0, 60).map((it) => ({
        uid: it.uid,
        type: it.typeLabel,
        title: it.title,
      })),
    }),
  }).catch(() => undefined);
}

function getExtraStore(): TrashExtraRecord[] {
  const S = getS();
  if (!S) return [];
  if (!Array.isArray(S.trashExtra)) {
    S.trashExtra = [];
  }
  return S.trashExtra;
}

function collectItems(): TrashItem[] {
  const out: TrashItem[] = [];
  const bridge = win.__trashBridge;

  // 1. Calendrier & Agenda
  if (bridge && typeof bridge.getAgendaTrashArr === 'function') {
    bridge.getAgendaTrashArr().forEach((it) => {
      if (!it) return;
      const id = String(it.id ?? '');
      const dRaw = typeof it.date === 'string' ? it.date : '';
      const dateStr = dRaw && bridge.fmtFr ? bridge.fmtFr(dRaw) : dRaw;
      const isNote = it.kind === 'note';
      out.push({
        uid: 'ag:' + id,
        id,
        kind: 'agenda',
        category: 'agenda',
        typeLabel: isNote ? 'Agenda · Note' : 'Agenda · Événement',
        title: String(it.label || (isNote ? 'Note personnelle' : 'Événement')),
        note: String(it.note || ''),
        deleted_at: Number(it.deletedAt || it.ts || 0),
        deleted_by: String(it.deletedBy || it.by || ''),
        delete_reason: String(it.deleteReason || 'Supprimé depuis Calendrier & Agenda'),
        dateStr,
        originTab: 'cal',
        originLabel: 'Calendrier & Agenda',
        restored: false,
        restored_at: 0,
        restored_by: '',
        metadata: {kind: it.kind || 'date', date: dRaw || null, priority: it.prio || null},
        relations: dRaw ? [`Date planifiée : ${dateStr}`] : [],
        payload: it,
      });
    });
  }

  // 2. Livraisons supprimées (S.delivTrash)
  const delivTrashIds = new Set<string>();
  const S = getS();
  if (S && Array.isArray(S.delivTrash)) {
    S.delivTrash.forEach((dt) => {
      if (!dt) return;
      if (dt.delivId != null) delivTrashIds.add(String(dt.delivId));
      const id = String(dt.id ?? '');
      const snap = (dt.snap || {}) as Record<string, unknown>;
      const relations: string[] = [];
      if (dt.lotLabel) relations.push(`Lot : ${String(dt.lotLabel)}`);
      if (dt.client) relations.push(`Client : ${String(dt.client)}`);
      if (dt.tripSnap) relations.push('Tournée associée sauvegardée');
      out.push({
        uid: 'dv:' + id,
        id,
        kind: 'deliv',
        category: 'liv',
        typeLabel: `Livraison · ${Number(dt.kg || 0).toLocaleString('fr-FR')} kg`,
        ent: 'deliv',
        title: 'Livraison · ' + String(dt.client || 'Client'),
        note: [
          dt.lotLabel ? 'Lot : ' + String(dt.lotLabel) : '',
          dt.amount ? Number(dt.amount).toLocaleString('fr-FR') + ' Ar' : '',
          'Stock restitué à la suppression',
        ]
          .filter(Boolean)
          .join(' · '),
        deleted_at: Number(dt.deletedAt || 0),
        deleted_by: String(dt.deletedBy || ''),
        delete_reason: String(dt.deleteReason || 'Livraison retirée (stock restitué)'),
        dateStr: dt.date && bridge?.fmtFr ? bridge.fmtFr(String(dt.date)) : String(dt.date || ''),
        originTab: 'liv',
        originLabel: 'Livraisons',
        restored: Boolean(dt.restored),
        restored_at: Number(dt.restoredAt || 0),
        restored_by: String(dt.restoredBy || ''),
        metadata: {kg: dt.kg, amount: dt.amount, oid: snap.oid},
        relations,
        payload: dt,
      });
    });
  }

  // 3. Instantanés d'audit (S.aud)
  if (S && Array.isArray(S.aud)) {
    S.aud.forEach((a) => {
      if (!a || a.act !== 'delete' || !a.snap || a.purged) return;
      const ent = String(a.ent || 'other');
      if (ent === 'deliv' && delivTrashIds.has(String(a.eid))) return;
      const rsFn = win.__trashBridge?.audRsOf || win.audRsOf;
      const rs =
        typeof rsFn === 'function'
          ? rsFn(a)
          : (a.rs as {ts: number; by: string} | undefined) || S.audRs?.[String(a.id)];
      const id = String(a.id ?? '');
      const origin = TRASH_ORIGIN_MAP[ent] || {tab: 'hist', label: 'Administration'};
      const relations: string[] = [];
      const snap = (a.snap || {}) as Record<string, unknown>;
      if (snap.client) relations.push(`Client : ${String(snap.client)}`);
      if (snap.supplier) relations.push(`Fournisseur : ${String(snap.supplier)}`);
      if (snap.oid) relations.push(`Lot / commande #${String(snap.oid)}`);
      if (snap.trip) relations.push(`Tournée #${String(snap.trip)}`);
      out.push({
        uid: 'au:' + id,
        id,
        kind: 'aud',
        category: TRASH_CAT_MAP[ent] || 'other',
        typeLabel: TRASH_ENT_LABEL[ent] || ent,
        ent,
        title: String(a.ref || TRASH_ENT_LABEL[ent] || ent),
        note: '',
        deleted_at: Number(a.ts || 0),
        deleted_by: String(a.by || ''),
        delete_reason: String(a.deleteReason || 'Enregistrement supprimé avec instantané'),
        dateStr: '',
        originTab: origin.tab,
        originLabel: origin.label,
        restored: Boolean(rs),
        restored_at: Number(rs?.ts || 0),
        restored_by: String(rs?.by || ''),
        metadata: {entity: ent, entityId: a.eid},
        relations,
        payload: a.snap,
      });
    });
  }

  // 4. Autres éléments supprimables (paramètres, filtres, catégories, budgets, transactions, documents, contenus personnalisés)
  getExtraStore().forEach((ex) => {
    if (!ex || !ex.uid) return;
    out.push({
      uid: ex.uid,
      id: ex.id,
      kind: 'extra',
      category: ex.category || 'custom',
      typeLabel: ex.typeLabel || TRASH_ENT_LABEL[ex.category] || 'Élément',
      title: ex.title || 'Sans titre',
      note: ex.note || '',
      deleted_at: Number(ex.deleted_at || 0),
      deleted_by: String(ex.deleted_by || ''),
      delete_reason: String(ex.delete_reason || ''),
      dateStr: '',
      originTab: ex.originTab || 'dash',
      originLabel: ex.originLabel || 'Application',
      restored: Boolean(ex.restored),
      restored_at: Number(ex.restored_at || 0),
      restored_by: String(ex.restored_by || ''),
      metadata: ex.metadata,
      relations: ex.relations,
      payload: ex.payload,
    });
  });

  out.sort((a, b) => (b.deleted_at || 0) - (a.deleted_at || 0));
  return out;
}

function checkDependencies(item: TrashItem): DependencyCheckResult {
  const errors: string[] = [];
  const warnings: string[] = [];
  let relatedCount = 0;
  const S = getS();

  if (item.restored) {
    errors.push('Cet élément a déjà été restauré.');
    return {ok: false, errors, warnings, relatedCount};
  }

  if (item.kind === 'deliv') {
    const dt = (item.payload || {}) as Record<string, unknown>;
    const snap = (dt.snap || {}) as Record<string, unknown>;
    const orders = (S?.orders || []) as Record<string, unknown>[];
    const o = orders.find((x) => String(x.id) === String(snap.oid));
    const avFn = win.__trashBridge?.availStock || win.availStock;
    const lotFn = win.__trashBridge?.lotN || win.lotN;
    if (!o) {
      errors.push('Le lot / commande associé n’existe plus. Restaurez-le d’abord.');
    } else if (typeof avFn === 'function') {
      const av = avFn(o);
      const need = Number(snap.kg || 0);
      if (need > av + 1e-6) {
        errors.push(
          `Stock insuffisant sur ${typeof lotFn === 'function' ? lotFn(o) : 'ce lot'} : il manque ${Math.ceil(need - av)} kg.`,
        );
      }
    }
    if (dt.tripSnap) {
      warnings.push('La tournée associée sera restaurée si elle n’existe plus.');
      relatedCount += 1;
    }
  } else if (item.kind === 'aud' && S) {
    const rec = (item.payload || {}) as Record<string, unknown>;
    const ent = item.ent || '';
    const audEntry = (S.aud || []).find((x) => String(x.id) === item.id);
    if (ent === 'orders' && (S.orders || []).some((o) => String(o.id) === String(rec.id))) {
      warnings.push('Un lot porte déjà cet identifiant : un nouvel ID sera attribué.');
    }
    if (
      (ent === 'clients' || ent === 'sup') &&
      ((S[ent] as Record<string, unknown>[]) || []).some(
        (o) => String(o.name || '').trim().toLowerCase() === String(rec.name || '').trim().toLowerCase(),
      )
    ) {
      errors.push(`Un ${ent === 'sup' ? 'fournisseur' : 'client'} portant le même nom existe déjà.`);
    }
    if ((ent === 'disp' || ent === 'eng') && !(S.clients || []).some((c) => c.name === rec.client)) {
      errors.push(`Le client « ${String(rec.client || '')} » n’existe plus. Restaurez-le d’abord.`);
    }
    if ((ent === 'sdisp' || ent === 'sev') && !(S.sup || []).some((s) => s.name === rec.supplier)) {
      errors.push(`Le fournisseur « ${String(rec.supplier || '')} » n’existe plus. Restaurez-le d’abord.`);
    }
    if (ent === 'deliv' && !(S.orders || []).some((o) => String(o.id) === String(rec.oid))) {
      errors.push('La commande liée à cette livraison n’existe plus.');
    }
    if (audEntry?.bid != null) {
      const kids =
        ent === 'orders'
          ? ['deliv']
          : ent === 'clients'
            ? ['disp', 'eng']
            : ent === 'sup'
              ? ['sdisp', 'sev']
              : [];
      const linked = (S.aud || []).filter(
        (x) =>
          x.bid === audEntry.bid &&
          String(x.id) !== item.id &&
          x.act === 'delete' &&
          x.snap &&
          !x.purged &&
          !x.rs &&
          kids.includes(String(x.ent || '')),
      );
      if (linked.length > 0) {
        relatedCount = linked.length;
        warnings.push(`${linked.length} élément(s) lié(s) supprimé(s) dans la même opération seront restaurés ensemble.`);
      }
    }
  } else if (item.kind === 'extra') {
    if (item.relations && item.relations.length > 0) {
      warnings.push('Les métadonnées et relations associées seront rétablies.');
    }
  }

  return {ok: errors.length === 0, errors, warnings, relatedCount};
}

function restoreOneInternal(item: TrashItem): {ok: boolean; error?: string} {
  const check = checkDependencies(item);
  if (!check.ok) {
    return {ok: false, error: check.errors[0] || 'Restauration impossible.'};
  }
  const bridge = win.__trashBridge;
  const now = Date.now();
  const actor = getActor();

  if (item.kind === 'agenda') {
    if (!bridge || !bridge.restoreAgendaFromTrash(item.id)) {
      return {ok: false, error: 'Élément Agenda introuvable.'};
    }
    logServerAudit('restore', [item], 'Restauré dans Calendrier & Agenda');
    return {ok: true};
  }

  if (item.kind === 'deliv') {
    if (typeof win.__restoreDelivFromTrash !== 'function' || !win.__restoreDelivFromTrash(item.id)) {
      return {ok: false, error: 'Échec de la restauration de la livraison.'};
    }
    logServerAudit('restore', [item], 'Restauré dans Livraisons');
    return {ok: true};
  }

  if (item.kind === 'aud') {
    const S = getS();
    if (!S) return {ok: false, error: 'État de l’application indisponible.'};
    const a = (S.aud || []).find((x) => String(x.id) === item.id);
    if (!a || !a.snap) return {ok: false, error: 'Instantané introuvable.'};
    const kids =
      a.ent === 'orders'
        ? ['deliv']
        : a.ent === 'clients'
          ? ['disp', 'eng']
          : a.ent === 'sup'
            ? ['sdisp', 'sev']
            : [];
    const more = (S.aud || []).filter(
      (x) =>
        x.bid === a.bid &&
        String(x.id) !== String(a.id) &&
        x.act === 'delete' &&
        x.snap &&
        !x.purged &&
        !x.rs &&
        kids.includes(String(x.ent || '')),
    );
    [a, ...more].forEach((x) => {
      const colName = String(x.ent || '');
      const col = Array.isArray(S[colName]) ? (S[colName] as Record<string, unknown>[]) : null;
      if (!col || !x.snap) return;
      const cloned = structuredClone(x.snap) as Record<string, unknown>;
      if (col.some((o) => String(o.id) === String(cloned.id))) {
        const maxId = col.reduce((mx, o) => Math.max(mx, Number(o.id) || 0), 0);
        cloned.id = maxId + 1;
      }
      if (colName === 'deliv' && cloned.trip && Array.isArray(S.trips)) {
        if (!S.trips.some((t) => String(t.id) === String(cloned.trip))) {
          S.trips.push({
            id: cloned.trip,
            type: 'part',
            lieu: '',
            cost: 0,
            tid: 0,
            date: cloned.date,
            ts: now,
          });
        }
      }
      col.push(cloned);
      col.sort((p, q) => (Number(p.id) || 0) - (Number(q.id) || 0));
      if (!S.audRs) S.audRs = {};
      S.audRs[String(x.id)] = {ts: now, by: actor};
    });
    saveAppState();
    logServerAudit('restore', [item], `Restauré dans ${item.originLabel}`);
    return {ok: true};
  }

  if (item.kind === 'extra') {
    const arr = getExtraStore();
    const rec = arr.find((x) => x.uid === item.uid);
    if (!rec) return {ok: false, error: 'Élément introuvable.'};
    rec.restored = true;
    rec.restored_at = now;
    rec.restored_by = actor;
    const cb = restoreCallbacks.get(item.uid);
    if (cb) {
      try {
        cb(item);
      } catch {
        // ignore callback errors
      }
      restoreCallbacks.delete(item.uid);
    }
    saveAppState();
    logServerAudit('restore', [item], `Restauré dans ${item.originLabel}`);
    return {ok: true};
  }

  return {ok: false, error: 'Type d’élément non pris en charge.'};
}

function purgeOneLocally(item: TrashItem) {
  const bridge = win.__trashBridge;
  const S = getS();
  if (item.kind === 'agenda') {
    bridge?.purgeAgendaFromTrash(item.id);
    return;
  }
  if (item.kind === 'deliv') {
    if (typeof win.__purgeDelivFromTrash === 'function') {
      win.__purgeDelivFromTrash(item.id);
    } else if (S && Array.isArray(S.delivTrash)) {
      const idx = S.delivTrash.findIndex((x) => String(x.id) === item.id);
      if (idx >= 0) S.delivTrash.splice(idx, 1);
    }
    return;
  }
  if (item.kind === 'aud' && S && Array.isArray(S.aud)) {
    const a = S.aud.find((x) => String(x.id) === item.id);
    if (a) {
      a.snap = null;
      a.purged = true;
      a.purgedAt = Date.now();
      a.purgedBy = getActor();
    }
    return;
  }
  if (item.kind === 'extra') {
    const arr = getExtraStore();
    const idx = arr.findIndex((x) => x.uid === item.uid);
    if (idx >= 0) arr.splice(idx, 1);
    restoreCallbacks.delete(item.uid);
  }
}

function restore(uid: string, opts?: {silent?: boolean}): boolean {
  if (isReadOnly()) {
    notifyToast('Mode Consultation actif : restauration verrouillée.', 'wa');
    return false;
  }
  const item = collectItems().find((x) => x.uid === uid);
  if (!item) {
    notifyToast('Élément introuvable dans la Corbeille.', 'wa');
    return false;
  }
  const res = restoreOneInternal(item);
  if (!res.ok) {
    notifyToast(res.error || 'Restauration impossible.', 'no', 4800);
    return false;
  }
  state.selected.delete(uid);
  rerender();
  if (!opts?.silent) {
    notifyToast(`« ${item.title} » restauré dans ${item.originLabel}.`, 'ok', 3600);
  }
  return true;
}

function restoreMany(uids: string[]): {restored: number; failed: string[]} {
  if (isReadOnly()) {
    notifyToast('Mode Consultation actif : restauration verrouillée.', 'wa');
    return {restored: 0, failed: ['Mode lecture seule actif']};
  }
  const map = new Map(collectItems().map((x) => [x.uid, x]));
  let restored = 0;
  const failed: string[] = [];

  // Restaurer d'abord les parents (clients, fournisseurs, commandes) pour réduire les conflits de dépendances
  const priority: Record<string, number> = {clients: 0, sup: 0, orders: 1, deliv: 2};
  const ordered = uids
    .map((id) => map.get(id))
    .filter((x): x is TrashItem => Boolean(x && !x.restored))
    .sort((a, b) => (priority[a.ent || ''] ?? 3) - (priority[b.ent || ''] ?? 3));

  ordered.forEach((item) => {
    const r = restoreOneInternal(item);
    if (r.ok) {
      restored += 1;
      state.selected.delete(item.uid);
    } else {
      failed.push(`${item.title} : ${r.error || 'erreur'}`);
    }
  });

  rerender();
  if (restored > 0 && failed.length === 0) {
    notifyToast(`${restored} élément${restored > 1 ? 's' : ''} restauré${restored > 1 ? 's' : ''} avec succès.`, 'ok', 4000);
  } else if (restored > 0) {
    notifyToast(
      `${restored} restauré(s), ${failed.length} bloqué(s) : ${failed[0]}`,
      'wa',
      5500,
    );
  } else if (failed.length > 0) {
    notifyToast(`Restauration impossible : ${failed[0]}`, 'no', 5500);
  }
  return {restored, failed};
}

function restoreAll() {
  const active = collectItems().filter((x) => !x.restored);
  return restoreMany(active.map((x) => x.uid));
}

function softDelete(input: SoftDeleteInput): TrashItem {
  const now = Date.now();
  const id = input.id || `x_${now.toString(36)}_${Math.random().toString(36).slice(2, 7)}`;
  const uid = `ex:${id}`;
  const rec: TrashExtraRecord = {
    uid,
    id,
    category: input.category,
    typeLabel: input.typeLabel || TRASH_ENT_LABEL[input.category] || 'Élément',
    title: input.title,
    note: input.note,
    deleted_at: now,
    deleted_by: getActor(),
    delete_reason: input.reason || 'Supprimé par l’utilisateur',
    originTab: input.originTab || 'dash',
    originLabel: input.originLabel || 'Application',
    metadata: input.metadata,
    relations: input.relations,
    payload: input.payload,
    restored: false,
  };
  getExtraStore().unshift(rec);
  if (input.onRestore) {
    restoreCallbacks.set(uid, input.onRestore);
  }
  saveAppState();

  const item: TrashItem = {
    uid,
    id,
    kind: 'extra',
    category: rec.category,
    typeLabel: rec.typeLabel,
    title: rec.title,
    note: rec.note || '',
    deleted_at: rec.deleted_at,
    deleted_by: rec.deleted_by,
    delete_reason: rec.delete_reason,
    dateStr: '',
    originTab: rec.originTab || 'dash',
    originLabel: rec.originLabel || 'Application',
    restored: false,
    restored_at: 0,
    restored_by: '',
    metadata: rec.metadata,
    relations: rec.relations,
    payload: rec.payload,
  };
  logServerAudit('soft_delete', [item], rec.delete_reason);
  syncNavBadge();
  showUndoToast(`« ${item.title} » déplacé vers la Corbeille.`, () => {
    restore(uid);
  });
  return item;
}

/* ── Dialogues accessibles (Focus trap + Escape + focus return) ─────────── */
function closeActiveDialog() {
  if (lockoutTimer) {
    window.clearInterval(lockoutTimer);
    lockoutTimer = 0;
  }
  if (activeDialog) {
    try {
      activeDialog.close();
    } catch {
      // ignore
    }
    activeDialog.remove();
    activeDialog = null;
  }
  if (lastFocusedEl && lastFocusedEl.isConnected) {
    try {
      lastFocusedEl.focus({preventScroll: true});
    } catch {
      // ignore
    }
  }
  lastFocusedEl = null;
}

function createGlassDialog(title: string, wide = false): {
  dlg: HTMLDialogElement;
  body: HTMLDivElement;
  footer: HTMLDivElement;
} {
  closeActiveDialog();
  lastFocusedEl = document.activeElement instanceof HTMLElement ? document.activeElement : null;

  const dlg = document.createElement('dialog');
  dlg.className = 'tr-dlg' + (wide ? ' is-wide' : '');
  dlg.setAttribute('role', 'dialog');
  dlg.setAttribute('aria-modal', 'true');
  const titleId = 'tr-dlg-ttl-' + Math.random().toString(36).slice(2, 7);
  dlg.setAttribute('aria-labelledby', titleId);

  const hd = document.createElement('div');
  hd.className = 'tr-dlg-hd';
  const h3 = document.createElement('h3');
  h3.id = titleId;
  h3.textContent = title;
  const closeBtn = document.createElement('button');
  closeBtn.type = 'button';
  closeBtn.className = 'tr-dlg-x';
  closeBtn.setAttribute('aria-label', 'Fermer la fenêtre');
  closeBtn.innerHTML =
    '<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><path d="M18 6 6 18M6 6l12 12"/></svg>';
  closeBtn.addEventListener('click', closeActiveDialog);
  hd.append(h3, closeBtn);

  const body = document.createElement('div');
  body.className = 'tr-dlg-body';

  const footer = document.createElement('div');
  footer.className = 'tr-dlg-ft';

  dlg.append(hd, body, footer);
  dlg.addEventListener('cancel', (ev) => {
    ev.preventDefault();
    closeActiveDialog();
  });
  dlg.addEventListener('click', (ev) => {
    if (ev.target === dlg) closeActiveDialog();
  });

  document.body.appendChild(dlg);
  activeDialog = dlg;
  dlg.showModal();
  return {dlg, body, footer};
}

async function fetchTrashStatus(): Promise<TrashStatusResponse | null> {
  try {
    const resp = await apiFetch('/api/trash/status');
    const data = (await resp.json()) as TrashStatusResponse;
    if (resp.ok && data?.ok) {
      state.codeConfigured = Boolean(data.codeConfigured);
      state.setupRequired = Boolean(data.setupRequired);
      state.codeSource = data.source || 'none';
      if (data.policy) state.policy = data.policy;
      state.statusLoaded = true;
      return data;
    }
  } catch {
    // offline fallback
  }
  return null;
}

async function maybeRunAutoPurge() {
  const now = Date.now();
  if (now - state.lastPurgeCheckAt < 60_000) return;
  state.lastPurgeCheckAt = now;
  const status = await fetchTrashStatus();
  const days = status?.policy?.autoPurgeDays;
  if (!days || days < 7) return;
  const cutoff = now - days * 86_400_000;
  const expired = collectItems().filter((it) => !it.restored && it.deleted_at > 0 && it.deleted_at < cutoff);
  if (expired.length === 0) return;
  expired.forEach(purgeOneLocally);
  saveAppState();
  logServerAudit('auto_purge', expired, `Purge automatique (rétention ${days} jours)`);
  syncNavBadge();
}

function openPreviewDialog(uid: string) {
  const item = collectItems().find((x) => x.uid === uid);
  if (!item) return;
  const check = checkDependencies(item);
  const {body, footer} = createGlassDialog('Aperçu de l’élément supprimé', true);

  const dl = document.createElement('dl');
  dl.className = 'tr-dl';
  const rows: [string, string][] = [
    ['Nom', item.title],
    ['Type', item.typeLabel],
    ['Section d’origine', item.originLabel],
    ['Supprimé le', fmtDateTime(item.deleted_at)],
    ['Supprimé par', item.deleted_by || 'Non précisé'],
    ['Motif', item.delete_reason || '—'],
    ['Statut', item.restored ? `Restauré le ${fmtDateTime(item.restored_at)}${item.restored_by ? ' par ' + item.restored_by : ''}` : 'Dans la Corbeille'],
  ];
  if (item.dateStr) rows.push(['Date liée', item.dateStr]);
  if (item.relations && item.relations.length > 0) rows.push(['Relations', item.relations.join(' · ')]);

  rows.forEach(([k, v]) => {
    const dt = document.createElement('dt');
    dt.textContent = k;
    const dd = document.createElement('dd');
    dd.textContent = v;
    dl.append(dt, dd);
  });
  body.appendChild(dl);

  if (item.note) {
    const noteBox = document.createElement('div');
    noteBox.className = 'tr-alert';
    noteBox.textContent = item.note;
    body.appendChild(noteBox);
  }

  if (!item.restored) {
    if (check.errors.length > 0) {
      const errBox = document.createElement('div');
      errBox.className = 'tr-alert is-err';
      errBox.innerHTML = '<strong>Conflits / dépendances bloquantes :</strong><br>' + check.errors.map(esc).join('<br>');
      body.appendChild(errBox);
    } else if (check.warnings.length > 0) {
      const warnBox = document.createElement('div');
      warnBox.className = 'tr-alert is-warn';
      warnBox.innerHTML = '<strong>À vérifier avant restauration :</strong><br>' + check.warnings.map(esc).join('<br>');
      body.appendChild(warnBox);
    } else {
      const okBox = document.createElement('div');
      okBox.className = 'tr-alert is-ok';
      okBox.textContent = 'Aucun conflit détecté. Cet élément peut être restauré à son emplacement d’origine.';
      body.appendChild(okBox);
    }
  }

  if (item.payload != null) {
    const det = document.createElement('details');
    const sum = document.createElement('summary');
    sum.textContent = 'Voir les données détaillées (JSON)';
    sum.style.cursor = 'pointer';
    sum.style.fontSize = '12.5px';
    sum.style.fontWeight = '600';
    const pre = document.createElement('pre');
    pre.className = 'tr-json';
    try {
      pre.textContent = JSON.stringify(item.payload, null, 2);
    } catch {
      pre.textContent = 'Données non sérialisables.';
    }
    det.append(sum, pre);
    body.appendChild(det);
  }

  const closeBtn = document.createElement('button');
  closeBtn.type = 'button';
  closeBtn.className = 'btn g s';
  closeBtn.textContent = 'Fermer';
  closeBtn.addEventListener('click', closeActiveDialog);
  footer.appendChild(closeBtn);

  if (!item.restored && !isReadOnly()) {
    const delBtn = document.createElement('button');
    delBtn.type = 'button';
    delBtn.className = 'btn d s';
    delBtn.textContent = 'Supprimer définitivement';
    delBtn.addEventListener('click', () => {
      closeActiveDialog();
      openPermanentDeleteDialog([item], 'selected');
    });
    footer.appendChild(delBtn);

    const restBtn = document.createElement('button');
    restBtn.type = 'button';
    restBtn.className = 'btn s';
    restBtn.disabled = !check.ok;
    restBtn.textContent = 'Restaurer';
    restBtn.addEventListener('click', () => {
      closeActiveDialog();
      restore(item.uid);
    });
    footer.appendChild(restBtn);
  }
}

async function openPermanentDeleteDialog(items: TrashItem[], mode: 'selected' | 'empty' = 'selected') {
  if (isReadOnly()) {
    notifyToast('Mode Consultation actif : suppression définitive verrouillée.', 'wa');
    return;
  }
  const activeItems = items.filter((x) => !x.restored);
  if (activeItems.length === 0) {
    notifyToast('Aucun élément actif à supprimer définitivement.', 'wa');
    return;
  }

  const status = await fetchTrashStatus();
  const isEmptyMode = mode === 'empty';
  let doubleConfirmStep = !isEmptyMode; // Vider la corbeille exige une étape de confirmation supplémentaire

  const {body, footer} = createGlassDialog(
    isEmptyMode ? 'Vider la Corbeille' : 'Suppression définitive protégée',
  );

  const renderContent = () => {
    body.innerHTML = '';
    footer.innerHTML = '';

    const warn = document.createElement('div');
    warn.className = 'tr-alert is-err';
    warn.innerHTML = isEmptyMode
      ? `Vous êtes sur le point de supprimer définitivement <strong>${activeItems.length} élément${activeItems.length > 1 ? 's' : ''}</strong>. Cette action est irréversible.`
      : `Suppression définitive et irréversible de <strong>${activeItems.length} élément${activeItems.length > 1 ? 's' : ''}</strong>.`;
    body.appendChild(warn);

    const ul = document.createElement('ul');
    ul.className = 'tr-target-list';
    activeItems.slice(0, 12).forEach((it) => {
      const li = document.createElement('li');
      li.textContent = `${it.title} (${it.typeLabel})`;
      ul.appendChild(li);
    });
    if (activeItems.length > 12) {
      const li = document.createElement('li');
      li.textContent = `… et ${activeItems.length - 12} autre(s) élément(s).`;
      ul.appendChild(li);
    }
    body.appendChild(ul);

    const feedback = document.createElement('div');
    feedback.setAttribute('role', 'alert');
    feedback.setAttribute('aria-live', 'assertive');
    body.appendChild(feedback);

    const cancelBtn = document.createElement('button');
    cancelBtn.type = 'button';
    cancelBtn.className = 'btn g s';
    cancelBtn.textContent = 'Annuler';
    cancelBtn.addEventListener('click', closeActiveDialog);
    footer.appendChild(cancelBtn);

    // Étape 1 pour "Vider la Corbeille" : double confirmation explicite
    if (!doubleConfirmStep) {
      const info = document.createElement('div');
      info.className = 'tr-alert is-warn';
      info.textContent = 'Étape 1/2 : confirmez que vous souhaitez vider intégralement la Corbeille avant de saisir le code d’administration.';
      body.insertBefore(info, feedback);

      const nextBtn = document.createElement('button');
      nextBtn.type = 'button';
      nextBtn.className = 'btn d s';
      nextBtn.textContent = 'Oui, continuer vers la validation';
      nextBtn.addEventListener('click', () => {
        doubleConfirmStep = true;
        renderContent();
      });
      footer.appendChild(nextBtn);
      nextBtn.focus();
      return;
    }

    const setupMode = Boolean(status?.setupRequired || state.setupRequired);
    if (setupMode) {
      const setupInfo = document.createElement('div');
      setupInfo.className = 'tr-alert is-warn';
      setupInfo.textContent =
        'Première utilisation : créez un code d’administration (6 caractères minimum). Il sera chiffré/haché côté serveur avec un sel aléatoire.';
      body.insertBefore(setupInfo, feedback);
    }

    const field = document.createElement('div');
    field.className = 'tr-field';
    const lbl = document.createElement('label');
    lbl.htmlFor = 'tr-admin-code-in';
    lbl.textContent = setupMode ? 'Nouveau code d’administration' : 'Code d’administration';
    const inp = document.createElement('input');
    inp.id = 'tr-admin-code-in';
    inp.type = 'password';
    inp.autocomplete = setupMode ? 'new-password' : 'current-password';
    inp.placeholder = setupMode ? 'Minimum 6 caractères…' : 'Saisissez le code administrateur…';
    field.append(lbl, inp);
    body.insertBefore(field, feedback);

    let confirmInp: HTMLInputElement | null = null;
    if (setupMode) {
      const field2 = document.createElement('div');
      field2.className = 'tr-field';
      const lbl2 = document.createElement('label');
      lbl2.htmlFor = 'tr-admin-code-in-2';
      lbl2.textContent = 'Confirmer le code d’administration';
      confirmInp = document.createElement('input');
      confirmInp.id = 'tr-admin-code-in-2';
      confirmInp.type = 'password';
      confirmInp.autocomplete = 'new-password';
      confirmInp.placeholder = 'Répétez le code…';
      field2.append(lbl2, confirmInp);
      body.insertBefore(field2, feedback);
    }

    const submitBtn = document.createElement('button');
    submitBtn.type = 'button';
    submitBtn.className = 'btn d s';
    submitBtn.textContent = setupMode
      ? 'Définir le code et supprimer'
      : isEmptyMode
        ? 'Confirmer et vider la Corbeille'
        : 'Supprimer définitivement';
    footer.appendChild(submitBtn);

    const startLockoutCountdown = (untilMs: number) => {
      if (lockoutTimer) window.clearInterval(lockoutTimer);
      const tick = () => {
        const left = Math.max(0, Math.ceil((untilMs - Date.now()) / 1000));
        if (left <= 0) {
          window.clearInterval(lockoutTimer);
          lockoutTimer = 0;
          submitBtn.disabled = false;
          inp.disabled = false;
          feedback.className = '';
          feedback.textContent = '';
          return;
        }
        submitBtn.disabled = true;
        inp.disabled = true;
        feedback.className = 'tr-alert is-err';
        feedback.textContent = `Délai de sécurité actif suite aux échecs : réessayez dans ${left} s.`;
      };
      tick();
      lockoutTimer = window.setInterval(tick, 500);
    };

    if (status?.lockout?.locked && status.lockout.lockoutUntil > Date.now()) {
      startLockoutCountdown(status.lockout.lockoutUntil);
    } else {
      inp.focus();
    }

    const handleSubmit = async () => {
      const code = inp.value.trim();
      feedback.className = '';
      feedback.textContent = '';

      if (setupMode) {
        if (code.length < 6) {
          feedback.className = 'tr-alert is-err';
          feedback.textContent = 'Le code d’administration doit contenir au moins 6 caractères.';
          inp.focus();
          return;
        }
        if (confirmInp && code !== confirmInp.value.trim()) {
          feedback.className = 'tr-alert is-err';
          feedback.textContent = 'Les deux codes ne correspondent pas.';
          confirmInp.focus();
          return;
        }
      } else if (!code) {
        feedback.className = 'tr-alert is-err';
        feedback.textContent = 'Veuillez saisir le code d’administration.';
        inp.focus();
        return;
      }

      submitBtn.disabled = true;
      const origLabel = submitBtn.textContent;
      submitBtn.textContent = 'Validation serveur…';

      try {
        if (setupMode) {
          const sr = await apiFetch('/api/trash/admin-code/setup', {
            method: 'POST',
            headers: {'Content-Type': 'application/json'},
            body: JSON.stringify({adminCode: code, actor: getActor(), role: getRole()}),
          });
          const sd = (await sr.json().catch(() => ({}))) as {ok?: boolean; error?: string};
          if (!sr.ok || !sd.ok) {
            feedback.className = 'tr-alert is-err';
            feedback.textContent = sd.error || 'Impossible de configurer le code administrateur.';
            submitBtn.disabled = false;
            submitBtn.textContent = origLabel;
            return;
          }
          state.codeConfigured = true;
          state.setupRequired = false;
          state.codeSource = 'store';
        }

        const endpoint = isEmptyMode ? '/api/trash/empty' : '/api/trash/permanent-delete';
        const resp = await apiFetch(endpoint, {
          method: 'POST',
          headers: {'Content-Type': 'application/json'},
          body: JSON.stringify({
            adminCode: code,
            doubleConfirm: isEmptyMode ? true : undefined,
            actor: getActor(),
            role: getRole(),
            itemCount: activeItems.length,
            items: activeItems.map((it) => ({
              uid: it.uid,
              type: it.typeLabel,
              title: it.title,
            })),
          }),
        });
        const data = (await resp.json().catch(() => ({}))) as {
          ok?: boolean;
          authorized?: boolean;
          error?: string;
          lockoutUntil?: number;
          setupRequired?: boolean;
        };

        if (!resp.ok || !data.ok || !data.authorized) {
          if (data.setupRequired) {
            state.setupRequired = true;
            renderContent();
            return;
          }
          if (data.lockoutUntil && data.lockoutUntil > Date.now()) {
            startLockoutCountdown(data.lockoutUntil);
          } else {
            feedback.className = 'tr-alert is-err';
            feedback.textContent = data.error || 'Code d’administration refusé par le serveur.';
            submitBtn.disabled = false;
          }
          submitBtn.textContent = origLabel;
          inp.value = '';
          if (!inp.disabled) inp.focus();
          return;
        }

        // Validation serveur réussie : purge locale et rafraîchissement
        activeItems.forEach((it) => {
          purgeOneLocally(it);
          state.selected.delete(it.uid);
        });
        saveAppState();
        closeActiveDialog();
        rerender();
        notifyToast(
          isEmptyMode
            ? `Corbeille vidée (${activeItems.length} élément${activeItems.length > 1 ? 's' : ''}).`
            : `${activeItems.length} élément${activeItems.length > 1 ? 's' : ''} supprimé${activeItems.length > 1 ? 's' : ''} définitivement.`,
          'ok',
          4000,
        );
      } catch {
        feedback.className = 'tr-alert is-err';
        feedback.textContent = 'Erreur réseau : la suppression définitive a été annulée par sécurité.';
        submitBtn.disabled = false;
        submitBtn.textContent = origLabel;
      }
    };

    submitBtn.addEventListener('click', () => {
      void handleSubmit();
    });
    inp.addEventListener('keydown', (ev) => {
      if (ev.key === 'Enter') {
        ev.preventDefault();
        void handleSubmit();
      }
    });
    confirmInp?.addEventListener('keydown', (ev) => {
      if (ev.key === 'Enter') {
        ev.preventDefault();
        void handleSubmit();
      }
    });
  };

  renderContent();
}

async function openPolicyAuditDialog() {
  const status = await fetchTrashStatus();
  let auditEntries: TrashAuditEntry[] = [];
  try {
    const ar = await apiFetch('/api/trash/audit?limit=50');
    const ad = (await ar.json()) as {ok?: boolean; audit?: TrashAuditEntry[]};
    if (ar.ok && Array.isArray(ad.audit)) auditEntries = ad.audit;
  } catch {
    // ignore
  }

  const {body, footer} = createGlassDialog('Politique de purge & Journal d’audit', true);

  const policySection = document.createElement('div');
  policySection.className = 'tr-field';
  const lbl = document.createElement('label');
  lbl.htmlFor = 'tr-policy-days';
  lbl.textContent = 'Purge automatique après rétention';
  const sel = document.createElement('select');
  sel.id = 'tr-policy-days';
  const options: [string, string][] = [
    ['off', 'Désactivée (conservation illimitée)'],
    ['7', '7 jours'],
    ['30', '30 jours'],
    ['60', '60 jours'],
    ['90', '90 jours'],
    ['180', '180 jours'],
    ['365', '365 jours'],
  ];
  const curVal = state.policy.autoPurgeDays ? String(state.policy.autoPurgeDays) : 'off';
  options.forEach(([v, text]) => {
    const opt = document.createElement('option');
    opt.value = v;
    opt.textContent = text;
    if (v === curVal) opt.selected = true;
    sel.appendChild(opt);
  });
  policySection.append(lbl, sel);
  body.appendChild(policySection);

  const codeField = document.createElement('div');
  codeField.className = 'tr-field';
  const clbl = document.createElement('label');
  clbl.htmlFor = 'tr-policy-code';
  clbl.textContent = status?.setupRequired
    ? 'Code admin (non configuré — optionnel jusqu’à la première purge)'
    : 'Code d’administration (requis pour modifier la politique)';
  const cinp = document.createElement('input');
  cinp.id = 'tr-policy-code';
  cinp.type = 'password';
  cinp.autocomplete = 'current-password';
  cinp.placeholder = 'Code administrateur…';
  codeField.append(clbl, cinp);
  if (!status?.setupRequired) body.appendChild(codeField);

  const msg = document.createElement('div');
  msg.setAttribute('role', 'status');
  msg.setAttribute('aria-live', 'polite');
  body.appendChild(msg);

  const saveBtn = document.createElement('button');
  saveBtn.type = 'button';
  saveBtn.className = 'btn s';
  saveBtn.textContent = 'Enregistrer la politique';
  saveBtn.addEventListener('click', async () => {
    saveBtn.disabled = true;
    msg.className = '';
    msg.textContent = '';
    try {
      const resp = await apiFetch('/api/trash/policy', {
        method: 'PUT',
        headers: {'Content-Type': 'application/json'},
        body: JSON.stringify({
          autoPurgeDays: sel.value === 'off' ? null : Number(sel.value),
          adminCode: cinp.value.trim(),
          actor: getActor(),
          role: getRole(),
        }),
      });
      const data = (await resp.json().catch(() => ({}))) as {
        ok?: boolean;
        policy?: TrashPolicy;
        error?: string;
      };
      if (!resp.ok || !data.ok) {
        msg.className = 'tr-alert is-err';
        msg.textContent = data.error || 'Échec de mise à jour de la politique.';
      } else {
        if (data.policy) state.policy = data.policy;
        msg.className = 'tr-alert is-ok';
        msg.textContent = 'Politique de purge enregistrée.';
        cinp.value = '';
        rerender();
      }
    } catch {
      msg.className = 'tr-alert is-err';
      msg.textContent = 'Serveur inaccessible.';
    } finally {
      saveBtn.disabled = false;
    }
  });
  body.appendChild(saveBtn);

  const auditTitle = document.createElement('strong');
  auditTitle.textContent = `Journal des opérations Corbeille (${auditEntries.length})`;
  body.appendChild(auditTitle);

  const list = document.createElement('div');
  list.className = 'tr-audit-list';
  if (auditEntries.length === 0) {
    const empty = document.createElement('div');
    empty.className = 'tr-alert';
    empty.textContent = 'Aucune opération enregistrée dans le journal.';
    list.appendChild(empty);
  } else {
    auditEntries.forEach((entry) => {
      const row = document.createElement('div');
      row.className = 'tr-audit-row';
      const title = document.createElement('strong');
      const label = AUDIT_ACTION_LABEL[entry.action] || entry.action;
      title.textContent = `${label}${entry.status === 'denied' ? ' (refusé)' : ''} — ${entry.itemCount > 0 ? entry.itemCount + ' élément(s)' : 'Système'}`;
      const meta = document.createElement('span');
      const d = new Date(entry.ts);
      const when = Number.isNaN(d.getTime()) ? entry.ts : d.toLocaleString('fr-FR');
      meta.textContent = `${when} · ${entry.actor} (${entry.role})${entry.reason ? ' · ' + entry.reason : ''}`;
      row.append(title, meta);
      list.appendChild(row);
    });
  }
  body.appendChild(list);

  const closeBtn = document.createElement('button');
  closeBtn.type = 'button';
  closeBtn.className = 'btn g s';
  closeBtn.textContent = 'Fermer';
  closeBtn.addEventListener('click', closeActiveDialog);
  footer.appendChild(closeBtn);
}

function syncNavBadge() {
  const cnt = collectItems().filter((x) => !x.restored).length;
  const targets = document.querySelectorAll(
    '#nav [data-tab="trash"], .tsb-mob-nav [data-tab="trash"], .tsb-pop [data-tab="trash"]',
  );
  targets.forEach((el) => {
    let badge = el.querySelector<HTMLSpanElement>('.tr-nav-badge');
    if (!badge) {
      badge = document.createElement('span');
      badge.className = 'tr-nav-badge';
      badge.setAttribute('aria-hidden', 'true');
      el.appendChild(badge);
    }
    if (cnt > 0) {
      badge.textContent = cnt > 99 ? '99+' : String(cnt);
      badge.hidden = false;
      el.setAttribute('aria-label', `Corbeille (${cnt} élément${cnt > 1 ? 's' : ''})`);
    } else {
      badge.textContent = '';
      badge.hidden = true;
      el.setAttribute('aria-label', 'Corbeille');
    }
  });
}

function passesDateFilter(ts: number): boolean {
  if (state.datePreset === 'all') return true;
  if (!ts) return false;
  const now = new Date();
  const startOfToday = new Date(now.getFullYear(), now.getMonth(), now.getDate()).getTime();
  if (state.datePreset === 'today') return ts >= startOfToday;
  if (state.datePreset === '7d') return ts >= now.getTime() - 7 * 86_400_000;
  if (state.datePreset === '30d') return ts >= now.getTime() - 30 * 86_400_000;
  if (state.datePreset === 'custom') {
    if (state.dateFrom) {
      const fromTs = new Date(state.dateFrom + 'T00:00:00').getTime();
      if (!Number.isNaN(fromTs) && ts < fromTs) return false;
    }
    if (state.dateTo) {
      const toTs = new Date(state.dateTo + 'T23:59:59.999').getTime();
      if (!Number.isNaN(toTs) && ts > toTs) return false;
    }
  }
  return true;
}

function renderView(): string {
  if (!state.statusLoaded) {
    void fetchTrashStatus().then(() => {
      void maybeRunAutoPurge();
    });
  }
  const all = collectItems();
  const ro = isReadOnly();
  const counts: Record<string, number> = {all: 0, restored: 0};
  all.forEach((it) => {
    if (it.restored) {
      counts.restored += 1;
    } else {
      counts.all += 1;
      counts[it.category] = (counts[it.category] || 0) + 1;
    }
  });

  const q = state.q.trim().toLowerCase();
  const filtered = all
    .filter((it) => {
      if (state.cat === 'restored') {
        if (!it.restored) return false;
      } else if (state.cat === 'all') {
        if (it.restored) return false;
      } else if (it.restored || it.category !== state.cat) {
        return false;
      }
      if (!passesDateFilter(it.deleted_at)) return false;
      if (!q) return true;
      const hay = `${it.title} ${it.typeLabel} ${it.note} ${it.deleted_by} ${it.delete_reason} ${it.originLabel} ${it.dateStr}`.toLowerCase();
      return hay.includes(q);
    })
    .sort((a, b) =>
      state.sortDir === 'desc'
        ? (b.deleted_at || 0) - (a.deleted_at || 0)
        : (a.deleted_at || 0) - (b.deleted_at || 0),
    );

  // Nettoyer les sélections obsolètes
  const activeSet = new Set(all.filter((x) => !x.restored).map((x) => x.uid));
  state.selected.forEach((uid) => {
    if (!activeSet.has(uid)) state.selected.delete(uid);
  });

  const filteredActive = filtered.filter((x) => !x.restored);
  const allVisibleSelected =
    filteredActive.length > 0 && filteredActive.every((x) => state.selected.has(x.uid));
  const selectedCount = state.selected.size;

  const chipsHtml = CAT_CHIPS.filter(([k]) => k === 'all' || k === 'restored' || (counts[k] || 0) > 0 || state.cat === k)
    .map(
      ([k, lbl]) =>
        `<button type="button" role="tab" class="tr-chip${state.cat === k ? ' is-on' : ''}" aria-selected="${state.cat === k}" data-trm-cat="${esc(k)}">${esc(lbl)}<em>${counts[k] || 0}</em></button>`,
    )
    .join('');

  const policyLabel = state.policy.autoPurgeDays
    ? `Purge automatique après ${state.policy.autoPurgeDays} jours`
    : 'Purge automatique désactivée';

  const rowsHtml = filtered.length
    ? filtered
        .map((it) => {
          const isSel = state.selected.has(it.uid);
          const badgeCls = it.restored
            ? 'is-ok'
            : it.kind === 'agenda'
              ? 'is-agenda'
              : it.kind === 'deliv'
                ? 'is-deliv'
                : it.category === 'ord'
                  ? 'is-ord'
                  : '';
          const metaParts = [
            `Supprimé le ${fmtDateTime(it.deleted_at)}`,
            it.deleted_by ? `par ${it.deleted_by}` : '',
            it.originLabel ? `origine : ${it.originLabel}` : '',
            it.dateStr ? `date : ${it.dateStr}` : '',
          ].filter(Boolean);

          const actionsHtml = it.restored
            ? `<button type="button" class="btn g s" data-trm-preview="${esc(it.uid)}">Aperçu</button><span class="tr-badge is-ok">Restauré${it.restored_by ? ' par ' + esc(it.restored_by) : ''}</span>`
            : ro
              ? `<button type="button" class="btn g s" data-trm-preview="${esc(it.uid)}">Aperçu</button><span class="tr-badge">Lecture seule</span>`
              : `<button type="button" class="btn g s" data-trm-preview="${esc(it.uid)}">Aperçu</button>` +
                `<button type="button" class="btn g s" data-trm-rest="${esc(it.uid)}">Restaurer</button>` +
                `<button type="button" class="btn d s" data-trm-purge="${esc(it.uid)}">Supprimer définitivement</button>`;

          return `<article class="tr-row${isSel ? ' is-sel' : ''}">` +
            `<div class="tr-row-chk">${
              it.restored || ro
                ? ''
                : `<input type="checkbox" class="tr-chk" data-trm-chk="${esc(it.uid)}" aria-label="Sélectionner ${esc(it.title)}"${isSel ? ' checked' : ''}>`
            }</div>` +
            `<div class="tr-main">` +
              `<div class="tr-top">` +
                `<span class="tr-ttl">${esc(it.title)}</span>` +
                `<span class="tr-badge ${badgeCls}">${esc(it.typeLabel)}</span>` +
              `</div>` +
              `<div class="tr-meta">${esc(metaParts.join(' · '))}</div>` +
              (it.note ? `<p class="tr-note">${esc(it.note)}</p>` : '') +
              (it.delete_reason ? `<p class="tr-reason">Motif : ${esc(it.delete_reason)}</p>` : '') +
            `</div>` +
            `<div class="tr-act">${actionsHtml}</div>` +
          `</article>`;
        })
        .join('')
    : `<div class="tr-empty">` +
        `<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M3 6h18"/><path d="M8 6V4h8v2"/><path d="M19 6l-1 14H6L5 6"/></svg>` +
        `<strong>${q || state.datePreset !== 'all' ? 'Aucun élément ne correspond aux filtres' : state.cat === 'restored' ? 'Aucun élément restauré' : 'La Corbeille est vide'}</strong>` +
        `<span>Tout élément supprimé dans l’application apparaît ici et peut être restauré ou supprimé définitivement avec le code d’administration.</span>` +
      `</div>`;

  const customDateHtml =
    state.datePreset === 'custom'
      ? `<input type="date" class="tr-date-in" id="trm-date-from" aria-label="Date de début" value="${esc(state.dateFrom)}">` +
        `<input type="date" class="tr-date-in" id="trm-date-to" aria-label="Date de fin" value="${esc(state.dateTo)}">`
      : '';

  const bulkHtml =
    !ro && (counts.all > 0 || selectedCount > 0)
      ? `<div class="tr-bulk" role="region" aria-label="Actions groupées Corbeille">` +
          `<div class="tr-bulk-l">` +
            `<label class="tr-chk-lbl"><input type="checkbox" class="tr-chk" id="trm-sel-all"${allVisibleSelected ? ' checked' : ''}> Tout sélectionner (${filteredActive.length})</label>` +
            (selectedCount > 0 ? `<span class="tr-badge is-agenda">${selectedCount} sélectionné${selectedCount > 1 ? 's' : ''}</span>` : '') +
          `</div>` +
          `<div class="tr-bulk-r">` +
            (selectedCount > 0
              ? `<button type="button" class="btn g s" data-trm-rest-sel="1">Restaurer la sélection (${selectedCount})</button>` +
                `<button type="button" class="btn d s" data-trm-purge-sel="1">Supprimer définitivement (${selectedCount})</button>`
              : '') +
            (counts.all > 0
              ? `<button type="button" class="btn g s" data-trm-rest-all="1">Tout restaurer</button>` +
                `<button type="button" class="btn d s" data-trm-empty="1">Vider la Corbeille</button>`
              : '') +
          `</div>` +
        `</div>`
      : '';

  return `<div class="saas-page tr-page">` +
    `<div class="tr-hd">` +
      `<div>` +
        `<h2>Corbeille <span class="tr-badge${counts.all > 0 ? ' is-warn' : ''}">${counts.all}</span></h2>` +
        `<p>${counts.all} élément${counts.all > 1 ? 's' : ''} récupérable${counts.all > 1 ? 's' : ''} · Restauration avec contrôle des dépendances · Suppression définitive protégée par code serveur.</p>` +
      `</div>` +
      `<div class="tr-hd-act">` +
        `<button type="button" class="btn g s" data-trm-policy="1">Politique &amp; audit</button>` +
        `<button type="button" class="btn g s" data-go="hist||">Historique global</button>` +
      `</div>` +
    `</div>` +
    `<div class="tr-policy-banner">` +
      `<span><strong>Rétention :</strong> ${esc(policyLabel)} · <strong>Protection :</strong> code administrateur vérifié côté serveur${state.setupRequired ? ' (à configurer au premier usage)' : ''}</span>` +
      `<button type="button" class="btn g s" data-trm-policy="1">Configurer</button>` +
    `</div>` +
    `<div class="tr-bar">` +
      `<div class="tr-bar-top">` +
        `<input type="search" class="tr-search" id="trm-q" placeholder="Rechercher par nom, type, auteur ou motif…" aria-label="Rechercher dans la Corbeille" value="${esc(state.q)}">` +
        `<div class="tr-ctl">` +
          `<select class="tr-sel" id="trm-date" aria-label="Filtrer par date de suppression">` +
            `<option value="all"${state.datePreset === 'all' ? ' selected' : ''}>Toutes les dates</option>` +
            `<option value="today"${state.datePreset === 'today' ? ' selected' : ''}>Aujourd’hui</option>` +
            `<option value="7d"${state.datePreset === '7d' ? ' selected' : ''}>7 derniers jours</option>` +
            `<option value="30d"${state.datePreset === '30d' ? ' selected' : ''}>30 derniers jours</option>` +
            `<option value="custom"${state.datePreset === 'custom' ? ' selected' : ''}>Période personnalisée</option>` +
          `</select>` +
          customDateHtml +
          `<select class="tr-sel" id="trm-sort" aria-label="Trier par date de suppression">` +
            `<option value="desc"${state.sortDir === 'desc' ? ' selected' : ''}>Plus récentes d’abord</option>` +
            `<option value="asc"${state.sortDir === 'asc' ? ' selected' : ''}>Plus anciennes d’abord</option>` +
          `</select>` +
        `</div>` +
      `</div>` +
      `<div class="tr-filters" role="tablist" aria-label="Filtrer par type">${chipsHtml}</div>` +
    `</div>` +
    bulkHtml +
    `<div class="tr-list" role="region" aria-label="Liste des éléments dans la Corbeille">${rowsHtml}</div>` +
  `</div>`;
}

export function initTrashManager() {
  if (initDone) return;
  initDone = true;

  const api: TrashManagerApi = {
    list: (includeRestored = true) =>
      includeRestored ? collectItems() : collectItems().filter((x) => !x.restored),
    count: () => collectItems().filter((x) => !x.restored).length,
    softDelete,
    restore,
    restoreMany,
    restoreAll,
    openPermanentDeleteDialog,
    openPreviewDialog,
    openPolicyAuditDialog,
    checkDependencies,
    syncNavBadge,
    renderView,
  };

  win.__trashManager = api;
  win.__getTrashCount = () => api.count();

  // Attacher le rendu sur view.trash dès que view existe
  const attachView = () => {
    const vObj = win.__trashBridge?.getView?.() || win.view;
    if (vObj && typeof vObj === 'object') {
      vObj.trash = () => renderView();
    }
    syncNavBadge();
  };
  attachView();
  window.setTimeout(attachView, 100);
  window.addEventListener('nv-update', syncNavBadge);

  // Interception de la saisie de recherche avec préservation du focus & curseur
  document.addEventListener('input', (ev) => {
    const target = ev.target as HTMLInputElement | null;
    if (!target || target.id !== 'trm-q' || (ev as InputEvent).isComposing) return;
    state.q = target.value;
    const s = target.selectionStart;
    const e = target.selectionEnd;
    rerender();
    const next = document.getElementById('trm-q') as HTMLInputElement | null;
    if (next) {
      next.focus({preventScroll: true});
      try {
        if (s != null) next.setSelectionRange(s, e ?? s);
      } catch {
        // ignore
      }
    }
  });

  // Changements filtres date, tri & sélection
  document.addEventListener('change', (ev) => {
    const target = ev.target as HTMLInputElement | HTMLSelectElement | null;
    if (!target) return;
    if (target.id === 'trm-date') {
      state.datePreset = target.value as typeof state.datePreset;
      rerender();
      return;
    }
    if (target.id === 'trm-date-from') {
      state.dateFrom = target.value;
      rerender();
      return;
    }
    if (target.id === 'trm-date-to') {
      state.dateTo = target.value;
      rerender();
      return;
    }
    if (target.id === 'trm-sort') {
      state.sortDir = target.value === 'asc' ? 'asc' : 'desc';
      rerender();
      return;
    }
    if (target.id === 'trm-sel-all') {
      const checked = (target as HTMLInputElement).checked;
      document.querySelectorAll<HTMLInputElement>('[data-trm-chk]').forEach((chk) => {
        const uid = chk.dataset.trmChk;
        if (!uid) return;
        if (checked) state.selected.add(uid);
        else state.selected.delete(uid);
      });
      rerender();
      return;
    }
    const chkUid = target.dataset?.trmChk;
    if (chkUid) {
      if ((target as HTMLInputElement).checked) state.selected.add(chkUid);
      else state.selected.delete(chkUid);
      rerender();
    }
  });

  // Actions boutons (capture phase pour intercepter aussi les purges directes d'Agenda)
  document.addEventListener(
    'click',
    (ev) => {
      const t = ev.target as HTMLElement | null;
      if (!t || !t.closest) return;

      // Sécuriser aussi la suppression définitive directe depuis l'onglet Mon agenda
      const cagPurgeYes = t.closest<HTMLElement>('[data-cag-purge-yes]');
      if (cagPurgeYes) {
        ev.preventDefault();
        ev.stopPropagation();
        const id = cagPurgeYes.dataset.cagPurgeYes || '';
        const item = collectItems().find((x) => x.kind === 'agenda' && x.id === id);
        if (item) openPermanentDeleteDialog([item], 'selected');
        return;
      }

      const catBtn = t.closest<HTMLElement>('[data-trm-cat]');
      if (catBtn) {
        state.cat = catBtn.dataset.trmCat || 'all';
        rerender();
        return;
      }
      const prevBtn = t.closest<HTMLElement>('[data-trm-preview]');
      if (prevBtn) {
        openPreviewDialog(prevBtn.dataset.trmPreview || '');
        return;
      }
      const restBtn = t.closest<HTMLElement>('[data-trm-rest]');
      if (restBtn) {
        restore(restBtn.dataset.trmRest || '');
        return;
      }
      const purgeBtn = t.closest<HTMLElement>('[data-trm-purge]');
      if (purgeBtn) {
        const uid = purgeBtn.dataset.trmPurge || '';
        const item = collectItems().find((x) => x.uid === uid);
        if (item) openPermanentDeleteDialog([item], 'selected');
        return;
      }
      if (t.closest('[data-trm-rest-sel]')) {
        restoreMany(Array.from(state.selected));
        return;
      }
      if (t.closest('[data-trm-rest-all]')) {
        restoreAll();
        return;
      }
      if (t.closest('[data-trm-purge-sel]')) {
        const selectedItems = collectItems().filter((x) => !x.restored && state.selected.has(x.uid));
        openPermanentDeleteDialog(selectedItems, 'selected');
        return;
      }
      if (t.closest('[data-trm-empty]')) {
        const allActive = collectItems().filter((x) => !x.restored);
        openPermanentDeleteDialog(allActive, 'empty');
        return;
      }
      if (t.closest('[data-trm-policy]')) {
        void openPolicyAuditDialog();
      }
    },
    true,
  );

  // Sync badge périodique léger quand le DOM nav est reconstruit
  const navObs = new MutationObserver(() => syncNavBadge());
  const navEl = document.getElementById('nav');
  if (navEl) navObs.observe(navEl, {childList: true, subtree: true});
  const mobNavEl = document.getElementById('tsb-mob-nav');
  if (mobNavEl) navObs.observe(mobNavEl, {childList: true, subtree: true});

  // Vérification initiale de la politique serveur & purge auto
  window.setTimeout(() => {
    void maybeRunAutoPurge();
    syncNavBadge();
  }, 1500);
}
