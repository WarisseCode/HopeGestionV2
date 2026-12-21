// Réglages de plateforme modifiables depuis le panel admin (table admin_settings).
//
// POURQUOI ce module : la page Configuration enregistrait « Autoriser l'inscription » et
// « Vérification email obligatoire » sans que rien ne les lise : l'admin croyait fermer les
// inscriptions alors qu'elles restaient ouvertes. Ce module est le point unique de lecture.
//
// Règles de sécurité :
//  - Valeurs par défaut sûres si la table est absente ou la base indisponible :
//    inscription ouverte (comportement historique) et vérification email REQUISE.
//  - Petit cache (15 s) pour ne pas ajouter une requête SQL à chaque connexion ;
//    invalidé immédiatement quand l'admin enregistre (voir adminRoutes PUT /settings).
import pool from '../db/database';

const TTL_MS = 15_000;
let cache: { at: number; values: Record<string, string> } | null = null;

async function loadSettings(): Promise<Record<string, string>> {
    if (cache && Date.now() - cache.at < TTL_MS) return cache.values;
    const values: Record<string, string> = {};
    try {
        const r = await pool.query(
            "SELECT key, value FROM admin_settings WHERE key IN ('allow_registration', 'require_email_verification')"
        );
        for (const row of r.rows) values[row.key] = row.value;
    } catch {
        // Table inexistante (jamais enregistré) ou base indisponible : valeurs par défaut.
        // On ne met pas en cache cette réponse vide pour réessayer au prochain appel.
        return values;
    }
    cache = { at: Date.now(), values };
    return values;
}

/** Les inscriptions publiques sont-elles ouvertes ? (défaut : oui) */
export async function isRegistrationOpen(): Promise<boolean> {
    return (await loadSettings()).allow_registration !== 'false';
}

/** La vérification de l'email est-elle exigée ? (défaut : oui) */
export async function isEmailVerificationRequired(): Promise<boolean> {
    return (await loadSettings()).require_email_verification !== 'false';
}

/** À appeler après chaque enregistrement des réglages pour qu'ils s'appliquent tout de suite. */
export function invalidatePlatformSettings(): void {
    cache = null;
}
