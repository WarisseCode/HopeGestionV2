// backend/routes/googleAuthRoutes.ts

import { isRegistrationOpen } from '../utils/platformSettings';
import { Router, Request, Response } from 'express';
import { body } from 'express-validator';
import { OAuth2Client } from 'google-auth-library';
import jwt from 'jsonwebtoken';
import { parsePhoneNumberFromString } from 'libphonenumber-js';
import pool from '../db/database';
import { AuditService } from '../services/AuditService';
import { JWT_SECRET } from '../config/config';
import { validate } from '../middleware/validate';
import { protect, AuthenticatedRequest } from '../middleware/authMiddleware';
import { authService } from '../services/AuthService';
import { isAccountBlocked } from '../utils/accountStatus';
import { hostLoginRefusal } from '../utils/adminHost';

const router = Router();

const googleLoginRules = [
    body('credential').notEmpty().withMessage('Google credential requis').bail().isString().withMessage('credential invalide'),
];
const googleMobileLoginRules = [
    body('idToken').notEmpty().withMessage('idToken requis').bail().isString().withMessage('idToken invalide'),
];
// v1 : gestionnaires uniquement — mêmes valeurs que `_allowedRoles` côté mobile
// (`HopeGestionMobile/lib/features/auth/data/auth_repository.dart`).
const MOBILE_ALLOWED_ROLES = ['gestionnaire', 'manager'];
// userId retiré : l'identité vient exclusivement de req.userId (token), jamais du corps
// (voir audit sécurité — cette route acceptait auparavant n'importe quel userId fourni).
const completeProfileRules = [
    body('userType').notEmpty().withMessage('Type de compte requis').bail().isIn(['gestionnaire', 'proprietaire', 'locataire']).withMessage('Type de compte invalide'),
    body('telephone').notEmpty().withMessage('Téléphone requis').bail().isString().isLength({ max: 40 }).withMessage('Téléphone invalide'),
];
const GOOGLE_CLIENT_ID = process.env.GOOGLE_CLIENT_ID;

const client = new OAuth2Client(GOOGLE_CLIENT_ID);

/**
 * POST /api/auth/google
 * Authenticate user with Google OAuth token
 */
router.post('/google', validate(googleLoginRules), async (req: Request, res: Response) => {
    const { credential } = req.body;

    try {
        // 1. Verify Google token
        if (!GOOGLE_CLIENT_ID) {
            return res.status(500).json({ 
                message: 'Google OAuth non configuré. Contactez l\'administrateur.' 
            });
        }

        const ticket = await client.verifyIdToken({
            idToken: credential,
            audience: GOOGLE_CLIENT_ID,
        });

        const payload = ticket.getPayload();
        if (!payload) {
            return res.status(401).json({ message: 'Token Google invalide.' });
        }

        const {
            sub: googleId,        // Google unique ID
            email,
            name,
            given_name: prenom,
            family_name: nom,
            picture: photoUrl,
            email_verified
        } = payload;

        // Strict : seule une valeur booléenne true est acceptée comme preuve de
        // propriété de l'adresse email. La liaison automatique à un compte existant
        // (juste en dessous) n'est sûre que si Google garantit cette propriété.
        if (email_verified !== true) {
            return res.status(401).json({
                message: 'Adresse email Google non vérifiée.'
            });
        }

        // 2. Check if user exists
        const userResult = await pool.query(
            'SELECT id, email, nom, user_type, role, google_id, statut FROM users WHERE email = $1',
            [email]
        );

        let user;
        let isNewUser = false;

        if (userResult.rows.length > 0) {
            // 3a. Existing user
            user = userResult.rows[0];

            // Compte inactif/suspendu refusé AVANT toute liaison Google, tout audit de
            // connexion et toute émission de token (même garde que /mobile/google et
            // AuthService.login). Couvre les deux chemins « compte existant » : déjà lié
            // à Google (login direct) et pas encore lié (liaison par email).
            if (isAccountBlocked(user.statut)) {
                return res.status(401).json({
                    message: "Votre compte est inactif ou suspendu. Veuillez contacter l'administrateur."
                });
            }

            // Update google_id if not set (linking existing email account)
            if (!user.google_id) {
                await pool.query(
                    'UPDATE users SET google_id = $1, auth_provider = $2, avatar_url = $3 WHERE id = $4',
                    [googleId, 'google', photoUrl, user.id]
                );
                user.google_id = googleId;

                // Événement dédié : un compte créé hors Google vient d'être lié à un
                // compte Google (par égalité d'email, garantie par email_verified ci-dessus).
                // Traçable séparément d'un simple login — comportement de liaison inchangé.
                await AuditService.log({
                    userId: user.id.toString(),
                    action: 'GOOGLE_ACCOUNT_LINKED',
                    entityType: 'USER',
                    entityId: user.id.toString(),
                    details: { email, provider: 'google' },
                    ipAddress: req.ip || 'unknown',
                    userAgent: (req.headers['user-agent'] as string) || 'unknown'
                });
            }

            // Log successful login
            await AuditService.log({
                userId: user.id.toString(),
                action: 'GOOGLE_LOGIN',
                entityType: 'USER',
                entityId: user.id.toString(),
                details: { email, provider: 'google' },
                ipAddress: req.ip || 'unknown',
                userAgent: (req.headers['user-agent'] as string) || 'unknown'
            });

        } else {
            // 3b. New user - create with pending state
            // Réglage admin « Autoriser l'inscription » : fermé, la création d'un NOUVEAU compte
            // est refusée (les comptes existants se connectent toujours, bloc au-dessus).
            if (!(await isRegistrationOpen())) {
                return res.status(403).json({
                    message: 'Les inscriptions sont momentanément fermées. Si vous avez reçu une invitation, utilisez son lien.'
                });
            }
            isNewUser = true;
            
            const insertResult = await pool.query(
                `INSERT INTO users (email, nom, password_hash, telephone, google_id, auth_provider, avatar_url, user_type, role, statut, is_verified)
                 VALUES ($1, $2, $3, $4, $5, 'google', $6, 'pending', 'pending', 'actif', true)
                 RETURNING id, email, nom, user_type, role`,
                [email, name || `${prenom} ${nom}`, `google_oauth_${googleId}`, `google_${googleId}`, googleId, photoUrl]
            );

            user = insertResult.rows[0];

            // Log registration
            await AuditService.log({
                userId: user.id.toString(),
                action: 'GOOGLE_REGISTER',
                entityType: 'USER',
                entityId: user.id.toString(),
                details: { email, provider: 'google', name },
                ipAddress: req.ip || 'unknown',
                userAgent: (req.headers['user-agent'] as string) || 'unknown'
            });
        }

        // Équipe ↔ sous-domaine admin uniquement (si ADMIN_HOST est défini).
        const hostRefusal = hostLoginRefusal(req, user.role);
        if (hostRefusal) {
            return res.status(403).json({ message: hostRefusal });
        }

        // 4. Generate JWT token
        const token = jwt.sign(
            { 
                id: user.id, 
                role: user.role,
                userType: user.user_type
            },
            JWT_SECRET,
            { expiresIn: '24h' }
        );

        // 5. Return response
        console.log(`✅ Google OAuth ${isNewUser ? 'registration' : 'login'} for userId:${user.id} from IP: ${req.ip}`);

        res.json({
            message: isNewUser ? 'Compte créé avec succès.' : 'Connexion réussie.',
            token,
            user: {
                id: user.id,
                email: user.email,
                nom: user.nom,
                user_type: user.user_type,
                role: user.role
            },
            needsProfileCompletion: user.user_type === 'pending' // Flag for frontend
        });

    } catch (error: any) {
        console.error('❌ Error in Google OAuth:', error);
        
        if (error.message?.includes('Token used too late')) {
            return res.status(401).json({ 
                message: 'Token Google expiré. Réessayez.' 
            });
        }

        res.status(500).json({ 
            message: 'Erreur lors de l\'authentification Google.',
            error: process.env.NODE_ENV === 'development' ? error.message : undefined
        });
    }
});

/**
 * POST /api/auth/mobile/google
 * Connexion Google — canal mobile natif (`client_type = 'mobile'`).
 *
 * Différences volontaires avec `POST /google` (web) ci-dessus :
 *  - **Aucune création de compte** : un email inconnu est refusé (404), jamais
 *    inséré dans `users`.
 *  - Rôle restreint aux gestionnaires (v1, [MOBILE_ALLOWED_ROLES]) : tout
 *    autre rôle existant est refusé (403) avant toute émission de token —
 *    même politique que `_isRoleAllowed` côté mobile (`auth_repository.dart`),
 *    mais appliquée ici pour qu'aucune paire de tokens non autorisée ne soit
 *    jamais émise (le login web/mot de passe, lui, laisse le client mobile
 *    révoquer après coup — voir le journal).
 *  - Compte inactif/suspendu refusé (401), comme le login mot de passe
 *    (`AuthService.login`) et `POST /google`.
 *  - Réponse au format de `POST /auth/mobile/login` (`token`, `refreshToken`,
 *    `role`, `userId`) via `authService.issueTokenPair(..., 'mobile')`, pas
 *    celui de `POST /google` (un seul `token`, pas de refresh token).
 *
 * Le jeton Google (`idToken`) n'est jamais journalisé, y compris en cas de
 * refus — seuls l'email, l'IP et l'identifiant utilisateur le sont.
 */
router.post('/mobile/google', validate(googleMobileLoginRules), async (req: Request, res: Response) => {
    const { idToken } = req.body;

    try {
        if (!GOOGLE_CLIENT_ID) {
            return res.status(500).json({
                message: 'Google OAuth non configuré. Contactez l\'administrateur.'
            });
        }

        let payload;
        try {
            const ticket = await client.verifyIdToken({
                idToken,
                audience: GOOGLE_CLIENT_ID,
            });
            payload = ticket.getPayload();
        } catch {
            console.warn(`🚨 SECURITY: Jeton Google mobile invalide depuis IP: ${req.ip}`);
            return res.status(401).json({ message: 'Jeton Google invalide.' });
        }

        if (!payload) {
            return res.status(401).json({ message: 'Jeton Google invalide.' });
        }

        const { email, email_verified } = payload;

        if (email_verified !== true) {
            console.warn(`🚨 SECURITY: Email Google non vérifié (mobile) depuis IP: ${req.ip}`);
            return res.status(401).json({ message: 'Adresse email Google non vérifiée.' });
        }

        const userResult = await pool.query(
            'SELECT id, role, user_type, statut FROM users WHERE email = $1',
            [email]
        );

        if (userResult.rows.length === 0) {
            console.warn(`🚨 SECURITY: Connexion Google mobile pour email inconnu (${email}) depuis IP: ${req.ip}`);
            return res.status(404).json({
                message: "Aucun compte gestionnaire n'existe avec cette adresse email."
            });
        }

        const user = userResult.rows[0];

        // Insensible à la casse / aux espaces : /suspend écrit 'Suspendu' (majuscule) — une
        // comparaison stricte laissait un compte suspendu se connecter via Google.
        if (isAccountBlocked(user.statut)) {
            return res.status(401).json({
                message: "Votre compte est inactif ou suspendu. Veuillez contacter l'administrateur."
            });
        }

        if (!MOBILE_ALLOWED_ROLES.includes(user.role)) {
            console.warn(`🚨 SECURITY: Rôle non pris en charge sur mobile (${user.role}) pour userId:${user.id}`);
            return res.status(403).json({
                message: 'Ce type de compte n\'est pas pris en charge sur mobile.'
            });
        }

        const { accessToken, refreshToken } = await authService.issueTokenPair(
            user.id, user.role, user.user_type || 'gestionnaire', 'mobile'
        );

        await AuditService.log({
            userId: user.id.toString(),
            action: 'GOOGLE_LOGIN_MOBILE',
            entityType: 'USER',
            entityId: user.id.toString(),
            details: { email },
            ipAddress: req.ip || 'unknown',
            userAgent: (req.headers['user-agent'] as string) || 'unknown'
        });

        console.log(`✅ Google OAuth mobile login for userId:${user.id} from IP: ${req.ip}`);

        res.json({
            message: 'Connexion réussie.',
            token: accessToken,
            refreshToken,
            role: user.role,
            userId: user.id
        });

    } catch (error: any) {
        console.error('❌ Error in Google OAuth (mobile):', error);
        res.status(500).json({
            message: 'Erreur lors de l\'authentification Google.',
            error: process.env.NODE_ENV === 'development' ? error.message : undefined
        });
    }
});

/**
 * PATCH /api/auth/complete-profile
 * Complete user profile after Google OAuth
 *
 * ⚠️ SÉCURITÉ : cette route n'utilise `protect` que pour authentifier l'appelant
 * (n'importe quel rôle, y compris 'pending', est accepté par `protect` — c'est
 * volontaire, un compte 'pending' doit pouvoir compléter son propre profil).
 * L'identité modifiée est TOUJOURS `req.userId`, jamais une valeur du corps.
 */
router.patch('/complete-profile', protect, validate(completeProfileRules), async (req: AuthenticatedRequest, res: Response) => {
    const { userType, telephone } = req.body;
    const userId = req.userId!;

    // Un userId présent dans le corps et différent du token est un signal de tentative
    // de prise de contrôle d'un autre compte (pending, séquentiel) — refusé explicitement,
    // pas simplement ignoré. Absent : OK, comportement normal du client actuel.
    if (req.body.userId !== undefined && Number(req.body.userId) !== userId) {
        return res.status(403).json({
            message: 'Accès refusé : ce compte ne correspond pas au token fourni.'
        });
    }

    try {
        // Validation + normalisation E.164 (libphonenumber-js, région par défaut Bénin) :
        // accepte un format local ('01 97 00 00 00') comme international, contrairement à
        // l'ancienne regex maison qui n'acceptait que des numéros déjà préfixés à l'international.
        const parsedPhone = parsePhoneNumberFromString(telephone, 'BJ');
        if (!parsedPhone || !parsedPhone.isValid()) {
            return res.status(400).json({
                message: "Numéro de téléphone invalide. Exemple de format valide : +229 01 97 00 00 00 (ou 01 97 00 00 00 en local)."
            });
        }
        const e164Phone = parsedPhone.number; // ex. "+2290197000000" (format E.164, sans espaces)

        // 2. Update user
        const result = await pool.query(
            `UPDATE users
             SET user_type = $1, role = $1, telephone = $2
             WHERE id = $3 AND user_type = 'pending'
             RETURNING id, email, nom, user_type, role`,
            [userType, e164Phone, userId]
        );

        if (result.rows.length === 0) {
            return res.status(404).json({ 
                message: 'Utilisateur non trouvé ou profil déjà complété.' 
            });
        }

        const user = result.rows[0];

        // 3. Generate new token with updated role
        const token = jwt.sign(
            { 
                id: user.id, 
                role: user.role,
                userType: user.user_type
            },
            JWT_SECRET,
            { expiresIn: '24h' }
        );

        // 4. Audit log
        await AuditService.log({
            userId: user.id.toString(),
            action: 'PROFILE_COMPLETED',
            entityType: 'USER',
            entityId: user.id.toString(),
            details: { userType, telephone: e164Phone },
            ipAddress: req.ip || 'unknown',
            userAgent: (req.headers['user-agent'] as string) || 'unknown'
        });

        console.log(`✅ Profile completed for userId:${user.id}: ${userType}`);

        res.json({
            message: 'Profil complété avec succès.',
            token, // New token with correct role
            user: {
                id: user.id,
                email: user.email,
                nom: user.nom,
                user_type: user.user_type,
                role: user.role
            }
        });

    } catch (error: any) {
        console.error('❌ Error completing profile:', error);
        
        // Handle duplicate phone number
        if (error.code === '23505' && error.constraint === 'users_telephone_key') {
            return res.status(409).json({ 
                message: 'Ce numéro de téléphone est déjà utilisé par un autre compte.' 
            });
        }
        
        res.status(500).json({ 
            message: 'Erreur lors de la complétion du profil.',
            error: process.env.NODE_ENV === 'development' ? error.message : undefined
        });
    }
});

export default router;
