// backend/utils/adminAudit.ts
// Journal des actions du panel admin.
//
// POURQUOI un helper dédié (et pas AuditService) :
//  - AuditService importe `pool` depuis ../index (point d'entrée du serveur) : lourd à charger
//    et fire-and-forget. Ici on ATTEND l'écriture : une action admin sensible doit être
//    tracée avant que la réponse « succès » parte (sinon on peut avoir une action sans trace).
//  - On ne fait jamais échouer l'action métier si le journal plante (try/catch), mais on
//    loggue l'erreur côté serveur pour que l'anomalie soit visible dans pm2.
//  - Les valeurs "avant / après" sont stockées dans details (JSONB) pour pouvoir répondre
//    à « qui a changé quoi, de quoi à quoi, depuis quelle adresse ».
import pool from '../db/database';
import { AuthenticatedRequest } from '../middleware/authMiddleware';

export const ADMIN_MODULE = 'admin';

// Champs qui ne doivent jamais finir dans le journal (secrets).
const SENSITIVE_KEYS = /pass|token|secret|hash|code/i;

/** Retire les champs sensibles d'un objet avant journalisation. */
export function redact(obj: Record<string, any> | null | undefined): Record<string, any> | null {
    if (!obj) return null;
    const out: Record<string, any> = {};
    for (const [k, v] of Object.entries(obj)) {
        out[k] = SENSITIVE_KEYS.test(k) ? '***' : v;
    }
    return out;
}

export interface AdminAuditEntry {
    action: string;                 // ex. ADMIN_USER_SUSPENDED (≤ 50 caractères, colonne VARCHAR(50))
    entityType?: string;            // user | subscription | settings | invitation | maintenance
    entityId?: string | number | null | undefined;
    before?: Record<string, any> | null;
    after?: Record<string, any> | null;
    details?: Record<string, any>;
}

export async function logAdminAction(req: AuthenticatedRequest, entry: AdminAuditEntry): Promise<void> {
    try {
        const details = {
            ...(entry.details || {}),
            actorId: req.userId ?? null,
            actorRole: req.userRole ?? null,
            before: redact(entry.before),
            after: redact(entry.after),
        };
        await pool.query(
            `INSERT INTO audit_logs
               (user_id, user_name, action, entity_type, entity_id, details, ip_address, user_agent, module)
             VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9)`,
            [
                req.userId != null ? String(req.userId) : null,
                req.user?.email || 'Admin',
                entry.action,
                entry.entityType || null,
                entry.entityId != null ? String(entry.entityId) : null,
                JSON.stringify(details),
                req.ip || null,
                (req.headers?.['user-agent'] as string) || null,
                ADMIN_MODULE,
            ]
        );
    } catch (err) {
        console.error('[ADMIN-AUDIT] Échec écriture journal:', entry.action, err);
    }
}
