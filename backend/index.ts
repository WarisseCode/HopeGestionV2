// backend/index.ts
// Force restart
import express, { Request, Response } from 'express';
import path from 'path';
import { Pool } from 'pg'; 
import authRoutes from './routes/authRoutes';
import googleAuthRoutes from './routes/googleAuthRoutes';
import locataireRoutes from './routes/locataireRoutes'; // <--- AJOUT
import relanceRoutes from './routes/relanceRoutes';
import bienRoutes from './routes/bienRoutes';           // <--- AJOUT

import dashboardRoutes from './routes/dashboardRoutes';
import compteRoutes from './routes/compteRoutes';
import ownerRoutes from './routes/ownerRoutes';
import documentRoutes from './routes/documentRoutes';
import calendarRoutes from './routes/calendarRoutes';

import auditRoutes from './routes/auditRoutes';
import mobileMoneyRoutes from './routes/mobileMoneyRoutes';
import alertRoutes from './routes/alertRoutes';

import { protect, AuthenticatedRequest } from './middleware/authMiddleware';
import { cspReportRouter } from './middleware/cspReport';
import { signFileUrlsInResponses, stripFileUrlSignatures, serveUploadsWithSignature, uploadNotFound } from './middleware/signedFileUrls';
import { checkMaintenance } from './middleware/maintenanceMiddleware';
import { createMobileAuthCorsGate } from './middleware/mobileAuthCorsGate';

// -------------------------********************-------------------------///

// Configuration
import { JWT_SECRET } from './config/config';

// Configuration de la Base de Données
import sharedPool from './db/database';
export const pool = sharedPool;

const app = express();
const PORT = process.env.PORT || 5000;

// Railway / Render / Heroku : derrière un reverse proxy
app.set('trust proxy', 1);

console.log('✅ JWT_SECRET validation passed');

// Auto-seed Super Admin if none exists
import { seedSuperAdmin } from './scripts/seedAdmin';
import { runMigrations } from './scripts/runMigrations';
import { ensureEmergencyToken } from './middleware/maintenanceMiddleware';
import { externalizeInlineImages } from './utils/inlineImages';

pool.connect()
    .then(async client => {
        console.log('Successfully connected to PostgreSQL!');
        client.release();
        await runMigrations();
        await seedSuperAdmin();
        await ensureEmergencyToken();
        startServer();
        // Après le démarrage, sans le retarder : photos encore stockées en base64 → fichiers
        // (T-129, voir utils/inlineImages.ts). Sans effet une fois la conversion faite.
        externalizeInlineImages(pool).catch(err => console.error('[inlineImages]', err));
    })
    .catch(err => {
        console.error('❌ Impossible de se connecter à PostgreSQL:', err.message);
        process.exit(1);
    });

// ========================================
// 🔒 SECURITY MIDDLEWARE STACK
// ========================================
import helmet from 'helmet';
import rateLimit from 'express-rate-limit';
import cors from 'cors';
import cookieParser from 'cookie-parser';
// Note: Using PostgreSQL, no need for mongo-sanitize (MongoDB-specific)

// 1. Security Headers (Helmet)
app.use(helmet({
    contentSecurityPolicy: {
        directives: {
            defaultSrc: ["'self'"],
            styleSrc: ["'self'", "'unsafe-inline'", "https://fonts.googleapis.com"],
            fontSrc: ["'self'", "https://fonts.gstatic.com"],
            imgSrc: ["'self'", "data:", "https:"],
            scriptSrc: ["'self'"],
            connectSrc: ["'self'"],
        },
    },
    hsts: {
        maxAge: 31536000,
        includeSubDomains: true,
        preload: true
    },
    frameguard: { action: 'deny' },
    noSniff: true,
    xssFilter: true,
    crossOriginOpenerPolicy: { policy: "unsafe-none" }, // Requis pour les Popups Google OAuth
}));

// 2. Rate Limiting
// 1000 req/15min ≈ 66 req/min : suffisant pour une SPA avec polling de notifications
// et plusieurs appels API au chargement de page, sans ouvrir la porte aux scrapers.
const apiLimiter = rateLimit({
    windowMs: 15 * 60 * 1000, // 15 minutes
    max: 1000,
    standardHeaders: true,
    legacyHeaders: false,
    message: { error: 'Trop de requêtes, réessayez dans 15 minutes.' },
});

// Auth strict : 20 tentatives/15min pour bloquer le brute-force sur /login
const authLimiter = rateLimit({
    windowMs: 15 * 60 * 1000, // 15 minutes
    max: 20,
    standardHeaders: true,
    legacyHeaders: false,
    message: { error: 'Trop de tentatives de connexion, réessayez dans 15 minutes.' },
    skipSuccessfulRequests: true,
});

// 4. Body Parsing with size limits (prevent DoS)
app.use(express.json({ limit: '10mb' }));
app.use(express.urlencoded({ extended: true, limit: '10mb' }));
app.use(cookieParser());

// 5. PostgreSQL Protection - Already secured via parameterized queries ($1, $2, etc.)
// SQL injection is prevented by using pg library's parameterized queries

// 6. XSS Protection - Handled by input sanitization in routes + Helmet CSP
// Note: xss-clean is deprecated. We sanitize inputs in auth routes manually.

// 7. HTTP Parameter Pollution - Prevented by strict validation in routes

// 8. CORS - Strict Origin Control
const allowedOrigins = [
    process.env.FRONTEND_URL || 'http://localhost:5173',
    'https://hope-gestion-frontend.vercel.app',
    'https://hopegestion.com',
    'https://www.hopegestion.com',
    // Sous-domaine du panel admin (vide tant que ADMIN_HOST n'est pas défini). Même si le site
    // appelle l'API sur son propre domaine, le navigateur joint un en-tête Origin aux POST :
    // sans cette entrée, la connexion de l'équipe serait refusée par CORS.
    ...(process.env.ADMIN_HOST ? [`https://${process.env.ADMIN_HOST.trim().toLowerCase()}`] : []),
];

const corsMiddleware = cors({
    origin: (origin, callback) => {
        // Allow requests with no origin (mobile apps, Postman, etc.)
        if (!origin) return callback(null, true);

        if (allowedOrigins.includes(origin)) {
            callback(null, true);
        } else {
            console.warn(`🚨 CORS: Blocked request from unauthorized origin: ${origin}`);
            callback(new Error('Not allowed by CORS'));
        }
    },
    credentials: true,
    methods: ['GET', 'POST', 'PUT', 'DELETE', 'PATCH'],
    allowedHeaders: ['Content-Type', 'Authorization'],
    maxAge: 86400, // 24h preflight cache
});

app.use(createMobileAuthCorsGate(corsMiddleware));

// Security logging middleware
app.use((req, res, next) => {
    const sensitiveRoutes = ['/api/auth/login', '/api/auth/register'];
    if (sensitiveRoutes.some(route => req.path.includes(route))) {
        console.log(`🔐 Auth request: ${req.method} ${req.path} from ${req.ip}`);
    }
    next();
});

// Servir les fichiers uploadés avec CORS restreint (mêmes origins que l'API)
app.use('/uploads', (req, res, next) => {
    const origin = req.headers.origin;
    if (origin && allowedOrigins.includes(origin)) {
        res.header('Access-Control-Allow-Origin', origin);
    }
    res.header('Cross-Origin-Resource-Policy', 'same-site');
    next();
}, serveUploadsWithSignature, express.static(path.join(__dirname, '../uploads')), uploadNotFound);

// --- 2. Routes de l'API ---

// Apply maintenance check to all API routes (before rate limiting)
app.use('/api', checkMaintenance);

// Liens de fichiers privés (audit S7) : signés dans chaque réponse JSON (valables ≥ 1 h),
// signature retirée des liens reçus avant enregistrement. Voir middleware/signedFileUrls.ts.
app.use('/api', stripFileUrlSignatures, signFileUrlsInResponses);

// Apply general rate limiting to all API routes
app.use('/api', apiLimiter);

// Routes d'upload — authentification requise (voir audit sécurité : cette route
// était montée sans `protect` depuis sa création, seule route de ressource interne
// dans ce fichier à ne pas l'être sans commentaire justifiant un accès public).
import uploadRoutes from './routes/uploadRoutes';
app.use('/api/upload', protect, uploadRoutes);

// Routes d'authentification (Publiques) - WITH STRICT RATE LIMITING
app.use('/api/auth', authLimiter, authRoutes);
app.use('/api/auth', authLimiter, googleAuthRoutes);  // Google OAuth routes

// Routes Réservations (Public + Protected mix inside)
import reservationRoutes from './routes/reservationRoutes';
app.use('/api/reservations', reservationRoutes);

// Routes Publiques (Aucune authentification requise)
import publicRoutes from './routes/publicRoutes';
app.use('/api/public', publicRoutes);

// Routes Invitations
// validate/:token et :token/accept sont publics ; POST / requiert protect (vérifié dans le handler)
import invitationRoutes from './routes/invitationRoutes';
app.use('/api/invitations', invitationRoutes);

// Routes CGU — /version est public, /status et /accept requièrent protect (vérifié dans le handler)
import cguRoutes from './routes/cguRoutes';
app.use('/api/cgu', cguRoutes);

// --- Routes Protégées ---
// Routes Locataires (Nécessite le jeton JWT)
app.use('/api/locataires', protect, locataireRoutes); // <--- NOUVELLE LIGNE
app.use('/api/relances', protect, relanceRoutes);

// Routes Biens Immobiliers (Nécessite le jeton JWT)
app.use('/api/biens', protect, bienRoutes); // <--- NOUVELLE LIGNE

// /api/baux, /api/paiements et /api/depenses supprimés (T-114) : doublons de /api/locations,
// /api/finances et /api/expenses, appelés ni par le site ni par l'application mobile.

app.use('/api/dashboard', protect, dashboardRoutes);
app.use('/api/compte', protect, compteRoutes);
app.use('/api/owners', protect, ownerRoutes);
app.use('/api/documents', protect, documentRoutes);
// /api/delegations supprimé (T-115) : remplacé par Mon compte › Utilisateurs (/api/compte/utilisateurs).
app.use('/api/calendar', protect, calendarRoutes);
app.use('/api/audit-logs', protect, auditRoutes);

// Routes Mobile Money
app.use('/api/mobile-money', protect, mobileMoneyRoutes);
// Routes Notifications
import notificationRoutes from './routes/notificationRoutes';
app.use('/api/notifications', protect, notificationRoutes);

// Routes Tenant Access (Portal Control)
import tenantAccessRoutes from './routes/tenantAccessRoutes';
app.use('/api/tenant-access', protect, tenantAccessRoutes);
// Routes Alertes
app.use('/api/alertes', protect, alertRoutes);

// Routes Permissions (Matrice)
import permissionRoutes from './routes/permissionRoutes';
app.use('/api/permissions', protect, permissionRoutes);

// Routes User-Owner Assignments (Affectation)
import userAssignmentRoutes from './routes/userAssignmentRoutes';
app.use('/api/user-assignments', protect, userAssignmentRoutes);

// Routes Locations/Baux
import leaseRoutes from './routes/leaseRoutes';
app.use('/api/locations', protect, leaseRoutes);

// Routes Finances
// Routes Finances
import financeRoutes from './routes/financeRoutes';
import expenseRoutes from './routes/expenseRoutes';
import loanRoutes from './routes/loanRoutes';
import taxRoutes from './routes/taxRoutes';
import templateRoutes from './routes/templateRoutes';
import notebookRoutes from './routes/notebookRoutes';

app.use('/api/finances', protect, financeRoutes);
app.use('/api/expenses', protect, expenseRoutes);
app.use('/api/loans', protect, loanRoutes);
app.use('/api/tax', protect, taxRoutes);

// Routes Quittances manuelles (génération hors flux de paiement, persistées)
import quittanceRoutes from './routes/quittanceRoutes';
app.use('/api/quittances', protect, quittanceRoutes);

// Routes Corbeille / Archivage (soft-delete transverse, CdC §XVII)
import trashRoutes from './routes/trashRoutes';
app.use('/api/trash', protect, trashRoutes);

app.use('/api/templates', protect, templateRoutes);
app.use('/api/carnet', protect, notebookRoutes);

// Routes Inventaires (États des lieux)
import inventoryRoutes from './routes/inventoryRoutes';
app.use('/api/inventories', protect, inventoryRoutes);

// Routes États des Lieux (Inspections juridiques)
import edlRoutes from './routes/edlRoutes';
app.use('/api/edl', protect, edlRoutes);

// Module XIII - Interventions
import providerRoutes from './routes/providerRoutes';
import ticketRoutes from './routes/ticketRoutes';
import serviceContractRoutes from './routes/serviceContractRoutes';

app.use('/api/providers', protect, providerRoutes);
app.use('/api/tickets', protect, ticketRoutes);
app.use('/api/service-contracts', protect, serviceContractRoutes);

// Module XIV - Tâches & Messages
import taskRoutes from './routes/taskRoutes';
import messageRoutes from './routes/messageRoutes';
import agentRoutes from './routes/agentRoutes';

app.use('/api/tasks', protect, taskRoutes);
app.use('/api/messages', protect, messageRoutes);
app.use('/api/agent', protect, agentRoutes); // assistant IA des gestionnaires

// Routes Abonnements (Subscriptions)
import subscriptionRoutes from './routes/subscriptionRoutes';
app.use('/api/subscriptions', subscriptionRoutes); // Mix of public (plans) and protected routes

// Routes Webhooks FedaPay (paiements)
import fedapayWebhookRoutes from './routes/fedapayWebhookRoutes';
app.use('/api/webhooks/fedapay', fedapayWebhookRoutes);

// Webhook de déploiement (GitHub Actions → HTTPS, sans SSH)
import deployRoutes from './routes/deployRoutes';
app.use('/api/deploy', deployRoutes);

// Routes Rent Payments (Paiement en ligne des loyers)
import rentPaymentRoutes from './routes/rentPaymentRoutes';
app.use('/api/rent-payments', protect, rentPaymentRoutes);

// Routes Dons (super-admin) — PAS de `protect` global : /webhook est appelé
// directement par FedaPay (sans jeton), l'auth est appliquée route par route
// dans donationRoutes.ts (même raison que subscriptionRoutes.ts ci-dessus).
import donationRoutes from './routes/donationRoutes';
app.use('/api/donations', donationRoutes);

// Route Test Protégée (pour validation rapide de 'protect')
// Route Test Protégée (pour validation rapide de 'protect')
app.get('/api/profil', protect, async (req: AuthenticatedRequest, res: Response) => {
    try {
        const userResult = await pool.query('SELECT nom, email, user_type, role FROM users WHERE id = $1', [req.userId]);
        
        if (userResult.rows.length === 0) {
            return res.status(404).json({ message: 'Utilisateur non trouvé.' });
        }
        
        const user = userResult.rows[0];
        
        res.status(200).json({ 
            message: `Bienvenue, votre ID est ${req.userId} et votre type est ${user.user_type}`,
            user: {
                id: req.userId,
                nom: user.nom,
                email: user.email,
                userType: user.user_type,
                role: user.role
            }
        });
    } catch (error) {
        console.error('Erreur lors de la récupération du profil:', error);
        res.status(500).json({ message: 'Erreur serveur lors de la récupération du profil.' });
    }
});

import adminRoutes, { acceptAdminInvite, checkAdminInvite } from './routes/adminRoutes';
import { adminHostOnly } from './utils/adminHost';
// adminHostOnly : si ADMIN_HOST est défini, ces routes sont introuvables (404) hors du sous-domaine admin.
app.use('/api/admin', adminHostOnly, protect, adminRoutes);

// Public routes for admin invitation (no auth required)
app.get('/api/admin-invite/check', adminHostOnly, checkAdminInvite);
app.post('/api/admin-invite/accept', adminHostOnly, acceptAdminInvite);


// ========================================
// 📄 DOCUMENTATION API (Swagger UI)
// ========================================
import swaggerUi from 'swagger-ui-express';
import { swaggerSpec } from './config/swagger';
import { isApiDocsEnabled } from './config/apiDocs';

// Audit S8 : plus servie en production sauf API_DOCS_ENABLED=true (config/apiDocs.ts).
// Désactivée, /api/docs répond comme une route inconnue (404).
if (isApiDocsEnabled()) {
    app.use('/api/docs', swaggerUi.serve, swaggerUi.setup(swaggerSpec, {
        customSiteTitle: 'HopeGestion API Docs',
        customCss: '.swagger-ui .topbar { display: none }',
        swaggerOptions: { persistAuthorization: true },
    }));

    // Endpoint JSON brut (utile pour import Postman / Insomnia)
    app.get('/api/docs.json', (_req, res) => {
        res.setHeader('Content-Type', 'application/json');
        res.send(swaggerSpec);
    });
}

// Rapports de la politique de contenu (CSP) des pages du site, en mode observation (S8).
app.use('/api/csp-report', cspReportRouter);

// --- 3. Test de communication (Endpoint de Ping) ---
app.get('/api/ping', (req: Request, res: Response) => {
    res.status(200).json({ 
        message: 'Pong! API HopeGestionV2 opérationnelle.',
        timestamp: new Date().toISOString(),
    });
});

// ========================================
// 🔒 SECURITY: ERROR HANDLING
// ========================================

// 404 Handler - Must be after all routes
app.use((req, res) => {
    console.warn(`⚠️  404 - Route not found: ${req.method} ${req.path} from IP: ${req.ip}`);
    res.status(404).json({ 
        error: 'Route not found',
        message: 'The requested resource does not exist'
    });
});

// Global Error Handler - Must be last
app.use((err: any, req: express.Request, res: express.Response, next: express.NextFunction) => {
    console.error('🚨 CRITICAL ERROR:', err);

    // CORS errors
    if (err.message === 'Not allowed by CORS') {
        return res.status(403).json({
            error: 'CORS Error',
            message: 'Origin not allowed'
        });
    }

    // JWT errors
    if (err.name === 'JsonWebTokenError') {
        return res.status(401).json({
            error: 'Authentication Error',
            message: 'Invalid token'
        });
    }

    if (err.name === 'TokenExpiredError') {
        return res.status(401).json({
            error: 'Authentication Error',
            message: 'Token has expired'
        });
    }

    // Validation errors
    if (err.name === 'ValidationError') {
        return res.status(400).json({
            error: 'Validation Error',
            message: err.message
        });
    }

    // Generic 500 error - Don't expose sensitive details in production
    res.status(err.status || 500).json({
        error: 'Internal Server Error',
        message: process.env.NODE_ENV === 'production' 
            ? 'An unexpected error occurred' 
            : err.message,
        ...(process.env.NODE_ENV === 'development' && { stack: err.stack })
    });
});

// ========================================
// 🚀 SERVER STARTUP
// ========================================
import { CronService } from './services/CronService';

function startServer() {
    CronService.init();
    app.listen(PORT, () => {
        console.log('========================================');
        console.log('🔒 SECURITY FEATURES ENABLED:');
        console.log('   ✅ JWT_SECRET: 32+ characters');
        console.log('   ✅ Rate Limiting: Active');
        console.log('   ✅ Helmet Headers: CSP, HSTS, XSS');
        console.log('   ✅ CORS: Whitelist mode');
        console.log('   ✅ SQL Injection: Parameterized queries');
        console.log('   ✅ Password Policy: 8+ chars, complexity');
        console.log('========================================');
        console.log(`🚀 Server running on port ${PORT}`);
        console.log(`🌍 Environment: ${process.env.NODE_ENV || 'development'}`);
        console.log('========================================');
    });
}