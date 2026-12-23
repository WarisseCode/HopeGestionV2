// Vocabulaire et mise en forme du journal d'activité, partagés par la page Activité et par le
// fil « Activité récente » de la Vue d'ensemble (mêmes mots et même heure aux deux endroits).
//
// Cette table ne contient que les actions RÉELLEMENT enregistrées par le serveur.
// Nouvelle action journalisée côté backend => ajouter son libellé ici.

export interface ActionInfo { label: string; tone: string }

const OK = 'text-success';
const INFO = 'text-info';
const WARN = 'text-warning';
const BAD = 'text-error';
const MAIN = 'text-primary';

const ACTION_LABELS: Record<string, ActionInfo> = {
  // Connexion et compte
  LOGIN:                    { label: 'Connexion', tone: OK },
  LOGIN_KEY:                { label: "Connexion avec une clé d'accès", tone: OK },
  FAILED_LOGIN:             { label: 'Connexion échouée', tone: BAD },
  REGISTER:                 { label: 'Inscription', tone: INFO },
  CREATE_GUEST:             { label: 'Compte invité créé', tone: INFO },
  GOOGLE_LOGIN:             { label: 'Connexion via Google', tone: OK },
  GOOGLE_LOGIN_MOBILE:      { label: "Connexion via Google (application mobile)", tone: OK },
  GOOGLE_REGISTER:          { label: 'Inscription via Google', tone: INFO },
  GOOGLE_ACCOUNT_LINKED:    { label: 'Compte Google associé', tone: INFO },
  PROFILE_COMPLETED:        { label: 'Profil complété', tone: INFO },
  UPDATE_PROFILE:           { label: 'Profil modifié', tone: MAIN },
  CHANGE_PASSWORD:          { label: 'Mot de passe changé', tone: INFO },
  PASSWORD_RESET_REQUESTED: { label: 'Réinitialisation du mot de passe demandée', tone: WARN },
  PASSWORD_RESET_COMPLETED: { label: 'Mot de passe réinitialisé', tone: INFO },
  // Équipe et propriétaires d'un gestionnaire
  CREATE_OWNER:             { label: 'Propriétaire ajouté', tone: INFO },
  UPDATE_OWNER:             { label: 'Propriétaire modifié', tone: MAIN },
  DEACTIVATE_OWNER:         { label: 'Propriétaire désactivé', tone: WARN },
  CREATE_USER:              { label: 'Utilisateur ajouté', tone: INFO },
  UPDATE_USER:              { label: 'Utilisateur modifié', tone: MAIN },
  SUSPEND_USER:             { label: 'Utilisateur suspendu', tone: WARN },
  REACTIVATE_USER:          { label: 'Utilisateur réactivé', tone: OK },
  DELETE_USER:              { label: 'Utilisateur supprimé', tone: BAD },
  SET_PERMISSIONS:          { label: 'Permissions modifiées', tone: WARN },
  // Locataires et corbeille
  CREATE_TENANT:            { label: 'Locataire ajouté', tone: INFO },
  UPDATE_TENANT:            { label: 'Locataire modifié', tone: MAIN },
  ARCHIVE_TENANT:           { label: 'Locataire archivé', tone: WARN },
  restore:                  { label: 'Élément restauré depuis la corbeille', tone: OK },
  permanent_delete:         { label: 'Élément supprimé définitivement', tone: BAD },
  // Panel d'administration
  ADMIN_USER_PROMOTED:          { label: 'Admin : utilisateur promu administrateur', tone: WARN },
  ADMIN_USER_SUSPENDED:         { label: 'Admin : compte suspendu', tone: WARN },
  ADMIN_USER_REACTIVATED:       { label: 'Admin : compte réactivé', tone: OK },
  ADMIN_USER_DELETED:           { label: 'Admin : compte supprimé', tone: BAD },
  ADMIN_USER_VERIFIED:          { label: 'Admin : compte vérifié', tone: OK },
  ADMIN_USER_UNVERIFIED:        { label: 'Admin : vérification retirée', tone: WARN },
  ADMIN_ROLE_CHANGED:           { label: 'Admin : rôle modifié', tone: WARN },
  ADMIN_PASSWORD_RESET_SENT:    { label: 'Admin : réinitialisation du mot de passe envoyée', tone: INFO },
  ADMIN_ACTION_BLOCKED:         { label: 'Admin : action refusée', tone: BAD },
  ADMIN_ACCESS_DENIED:          { label: 'Admin : accès refusé', tone: BAD },
  ADMIN_SUBSCRIPTION_ASSIGNED:  { label: 'Admin : abonnement attribué', tone: MAIN },
  ADMIN_SUBSCRIPTION_CANCELLED: { label: 'Admin : abonnement annulé', tone: WARN },
  ADMIN_SETTINGS_UPDATED:       { label: 'Admin : réglages de la plateforme modifiés', tone: MAIN },
  ADMIN_AUDIT_EXPORTED:         { label: 'Admin : journal exporté', tone: WARN },
  ADMIN_INVITE_CREATED:         { label: 'Admin : invitation créée', tone: INFO },
  ADMIN_INVITE_REVOKED:         { label: 'Admin : invitation révoquée', tone: WARN },
  ADMIN_INVITE_ACCEPTED:        { label: 'Admin : invitation acceptée', tone: OK },
  // Maintenance
  MAINTENANCE_ENABLED:            { label: 'Maintenance activée', tone: BAD },
  MAINTENANCE_DISABLED:           { label: 'Maintenance désactivée', tone: OK },
  MAINTENANCE_SCHEDULED:          { label: 'Maintenance programmée', tone: WARN },
  MAINTENANCE_SCHEDULE_CANCELLED: { label: 'Maintenance programmée annulée', tone: INFO },
  MAINTENANCE_UPDATED:            { label: 'Maintenance modifiée', tone: MAIN },
  MAINTENANCE_EMERGENCY_DISABLED: { label: "Maintenance coupée par le code de secours", tone: BAD },
};

/** Action inconnue : on montre son nom technique tel quel, plutôt qu'une fausse traduction. */
export const getActionLabel = (action: string): ActionInfo =>
  ACTION_LABELS[action] || { label: action.replace(/_/g, ' '), tone: 'text-base-content/70' };

const MODULE_LABELS: Record<string, string> = {
  admin: 'Administration',
  compte: 'Mon compte',
  corbeille: 'Corbeille',
  system: 'Système',
};
export const getModuleLabel = (module: string | null): string =>
  module ? MODULE_LABELS[module.toLowerCase()] || module : '—';

/** Jour, mois, année et heure à la seconde, dans le fuseau de la personne qui consulte. */
export const formatDateTime = (value: string): string => {
  const d = new Date(value);
  if (Number.isNaN(d.getTime())) return '—';
  const day = d.toLocaleDateString('fr-FR', { day: 'numeric', month: 'long', year: 'numeric' });
  const time = d.toLocaleTimeString('fr-FR', { hour: '2-digit', minute: '2-digit', second: '2-digit' });
  return `${day} à ${time}`;
};

// ── Détails ───────────────────────────────────────────────────────────────

type Dict = Record<string, unknown>;
const isDict = (v: unknown): v is Dict => typeof v === 'object' && v !== null && !Array.isArray(v);

export const parseDetails = (raw: unknown): Dict => {
  if (isDict(raw)) return raw;
  if (typeof raw !== 'string') return {};
  try {
    const parsed: unknown = JSON.parse(raw);
    return isDict(parsed) ? parsed : { message: raw };
  } catch {
    return { message: raw }; // texte libre : lisible, et surtout ne casse pas la page
  }
};

const FIELD_LABELS: Record<string, string> = {
  // platform_name / platform_description : réglages retirés, gardés ici pour lire les anciennes lignes.
  target: 'Compte concerné', email: 'Email', nom: 'Nom', name: 'Nom', role: 'Rôle', statut: 'Statut',
  status: 'Statut', is_verified: 'Compte vérifié', plan: 'Formule', plan_id: 'N° de formule',
  end_date: "Fin de l'abonnement", expires_at: 'Expire le', enabled: 'Maintenance active',
  scheduledAt: 'Programmée pour', message: 'Message', reason: 'Raison', attempted: 'Action tentée',
  value: 'Valeur demandée', path: 'Page demandée', method: 'Type de requête', userType: 'Type de compte',
  user_type: 'Type de compte', provider: 'Connexion par', platform_name: 'Nom de la plateforme',
  platform_description: 'Description de la plateforme', allow_registration: 'Inscriptions autorisées',
  agent_ia_actif: 'Assistant IA activé', agent_ia_messages_jour: 'Assistant IA : questions par jour', agent_ia_jetons_mois: 'Assistant IA : jetons par mois',
  rows: 'Lignes exportées', search: 'Recherche', watch: 'Raccourci', from: 'Depuis', to: "Jusqu'au",
  activity: "Type d'activité", section: 'Section',
  require_email_verification: 'Vérification email obligatoire', cascade: 'Éléments supprimés avec',
};
const VALUE_LABELS: Record<string, string> = {
  true: 'oui', false: 'non', active: 'actif', cancelled: 'annulé', pending_payment: 'en attente de paiement',
  self_action: 'sur son propre compte', last_admin: 'dernier administrateur actif',
  'Invalid password': 'mot de passe incorrect', 'Unknown email': 'aucun compte avec cet email',
  failed_logins: 'connexions échouées', denied: 'accès refusés', deletions: 'suppressions', maintenance: 'maintenance',
};
// Identifiants internes, ou redite de ce qui est déjà affiché ailleurs sur la ligne.
const HIDDEN = new Set(['before', 'after', 'actorId', 'actorRole', 'userId', 'entityId', 'invitedBy', 'description', 'user_agent', 'userAgent', 'stack', 'trace']);

const fieldLabel = (key: string) => FIELD_LABELS[key] || key;

const formatValue = (v: unknown): string => {
  if (v === null || v === undefined || v === '') return '—';
  if (typeof v === 'object') return JSON.stringify(v);
  const s = String(v);
  if (/^\d{4}-\d{2}-\d{2}T\d{2}:/.test(s)) return formatDateTime(s);
  return VALUE_LABELS[s] || s;
};

export interface DetailLine { label: string; value: string }

/** Détails lisibles : informations simples, puis chaque champ modifié (« avant → après »). */
export const describeDetails = (raw: unknown): DetailLine[] => {
  const d = parseDetails(raw);
  const lines: DetailLine[] = [];
  for (const [k, v] of Object.entries(d)) {
    if (HIDDEN.has(k) || v === null || v === undefined || v === '') continue;
    lines.push({ label: fieldLabel(k), value: formatValue(v) });
  }
  const before = isDict(d.before) ? d.before : null;
  const after = isDict(d.after) ? d.after : null;
  for (const k of new Set([...Object.keys(before || {}), ...Object.keys(after || {})])) {
    const from = formatValue(before?.[k]);
    const to = formatValue(after?.[k]);
    if (before && after) {
      if (from !== to) lines.push({ label: fieldLabel(k), value: `${from} → ${to}` });
    } else {
      // Création (pas d'avant) ou suppression / refus (pas d'après) : la seule valeur connue.
      const only = after ? to : from;
      if (only !== '—') lines.push({ label: fieldLabel(k), value: only });
    }
  }
  return lines;
};
