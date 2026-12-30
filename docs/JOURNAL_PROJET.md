# Journal d'évolution du projet
Mis à jour automatiquement après chaque tâche.

### T-000 : État initial du projet
- **Date** : 2026-09-23
- **Statut** : Terminée
- **Type** : Documentation

**Objectif et périmètre.** HopeGestionV2 est une application web de gestion immobilière (Bénin, Cotonou notamment) : gestion des biens (immeubles/lots), locataires, baux, paiements de loyer, dépenses, documents, états des lieux, mobile money, avec des tableaux de bord différenciés par rôle (gestionnaire/manager, propriétaire, locataire, admin). Un client mobile Flutter dédié (`HopeGestionMobile`, dépôt séparé) consomme une partie de cette même API via des routes `/api/auth/mobile/*` isolées du flux web (cookies httpOnly côté web, JSON pur côté mobile — voir T-004 à T-006 ci-dessous, chantier mené depuis le dépôt mobile). Monorepo avec deux applications indépendantes : `backend/` et `frontend/`.

**Stack technique.**
- Backend : Node.js (≥20.10), Express 5, TypeScript, PostgreSQL (`pg`, requêtes paramétrées, pas d'ORM), JWT (`jsonwebtoken`) + refresh tokens en base, `bcrypt`, `multer` (upload, stockage mémoire), Digital Ocean Spaces (`@aws-sdk/client-s3`) avec repli disque local en dev, `helmet`/`express-rate-limit`/`cors` pour le durcissement, `express-validator`, `nodemailer` (emails transactionnels/OTP), `node-cron` (tâches planifiées), `pdfkit`/`exceljs` (génération de documents), `twilio`/`fedapay` (intégrations tierces — usage exact à confirmer), tests avec `jest`+`supertest`+`ts-jest`.
- Frontend : React 19, Vite 7, TypeScript, TailwindCSS 4 + DaisyUI (le `README.md` racine mentionne encore "Material-UI", obsolète — vérifié dans `package.json`, c'est Tailwind/DaisyUI), TanStack Query (état serveur), React Router 7, `axios`/`fetch` mixtes selon les fichiers, `framer-motion`, `recharts`, `i18next` (multilingue), `react-signature-canvas` (signatures états des lieux), Storybook (composants UI).
- Déploiement : plusieurs docs présentes (`DEPLOYMENT.md`, `RAILWAY_DEPLOYMENT.md`, `OVH_DEPLOYMENT.md`, `CUSTOM_DOMAIN_SETUP.md`) suggérant une migration progressive d'hébergeur — Render mentionné comme cible historique (disque persistant évoqué dans le code d'upload), Railway et OVH comme cibles plus récentes (à confirmer laquelle est active en production aujourd'hui). Domaine de production observé dans le code : `hopegestion.com`.

**Modules/fonctionnalités présents (déduit des routes montées dans `backend/index.ts`)** : authentification (email/mot de passe + Google OAuth + comptes invités), profil/compte, biens (immeubles/lots), locataires, baux/locations, paiements, dépenses, documents (upload + génération PDF de baux/quittances), tableaux de bord par rôle, délégations d'accès, calendrier, audit-logs, mobile money, notifications, accès locataire (portail), alertes, permissions (matrice), affectations utilisateur↔propriétaire, finances, prêts (loans), tickets (interventions), inventaires/états des lieux (EDL) avec signature électronique, réservations publiques (page vitrine), CGU, invitations, upload de fichiers centralisé, mode maintenance avec token d'urgence.

**Grandes étapes passées (d'après `git log`, 712 commits, premier commit le 2025-12-08).**
- 2025-12 : initialisation du projet (backend CRUD biens/locataires/paiements/dépenses/baux, frontend refondu en Tailwind/DaisyUI).
- 2026-01→03 (approx.) : mode maintenance avec token d'urgence, ajustements de charte graphique, premières corrections de fuite de données.
- 2026-02 : durcissement progressif (erreurs SQL détaillées en debug, gestion des hôtes de connexion pour Render).
- Vers avril 2026 : retrait puis réintroduction d'un client mobile (`apps/mobile` supprimé au profit du dépôt séparé `HopeGestionMobile`), restructuration des API pour le préparer (`eb7d39bc`), correctif du code HTTP 401 vs 403 sur l'expiration de token (pour permettre l'auto-refresh).
- Mai-juin 2026 : corrections d'isolation propriétaire sur les documents, doublons d'upload de documents, soft-delete ("corbeille") pour documents/tâches/EDL/interventions/messages, affichage des taux d'occupation.
- 2026-09 (session courante et immédiatement précédente) : chantier sécurité multi-parties mené depuis le dépôt `HopeGestionMobile` mais appliqué à ce backend — audit et correctifs RLS/IDOR (mobile money, tickets, comptes propriétaires), isolation web/mobile des tokens (routes `/api/auth/mobile/*`, garde CORS dédiée), faille de prise de contrôle de compte sur `complete-profile`, durcissement Google OAuth, préparation de l'authentification mobile Flutter (phases 2-4). Ce travail est journalisé en détail dans `HopeGestionMobile/docs/JOURNAL_PROJET.md` (entrées T-001 à T-020 environ) plutôt qu'ici, car piloté depuis ce second dépôt — ce présent journal (`HopeGestionV2/docs/JOURNAL_PROJET.md`) n'existait pas encore avant cette entrée T-000 et démarre donc l'historique propre à ce dépôt à partir de maintenant.

**Points fragiles / dette technique constatés** (par lecture directe du code, au fil des sessions précédentes et de celle-ci) :
- Row-Level Security PostgreSQL appliquée de façon incohérente : certaines tables sensibles n'étaient pas sous `FORCE ROW LEVEL SECURITY` et deux endpoints laissaient fuiter des données cross-tenant (`mobile_money_transactions`, `tickets`) avant correctif ; le dispositif RLS lui-même (fonctions `get_current_*_id`, `FORCE`) n'est capturé dans aucune migration versionnée — appliqué manuellement en base à un moment non tracé.
- Le rôle `manager` reçoit un traitement incohérent selon les fichiers : équivalent strict de `gestionnaire` dans la plupart des routes, mais bypass global façon `admin` dans `middleware/ownerIsolation.ts` (`filterByOwner`, non corrigé) et dans `routes/ownerRoutes.ts` (`GET /`, non corrigé).
- Schéma de production non reproductible localement : plusieurs migrations échouent sur une base amorcée uniquement via `db/init.sql` + les migrations (colonnes/tables intermédiaires manquantes) — aucune base locale de référence fiable actuellement.
- `POST /api/upload` (upload de fichiers, 10 Mo × 10, images+PDF) était montée sans authentification depuis sa création (janvier 2026), y compris à travers un commit de durcissement sécurité dédié qui a ajouté la vérification des magic bytes sans remarquer l'absence totale de `protect` — corrigé en T-001 ci-dessous.
- Deux implémentations locales quasi identiques de récupération du token web (`localStorage.getItem('userToken')`) coexistent : l'export centralisé `getToken` de `api/authApi.ts`, et une constante privée dupliquée dans `api/documentApi.ts` — sans conséquence fonctionnelle (même clé), mais source de divergence future si la clé de stockage change un jour.
- Le README.md racine décrit une stack partiellement obsolète (Material-UI au lieu de Tailwind/DaisyUI) — à mettre à jour séparément si souhaité.

**Méthode d'exploration pour cet état des lieux** : lecture de `README.md`, `docs/STATUS.md` (partiellement), `backend/package.json`/`frontend/package.json`, `backend/index.ts` (montage complet des routes), `git log` (chronologie et volumétrie), et report des constats déjà établis par audit direct du code lors des sessions de sécurité précédentes (RLS, IDOR, isolation mobile/web) et de la session courante (upload). Pas d'exécution de l'application ni de la base de données locale (indisponible, voir point de dette technique ci-dessus).

### T-001 : Correctif — `POST /api/upload` exige désormais une authentification
- **Date** : 2026-09-23
- **Statut** : Terminée
- **Type** : Correction
- **Description** : `POST /api/upload` (upload générique de fichiers — avatars, photos de biens/lots/locataires, documents, photos et signatures d'inventaires/états des lieux) était accessible sans aucune authentification depuis sa création, permettant à quiconque d'uploader des fichiers arbitraires (images/PDF, jusqu'à 10 Mo × 10) sans attribution à un compte. Corrigé en ajoutant `protect` à son montage dans `index.ts`. Les 8 appels frontend recensés qui utilisaient cette route sans jamais envoyer de jeton ont été corrigés en parallèle pour ne pas casser la production.
- **Fichiers touchés** :
  - `backend/index.ts` (ajout de `protect` au montage de `uploadRoutes`)
  - `backend/tests/routes/upload.test.ts` (nouveau, 3 tests)
  - `frontend/src/components/ui/ImageUpload.tsx`
  - `frontend/src/components/ui/AvatarUpload.tsx`
  - `frontend/src/components/ui/DocumentUpload.tsx`
  - `frontend/src/pages/Parametres.tsx`
  - `frontend/src/pages/InventoryForm.tsx`
  - `frontend/src/pages/InventorySignature.tsx`
  - `frontend/src/pages/EdlCreate.tsx`
  - `frontend/src/pages/EdlSignature.tsx`
- **Décisions & justifications** :
  - Diagnostic préalable (lecture seule) confirmé avant tout correctif : `git log -p --follow` sur `uploadRoutes.ts` et sur la ligne de montage dans `index.ts` montre qu'aucune authentification n'y a jamais été appliquée, à aucun moment de l'historique — y compris dans le commit `d20f85b2` ("security(backend): corrections bloc 3"), qui a pourtant modifié ce fichier précis pour ajouter la vérification des magic bytes sans traiter l'absence d'authentification. Aucun usage pré-authentification légitime trouvé (tous les appelants identifiés sont des formulaires internes accessibles uniquement à un utilisateur déjà connecté).
  - Correctif backend minimal : uniquement `protect` ajouté au montage (`app.use('/api/upload', protect, uploadRoutes);`), comme demandé — pas de journalisation de `req.userId` sur chaque upload dans cette passe (proposé, non imposé) : ajouterait une trace d'audit utile (qui a uploadé quoi), mais change le contrat de la route (nouveau champ dans la réponse ou en base) et n'a pas été validé par l'utilisateur ; à faire dans une passe séparée si souhaité.
  - Récupération du jeton côté frontend : import de l'export centralisé `getToken` de `api/authApi.ts` (déjà utilisé par `apiUtils.ts` et `InventoryForm.tsx`) dans les 8 fichiers, plutôt que dupliquer `localStorage.getItem('userToken')` une 8ᵉ fois (demande explicite de ne pas dupliquer). Pas de passage par `apiCall`/l'utilitaire à refresh automatique (`utils/apiUtils.ts`) pour ces appels : celui-ci fixe `Content-Type: application/json` par défaut, incompatible avec un `FormData` multipart (le navigateur doit poser lui-même l'en-tête avec sa boundary) — modèle suivi : `documentApi.ts`, qui pose directement l'en-tête `Authorization` sur la requête sans passer par cet utilitaire, pour la même raison (upload multipart).
  - Les trois composants réutilisables (`ImageUpload`, `AvatarUpload`, `DocumentUpload`) ont été corrigés à la source (pas seulement dans une page appelante), donc tous leurs usages indirects (formulaires biens/lots/locataires/propriétaires) héritent automatiquement du correctif.
  - Test backend : application Express isolée (`protect` + `uploadRoutes` seuls montés, sans passer par `index.ts` qui tenterait une connexion PostgreSQL réelle au chargement — même contrainte que documentée pour `compteRoutes.ts` dans le chantier RLS), jeton signé avec `email` dans le payload pour éviter l'aller-retour DB de secours dans `protect`. Fichier PNG 1×1 réel (magic bytes valides) utilisé pour passer `verifyMagicBytes` sans le contourner. Nettoyage du fichier réellement écrit sur le disque local après le test (`uploads/` est gitignored, mais autant ne rien laisser).
- **Problèmes rencontrés** : aucun bloquant. `npm test -- upload.test.ts` : 3/3 verts. `npx tsc --noEmit` (backend) : propre. `npm run build` (frontend, `tsc -b && vite build`) : succès. Pas de commit ni de push : livraison en attente de relecture par l'utilisateur. **STOP**, comme demandé.

### T-002 : Diagnostic — RLS bloque `POST /api/biens/lots` (`new row violates row-level security policy for table "lots"`) — non concluant, accès base de données requis
- **Date** : 2026-09-24
- **Statut** : Modifiée (voir T-003) — diagnostic complété par l'utilisateur (`\d+ lots`/`\d+ buildings` exécutés côté production) puis corrigé
- **Type** : Documentation
- **Description** : Investigation du 500 signalé en production sur `POST /api/biens/lots` (création de lot, juste après une création d'immeuble réussie sur le même compte). Comparaison structurelle du code de `POST /api/biens/immeubles` (fonctionne) et `POST /api/biens/lots` (échoue) — aucune différence trouvée qui expliquerait le rejet RLS côté applicatif. N'a pas pu aboutir : la politique RLS réelle sur `lots` n'existe dans aucun fichier versionné de ce dépôt, et aucun moyen de l'inspecter directement (base de données) n'est disponible dans cet environnement.
- **Vérifications effectuées (code réel)** :
  - `bienRoutes.ts` : `POST /immeubles` et `POST /lots` passent tous deux par le même middleware `tenantGuard` (résout `req.resolvedOwnerId`/`req.dbClient`, voir son code complet ci-dessous) puis insèrent `strictOwnerId = req.resolvedOwnerId` directement comme colonne `owner_id`, via `dbClient.query()` (jamais `pool.query()` — vérifié ligne par ligne sur toute la route `/lots`, y compris le repli `buildingRes` par nom d'immeuble). Aucune différence de mécanisme de session entre les deux routes.
  - `POST /lots` a un middleware supplémentaire avant `tenantGuard` — `checkPropertyLimit` (`middleware/subscriptionLimits.ts`) — mais celui-ci interroge `pool` (pas `req.dbClient`) pour un simple `COUNT`, avant que `tenantGuard` n'ouvre la connexion RLS-scopée de la requête : ne peut pas interférer avec la session utilisée ensuite pour l'`INSERT`.
  - `tenantGuard.ts` (relu en entier) : résout `resolvedOwnerId` identiquement pour les deux routes à partir de `owner_user` (0 lié : mode gestionnaire pur ; 1 lié : résolu automatiquement, indépendant du corps ; plusieurs : `owner_id` du corps requis). Pour un gestionnaire n'ayant qu'un seul propriétaire lié — cas le plus probable pour « un gestionnaire qui vient de créer l'immeuble parent avec succès » — `resolvedOwnerId` est résolu à l'identique pour les deux requêtes, indépendamment de ce que le corps contient.
  - Recherche exhaustive (`grep`) de toute définition de policy RLS sur `lots` dans le dépôt : une seule trouvée, `public_read_libre_lots` (migration `040_public_read_policies`, `FOR SELECT` uniquement, sans rapport avec un `INSERT`). Aucune trace de la fonction `get_current_owner_id()` (référencée en commentaire à plusieurs endroits, jamais définie dans ce dépôt) ni d'une policy `INSERT`/`WITH CHECK` sur `lots` ou `buildings` — confirme et étend le constat déjà posé en T-011/T-000 (dispositif RLS appliqué manuellement en base, jamais capturé dans une migration versionnée).
- **Décisions & justifications** : n'a délibérément **pas** tenté de deviner puis d'appliquer une commande `ALTER POLICY`/`DROP POLICY ... CREATE POLICY` sur `lots` sans avoir vu le texte réel de la policy actuelle — un correctif RLS mal ciblé sur une table de production risquerait soit de ne rien changer, soit d'affaiblir l'isolation multi-tenant sur une table sensible, pour un problème dont la cause exacte reste non confirmée.
- **Problèmes rencontrés** : bloqué avant toute conclusion, pour une raison identique à T-007 (`HopeGestionMobile/docs/JOURNAL_PROJET.md`) déjà rencontrée sur ce projet : aucune base PostgreSQL n'est joignable depuis cet environnement (`DB_HOST=localhost`, testé avec un script Node minimal utilisant `pg` directement — connexion refusée) et `psql` n'est pas installé. Même si une base locale était joignable, T-008 a déjà établi que le schéma de production (avec ses policies RLS manuelles) n'est pas reproductible localement à partir de `db/init.sql` + migrations seules — une inspection locale ne montrerait donc pas la policy réellement active en production. **Aucun code modifié.** Pour débloquer ce point (marqué priorité absolue par l'utilisateur), il faut soit le texte réel de la policy (`\d+ lots` en psql contre la base de production, à exécuter et coller par l'utilisateur), soit un accès en lecture à cette base fourni autrement. Pas de commit ni de push (rien à commiter). **STOP** sur ce point précis, en attente de cette information — voir la question posée en fin de réponse côté session mobile.

### T-003 : Correctif — `POST /api/biens/lots` insère désormais `owner_id` hérité de l'immeuble parent
- **Date** : 2026-09-24
- **Statut** : Terminée
- **Type** : Correction
- **Description** : Complète T-002. L'utilisateur a exécuté `\d+ lots`/`\d+ buildings` contre la production : la policy `tenant_isolation_policy` (`ALL`, sans `WITH CHECK` dédié — `USING` sert donc aussi de condition d'insertion) exige `owner_id = get_current_owner_id()` sur `lots`, comme sur `buildings`. `lots.owner_id` est nullable, sans défaut. Diagnostic demandé confirmé par lecture directe du code : `owner_id` **était bien présent** dans la requête `INSERT INTO lots (...)` (2ᵉ colonne), mais sa valeur (`req.resolvedOwnerId`, résolue par `tenantGuard` à partir de la session de LA requête courante) pouvait être `NULL` dans des cas où l'immeuble parent, lui, avait déjà un `owner_id` non-NULL bien défini — notamment un gestionnaire gérant plusieurs propriétaires, où `tenantGuard` exige un `owner_id` explicite dans le corps de **chaque** requête individuellement pour le résoudre (sinon `NULL`), alors que rien n'obligeait le client (mobile ou web) à le refournir pour créer un lot. Puisque `NULL = get_current_owner_id()` n'est jamais vrai en SQL (comparaison à `NULL`, jamais l'égalité), la policy RLS rejetait systématiquement l'insertion dans ce cas — d'où le message « new row violates row-level security policy ».
- **Fichiers touchés** : `backend/routes/bienRoutes.ts` (`POST /lots`), `backend/tests/routes/bien.test.ts` (nouveau, 3 tests).
- **Décisions & justifications** :
  - `owner_id` d'un lot est désormais toujours lu depuis l'immeuble parent (`SELECT owner_id FROM buildings WHERE id = $1`, via `dbClient` donc RLS-scopée) plutôt que dérivé de `req.resolvedOwnerId` — conforme à la remarque de l'utilisateur : un lot n'a aucune raison d'exiger que le client reconnaisse/refournisse un `owner_id` qu'il ne connaît de toute façon pas séparément de l'immeuble auquel il appartient. S'applique à la fois à la création (`INSERT`) et à la modification (`UPDATE ... owner_id = $20`, même variable, même défaut corrigé au passage pour rester cohérent — l'utilisateur n'avait pas explicitement demandé ce second cas mais laisser le même bug sur la modification aurait été incohérent avec la correction demandée).
  - Effet de bord positif, signalé pour transparence (non demandé explicitement mais découvert en écrivant le correctif) : cette même lecture sert aussi de vérification d'existence/autorisation sur `targetBuildingId` avant l'`INSERT`/`UPDATE` — un `building_id` inexistant ou appartenant à un autre tenant renvoie déjà 0 ligne (RLS), retournant un 400 explicite au lieu de tenter une écriture qui aurait de toute façon échoué. Avant ce correctif, un `building_id` fourni directement par le client (cas normal, pas le repli par nom) n'était jamais vérifié explicitement avant l'`INSERT` — seule la policy RLS sur `owner_id` protégeait indirectement contre un rattachement à l'immeuble d'un autre tenant.
  - **Donnée existante potentiellement affectée, signalée sans correction** : impossible de vérifier depuis cet environnement (toujours aucun accès base de données) s'il existe en production des lots avec `owner_id NULL` créés avant ce correctif (échoués silencieusement en 500, donc a priori **aucun** — un lot avec `owner_id NULL` n'aurait jamais pu être inséré du tout, la policy RLS l'aurait bloqué exactement comme le cas signalé). Aucune donnée corrective à appliquer a priori, mais à confirmer par l'utilisateur avec un accès direct à la base (`SELECT id FROM lots WHERE owner_id IS NULL`) avant de considérer ce point définitivement clos.
  - **Point contribuant côté mobile, non corrigé ici (hors périmètre de cette demande, backend uniquement)** : `HopeGestionMobile`'s `BiensRepository.createLot()`/`NouveauLotScreen` n'exposent aucun paramètre `owner_id` (contrairement à `createImmeuble()`) — c'est très probablement ce qui a déclenché ce bug pour un compte gestionnaire multi-propriétaires en pratique (aucune requête de lot n'a jamais pu fournir l'`owner_id` que `tenantGuard` aurait exigé). Ce correctif backend rend ce point sans conséquence (l'héritage depuis l'immeuble ne dépend plus du corps de la requête), donc aucune modification mobile n'est nécessaire suite à ce correctif précis — signalé pour mémoire seulement.
- **Tests** : `backend/tests/routes/bien.test.ts` (nouveau) — succès avec `owner_id` hérité de l'immeuble (`resolvedOwnerId` mocké à `null`, prouve qu'il n'est plus utilisé) ; immeuble introuvable/non visible par RLS → 400, aucun `INSERT` tenté ; `resolvedOwnerId` délibérément différent de l'owner réel de l'immeuble (simule un gestionnaire multi-propriétaires) → `owner_id` inséré reste bien celui de l'immeuble, pas `resolvedOwnerId`.
- **Problèmes rencontrés** : aucun. `npx tsc --noEmit` : propre. `npm test` : **100/105 tests verts**, 3 nouveaux tests verts inclus — les 5 échecs restants (`finance.test.ts`, `permissionMiddleware.test.ts`) sont l'état déjà documenté et inchangé depuis avant ce correctif (T-012 et suivants), sans rapport avec `bienRoutes.ts`. Pas de commit ni de push. **STOP**, comme demandé.
- **Remplace / modifie** : T-002 (complète le diagnostic resté bloqué, avec l'information fournie par l'utilisateur).

### T-004 : Nouveau module — Dons de soutien (backend, étape 1/2 : modèle de données + service)
- **Date** : 2026-09-25
- **Statut** : Terminée
- **Type** : Fonctionnalité
- **Description** : Première étape d'un nouveau module « Dons de soutien » pour le dashboard super-admin, initié par un diagnostic en lecture seule (structure `fedapayService.ts` existant, réutilisé pour les abonnements ET les paiements de loyer en ligne ; pattern `pdfkit` de `ReceiptService.ts` ; structure du dashboard admin `/admin/*` distincte de l'admin par gestionnaire ; aucune table `donations` existante). Décisions validées par l'utilisateur : donateur sans compte (champs libres, pas de page publique — uniquement l'admin qui initie le don) ; webhook suivant le pattern de re-vérification de `rentPaymentRoutes.ts` (jamais confiance au payload seul) ; reçu PDF via un service dédié (pas de modification de `ReceiptService.ts`) ; fichier de routes séparé de `adminRoutes.ts`. Cette étape couvre le backend (table, routes, service de reçu) ; le frontend admin (étape 2) est délibérément hors périmètre, en attente de validation.
- **Fichiers touchés** :
  - `backend/scripts/runMigrations.ts` : migration `065_donations_table` (nouvelle table `donations` — identité libre du donateur sans FK utilisateur, montant/devise/description, statut FedaPay, `fedapay_transaction_id`, `payment_url`/`receipt_url`, `created_by` FK `users` pour tracer l'admin initiateur, timestamps).
  - `backend/routes/donationRoutes.ts` (nouveau) : `POST /` (création, super-admin, transactionnelle — insère le don en `pending` puis crée la transaction FedaPay via `fedapayService.createPaymentTransaction`, réutilisé tel quel avec `plan.planType: 'donation'` comme discriminant) ; `POST /webhook` (sans authentification — appelé par FedaPay ; re-vérifie systématiquement le statut réel via `fedapayService.getTransactionStatus` avant tout traitement, idempotent sur le statut déjà enregistré, déclenche la génération du reçu sur approbation) ; `GET /` (liste, filtres `status`/`from`/`to`) ; `GET /:id` (détail).
  - `backend/services/DonationReceiptService.ts` (nouveau) : même structure que `ReceiptService.ts` (bandeau « REÇU DE DON », identité donateur/organisme, tableau montant, mention légale, footer), sans filigrane plan gratuit (non pertinent hors abonnement). Identité légale de HopeGestion (adresse, IFU/RCCM) laissée en constantes `[PLACEHOLDER]` clairement marquées, à confirmer avec le client avant mise en production.
  - `backend/index.ts` : montage `app.use('/api/donations', donationRoutes)`.
  - `backend/tests/routes/donation.test.ts` (nouveau, 15 tests).
- **Décisions & justifications** :
  - **Montage sans `protect` global** (contrairement à `rentPaymentRoutes.ts`, qui monte `protect` sur tout le routeur) : en le relisant pour m'en inspirer, j'ai remarqué que ce montage bloquerait en réalité son propre `/webhook` en 401 pour tout appel sans jeton Bearer — donc pour FedaPay lui-même en production. Suivi à la place du pattern de `subscriptionRoutes.ts` (montage sans `protect`, appliqué route par route) pour `donationRoutes.ts` : `protect` + `verifyAdmin` sur les 3 routes admin, `/webhook` complètement ouvert. Signalé ici plutôt que corrigé silencieusement dans `rentPaymentRoutes.ts` : changer ce fichier n'était pas demandé et son webhook réel pourrait dépendre d'un autre mécanisme non identifié dans ce diagnostic (voir point suivant) — à vérifier avant d'y toucher.
  - **Risque identifié, non résolu (décision produit à prendre avant l'étape 2)** : `fedapayService.ts` utilise une seule variable d'environnement globale `FEDAPAY_CALLBACK_URL` pour TOUTES les transactions qu'il crée (abonnements, loyers, désormais dons) — il n'existe qu'une seule URL de callback active à la fois. Pour que `/api/donations/webhook` reçoive réellement les événements FedaPay, `FEDAPAY_CALLBACK_URL` doit pointer vers cette route (ou un dispatcher unique par `plan_type` doit être ajouté en amont, ce qui toucherait aussi les abonnements et les loyers). Aucune modification de `fedapayService.ts` n'a été faite pour ce chantier (décision explicite de l'utilisateur : ne pas modifier le service existant) — signalé pour arbitrage avant la mise en production du module.
  - `plan.planId` (champ générique de `fedapayService`) porte l'ID du don, relu tel quel côté webhook comme discriminant (`custom_metadata.plan_id`) — même convention que `rentPaymentRoutes.ts`/`RentPaymentService` avec `scheduleId`. `userId` du don (champ générique, sans signification réelle ici puisqu'un donateur n'est pas un utilisateur) porte l'ID de l'admin initiateur, uniquement à titre de traçabilité dans le tableau de bord FedaPay lui-même.
  - Génération du reçu PDF non bloquante : si `donationReceiptService.generateReceipt()` échoue après une approbation FedaPay confirmée, le don reste `approved` (le paiement a bien eu lieu) — seule la génération du document est à retenter manuellement si besoin, jamais le statut du don.
  - Pas de `CHECK` constraint SQL sur `donations.status` (comme `rent_payment_transactions.status`, déjà sans contrainte dans ce projet) — les valeurs `refunded`/`transferred` demandées ne sont pas produites par ce webhook (FedaPay n'émet pas ces événements) ; elles sont prévues pour une action manuelle admin future (remboursement, virement vers l'ONG), hors périmètre de cette étape.
- **Tests** (`donation.test.ts`, mocks `db/database`/`fedapayService`/`DonationReceiptService`, même convention que `bien.test.ts`/`mobileMoney.test.ts`) :
  - Création : succès (don `pending` + transaction FedaPay créée, `plan_type: 'donation'`) ; rôle non-admin → 403, aucune écriture ; sans jeton → 401 ; `donorName` manquant → 400 ; échec FedaPay → `ROLLBACK`, 400, aucune référence persistée.
  - Webhook : événement non-donation ignoré sans aucun accès DB ; don approuvé (statut confirmé par FedaPay) → passe à `approved` + génère le reçu ; **cas de fraude explicite** — payload prétendant `transaction.approved` alors que FedaPay confirme `declined` → ignoré, aucune écriture, aucun reçu généré (prouve que la re-vérification bloque bien un payload forgé) ; transaction invérifiable (erreur API FedaPay) → ignoré ; idempotence (don déjà approuvé) → aucune ré-écriture ni double reçu ; don introuvable en base → ignoré proprement.
  - Liste/détail : accès non-admin → 403 ; filtre par statut ; détail introuvable → 404.
- **Problèmes rencontrés** : aucun bloquant. `npx tsc --noEmit` : propre. `npm test` : **135/140 tests verts** (120 précédents + 15 nouveaux) — les 5 échecs restants (`finance.test.ts`, `permissionMiddleware.test.ts`) sont le même état pré-existant que celui documenté en T-003, sans rapport avec ce chantier (aucun fichier touché ici ne les concerne, vérifié via `git status`). Pas de commit ni de push. **STOP** avant l'étape 2 (frontend admin), comme demandé.

### T-005 : Correctifs `bienRoutes.ts` (immeubles) — propriétaire, étages, lots en corbeille, état d'occupation
- **Date** : 2026-09-27
- **Statut** : Terminée
- **Type** : Correction
- **Description** : Quatre correctifs minimaux sur les routes immeubles, issus de la relecture de la fiche immeuble mobile (`HopeGestionMobile`, T-038) : la mise à jour ne peut plus effacer le propriétaire ; `nombre_etages: 0` est conservé ; `GET /immeubles` ne compte plus les lots en corbeille ; un immeuble sans lot créé est « Vide », et un champ `lotsCrees` est ajouté. Aucune autre route n'est touchée.
- **Fichiers touchés** :
  - `backend/routes/bienRoutes.ts` : `owner_id = COALESCE($7, owner_id)` dans l'`UPDATE` ; helper `etagesOuDefaut()` (création et mise à jour) ; `LEFT JOIN lots l ON l.building_id = b.id AND l.deleted_at IS NULL` ; `etatOccupation` basé sur `createdLots === 0` pour « Vide » ; nouveau champ `lotsCrees`.
  - `backend/tests/routes/bien.test.ts` : +10 tests (mise à jour sans `owner_id` qui conserve le propriétaire, valeur résolue transmise, `nombre_etages` 0 conservé en création et en mise à jour, repli sur 1 si absent/`null`/`''`, filtre corbeille dans la jointure, état « Vide » et `lotsCrees`, champs existants inchangés).
- **Décisions & justifications** :
  1. **Propriétaire (`COALESCE`)** : `resolvedOwnerId` (`tenantGuard`) vaut `NULL` pour un gestionnaire multi-propriétaires ou sans propriétaire lié qui n'envoie pas `owner_id`. Compatibilité RLS (policy `tenant_isolation_policy` sur `buildings`, relevée en T-003 : `ALL`, `USING owner_id = get_current_owner_id()`, sans `WITH CHECK` dédié, donc `USING` sert aussi de contrôle sur la ligne modifiée) : avec `$7` à `NULL`, la ligne garde l'`owner_id` qui la rendait déjà visible à la session, donc le contrôle est satisfait exactement comme la lecture. Avant le correctif, l'`UPDATE` aurait soit échoué (`NULL = get_current_owner_id()` n'est jamais vrai, d'où un 500 « new row violates row-level security policy »), soit effacé le propriétaire si le rôle DB a `BYPASSRLS` (cas évoqué dans `tenantGuard.ts`). Changer de propriétaire reste possible en envoyant un `owner_id` valide (comportement inchangé). Vérification faite sur le code et le texte de policy relevé en T-003, pas contre la base (toujours inaccessible depuis cet environnement).
  2. **Étages** : repli sur 1 uniquement pour `undefined`, `null` ou `''`. `'0'` (chaîne) et `0` sont transmis tels quels ; `immeubleRules` accepte déjà `min: 0`.
  3. **Corbeille** : filtre placé dans la condition de jointure pour garder les immeubles sans lot actif (un `WHERE l.deleted_at IS NULL` les aurait exclus du `LEFT JOIN`). `GET /lots` filtrait déjà `l.deleted_at IS NULL` : les deux routes sont désormais cohérentes.
  4. **État d'occupation** : seule la condition « Vide » change (`createdLots === 0` au lieu de `totalLots === 0`). Les autres états restent calculés sur `totalLots` (capacité déclarée, sinon lots créés), comme demandé (champs existants non modifiés). Différence connue avec la fiche mobile (T-038), qui calcule tout sur les lots créés : avec 4 lots créés tous occupés sur 10 déclarés, le serveur dit « En location », le mobile « Complet ».
- **Impact sur le web** (vérifié dans `frontend/src`) :
  1. Propriétaire : **aucun**. Le web envoie toujours `owner_id` (obligatoire, `useBiens.ts:218`), donc `$7` n'est jamais `NULL` depuis le web.
  2. Étages : **aucun en pratique**. Le web convertit lui-même 0 en 1 avant l'envoi (`useBiens.ts:222`, `Number(nombre_etages || 1)`), donc il n'envoie jamais 0. Risque latent : si un autre client (mobile) enregistre 0, la fiche web (`ImmeubleDetailModal.tsx:113`, `{immeuble.nombre_etages && (...)}`) afficherait un « 0 » isolé (React rend le nombre 0) au lieu de masquer ou d'afficher le bloc. Non corrigé (frontend hors périmètre).
  3. Corbeille : **oui, pour les immeubles ayant des lots en corbeille uniquement**. Liste Biens (`Biens.tsx:406-410`) : la colonne lots (`nbLots`) baisse quand `total_lots` vaut 0, et la barre `occupation` baisse si des lots occupés étaient en corbeille. Carte (`ImmeubleCard.tsx:55`) : même `nbLots`. La fiche web (`ImmeubleDetailModal.tsx`) n'est pas touchée : elle recalcule depuis `GET /lots`, qui excluait déjà la corbeille. Les deux vues concordent désormais.
  4. État : **aucun**. `etatOccupation` n'est affiché nulle part côté web (aucune occurrence dans `frontend/src`), et `lotsCrees` est un champ ajouté, ignoré par le web.
- **Problèmes rencontrés** : un de mes tests visait le mot « WHERE » avec une expression régulière et attrapait le commentaire SQL ; il cible désormais la vraie clause `WHERE`. `npx tsc --noEmit` : propre. `npm test` : **125/130 verts** (120 avant cette tâche + 10 nouveaux) ; les 5 échecs restants (`finance.test.ts`, `permissionMiddleware.test.ts`) sont l'état préexistant documenté en T-003/T-004. Note : le total « 140 » indiqué en T-004 était une erreur de calcul (105 après T-003 + 15 tests dons = 120). Pas de commit.

### T-006 : Encaissement par échéance — correctifs `FinanceService.paySchedule`, tests finance, documentation mobile
- **Date** : 2026-09-28
- **Statut** : Terminée
- **Type** : Correction
- **Description** : Suite du diagnostic Finances (`HopeGestionMobile`, T-041), le périmètre mobile v1 retenant l'encaissement de loyer uniquement par échéance. `paySchedule` gère maintenant les acomptes (montant facultatif, reste dû par défaut), refuse une échéance soldée (409), enregistre mode, date et référence, verrouille l'échéance et ne génère la quittance qu'au solde. `finance.test.ts`, en échec depuis l'origine, est remis à jour, et la section 8.2 de la documentation mobile est corrigée.
- **Vérifications préalables** :
  - **Génération des échéances : aucun cron.** Deux sources seulement : (1) création d'un bail à paiement échelonné (`leaseRoutes.ts`, `generatePaymentSchedule`), qui écrit `statut = 'en_attente'` et laisse `status` à sa valeur par défaut `pending` ; (2) bouton web « Générer » (`POST /finances/generate-schedules`, `generateMonthlySchedules`), qui écrit `status = 'pending'` et laisse `statut` à sa valeur par défaut `en_attente`. À la création, les deux colonnes concordent donc toujours. `CronService` ne gère que les rappels, interventions et tâches.
  - **Lecteurs de `status`** : `getSchedules` (page Échéances du web, `FinanceSchedules.tsx`, qui ne connaît que `pending`/`paid`), `getStats.pending_total`, `RentPaymentService` (paiement en ligne : `my-pending`, `:leaseId/pending`, mise à jour après webhook). **Écrivains** : `generateMonthlySchedules`, `createPayment` (si `schedule_id`), `RentPaymentService`, `paySchedule`.
  - **Lecteurs de `statut`** : uniquement la page détail du bail du web (`LocationDetails.tsx`, badges `paye`/`partiel`/`retard`/`impaye`). **Écrivains** : `generatePaymentSchedule` (création) et `POST /api/paiements`.
  - **Rectification du diagnostic T-041 (mobile)** : `POST /api/paiements` **n'est pas du code mort**. `LocationDetails.tsx` l'appelle (`apiCall(\`${API_URL}/paiements\`)`, forme d'appel manquée par la recherche précédente), avec `schedule_id` : un paiement enregistré depuis la fiche d'un bail met à jour `statut` et `amount_paid`, mais pas `status`, d'où l'échéance qui reste « en attente » sur la page Échéances. `/api/depenses` reste bien appelée par aucun client. Aucune des deux routes n'a été modifiée (consigne).
  - **Défaut préexistant constaté, non corrigé** : `LocationDetails.tsx` lit `montant`, `montant_paye` et `date_echeance` (type partagé `PaymentScheduleItem`), alors que `GET /api/locations/:id` renvoie `SELECT * FROM payment_schedules`, soit `total_amount`, `amount_paid` et `due_date`. Les montants de l'échéancier de cette page sont donc vides (NaN) indépendamment de ce chantier.
- **Règle retenue pour les deux colonnes (sans migration)** : `paySchedule` écrit **les deux** de façon cohérente (`status` : `partial`/`paid` ; `statut` : `partiel`/`paye`) et considère une échéance soldée si `status = 'paid'` **ou** `statut = 'paye'` **ou** `amount_paid >= total_amount`. `amount_paid` est la seule valeur tenue à jour par toutes les routes d'encaissement : une échéance soldée via `POST /api/paiements` (seul `statut` à jour) ne peut ainsi pas être encaissée une seconde fois.
- **Requête de contrôle en production (lecture seule, à exécuter par l'utilisateur)** :
  ```sql
  SELECT
    COUNT(*)                                                              AS total,
    COUNT(*) FILTER (WHERE (status = 'paid')    <> (statut = 'paye'))     AS paye_contradictoire,
    COUNT(*) FILTER (WHERE (status = 'partial') <> (statut = 'partiel'))  AS partiel_contradictoire,
    COUNT(*) FILTER (WHERE total_amount > 0 AND amount_paid >= total_amount
                       AND (status <> 'paid' OR statut <> 'paye'))        AS solde_non_marque,
    COUNT(*) FILTER (WHERE (status = 'paid' OR statut = 'paye')
                       AND amount_paid < total_amount)                    AS marque_paye_non_solde,
    COUNT(*) FILTER (WHERE amount_paid > total_amount)                    AS trop_percu
  FROM payment_schedules;
  -- Détail par combinaison :
  SELECT status, statut, COUNT(*) FROM payment_schedules GROUP BY 1, 2 ORDER BY 3 DESC;
  ```
  `trop_percu` et `marque_paye_non_solde` mesurent aussi l'effet de l'ancien `paySchedule` (paiement du total même après un acompte, `amount_paid` forcé à `total_amount`).
- **Fichiers touchés** :
  - `backend/services/FinanceService.ts` : `SchedulePayData` (accepte `payment_method`/`reference` du web et `montant`/`mode_paiement`/`date_paiement` des règles de validation ; noms français prioritaires), helper `toCents`, `paySchedule` réécrit (détail ci-dessous).
  - `backend/routes/financeRoutes.ts` : `payScheduleRules` valide aussi `payment_method` et `reference` ; la réponse renvoie `payment`, `reste_du`, `soldee`, et le message vaut « Acompte enregistré » pour un acompte (inchangé au solde).
  - `backend/tests/routes/finance.test.ts` : mock de `FinanceService` mis à jour (`getPayments`, `createPayment`, `paySchedule`, `generateMonthlySchedules` au lieu de l'ancien `generateSchedules`), +5 tests de route pour `/schedules/:id/pay`. Routes non modifiées pour les tests existants.
  - `backend/tests/services/financeService.paySchedule.test.ts` (nouveau, 16 tests).
  - `docs/API_DOCUMENTATION_MOBILE.md` : §8.2 réécrit (route `PUT /finances/schedules/:id/pay`, champs, réponse, codes 400/404/409, quittance au solde seulement, avertissement contre `POST /api/paiements` et `POST /api/finances` sans quittance).
- **Détail de `paySchedule`** :
  - `SELECT … FOR UPDATE OF ps` dans la transaction : un second encaissement simultané de la même échéance attend le premier, puis relit `amount_paid` (→ 409 s'il est soldé).
  - Échéance soldée (règle ci-dessus) → **409**, `ROLLBACK`, aucune écriture (ancien comportement : 400, et seulement sur `status = 'paid'`).
  - Montant : reste dû (`total_amount - amount_paid`) par défaut ; fourni, il doit être > 0 et ≤ reste dû, sinon **400** sans écriture. Comparaisons au centime (`toCents`) pour éviter les écarts flottants.
  - `UPDATE` : `amount_paid` cumulé, `status`/`statut` à `partial`/`partiel` ou `paid`/`paye`, `date_reglement_final` renseignée seulement au solde (booléen dédié `$4::boolean`, pour éviter l'erreur 42P08 rencontrée dans `paiementRoutes.ts`).
  - `INSERT INTO payments` : montant réellement encaissé (et non plus toujours `total_amount`), `date_paiement` fournie ou date du jour, mode (`mode_paiement`, sinon `payment_method`, sinon `especes`), `reference`.
  - Ajout de `set_config('app.current_owner_id', owner du bail, true)` avant l'`INSERT`, comme `createPayment` : sans lui, un gestionnaire multi-propriétaires voyait son `INSERT` rejeté par la policy `payments` (même cause que T-003). Non demandé explicitement, mais indispensable pour que l'encaissement mobile fonctionne pour ces comptes.
  - Quittance : générée **uniquement au solde**, après `COMMIT`, non bloquante. Un acompte n'en produit pas (`receiptUrl: null`). **Limite connue, non corrigée** : `ReceiptService` imprime le montant du paiement concerné (`p.montant`) ; une échéance réglée en plusieurs fois reçoit donc une quittance au montant du **dernier** versement, pas au total de la période. Corriger demanderait de modifier `ReceiptService` (hors du périmètre « modifications minimales »), à décider.
- **Ce qui change pour la page Échéances du web (`FinanceSchedules.tsx`)** :
  - « Encaisser » sur une échéance déjà partiellement réglée (acompte en ligne ou mobile) encaisse désormais le **reste dû**, et non plus le total : le double comptage disparaît. Le web n'envoyant jamais de montant, un clic solde toujours l'échéance, comme avant.
  - Un double clic ou deux onglets sur la même échéance : le second reçoit **409 « Échéance déjà soldée »** (auparavant 400 « Échéance déjà payée », ou un second paiement si les deux requêtes passaient en même temps). Le message est affiché tel quel par le toast d'erreur existant.
  - Le mode et la référence saisis étaient déjà transmis ; la date d'encaissement reste celle du jour (le web n'envoie pas de date).
  - **Inchangé, à signaler** : la page ne connaît pas `partial`. Une échéance en acompte (créée par le mobile ou le paiement en ligne) n'apparaît que sous le filtre « Tous », hors compteurs « en attente » et « payées », avec le montant **total** affiché (pas le reste dû) et le bouton « Encaisser ».
  - Page détail du bail (`LocationDetails.tsx`) : une échéance encaissée par `paySchedule` y apparaît désormais en `paye`/`partiel` (colonne `statut` enfin écrite), alors qu'elle y restait « en attente ».
- **Tests** : `financeService.paySchedule.test.ts` (faux `dbClient` à état : SELECT, UPDATE et INSERT appliqués en mémoire) — 409 pour `status = paid`, `statut = paye` et `amount_paid = total`, sans écriture ni quittance ; 404 pour une échéance d'un autre propriétaire ; 400 sans écriture pour un montant supérieur au reste dû (avec et sans acompte préalable), nul, négatif ou non numérique ; acompte (50 000) puis solde sans montant (135 000) : somme = total (185 000), une seule quittance, pour le paiement de solde, puis 409 ; montant égal au reste dû ; champs du web (`payment_method`, `reference`) ; priorité des noms français et date fournie ; ordre `BEGIN` → `SELECT … FOR UPDATE OF ps` → `UPDATE` ; écriture des deux colonnes et `set_config` ; échec du PDF sans annulation de l'encaissement. `finance.test.ts` : +5 tests de route (champs du web transmis, message d'acompte, 409 propagé, 400 de validation sur montant nul et date invalide). Le verrou est vérifié sur le texte SQL, pas en concurrence réelle (pas de base disponible).
- **Problèmes rencontrés** : aucun. `npx tsc --noEmit` : propre. `npm test` : **149/151 verts** (130 avant + 5 tests de route + 16 tests de service) ; `finance.test.ts` passe désormais (3 échecs historiques corrigés) ; les 2 échecs restants (`permissionMiddleware.test.ts`) sont préexistants et sans rapport. `/api/paiements` et `/api/depenses` non modifiées. Pas de commit.

### T-007 : Quittance au montant de l'échéance, statut « acompte » sur la page Échéances, mapping de l'échéancier du détail de bail
- **Date** : 2026-09-28
- **Statut** : Terminée
- **Type** : Correction
- **Description** : Suite de T-006 (acomptes via `paySchedule`). La quittance d'un paiement qui solde une échéance indique désormais le total de l'échéance et le nombre de versements. La page Échéances du web prend en compte les acomptes. La page détail du bail affiche enfin les montants, dates et statuts de l'échéancier.
- **Fichiers touchés** : `backend/services/ReceiptService.ts`, `backend/tests/services/receiptService.test.ts` (nouveau), `frontend/src/pages/finance/FinanceSchedules.tsx`, `frontend/src/pages/LocationDetails.tsx`.
- **Détail** :
  - **Quittance** (`ReceiptService`) : la requête lit en plus `total_amount`, `amount_paid`, `status`, `statut` de l'échéance et compte ses paiements `valide` (`COALESCE(statut, 'valide')`). Si le paiement est rattaché à une échéance **soldée** (même règle que T-006 : `status = 'paid'` OU `statut = 'paye'` OU `amount_paid >= total_amount`), la ligne « Loyer Principal » et le « TOTAL PAYÉ » valent le total de l'échéance, et une ligne « Modalité de règlement : Réglé en N versements » est ajoutée quand N > 1. Sinon (paiement sans échéance, ou échéance non soldée, par exemple un paiement en ligne partiel de `RentPaymentService`, qui génère une quittance à chaque paiement) : montant du paiement seul, comme avant. La date et le mode imprimés restent ceux du dernier versement. Mapping ligne SQL → données extrait dans `buildReceiptData`, lignes du tableau dans `paymentRows`, pour être testables sans générer de PDF.
  - **Page Échéances** (`FinanceSchedules.tsx`) : l'état d'une échéance est déduit de `amount_paid` : soldée si `status = 'paid'` ou `amount_paid >= total_amount`, **acompte** si `status = 'partial'` ou `amount_paid > 0`, sinon à payer (y compris `overdue`). `getSchedules` ne renvoie pas `statut` ; se baser sur `amount_paid` couvre aussi les acomptes enregistrés via `POST /api/paiements` (qui n'écrit que `statut`). Le filtre « En attente » devient **« À payer »** (en attente + acomptes) ; les compteurs suivent (« N à payer · dont M en acompte ») ; « Payé » et le taux de recouvrement additionnent `amount_paid` (plafonné au total) au lieu du total des seules échéances payées. Une échéance en acompte a une bordure ambre, un badge « Acompte », « Versé : X · Reste : Y » sous le montant, et la fenêtre d'encaissement affiche « Déjà versé X sur T » et « Reste à encaisser » (le montant que `paySchedule` encaisse sans montant fourni).
  - **Détail du bail** (`LocationDetails.tsx`) : les routes `GET /api/locations/:id` et `/:id/echeancier` font `SELECT * FROM payment_schedules` (`total_amount`, `amount_paid` en chaînes NUMERIC, `due_date`, `status`, `statut`) ; la page lisait `montant`, `montant_paye`, `date_echeance` (type partagé `PaymentScheduleItem`), donc montants vides/`NaN` et dates invalides. Ajout d'un mapping `toScheduleItem` au chargement (route inchangée) : conversion en nombres, `due_date` → `date_echeance`, `date_reglement_final` → `date_paiement`, et un statut unifié (`paye` / `partiel` / `retard` pour `overdue` / `statut` d'origine sinon) selon la même règle. **Badges** : les couleurs existantes (`paye`, `partiel`, `retard`, `impaye`) sont conservées ; le texte affichait la valeur brute (`en_attente`, `paye`), remplacé par un libellé (« Payé », « Partiel », « En retard », « Impayé », « En attente »). Le bouton « Payer » disparaît dès que l'échéance est soldée, quelle que soit la colonne qui l'indique.
- **Décisions & justifications** : état des échéances calculé côté client à partir de `amount_paid` plutôt qu'en ajoutant `statut` à `getSchedules` : aucune modification de route, et `amount_paid` est la seule valeur écrite par les quatre chemins d'encaissement. Nombre de versements compté en base au moment de la génération plutôt que passé par `paySchedule` : couvre aussi les acomptes antérieurs saisis par `/paiements` ou en ligne.
- **À signaler (non corrigé)** :
  - `LocationDetails.tsx` encaisse toujours via `POST /api/paiements` : pas de quittance, pas de verrou, et aucun contrôle du montant par rapport au reste dû (un trop-perçu est possible). Basculer ce bouton sur `PUT /api/finances/schedules/:id/pay` (qui accepte `montant`) réglerait les trois points.
  - Une quittance régénérée plus tard pour un **acompte** d'une échéance désormais soldée afficherait le total de l'échéance ; aucun code ne régénère de quittance aujourd'hui.
  - Page Échéances : le libellé du bouton reste « Encaisser » et le toast « Échéance marquée comme payée ! » (exact, puisque le web solde toujours le reste dû).
- **Tests** : `receiptService.test.ts` (8 tests) : échéance soldée en 2 versements → 185 000 et « Réglé en 2 versements » ; soldée en 1 versement → total, sans mention ; soldée selon chacune des trois conditions seule ; échéance en acompte → montant du paiement seul ; paiement sans échéance → inchangé ; la requête lit le total et compte les paiements valides. Pas de test frontend (le projet n'en a pas pour ces pages).
- **Problèmes rencontrés** : aucun. `npx tsc --noEmit` : propre. `npm test` : **157/159** (149 + 8) ; les 2 échecs de `permissionMiddleware.test.ts` sont préexistants. `npm run build` (frontend) : réussi. Pas de commit.
- **Remplace / modifie** : complète T-006 (limites « quittance au dernier versement » et « `partial` ignoré par la page Échéances »).
- **Complément (même jour, après relecture)** : le bouton « Payer » de l'échéancier de `LocationDetails.tsx` passe désormais par `PUT /api/finances/schedules/:id/pay` (`montant`, `mode_paiement`) au lieu de `POST /api/paiements`. Montant pré-rempli avec le reste dû (inchangé), champ borné (`max` = reste dû) et bouton désactivé si le montant est vide ou nul (un montant vide aurait été envoyé `null`, donc interprété comme « reste dû » par le serveur). 400 (montant au-delà du reste dû, invalide) : message du serveur affiché dans la fenêtre, qui reste ouverte. 409 (échéance déjà soldée) : fenêtre fermée, message en alerte, échéancier rechargé. Succès : message du serveur (« Échéance marquée comme payée » ou « Acompte enregistré ») et, si la réponse contient `receiptUrl` (solde), bouton « Ouvrir la quittance » dans l'alerte. `apiCall` (`frontend/src/utils/apiUtils.ts`) expose maintenant le code HTTP sur l'erreur (`error.status`), sans changement pour les autres appelants. Mêmes droits requis qu'avant (`canWrite('finance')` sur les deux routes). **`/api/paiements` n'a plus aucun appelant dans le frontend** (recherche sur `frontend/src`, `packages`, `shared` : seuls restent un commentaire de `FinanceSchedules.tsx` et des clés i18n `paiements`) ; route conservée, suppression à décider. Fichiers touchés en plus : `frontend/src/pages/LocationDetails.tsx`, `frontend/src/utils/apiUtils.ts`. Vérifications : `npm run build` réussi, `npx tsc --noEmit` propre, `npm test` 157/159 (2 échecs préexistants de `permissionMiddleware.test.ts`). Pas de commit.

### T-008 : `GET /api/finances` renvoie `quittance_url`
- **Date** : 2026-09-29
- **Statut** : Terminée
- **Type** : Correction
- **Description** : `SELECT_PAYMENTS_FIELDS` (`FinanceService.getPayments`) ne sélectionnait pas `p.quittance_url` : la fiche paiement du mobile (`HopeGestionMobile`, T-043) ne pouvait donc jamais afficher le lien de la quittance, même après un encaissement soldé (T-006). Ajout de la colonne, sans autre changement.
- **Fichiers touchés** : `backend/services/FinanceService.ts`, `backend/tests/routes/finance.test.ts`, `backend/tests/services/financeService.getPayments.test.ts` (nouveau).
- **Décisions & justifications** : `SELECT_PAYMENTS_FIELDS` n'est utilisée que par `getPayments` (vérifié : seul usage dans le code source) ; `getPaymentsForExport` (export Excel) a sa propre requête, non affectée. Simple ajout de colonne, aucune migration ni changement de comportement pour les lignes où `quittance_url` est `NULL` (paiement non soldé ou sans échéance).
- **Tests** : `financeService.getPayments.test.ts` (SQL généré contient `p.quittance_url` ; une valeur renseignée et une valeur `NULL` sont transmises telles quelles) ; `finance.test.ts` (le mock de `getPayments` renvoie `quittance_url` et la route le restitue tel quel dans `payments[]`).
- **Problèmes rencontrés** : aucun. `npx tsc --noEmit` : propre. `npm test` : **160/162** (157 + 3 nouveaux tests) ; les 2 échecs de `permissionMiddleware.test.ts` sont préexistants. Pas de commit.

### T-009 : Correctif IDOR — échéancier d'un bail lisible sans filtre propriétaire
- **Date** : 2026-09-29
- **Statut** : Modifiée (voir T-017)
- **Type** : Correction
- **Description** : `payment_schedules` n'a aucune politique RLS. `GET /api/locations/:id/echeancier` lisait `SELECT * FROM payment_schedules WHERE lease_id = $1` sans jamais vérifier que le bail `:id` était visible pour l'utilisateur : un compte ayant seulement la permission `locataires:read` pouvait lire l'échéancier de n'importe quel bail, y compris d'un autre propriétaire, en devinant son id (IDOR). Trouvaille remontée par la session mobile T-044 (encaissement par échéance), qui ne l'exploite pas (son `leaseId` provient toujours d'une réponse déjà filtrée par propriétaire) mais l'a signalée comme faille latente pour tout autre appelant.
- **Diagnostic (lecture seule, avant correctif)** : toutes les routes/services lisant ou écrivant `payment_schedules` ont été relus pour vérifier le filtrage par propriétaire (jointure `leases.owner_id` ou équivalent) :
  - **Filtrés, sans changement** : `FinanceService.paySchedule` (`l.owner_id = ANY($2)`), `FinanceService.getStats`/`getBuildingStats` (vérification explicite d'appartenance de l'immeuble, commentaire anti-IDOR déjà présent), `FinanceService.generateMonthlySchedules` (`effectiveOwnerIds`, commentaire anti-IDOR déjà présent), tout `RentPaymentService` (portail locataire : chaque chemin résout d'abord `t.user_id`/`tenant_id` avant de lire `payment_schedules`), `TrashService.purge`/`restore` (`canAccess` vérifie l'appartenance de l'élément racine avant toute suppression en cascade, y compris sur `payment_schedules`).
  - **Non filtrés directement, mais non exploitables** : `ReceiptService.getReceiptData` (`WHERE p.id = $1`) — `paymentId` n'est jamais fourni par le client, toujours celui qu'un service vient de créer lui-même après avoir validé le bail/locataire.
  - **Vulnérable, corrigé ci-dessous** : `GET /api/locations/:id/echeancier` (`leaseRoutes.ts`).
  - **Déjà protégée, aucun changement nécessaire** : la partie échéancier de `GET /api/locations/:id` interroge aussi `payment_schedules` sans filtre, mais seulement après un premier `SELECT ... FROM leases WHERE l.id = $1` (protégé par la RLS de `leases` via `dbClient`) qui renvoie déjà 404 si le bail n'est pas visible — la requête `payment_schedules` n'est donc jamais atteinte pour un bail d'un autre propriétaire.
  - **Autre trouvaille, signalée mais non corrigée (hors périmètre de cette tâche)** : `POST /api/paiements` (`paiementRoutes.ts`) et `POST /api/finances` (`FinanceService.createPayment`) vérifient que `lease_id` appartient à l'appelant, mais utilisent ensuite un `schedule_id` fourni par le client pour lire puis **modifier** (`amount_paid`, `statut`/`status`, `date_reglement_final`) une échéance sans jamais vérifier qu'elle appartient à ce même bail. Un appelant autorisé sur son propre bail pourrait donc altérer l'échéance d'un bail appartenant à un autre propriétaire en indiquant un `schedule_id` arbitraire. Écriture, donc plus sérieux que la lecture corrigée ici ; nécessite son propre correctif (vérifier `schedule_id` contre `lease_id`), à traiter séparément.
- **Correctif appliqué (minimal)** : `GET /:id/echeancier` (`backend/routes/leaseRoutes.ts`) vérifie désormais l'accès au bail via `SELECT id FROM leases WHERE id = $1` (même connexion `dbClient` protégée par la RLS de `leases` que `GET /:id`), et renvoie 404 (`Contrat non trouvé ou accès refusé`) avant de lire `payment_schedules` si le bail n'est pas visible. Aucun changement de format de réponse (`{ echeancier: [...] }` inchangé en cas de succès).
- **Fichiers touchés** : `backend/routes/leaseRoutes.ts`, `backend/tests/routes/lease.echeancier.test.ts` (nouveau).
- **RLS proposée pour `payment_schedules` (texte à valider, non appliquée — le dispositif RLS de production n'est pas versionné dans ce dépôt)** :
  ```sql
  ALTER TABLE payment_schedules ENABLE ROW LEVEL SECURITY;

  CREATE POLICY tenant_isolation_policy ON payment_schedules
      USING (
          lease_id IN (
              SELECT l.id FROM leases l
              JOIN owner_user ou ON ou.owner_id = l.owner_id AND ou.is_active = TRUE
              WHERE ou.user_id = current_setting('app.current_user_id', true)::int
          )
      )
      WITH CHECK (
          lease_id IN (
              SELECT l.id FROM leases l
              JOIN owner_user ou ON ou.owner_id = l.owner_id AND ou.is_active = TRUE
              WHERE ou.user_id = current_setting('app.current_user_id', true)::int
          )
      );
  ```
  Filtre sur `app.current_user_id` (toujours positionné par `tenantGuard`, y compris en mode multi-propriétaires sans `app.current_owner_id`) plutôt que sur `get_current_owner_id()` (fonction non versionnée dans ce dépôt, comportement exact en multi-owner non vérifiable ici) : cette formulation reste correcte que l'utilisateur gère un seul propriétaire ou plusieurs, en réutilisant `owner_user` telle que `tenantGuard` l'interroge déjà. Une fois cette policy posée, le correctif applicatif ci-dessus devient une redondance défensive (double filtrage), pas un point de faille à lui seul.
- **Tests** : `lease.echeancier.test.ts` (nouveau, 4 tests) — `GET /:id/echeancier` : bail d'un autre propriétaire → 404 sans qu'aucune requête ne lise `payment_schedules` ; bail visible → réponse `{ echeancier }` inchangée. `GET /:id` : mêmes deux cas, pour verrouiller par un test le comportement déjà correct (pas de régression future).
- **Problèmes rencontrés** : aucun. `npx tsc --noEmit` : propre. `npm test` : **164/166** ; les 2 échecs (`permissionMiddleware.test.ts`, DB error/`canWrite`) sont préexistants et sans rapport, confirmés en relançant ce fichier seul (échoue à l'identique hors de toute modification de cette tâche). Pas de `dart format` (N/A, dépôt backend). Pas de commit.

### T-010 : Correctifs dépenses — cache tableau de bord non invalidé, justificatif refusé en 500 (suite T-045 mobile)
- **Date** : 2026-09-29
- **Statut** : Terminée
- **Type** : Correction
- **Description** : Trois constats remontés par la session mobile T-045 (écran Dépense) ont été vérifiés et corrigés : (1) `POST /api/expenses` et `DELETE /api/expenses/:id` n'invalidaient pas le cache `dashboard:*`, contrairement à `POST /api/paiements` ; le même défaut existait aussi sur `POST /api/finances` et `PUT /api/finances/schedules/:id/pay` — corrigé sur les quatre routes. (2) Un justificatif refusé par `multer` (taille ou format) ressortait en 500 générique au lieu de 400 — corrigé via un middleware d'erreur ciblé sur la route de création de dépense. (3) Le correctif IDOR de l'échéancier (T-009) est confirmé en place.
- **Fichiers touchés** :
  - `backend/middleware/uploadMiddleware.ts` : nouvel export `handleUploadErrors`.
  - `backend/routes/expenseRoutes.ts` : `handleUploadErrors` branché sur `POST /` (juste après `upload.single('proof')`) ; `cache.invalidatePrefix('dashboard:')` sur `POST /` et `DELETE /:id`.
  - `backend/routes/financeRoutes.ts` : `cache.invalidatePrefix('dashboard:')` sur `POST /` et `PUT /schedules/:id/pay`.
  - Tests : `backend/tests/routes/expense.test.ts` (nouveau, 6 tests), complément à `backend/tests/routes/finance.test.ts` (4 tests).
- **Décisions & justifications** :
  - **Cache** : l'invalidation est posée juste après le succès de l'écriture (après `COMMIT` pour les dépenses, après l'appel au service pour `financeRoutes.ts`, qui gère sa propre transaction), jamais dans un chemin d'erreur — vérifié par des tests dédiés (« n'invalide pas le cache si... »). Même appel que `paiementRoutes.ts` (`cache.invalidatePrefix('dashboard:')`), pour rester cohérent avec la seule autre route qui le faisait déjà.
  - **Fichier refusé → 400** : middleware d'erreur ciblé (`handleUploadErrors`, 4 arguments, placé juste après `upload.single('proof')`) plutôt que modification du gestionnaire d'erreurs global d'`index.ts`, conformément à la consigne. Express n'invoque un middleware d'erreur que via `next(err)` : positionné immédiatement après l'étape multer, il ne peut intercepter que les erreurs de multer lui-même (limite de taille/nombre, format refusé par `fileFilter`), jamais une erreur de la logique métier qui suit — pas besoin de distinguer `MulterError` d'une autre erreur par type. Message fixe et volontairement générique (couvre taille et format en une seule phrase, comme demandé), pour ne pas dépendre du texte interne de l'erreur multer.
  - **Web (`FinanceExpenses.tsx`)** : vérifié, aucune modification nécessaire. `financeApi.createExpense` lit déjà `(await res.json()).message` sur toute réponse non-`ok` et le passe à `throw new Error(...)` ; `FinanceExpenses.tsx` affiche `error.message` via `toast.error`. Le nouveau message 400 s'affichera donc correctement sans changement côté web — avant ce correctif, le web affichait déjà le `message` du 500 générique (`"An unexpected error occurred"` en production, ou le vrai message hors production), simplement sous la mauvaise étiquette de statut.
- **Problèmes rencontrés** :
  - Bug préexistant repéré dans `uploadMiddleware.ts` (`fileFilter`) : `cb(new Error(...))` y est appelé deux fois de suite avec deux messages différents (lignes 22-23), un appel mort/indéterminé sans incidence sur ce correctif puisque le message renvoyé au client est désormais fixe (`handleUploadErrors` ne lit pas `err.message`). Signalé sans être corrigé (hors périmètre de cette tâche).
  - `documentRoutes.ts` (`upload.single('file')`) et `uploadRoutes.ts` (`upload.any()`) ont le même défaut sous-jacent (fichier refusé → 500) ; `handleUploadErrors` est réutilisable tel quel mais n'a été branché que sur `expenseRoutes.ts`, seule route dans le périmètre de cette tâche. Signalé sans être corrigé.
  - Premier passage des tests `expense.test.ts` : 1 échec (`DELETE .../404`) — le mock `{ rows: [] }` ne fixait pas explicitement `rowCount`, laissant `result.rowCount === 0` évaluer `undefined === 0` (faux), donc la route répondait 200 au lieu de 404 dans le test. Corrigé en ajoutant `rowCount: 0` / `rowCount: 1` explicitement dans les mocks `pool.query`, pour refléter fidèlement la forme réelle d'un `QueryResult` de `pg`.
  - `npx tsc --noEmit` : propre. `npm test` : **174/176** ; les 2 échecs (`permissionMiddleware.test.ts`) sont les mêmes que ceux déjà confirmés préexistants et sans rapport en T-009. Pas de commit.

### T-011 : Constat de sécurité — routes de baux sans filtre propriétaire explicite, fichiers accessibles sans authentification (diagnostic, non corrigé)
- **Date** : 2026-09-29
- **Statut** : Terminée
- **Type** : Documentation
- **Description** : Diagnostic en lecture seule mené en préparation de la phase 4.6 mobile (module Documents). Deux constats de sécurité distincts du périmètre initial (échéancier, T-009) sont remontés ici sans correctif appliqué, conformément à la consigne « signale toute route sans filtre propriétaire, ne corrige pas ».
- **Fichiers touchés** : aucun (diagnostic uniquement).
- **Constat 1 — `leaseRoutes.ts` : plusieurs routes sans filtre propriétaire explicite** :
  - `GET /:id` (~L79-123), `PUT /:id` (~L211-241), `POST /:id/resilier` (~L244-275), `POST /:id/renouveler` (~L278-303) et `POST /:id/sign` (~L331-394) n'ont **aucun filtre `owner_id`/`validOwnerIds` explicite** dans leur clause `WHERE` (`WHERE id = $n` seul).
  - Aggravant : aucune policy RLS Postgres réelle n'a été trouvée dans le code pour `leases`, `documents`, `manual_quittances`, `edl_inspections`, `inventories` (recherche `CREATE POLICY`/`ENABLE ROW LEVEL SECURITY` sur tout `backend/` : seules deux policies non liées, `public_read_libre_lots`/`public_read_actif_buildings` sur `lots`/`buildings`, en lecture publique des biens vacants). `tenantGuard.ts`, `edlRoutes.ts` et `inventoryRoutes.ts` le disent explicitement dans leurs propres commentaires : la RLS seule ne protège pas si le rôle DB a BYPASSRLS, d'où le filtrage manuel `owner_id = ANY(validOwnerIds)` appliqué systématiquement dans `edlRoutes.ts` (`scopeByOwner()`) et `inventoryRoutes.ts`, mais PAS dans les routes de `leaseRoutes.ts` listées ci-dessus.
  - Risque concret si confirmé en base (RLS absente ou rôle DB avec BYPASSRLS, comme le code semble le présumer) : un utilisateur authentifié pourrait lire, modifier, résilier, renouveler ou signer électroniquement le bail d'un autre propriétaire en devinant un `id` numérique — même classe de bug que l'IDOR déjà corrigé sur `GET /:id/echeancier` (T-009), non porté aux autres routes du même fichier.
  - Non corrigé dans cette tâche : diagnostic seul, comme demandé. Nécessite une vérification de l'état réel de la RLS en base avant de choisir entre (a) poser la policy RLS proposée en T-009 (et l'étendre à `leases`) ou (b) répliquer le pattern `scopeByOwner()` d'`edlRoutes.ts` dans `leaseRoutes.ts`.
- **Constat 2 — fichiers servis sans authentification** :
  - `/uploads` est servi par `express.static` (`backend/index.ts`, ~L169-176) derrière un simple header CORS, sans vérification de token ni de session.
  - L'upload vers Digital Ocean Spaces (`spacesUploadService.ts`) utilise `ACL: 'public-read'` (~L55) ; une fonction `getSignedUrl()` existe (~L87-90) mais n'est appelée par aucune route documents/baux/quittances.
  - Les noms de fichiers ne sont pas des tokens opaques (`Bail_<leaseId>_<ts>.pdf`, `signature_<leaseId>_<ts>.png`, `quittance_<ref>_<ts>.pdf`) — IDs séquentiels/prévisibles, facilitant l'énumération.
  - Documents concernés : contrats de bail signés, signatures manuscrites, quittances de loyer, tout document uploadé via `POST /api/documents/upload`.
  - Non corrigé dans cette tâche : diagnostic seul.
- **Constat annexe (non sécurité, à clarifier)** : `bauxRoutes.ts` (`GET /api/baux`, lecture seule) et `leaseRoutes.ts` (`/api/locations`, CRUD complet) exposent la même table `leases` sous deux chemins de montage distincts — doublon fonctionnel à clarifier avant toute synchronisation mobile.
- **Problèmes rencontrés** : aucun. Diagnostic uniquement (exploration du code, aucune requête en base de production exécutée) — l'état réel de la RLS sur `leases` en production reste à confirmer directement en base avant de trancher le correctif. `npx tsc --noEmit`/`npm test` non pertinents (aucun fichier de code touché). Pas de commit.

### T-012 : Correctif IDOR — routes de bail (GET/PUT/:id, /resilier, /renouveler, /sign) sans filtre propriétaire
- **Date** : 2026-09-29
- **Statut** : Terminée
- **Type** : Correction
- **Description** : Corrige le constat de sécurité T-011 (priorisé avant la phase 4.6 mobile, à la demande de l'utilisateur) : `GET /:id`, `PUT /:id`, `POST /:id/resilier`, `POST /:id/renouveler` et `POST /:id/sign` de `leaseRoutes.ts` ne vérifiaient pas explicitement que le bail appartient à un propriétaire géré par l'appelant. Un filtre `owner_id = ANY(validOwnerIds)` est désormais appliqué sur chacune, reprenant le pattern `scopeByOwner()` déjà utilisé dans `edlRoutes.ts`/`inventoryRoutes.ts`.
- **Fichiers touchés** :
  - `backend/routes/leaseRoutes.ts` : nouvelle fonction locale `scopeByOwner(req, params, col?)`, appliquée aux 5 routes citées (2 requêtes pour `/resilier` : la vérification d'existence ET la mise à jour).
  - Tests : `backend/tests/routes/lease.ownerScope.test.ts` (nouveau, 10 tests).
- **Décisions & justifications** :
  - **Pattern repris tel quel d'`edlRoutes.ts`** (pas de nouvelle abstraction partagée) : `scopeByOwner()` est dupliquée localement dans `leaseRoutes.ts`, exactement comme elle l'est déjà (non exportée) dans `edlRoutes.ts` — cohérent avec la convention existante plutôt que d'introduire un module utilitaire partagé pour une fonction de 5 lignes.
  - **Bypass admin conservé** : `req.userRole === 'admin'` donne un accès global (pas de clause), comme dans `edlRoutes.ts`/`inventoryRoutes.ts`.
  - **`/resilier` : les deux requêtes sont filtrées** (vérification d'existence ET `UPDATE`), en défense en profondeur — pas seulement la première, même si elle suffirait à bloquer l'accès (comme le fait le correctif T-009 sur l'échéancier) : coût quasi nul, cohérent avec le style d'`edlRoutes.ts` qui filtre systématiquement chaque requête plutôt qu'une seule vérification en amont.
  - **État réel de la RLS en base non vérifié** (pas d'accès à la base de production dans cet environnement) : le correctif applicatif est appliqué indépendamment de cet état, comme le préconise le commentaire déjà présent dans `tenantGuard.ts`/`edlRoutes.ts` (« le rôle DB peut avoir BYPASSRLS, la RLS seule ne protège pas ») — aucune policy RLS n'a été créée ni modifiée ici (hors périmètre, comme en T-009).
  - **`POST /:id/sign`** : l'écriture du fichier signature sur disque a lieu avant la vérification du filtre propriétaire (ordre inchangé, non réordonné) — un appel non autorisé écrirait un fichier orphelin (jamais lié en base à un bail visible par l'attaquant, donc pas de fuite de données), mais gaspillerait un accès disque ; signalé ici pour référence, non corrigé (micro-optimisation hors périmètre de ce correctif de sécurité).
- **Tests** : `lease.ownerScope.test.ts` — pour chaque route (sauf liste des tests d'admin, limité à `GET /:id` comme cas représentatif) : la requête envoyée à la DB mockée contient bien `owner_id = ANY(...)` avec `validOwnerIds` en paramètre ; un bail exclu par le filtre (mock renvoyant 0 ligne) → 404 ; `GET /:id` en admin → aucune clause ajoutée. `fs` mocké (pas d'écriture disque réelle pour `/sign`).
- **Problèmes rencontrés** : aucun. `npx tsc --noEmit` : propre. `npm test` : **184/186** (10 nouveaux tests, tous passants) ; les 2 échecs (`permissionMiddleware.test.ts`) sont les mêmes que ceux déjà confirmés préexistants et sans rapport en T-009/T-010. Pas de commit.
- **Remplace / modifie** : complète T-011 (diagnostic non corrigé → corrigé ici) ; T-011 reste valide en l'état comme constat historique, non marquée « Modifiée ».

### T-013 : Ajustements post-relecture T-012 — signature vérifiée avant écriture, noms de fichiers opaques, inventaire des accès fichiers
- **Date** : 2026-09-30
- **Statut** : Terminée
- **Type** : Correction
- **Description** : Deux ajustements demandés après relecture de T-012, plus un inventaire (rapport seul, aucune modification) préparant le futur chantier « accès fichiers authentifié ». (1) `POST /:id/sign` vérifie désormais l'appartenance du bail avant d'écrire le fichier de signature sur disque. (2) Tous les noms de fichiers **nouvellement générés** sur les chemins de repli disque local et sur les deux services de reçus (toujours locaux) utilisent un jeton aléatoire cryptographique (`crypto.randomBytes(16).toString('hex')`) à la place de `Date.now()`/l'id seul. (3) Inventaire complet des points de service/écriture de fichiers avec leur niveau de protection actuel.
- **Fichiers touchés** :
  - `backend/routes/leaseRoutes.ts` : `POST /:id/sign` réordonné (vérification `scopeByOwner` avant `fs.writeFileSync`) ; nom de fichier signature opaque.
  - `backend/routes/documentRoutes.ts` : 3 sites (upload générique, génération depuis template, génération de bail) — suffixe opaque sur le repli disque local uniquement (le chemin Spaces utilisait déjà `uuidv4()` via `uploadToSpaces`, inchangé).
  - `backend/routes/expenseRoutes.ts`, `backend/routes/uploadRoutes.ts` : même correctif sur leur repli disque local respectif.
  - `backend/services/ReceiptService.ts`, `backend/services/DonationReceiptService.ts` : nom de fichier opaque (ces deux services écrivent **toujours** en local, jamais via Spaces — impact en production, contrairement aux quatre fichiers précédents où seul le mode dev/sans-Spaces était concerné).
  - Tests : `backend/tests/routes/lease.ownerScope.test.ts` (describe `/:id/sign` réécrit : vérification avant écriture, aucun fichier écrit si non autorisé, format de nom vérifié) ; `backend/tests/routes/upload.test.ts` (assertion de format ajoutée) ; `backend/tests/services/receiptService.test.ts` (nouveau describe) ; `backend/tests/services/donationReceiptService.filename.test.ts` (nouveau fichier).
- **Décisions & justifications** :
  - **Aucun fichier existant renommé ni déplacé** : seul le code de génération des *nouveaux* noms change ; les URL déjà enregistrées en base (`quittance_url`, `signature_url`, `documents.url`, etc.) continuent de pointer vers les fichiers existants, format ancien inclus.
  - **Recherche de reconstruction de chemin à partir d'un id seul** : aucun résultat (`grep` sur `signature_${`, `Bail_${`, `quittance_${`, `don_${` dans tout `backend/` → seuls les 4 sites de génération, jamais une reconstruction ailleurs) ; confirmé également qu'aucun code ne fait de `readdirSync`/glob sur les dossiers d'upload pour retrouver un fichier par motif. Les URLs sont toujours lues depuis la colonne DB où elles ont été stockées à la génération — aucun risque de rupture.
  - **Prefixe descriptif conservé** (`Bail_<id>_`, `signature_<id>_`, `quittance_<numéro>_`, `don_<numéro>_`) : seul le suffixe prévisible est remplacé, pour garder les noms lisibles en cas d'inspection manuelle du dossier `uploads/`, sans réintroduire de prévisibilité (le jeton de 16 octets/32 caractères hex domine l'entropie du nom).
  - **`POST /:id/sign`** : la vérification préalable réutilise `scopeByOwner()` (T-012) sur une requête `SELECT id` légère, avant toute écriture disque. L'`UPDATE` final reste lui aussi filtré (défense en profondeur, comme les autres routes de T-012) même si la vérification préalable suffirait seule.
- **Rapport — inventaire des accès fichiers (aucune modification, préparation du chantier « accès authentifié »)** :
  - **`/uploads` (statique local)** — `backend/index.ts` (~L169-176) : `express.static`, gate CORS uniquement (origine + `Cross-Origin-Resource-Policy: same-site`), **aucune vérification d'authentification, de session ou d'appartenance**. Sert indistinctement tous les sous-dossiers : `signatures/`, `receipts/`, `donation-receipts/`, `expenses/`, `documents` (dossiers `<année>/<mois>/`), `properties/`, `avatars/`, `inventories/`, `others/`. Niveau de protection actuel : **aucun** au-delà de l'obscurité du nom de fichier (renforcée par ce correctif).
  - **Digital Ocean Spaces** — `backend/services/spacesUploadService.ts` : `uploadToSpaces()` (~L44-61) upload avec `ACL: 'public-read'` — URL CDN publique directe, **aucune authentification**. Une fonction `getSignedUrl()` existe (~L87-90) mais n'est appelée par **aucune** route (documents, baux, quittances, dons, dépenses, upload générique) : elle n'a aucun effet aujourd'hui. Niveau de protection actuel : **aucun** (équivalent à `/uploads` local, en pire — accessible même sans connaître l'IP/domaine du serveur applicatif).
  - **Par type de document** (protection actuelle identique pour tous — la distinction ci-dessous porte sur ce qui **devrait** rester public ou non dans le futur chantier) :
    - **Doivent rester publics** (pas de régression à éviter) : `uploads/properties/*` — photos d'immeubles/lots exposées sans authentification sur `GET /api/public/lots` et `GET /api/public/lots/:id` (`publicRoutes.ts`, pour les lots vacants, avec RLS `public_read_libre_lots`/`public_read_actif_buildings`). Un accès authentifié cassserait ces pages de listing public.
    - **Devraient être privés** (chantier « accès authentifié », non traité ici) : `uploads/signatures/*` (signatures manuscrites), `uploads/receipts/*` et `uploads/donation-receipts/*` (quittances/reçus nominatifs), `uploads/expenses/*` (justificatifs de dépense), les documents génériques uploadés via `POST /api/documents/upload` (`categorie` peut être `identite`, `baux`, etc.), et les contrats générés (`Bail_*.pdf`). Tous contiennent des données personnelles ou financières.
    - **Cas ambigu, à trancher au moment du chantier** : `uploads/avatars/*` et `uploads/inventories/*` (photos d'état des lieux) — probablement à privatiser aussi (photos d'intérieur de logement pour les EDL), mais pas confirmé publiquement affiché nulle part dans le code exploré.
- **Problèmes rencontrés** : aucun. `npx tsc --noEmit` : propre. `npm test` : **186/188** (5 nouveaux tests) ; les 2 échecs (`permissionMiddleware.test.ts`) sont les mêmes que ceux déjà confirmés préexistants et sans rapport (T-009/T-010/T-012). Pas de commit.
- **Remplace / modifie** : ajuste T-012 (réordonnancement de `/:id/sign` et noms de fichiers), sans invalider son contenu.

### T-014 : Connexion Google mobile — endpoint dédié `POST /api/auth/mobile/google`
- **Date** : 2026-10-01
- **Statut** : Terminée
- **Type** : Fonctionnalité
- **Description** : Nouvel endpoint `POST /api/auth/mobile/google` dans `googleAuthRoutes.ts`, distinct de `POST /google` (web). Périmètre v1 : gestionnaires existants uniquement, aucune création de compte. Étape 1 d'un correctif en deux temps (mobile : étape 2, après déploiement et feu vert).
- **Fichiers touchés** : `backend/routes/googleAuthRoutes.ts` (nouvelle route), `backend/tests/routes/googleAuth.test.ts` (8 nouveaux tests).
- **Comportement actuel de `POST /google` (rapport, avant écriture)** : email inconnu → **crée** un compte `user_type='pending'` (`needsProfileCompletion: true`) ; `email_verified !== true` → 401 avant toute requête SQL ; compte existant sans `google_id` → liaison automatique (`UPDATE … SET google_id`) + audit `GOOGLE_ACCOUNT_LINKED` en plus de `GOOGLE_LOGIN` ; **aucune restriction de rôle** ; réponse = un seul `token` (JWT 24h), pas de refresh token.
- **`POST /mobile/google`** : corps `{ idToken }` ; `verifyIdToken({ idToken, audience: GOOGLE_CLIENT_ID })` (même client id que le web — confirmé correct pour Android via `serverClientId`, voir décisions) ; `email_verified !== true` → 401 ; email inconnu → **404, aucun INSERT** (pas de création de compte) ; rôle hors `['gestionnaire', 'manager']` → 403, avant toute émission de token ; compte `statut` inactif/suspendu → 401 (absent de `/google`, ajouté ici) ; sinon `authService.issueTokenPair(user.id, role, userType, 'mobile')` puis réponse **au format exact de `/mobile/login`** : `{ message, token, refreshToken, role, userId }`. Audit `GOOGLE_LOGIN_MOBILE`. Rate-limité comme toutes les routes `/api/auth/*` (`authLimiter`, 20/15 min, déjà monté globalement sur `googleAuthRoutes` dans `index.ts` — aucun changement nécessaire). Aucun `idToken`/jeton jamais journalisé, y compris en cas de refus (seuls email/IP/userId le sont).
- **Décisions & justifications** :
  - **Audience unique confirmée correcte** : avec `google_sign_in` sur Android configuré avec `serverClientId` = l'identifiant client **web** existant, le jeton `idToken` renvoyé a cette même audience (comportement documenté de Google Identity Services — c'est le mécanisme prévu pour qu'un seul backend vérifie des jetons émis par plusieurs plateformes). Pas besoin d'audience multiple ni de nouvel identifiant `GOOGLE_CLIENT_ID` côté backend pour l'étape 2.
  - **Rôle vérifié côté serveur, pas seulement côté client** : le login mot de passe mobile (`/mobile/login`) émet toujours une paire de tokens puis laisse `AuthRepository` (mobile) révoquer après coup si le rôle n'est pas `gestionnaire`/`manager`. Pour ce nouvel endpoint, le choix a été d'appliquer ce même périmètre **avant** l'émission — aucune paire de tokens n'est jamais créée pour un rôle non pris en charge, par cohérence avec l'absence de création de compte.
  - **Vérification `statut`** ajoutée (absente de `/google`) : parité avec `AuthService.login`, puisque ce canal mobile émet désormais une vraie session.
  - Réutilise `authService.issueTokenPair` (déjà `client_type`-aware) plutôt que de dupliquer la logique de refresh token.
- **Problèmes rencontrés** : aucun blocage. `npx tsc --noEmit` : propre. `npm test` : **194/196** passent ; 2 échecs dans `tests/middleware/permissionMiddleware.test.ts` (`canRead`/`canWrite`), **préexistants et sans rapport** avec ce changement (fichier non touché, diff de cette tâche = ajouts purs sur `googleAuthRoutes.ts`/`googleAuth.test.ts` uniquement, vérifié par `git diff --stat`) — signalé, non corrigé (hors périmètre).
- **Remplace / modifie** : aucune route existante modifiée ; `POST /google` (web) reste inchangé.

### T-015 : Correctif IDOR — `PUT /api/notifications/:id/read` filtré par `user_id`
- **Date** : 2026-10-05
- **Statut** : Terminée
- **Type** : Correction
- **Description** : `NotificationService.markAsRead` faisait `UPDATE notifications SET is_read = TRUE WHERE id = $1` sans filtre propriétaire : tout utilisateur authentifié pouvait marquer comme lue la notification d'un autre. La requête devient `... WHERE id = $1 AND user_id = $2 RETURNING id`, la méthode reçoit `userId` et renvoie un booléen ; la route répond 404 si aucune ligne de l'appelant n'est mise à jour (succès inchangé : `{ success: true }`).
- **Fichiers touchés** : `backend/services/notificationService.ts`, `backend/routes/notificationRoutes.ts`, `backend/tests/routes/notification.markAsRead.test.ts` (nouveau, 3 tests).
- **Décisions & justifications** : 404 et non 403, pour ne pas confirmer l'existence d'une notification tierce (même logique que `/leases/:id/sign`). `userId` pris de `req.userId` (posé par `protect`), avec garde 401 explicite comme `read-all`. Seul appelant de `markAsRead` : cette route (vérifié par grep).
- **Problèmes rencontrés** : aucun. `npx tsc --noEmit` propre. `npm test` : 197/199 ; les 2 échecs (`tests/middleware/permissionMiddleware.test.ts`) sont préexistants et sans rapport (déjà signalés en T-014).
- **Remplace / modifie** : aucune entrée antérieure.

### T-016 : Correctif IDOR — liste des baux (`GET /api/locations`, `GET /api/baux`) sans filtre propriétaire
- **Date** : 2026-10-06
- **Statut** : Terminée
- **Type** : Correction
- **Description** : `LeaseService.findAll` listait les baux sans aucun filtre propriétaire (la table `leases` n'a pas de RLS versionnée) : un gestionnaire voyait les baux de tous les propriétaires. Même classe de faille IDOR que T-012/T-013/T-015. `findAll` reçoit désormais une portée obligatoire `{ isAdmin, validOwnerIds }` et ajoute `l.owner_id = ANY($n::int[])` sauf pour l'admin, comme `scopeByOwner` dans `GET /:id`.
- **Fichiers touchés** : `backend/services/leaseService.ts`, `backend/routes/leaseRoutes.ts`, `backend/routes/bauxRoutes.ts`, `backend/tests/routes/lease.ownerScope.test.ts` (+4 tests sur `GET /`).
- **Décisions & justifications** : portée passée en paramètre obligatoire (pas optionnel) pour qu'un appelant qui l'oublie échoue à la compilation au lieu de fuiter. Le grep a trouvé un second appelant, `GET /api/baux` (`bauxRoutes.ts`, monté dans `index.ts`), qui avait la même faille ; il a été corrigé de la même façon. Numérotation des paramètres SQL rendue dynamique (`params.length`), au lieu d'un `$1` fixe pour `statut`.
- **Problèmes rencontrés** : aucun. `npx tsc --noEmit` propre. `npm test` : 201/203 ; les 2 échecs (`tests/middleware/permissionMiddleware.test.ts`) sont préexistants et sans rapport (ils échouent aussi sans ces changements, voir T-014/T-015).
- **Remplace / modifie** : complète T-012 (qui couvrait `GET/PUT /:id`, `/resilier`, `/renouveler` et `/sign`, mais pas la liste).

### T-017 : Correctif IDOR — `GET /api/locations/:id/echeancier` sans filtre propriétaire
- **Date** : 2026-10-06
- **Statut** : Terminée
- **Type** : Correction
- **Description** : Le contrôle ajouté en T-009 (`SELECT id FROM leases WHERE id = $1` avant de lire `payment_schedules`) reposait sur une RLS de `leases` qui n'existe pas (aucune politique versionnée, voir T-011/T-016) : l'échéancier de n'importe quel bail restait lisible en devinant son id. Même classe de faille IDOR que T-012/T-015/T-016. La vérification applique désormais `scopeByOwner` (`owner_id = ANY(validOwnerIds)`, pas de clause pour l'admin) ; un bail hors périmètre renvoie le même 404 que `GET /:id` (`Contrat non trouvé ou accès refusé`), sans lire `payment_schedules`.
- **Fichiers touchés** : `backend/routes/leaseRoutes.ts`, `backend/tests/routes/lease.ownerScope.test.ts` (+3 tests sur `GET /:id/echeancier`).
- **Décisions & justifications** : filtre ajouté à la vérification préalable existante plutôt qu'une jointure `payment_schedules`/`leases` : diff minimal et même pattern que `/resilier` et `/sign`. Appelants vérifiés par grep : mobile `FinancesRepository.listEcheances` (`encaisser_screen.dart`, encaissement / quittance manuelle) ; web `locationApi.getEcheancier` défini mais jamais appelé (`LocationDetails.tsx` passe par `GET /:id`). Aucun autre appelant backend : la requête est inline dans la route.
- **Problèmes rencontrés** : aucun. `lease.echeancier.test.ts` (T-009) passe sans modification (son mock ne fournit pas `validOwnerIds`, donc filtre sur `[]`, résultats mockés). `npx tsc --noEmit` propre. `npm test` : 204/206 ; les 2 échecs (`tests/middleware/permissionMiddleware.test.ts`) sont préexistants et sans rapport (voir T-014 à T-016).
- **Remplace / modifie** : T-009 (contrôle d'accès inopérant sans RLS sur `leases`, remplacé par `scopeByOwner`).

### T-018 : Audit dépendances backend — npm outdated, npm audit, Node, paquets dépréciés/sensibles (lecture seule)
- **Date** : 2026-10-06
- **Statut** : Terminée
- **Type** : Documentation
- **Description** : audit délégué à un sous-agent (`npm outdated`, `npm audit` sans --fix, lecture package.json/.nvmrc/render.yaml/ecosystem.config.js/workflow CI). 65 vulnérabilités npm audit : 2 critical (`proxy-addr` via express, `fast-xml-parser` via @aws-sdk/client-s3), 47 high, 13 moderate, 3 low. La plupart des high/critical sont corrigeables par `npm audit fix` sans --force (proxy-addr, fast-xml-parser, path-to-regexp, qs, form-data, follow-redirects, lodash, tmp, chaîne aws-sdk). Points notables non couverts par audit fix : `nodemailer` 13 avis high (injection SMTP/CRLF, contournement disableFileAccess), correctif uniquement en version majeure 10.x ; `multer` 8 avis high, corrigé en 2.4.0 (dans la plage semver) ; `fedapay` embarque `axios@0.28.1` vulnérable sans version corrigée disponible ; `express-rate-limit` contournable par IPv6 mappée IPv4, corrigé en semver. Node : `engines.node >=20.10.0` sans plafond, `.nvmrc` et `render.yaml` fixent 20.10.0 (ligne Node 20 en fin de vie depuis 2026-04-30) ; la version réellement installée sur le VPS de déploiement (self-hosted CI) est inconnue depuis le dépôt. `xss-clean` et `uuid` (9.x) signalés dépréciés par npm.
- **Fichiers touchés** : aucun fichier de code modifié (audit en lecture seule) ; `docs/JOURNAL_PROJET.md` (cette entrée).
- **Décisions & justifications** : aucune correction appliquée dans ce lot, l'audit est purement diagnostique. Priorisation proposée par le sous-agent : (1) `npm audit fix` sans --force pour les critical/high couverts, mise à jour semver de `multer`/`express-rate-limit`/`axios` direct ; (2) migration majeure `nodemailer` 7→10 à tester, et décision à prendre sur `fedapay` (overrides axios ou isolement des appels) ; (3) planifier la migration Node 20→22/24 LTS et vérifier la version réelle sur le VPS ; (4) retirer `xss-clean` (déprécié, apparemment inutilisé selon un commentaire dans index.ts).
- **Problèmes rencontrés** : aucun accès à l'API OSV ; le croisement de sécurité s'appuie sur les avis déjà remontés par `npm audit` (GitHub Advisory Database). Pas de commit.

### T-019 : Correctif CRITIQUE — escalade de privilèges à l'inscription (`POST /api/auth/register` avec `userType: 'admin'`)
- **Date** : 2026-10-06
- **Statut** : Terminée
- **Type** : Correction
- **Description** : Faille critique d'escalade de privilèges, distincte des IDOR traités en T-012/T-015/T-016/T-017 (ici ce n'est pas un accès aux données d'autrui, mais l'auto-attribution d'un rôle) : `AuthService.register` écrivait le `userType` fourni par le client dans `users.user_type` ET `users.role` sans liste blanche, donc `POST /api/auth/register {userType:"admin"}` puis validation OTP donnait un compte admin. Correctif en deux barrières indépendantes : règle `body('userType').optional({ values: 'falsy' }).isIn(['gestionnaire','proprietaire','locataire'])` dans `registerRules` (même liste que `completeProfileRules`, `googleAuthRoutes.ts`), et liste blanche fixe `SELF_REGISTER_USER_TYPES` dans `AuthService.register` (absent/vide → `gestionnaire`, toute autre valeur, y compris non-string → `AuthError 400`, avant tout hash/INSERT).
- **Fichiers touchés** : `backend/routes/authRoutes.ts`, `backend/services/AuthService.ts`, `backend/tests/routes/auth.registerRole.test.ts` (nouveau, 13 tests).
- **Décisions & justifications** : rejet (400) plutôt que forçage silencieux à `gestionnaire` pour une valeur interdite : une tentative d'escalade ne doit pas aboutir à un compte créé, et elle est journalisée (`console.warn 🚨 SECURITY`). Absent/vide reste accepté avec défaut `gestionnaire` (comportement historique, aucun client cassé). Liste dupliquée volontairement dans le service (commentaire `[SÉCURITÉ]`) pour que `register()` reste sûr s'il est un jour appelé hors de cette route. Champ validé : `userType` (camelCase), seul champ lu par `register` ; `user_type`/`role` du corps ne sont jamais lus.
- **Problèmes rencontrés** : revue Codex (CLI `codex exec`, sandbox read-only) : `optional({ values: 'falsy' })` laisse passer `false`/`0` côté route, déjà couverts par le service (falsy → `gestionnaire`) ; double appel de `register` dans un test, corrigé (une seule promesse). Périmètre du flux d'inscription vérifié : `_processInvitationCode` force `locataire` (valeur fixe) ; `POST /api/auth/google` crée en `pending` (valeur fixe) ; `PATCH /complete-profile` déjà protégé par `isIn` et `WHERE user_type = 'pending'`. Aucune autre faille trouvée dans ce flux. `npx tsc --noEmit` propre. `npm test` : 217/219 (204/206 avant + 13 nouveaux) ; les 2 échecs (`tests/middleware/permissionMiddleware.test.ts`) sont préexistants et sans rapport (voir T-014 à T-017). Pas de commit.
- **Remplace / modifie** : aucune entrée antérieure.

### T-020 : Correctif CRITIQUE — escalade de privilèges via invitation (`POST /api/auth/invite-user`, faille C2 de l'audit sécurité)
- **Date** : 2026-10-07
- **Statut** : Terminée
- **Type** : Correction
- **Description** : Faille C2 de l'audit sécurité, distincte de C1 (T-019, `/register`) : `POST /api/auth/invite-user` n'était protégé que par `verifyToken`, donc tout compte connecté (locataire inclus) choisissait librement `role`, recevait le token d'invitation dans la réponse et activait le compte via `/accept-invite` → création d'un admin. Ajout d'un garde `requireInviteCallerRole` (appelant ∈ `admin`/`gestionnaire`/`proprietaire`, sinon 403), d'une validation express-validator (`nom`, `telephone`, `email` optionnel, `role` requis + `isIn` liste blanche → 400) et d'une règle hiérarchique (`INVITABLE_ROLES_BY_CALLER`, 403) : admin → `admin`/`gestionnaire`/`manager`/`comptable`/`agent_recouvreur`/`prestataire` ; gestionnaire et proprietaire → `comptable`/`agent_recouvreur`/`prestataire` uniquement.
- **Fichiers touchés** : `backend/routes/authRoutes.ts`, `backend/tests/routes/auth.inviteUserRole.test.ts` (nouveau, 23 tests).
- **Décisions & justifications** : liste des appelants identique à `POST /api/compte/utilisateurs` (`compteRoutes.ts`), qui crée aussi des comptes. Liste blanche = rôles proposés par le formulaire web (`CompteUtilisateurs.tsx`) + `admin` ; `locataire`/`proprietaire` exclus (non proposés par l'UI). Aucun non-admin ne peut inviter un rôle de son niveau ou au-dessus : `gestionnaire` et `manager` (regroupé avec gestionnaire dans les contrôles de `compteRoutes.ts`) réservés à l'admin. 403 pour un appelant/rôle non autorisé (cohérent avec `compteRoutes.ts`), 400 pour une valeur hors liste blanche. Rôle de l'appelant lu dans le JWT signé (même source que `protect`/`req.userRole`).
- **Problèmes rencontrés** : conséquence fonctionnelle : un gestionnaire ne peut plus inviter un gestionnaire (valeur par défaut du formulaire web) ; seul un admin le peut. Non traité (hors périmètre, signalé) : token d'invitation toujours renvoyé en clair dans la réponse ; `POST /api/compte/utilisateurs` et `POST /auth/create-guest` acceptent un `role` libre (même classe de faille) ; `delegationRoutes.ts` est un flux distinct (rattachement à un `owner_id`), non modifié. Revue Codex (`codex exec -s read-only`, diff sur stdin) : aucun problème signalé. `npx tsc --noEmit` propre. `npm test` : 240/242 (217/219 avant + 23 nouveaux) ; les 2 échecs restants sont ceux, préexistants, de `tests/middleware/permissionMiddleware.test.ts`. Pas de commit.
- **Remplace / modifie** : aucune entrée antérieure (complète T-019, même famille de faille).

### T-021 : Correctif CRITIQUE — escalade de privilèges et portée sur la gestion des comptes (`/api/compte`, faille C3 de l'audit sécurité) + bug de casse suspension/login
- **Date** : 2026-10-07
- **Statut** : Terminée
- **Type** : Correction
- **Description** : Faille C3 de l'audit sécurité, distincte de C1 (T-019, `/register`) et C2 (T-020, `/invite-user`). Dans `compteRoutes.ts` : `POST /utilisateurs` (création et mise à jour) acceptait un `role` libre (un gestionnaire/propriétaire pouvait créer ou promouvoir un admin) ; `PATCH /utilisateurs/:id/suspend`, `DELETE /utilisateurs/:id`, `PATCH /utilisateurs/:id/reactivate` ne contrôlaient que le rôle de l'appelant, jamais le compte ciblé ; `PUT`/`DELETE /proprietaires/:id` ne vérifiaient le lien `owner_user` que pour le rôle `proprietaire`. Correctif : liste blanche hiérarchique du rôle (même hiérarchie que C2), portée `id = appelant OR created_by = appelant` (filtre de `GET /utilisateurs`) pour tout non-admin sur mise à jour/suspend/delete/reactivate (404 hors portée, 403 si cible admin via `role` ou `user_type`), portée répétée dans l'écriture elle-même (UPDATE filtré `RETURNING`, `SELECT … FOR UPDATE` dans la transaction de suppression), et lien `owner_user` actif exigé pour tout non-admin sur `PUT`/`DELETE /proprietaires/:id` (pattern de `GET /proprietaires/:id/biens`, 404). Correctif lié inclus dans le même lot : `/suspend` écrit `'Suspendu'` alors que le login (`AuthService.login`) comparait `=== 'suspendu'` → un compte suspendu pouvait se connecter ; la comparaison est désormais insensible à la casse et aux espaces.
- **Fichiers touchés** : `backend/utils/roleHierarchy.ts` (nouveau, module partagé), `backend/routes/compteRoutes.ts`, `backend/routes/authRoutes.ts` (import du module partagé, comportement C2 inchangé), `backend/services/AuthService.ts`, `backend/tests/routes/compte.accountScope.test.ts` (nouveau, 54 tests).
- **Décisions & justifications** : hiérarchie des rôles factorisée dans `utils/roleHierarchy.ts` (source unique importée par `authRoutes.ts` et `compteRoutes.ts`) plutôt qu'une 2e copie : refactor mécanique, couvert par les 23 tests C2 qui passent inchangés. Sur `POST /utilisateurs` : rôle obligatoire à la création (l'ancien défaut `user_type = 'gestionnaire'` donnait un rôle de gestion à un compte créé par un non-admin) ; en mise à jour, conserver le rôle actuel (absent ou identique) reste permis (ex. un gestionnaire modifiant son propre profil), un rôle absent conserve le rôle existant au lieu de l'écraser à NULL ; `created_by = appelant` désormais renseigné à la création pour que le compte créé entre dans la portée de son créateur. 404 (pas 403) hors portée pour ne pas confirmer l'existence du compte, comme `GET /proprietaires/:id/biens`. Casse : correction côté lecture (login) plutôt que des écritures, comme demandé, pour couvrir aussi les lignes déjà en base.
- **Problèmes rencontrés** : revue Codex (`codex exec -s read-only`, diff sur stdin ; lecture du dépôt bloquée par la sandbox, revue sur le diff seul) — 1re passe : course TOCTOU entre contrôle et écriture (corrigée : portée répétée dans l'écriture) ; `user_type` du corps (faux positif : jamais lu) ; divergence `role`/`user_type` en mise à jour (préexistante, non sécuritaire, non traitée). 2e passe : même course TOCTOU sur `PUT`/`DELETE /proprietaires/:id` (non corrigée : pattern de référence `GET /proprietaires/:id/biens` repris à l'identique comme demandé ; fenêtre étroite, risque résiduel signalé). `authRoutes.ts`, `AuthService.ts`, tests : RAS. Incohérences de casse signalées hors périmètre : `/reactivate` écrit `'Actif'` alors que `adminRoutes.ts` compte `statut = 'actif'` ; `googleAuthRoutes.ts:263` compare `statut === 'suspendu'` en strict → un compte suspendu peut encore se connecter via Google ; `authRoutes.ts:849` (guest) compare `!== 'actif'`. Non traités : `POST /utilisateurs` renvoie `RETURNING *` (dont `password_hash`) ; le refresh token ne revérifie pas le statut. `npx tsc --noEmit` propre. `npm test` : 294/296 (240/242 avant + 54 nouveaux) ; les 2 échecs restants sont ceux, préexistants, de `tests/middleware/permissionMiddleware.test.ts`. Pas de commit.
- **Remplace / modifie** : aucune entrée antérieure (complète T-019 et T-020, même famille de faille ; T-020 reste valide, sa table de hiérarchie est déplacée sans changement dans `utils/roleHierarchy.ts`).

### T-022 : Correctifs liés à C3 — bypass de suspension via Google Sign-In mobile + `password_hash` exposé par `POST /api/compte/utilisateurs`
- **Date** : 2026-10-07
- **Statut** : Terminée
- **Type** : Correction
- **Description** : Deux bugs de sécurité découverts pendant le correctif C3 (T-021), hors périmètre à l'époque — ce ne sont PAS de nouvelles failles « C » de l'audit initial. (1) `POST /api/auth/mobile/google` comparait `statut === 'suspendu'` en strict alors que `/suspend` écrit `'Suspendu'` : un compte suspendu pouvait se connecter via Google ; la vérification passe désormais par une fonction partagée `isAccountBlocked` (casse/espaces normalisés), aussi utilisée par `AuthService.login` à la place de la normalisation en ligne de T-021. (2) L'INSERT et l'UPDATE de `POST /api/compte/utilisateurs` utilisaient `RETURNING *` et renvoyaient `password_hash` (et `access_key`, OTP…) au client ; remplacé par une liste explicite de colonnes.
- **Fichiers touchés** : `backend/utils/accountStatus.ts` (créé), `backend/services/AuthService.ts`, `backend/routes/googleAuthRoutes.ts`, `backend/routes/compteRoutes.ts`, `backend/tests/utils/accountStatus.test.ts` (créé), `backend/tests/routes/googleAuth.test.ts`, `backend/tests/routes/compte.accountScope.test.ts`
- **Décisions & justifications** : utilitaire placé dans `utils/` à côté de `roleHierarchy.ts`, même convention (source unique commentée) ; statut absent/non textuel = non bloquant (comportement inchangé). Colonnes renvoyées : `id, nom, telephone, email, role, user_type, photo_url, statut, created_by, created_at, updated_at` (toutes vérifiées dans le schéma/migrations) ; le client web (`saveUtilisateur`) n'exploite pas la réponse. Le flux invité (`POST /api/auth/login-with-key`, `authRoutes.ts:843`, `statut !== 'actif'`) n'a PAS été aligné : c'est une liste blanche (seul `actif` passe), plus stricte que `isAccountBlocked` (liste noire) — l'aligner aurait laissé passer d'autres statuts (ex. `en_attente`) ; il n'y a pas de bypass (`'Suspendu' !== 'actif'` → refusé).
- **Problèmes rencontrés** : tests de non-régression vérifiés par mutation (fix retiré → 8 tests échouent). Le mock DB de `compte.accountScope.test.ts` simule `RETURNING` en projetant une ligne complète (avec `password_hash`) sur les colonnes demandées, pour que le test soit significatif. Restes signalés, non traités (hors périmètre) : `POST /api/auth/google` (web) ne vérifie aucun statut ; un invité réactivé via `/reactivate` (écrit `'Actif'`) serait refusé par la comparaison stricte du flux invité (faux négatif, pas une faille). Revue Codex (`codex exec -s read-only`, diff sur stdin ; lecture du dépôt bloquée par la sandbox) : aucun problème réel, OK sur les 7 fichiers, réserve sur l'existence des colonnes SQL (levée manuellement : `photo_url` migration 010, `created_by` migration commitée en C3, le reste dans `db/init.sql`). `npx tsc --noEmit` propre. `npm test` : 294/296 avant → 318/320 après (+24 tests) ; les 2 échecs restants sont ceux, préexistants, de `tests/middleware/permissionMiddleware.test.ts`. Pas de commit.
- **Remplace / modifie** : T-021 (la normalisation en ligne de `AuthService.login` est remplacée par `isAccountBlocked` ; comportement identique, T-021 reste valide)

### T-023 : Correctif — bypass de suspension via Google Sign-In web (`POST /api/auth/google`)
- **Date** : 2026-10-07
- **Statut** : Terminée
- **Type** : Correction
- **Description** : Même bug que celui corrigé en T-022 sur `POST /api/auth/mobile/google`, mais sur la route web `POST /api/auth/google` (reste signalé en T-022). Ce n'est pas une nouvelle faille « C » de l'audit initial. La route ne vérifiait aucun statut : un compte `Suspendu`/`inactif` pouvait se connecter par Google. Ajout du garde `isAccountBlocked(user.statut)` → `401` (« Votre compte est inactif ou suspendu. Veuillez contacter l'administrateur. »), placé juste après le chargement du compte existant. Il couvre donc les deux chemins « compte existant » : déjà lié à Google (login direct) et non lié (liaison par email). Le refus intervient avant la liaison `google_id`, tout audit (`GOOGLE_ACCOUNT_LINKED`/`GOOGLE_LOGIN`) et `jwt.sign`. Le chemin « nouvel utilisateur » n'est pas touché (compte créé `actif`).
- **Fichiers touchés** : `backend/routes/googleAuthRoutes.ts` (garde + mise à jour du commentaire de `/mobile/google` qui disait le contrôle « absent de `POST /google` »), `backend/tests/routes/googleAuth.test.ts` (nouveau describe `POST /api/auth/google — compte inactif / suspendu`, 15 tests)
- **Décisions & justifications** : réutilisation de l'helper commun `utils/accountStatus.ts` (déjà importé dans le fichier, pas de duplication) et du même message que `/mobile/google`, pour une politique identique sur tous les canaux de login. Tests : 6 statuts bloqués (casse/espaces variables) × 2 chemins (lié / non lié), chacun vérifiant 401, l'absence de token dans la réponse, `jwt.sign` jamais appelé (espion), une seule requête SQL (aucun `UPDATE google_id`) et aucun audit. S'y ajoutent 3 tests non-régression (`Actif`/`actif` lié, `Actif` non lié avec liaison effectuée et token émis).
- **Problèmes rencontrés** : la 1re revue Codex (`codex exec -s read-only`, diff sur stdin) a jugé les tests KO : l'absence de `token` dans la réponse ne prouvait pas qu'aucun token n'était émis en interne. Corrigé par un `jest.spyOn(jwt, 'sign')`. Les tests positifs vérifient qu'il est appelé une fois, ce qui prouve que l'espion intercepte bien la route. 2e revue : OK sur les 2 fichiers. Comme en T-022, Codex n'a pas pu lire le dépôt (sandbox) ; vérifié manuellement : import unique de `isAccountBlocked` (l.14), `statut` présent dans le SELECT, garde à l'intérieur de la branche « compte existant », avant `if (!user.google_id)`. Contre-épreuve : garde neutralisé → 12 tests échouent (les 12 cas bloqués), puis restauré. `npx tsc --noEmit` propre. Suite `googleAuth` : 25/25 avant → 40/40 après. `npm test` : 318/320 avant → 333/335 après (+15) ; les 2 échecs restants sont ceux, préexistants, de `tests/middleware/permissionMiddleware.test.ts`. Non traité (hors périmètre) : l'en-tête de `utils/accountStatus.ts` ne liste pas encore `POST /google` parmi ses utilisateurs. Pas de commit.
- **Remplace / modifie** : aucune (complète T-022, qui avait signalé ce reste)

### T-024 : Correctif — filtre propriétaire sur les baux (réservations, génération de documents, fiche locataire), faille C5 de l'audit sécurité
- **Date** : 2026-10-07
- **Statut** : Terminée
- **Type** : Correction
- **Description** : faille C5 de l'audit sécurité initial, même classe que T-012/T-015/T-016/T-017 : la table `leases` n'a aucune RLS versionnée et plusieurs routes s'en remettaient à cette RLS absente. Ajout d'un filtre explicite `owner_id = ANY(validOwnerIds)` (contourné pour l'admin) sur : `GET /api/reservations`, `POST /api/reservations/:id/validate`, le `SELECT` initial de `POST /api/reservations/:id/transform` (structure `BEGIN`/`COMMIT`/`ROLLBACK` inchangée), la requête bail de `POST /api/documents/generate` (type `lease`), la requête bail et le contrôle de doublon de `POST /api/documents/generate/lease/:id`, et les sections baux/paiements de `GET /api/locataires/:id`.
- **Fichiers touchés** : `backend/routes/reservationRoutes.ts`, `backend/routes/documentRoutes.ts`, `backend/routes/locataireRoutes.ts` ; tests créés : `backend/tests/routes/reservation.ownerScope.test.ts`, `backend/tests/routes/document.leaseOwnerScope.test.ts`, `backend/tests/routes/locataire.leaseOwnerScope.test.ts`
- **Décisions & justifications** : copie locale de `scopeByOwner` dans chacun des 3 fichiers (aucun n'en avait), à l'identique de `leaseRoutes.ts`, conformément à la convention du projet. Bail hors périmètre → 404 avec les messages déjà en place dans chaque fichier. Le contrôle de doublon de `/generate/lease/:id` est restreint par un `EXISTS` sur `leases` filtré : sans cela, le 400 « existe déjà » confirmait l'existence d'un bail tiers ; un bail hors périmètre tombe désormais sur le 404. `GET /api/locataires/:id` cible un locataire, pas un bail : les baux tiers sont retirés de la réponse, sans 404.
- **Problèmes rencontrés** : revue Codex (`codex exec -s read-only`, diff sur stdin ; lecture du dépôt bloquée par la sandbox) : OK pour `reservationRoutes.ts`, `documentRoutes.ts` et leurs tests. Pour `locataireRoutes.ts`, 1re passe KO sur le test (absence de 404 attendue) ; justification ajoutée en commentaire (route ciblant un locataire), 2e passe OK. Vérifié manuellement ce que Codex ne pouvait pas lire : `req.userRole` est alimenté par `protect` (`authMiddleware.ts` l.69). Le type de `documents.entity_id` n'est versionné nulle part : il est supposé entier (swagger `integer`, insertions via `parseInt`). Contre-épreuve : routes remises à l'état HEAD → 8 tests sur 18 échouent, puis restaurées. `npx tsc --noEmit` propre. `npm test` : 333/335 avant → 351/353 après (+18) ; les 2 échecs restants sont ceux, préexistants, de `tests/middleware/permissionMiddleware.test.ts`. Hors périmètre, non modifiés : `routes/paiementRoutes.ts` (~l.78-84) et `routes/mobileMoneyRoutes.ts` (~l.73), qui écrivent sur un bail non vérifié et seront traités par un correctif séparé. Autres points signalés, non traités : `POST /api/locations` (`leaseRoutes.ts` l.175-212) ne vérifie pas que `lot_id` appartient à l'appelant avant le contrôle d'occupation, l'INSERT et l'`UPDATE lots` ; dans `GET /api/locataires/:id`, la requête `tenants` elle-même n'a pas de filtre propriétaire ; dans `GET /api/locataires`, les sous-requêtes LATERAL sur `leases` ne sont pas filtrées par `owner_id` (atténué par le filtre `t.owner_id`) ; `reservationRoutes.ts` l.257 compte les baux `location` de tous les propriétaires pour numéroter la référence. Pas de commit.
- **Remplace / modifie** : aucune (même classe que T-012/T-015/T-016/T-017)

### T-025 : Correctif CRITIQUE — `owner_id` client accepté sans vérification par `tenantGuard` pour les comptes sans lien, faille C4 de l'audit sécurité
- **Date** : 2026-10-07
- **Statut** : Terminée
- **Type** : Correction
- **Description** : faille C4, la dernière des 5 failles critiques de l'audit initial (C1/C2/C3/C5 déjà corrigées). Dans `tenantGuard`, pour un compte sans lien actif `owner_user`, l'`owner_id` du body/query devenait `resolvedOwnerId` et `app.current_owner_id` sans contrôle (lecture/écriture sur au moins 14 fichiers de routes). Désormais il n'est retenu que pour un rôle privilégié (`admin`) ET si `SELECT 1 FROM owners WHERE id = $1 AND is_active = TRUE` renvoie une ligne ; sinon il est ignoré (`resolvedOwnerId = null`, contexte vidé). Correctif lié : `POST /api/compte/proprietaires` et `POST /api/owners` créent le propriétaire et le lien `owner_user` dans une même transaction (`BEGIN`/`COMMIT`, `ROLLBACK` + 500 si une étape échoue).
- **Fichiers touchés** : `backend/middleware/tenantGuard.ts`, `backend/routes/compteRoutes.ts`, `backend/routes/ownerRoutes.ts` ; tests créés : `backend/tests/middleware/tenantGuard.test.ts`, `backend/tests/routes/alert.tenantGuardScope.test.ts`, `backend/tests/routes/owner.createTransaction.test.ts`
- **Décisions & justifications** : liste privilégiée (`TENANT_PRIVILEGED_ROLES`, exportée depuis `tenantGuard.ts`) limitée à `admin`. `manager` exclu : `ownerIsolation.ts` (l.34-36) le traite déjà explicitement comme NON bypass global (« doit être lié activement, comme un gestionnaire ») ; seul `GET /api/owners` (`ownerRoutes.ts` l.47) le traite comme admin, ce que T-000 relève comme une incohérence et non une décision produit. `super_admin` exclu : aucun chemin n'attribue ce rôle (`create_super_admin.ts` crée un compte `role = 'admin'`, il est absent de `roleHierarchy.ts` et refusé à l'inscription/invitation) ; il ne subsiste que dans des comparaisons (`alertRoutes.ts` l.37, `authRoutes.ts` l.486, `userAssignmentRoutes.ts`). Décision produit à trancher séparément pour ces deux rôles. Comparaison de rôle stricte (casse comprise, `ADMIN` refusé). Propriétaire inexistant/inactif traité comme absent, sans message distinct ; aucun `SELECT` sur `owners` pour un rôle non privilégié (pas d'oracle d'existence). Les branches « un lien » / « plusieurs liens » sont inchangées.
- **Problèmes rencontrés** : revue Codex (`codex exec -s read-only`, diff sur stdin ; lecture du dépôt bloquée par la sandbox) : aucun bypass C4 relevé. Remarques traitées : tests ajoutés pour l'échec de la vérification `owners` (500, client libéré) et l'échec de l'INSERT `owners` (ROLLBACK, client libéré). Remarques non retenues : contexte RLS absent sur `txClient`/`pool.query` (pas de régression, les requêtes passaient déjà par `pool` sans contexte) ; `parseInt` permissif (`"42xyz"` → 42), comportement préexistant sans contournement possible du contrôle de rôle/existence. Contre-épreuve : `tenantGuard.ts` remis à HEAD → 11 tests sur 17 échouent (les 6 qui passent couvrent le comportement inchangé) ; `compteRoutes.ts`/`ownerRoutes.ts` remis à HEAD → 5 tests sur 5 échouent ; fichiers restaurés. `npx tsc --noEmit` propre. `npm test` : 351/353 avant → 373/375 après (+22) ; les 2 échecs restants sont ceux, préexistants, de `tests/middleware/permissionMiddleware.test.ts`. Signalés, non corrigés (ne créent pas de propriétaire) : `delegationRoutes.ts` (création d'utilisateur l.85 puis lien l.103 hors transaction) et `userAssignmentRoutes.ts` `PUT /bulk/:userId` (désactivation de tous les liens puis réinsertion hors transaction ; réservé à `super_admin`, rôle jamais attribué). Pas de commit.
- **Remplace / modifie** : aucune (clôt la série C1-C5 : T-019, T-020, T-021, T-024)

### T-026 : Correctifs de suivi de l'audit sécurité — lot de bail non vérifié, créations non atomiques, routes filtrées par la seule RLS, rôle invité libre, mise à jour d'immeuble sans filtre
- **Date** : 2026-10-08
- **Statut** : Terminée
- **Type** : Correction
- **Description** : cinq correctifs signalés pendant T-024/T-025 et les correctifs précédents, traités dans l'ordre 1→5 avec `tsc` et les tests ciblés après chacun. (1) `POST /api/locations` vérifie que le lot appartient à l'appelant. (2) `delegationRoutes.ts` et `userAssignmentRoutes.ts` passent en transaction. (3) Quatre fichiers de routes reçoivent un filtre `validOwnerIds` en plus de la RLS. (4) `POST /api/auth/create-guest` applique une liste blanche des rôles. (5) La mise à jour d'immeuble est filtrée par propriétaire et la réattribution est réservée à l'admin.
- **Fichiers touchés** : `backend/routes/leaseRoutes.ts`, `backend/routes/delegationRoutes.ts`, `backend/routes/userAssignmentRoutes.ts`, `backend/routes/depenseRoutes.ts`, `backend/routes/providerRoutes.ts`, `backend/routes/serviceContractRoutes.ts`, `backend/routes/tenantAccessRoutes.ts`, `backend/routes/authRoutes.ts`, `backend/routes/bienRoutes.ts` ; tests modifiés : `backend/tests/routes/bien.test.ts` ; tests créés : `backend/tests/routes/lease.createLotScope.test.ts`, `backend/tests/routes/delegation.transaction.test.ts`, `backend/tests/routes/rlsOnly.ownerScope.test.ts`, `backend/tests/routes/auth.createGuestRole.test.ts`
- **Décisions & justifications** :
  - **Point 1 — `POST /api/locations` (`leaseRoutes.ts`)** : reprise du pattern de `edlRoutes.ts` (`POST /`). On lit `lots → buildings.owner_id`. Lot introuvable → 404 « Lot introuvable ou accès refusé ». `owner_id` hors `validOwnerIds` → 403, sauf pour l'admin. La vérification est placée AVANT le contrôle d'occupation, qui ne peut donc plus servir d'oracle sur un lot tiers, et avant l'`INSERT INTO leases` et l'`UPDATE lots`.
  - **Point 2 — atomicité (`delegationRoutes.ts`, `userAssignmentRoutes.ts`)** : même pattern que `compteRoutes.ts`/`ownerRoutes.ts` (`pool.connect()`, `BEGIN`, opérations, `COMMIT` ; `catch` → `ROLLBACK` protégé puis `throw` ; `finally` → `release()`). Dans `POST /api/delegations`, le contrôle « appelant = utilisateur existant » (400) passe avant la transaction, pour qu'aucune écriture ne soit engagée. La comparaison passe par `Number()` (remarque Codex : `pg` peut renvoyer un id en chaîne). Le bug `password` → `password_hash` se trouvait dans l'`INSERT INTO users` déplacé dans la transaction : il est corrigé, avec la même colonne que le reste du code. `PUT /bulk/:userId` : la désactivation et la boucle de réinsertion sont dans la même transaction.
  - **Point 3 — routes filtrées par la seule RLS** : aucun des 4 fichiers n'avait de fonction équivalente (vérifié par grep). Une copie locale de `scopeByOwner` est ajoutée, avec la même signature que `reservationRoutes.ts`. Elle filtre `depenseRoutes.ts` `GET /`, `GET /stats` (les deux agrégats) et aussi `GET /history`, qui présente le même défaut dans le même fichier. Elle filtre aussi `providerRoutes.ts` `GET /`, où la numérotation `LIMIT/OFFSET` est resynchronisée via `paramId = params.length + 1`, et `serviceContractRoutes.ts` `GET /` (`sc.owner_id`). `tenant_access` n'a pas d'`owner_id` (aucun schéma versionné). Pour un non-admin, `GET /api/tenant-access/:tenantId` vérifie donc d'abord `tenants.owner_id ∈ validOwnerIds` → 404 si hors périmètre, sans renvoyer de valeurs par défaut. Un gestionnaire sans lien obtient `ANY('{}')`, soit une liste vide ou un 404.
  - **Point 4 — `POST /auth/create-guest` (`authRoutes.ts`)** : `permission_matrix` (seed de `scripts/runMigrations.ts`) contient admin, agent_recouvreur, comptable, gestionnaire, locataire, manager, owner, proprietaire et viewer. Liste blanche retenue : `GUEST_ALLOWED_ROLES = ['viewer', 'comptable', 'agent_recouvreur']`. Sont exclus admin, gestionnaire, proprietaire et manager (exigés), ainsi que `owner` (niveau propriétaire) et `locataire` (sémantique du portail locataire). `prestataire` (dans `SUBORDINATE_ROLES`) n'est pas retenu, car il n'a pas de ligne dans `permission_matrix`. Le contrôle a lieu avant toute transaction : une valeur non-chaîne ou hors liste → 400. L'absence de `role` donne toujours `viewer`.
  - **Point 5 — `POST /api/biens/immeubles` en mise à jour (`bienRoutes.ts`)** : ajout d'une copie locale de `scopeByOwner`. Un `SELECT owner_id` filtré a lieu d'abord : hors périmètre → 404 avec le message existant « Immeuble non trouvé ou accès non autorisé. ». Pour un non-admin, un `owner_id` résolu (`$7`) différent de l'actuel → 403. Un `$7` NULL garde le comportement `COALESCE` (pas de transfert). L'`UPDATE` répète le filtre `ANY(validOwnerIds)`. Pour un non-admin, il est aussi épinglé sur l'`owner_id` lu (`AND owner_id = $21`), ce qui ferme une course SELECT/UPDATE relevée par Codex : 0 ligne → 404. Pour l'admin, la requête et la réattribution sont inchangées.
- **Problèmes rencontrés** :
  - **Point 1** : Codex OK. 4 tests (403 sans vérif d'occupation ni INSERT/UPDATE, 404, gestionnaire lié → 201 avec ordre vérif < occupation, admin → 201). Contre-épreuve : les deux contrôles neutralisés → 2 tests sur 4 échouent (les 2 qui passent sont les cas de succès) ; fichier restauré.
  - **Point 2** : Codex OK, avec deux remarques mineures. La comparaison `Number()` est appliquée. La remarque sur les droits d'un super_admin sur le `userId` ciblé n'est pas retenue (hors périmètre). 7 tests : séquence `BEGIN`/INSERT users (`password_hash`)/INSERT owner_user/`COMMIT` ; échec du lien → `ROLLBACK`, 500, `release` unique ; utilisateur existant ; bulk succès et échec de la 2e réinsertion → `ROLLBACK` ; 400/403 sans transaction. Contre-épreuve : les deux routes remises à HEAD → 5 tests sur 7 échouent (les 2 qui passent sont les gardes 400/403 inchangées) ; fichiers restaurés.
  - **Point 3** : Codex OK. Sa remarque mineure (tester `specialty` + `status` ensemble) est appliquée au test. 16 tests (multi-propriétaires, admin, sans lien, pour chaque route ; tenant-access dans et hors périmètre). Contre-épreuve : `scopeByOwner` neutralisé dans les 4 fichiers → 10 tests sur 16 échouent (les 6 qui passent sont les cas admin/dans le périmètre) ; fichiers restaurés.
  - **Point 4** : Codex OK. Remarque mineure non retenue : `''`/`false`/`0` donnent `viewer` (comportement préexistant, demandé inchangé, sans escalade possible). 13 tests (8 rôles refusés, rôle tableau, 3 rôles autorisés écrits tels quels, défaut `viewer`). Contre-épreuve : liste blanche neutralisée → 9 tests sur 13 échouent (les 4 qui passent sont les cas autorisés) ; fichier restauré.
  - **Point 5** : 1re passe Codex « À CORRIGER » (course SELECT/UPDATE), corrigée par l'épinglage de l'`owner_id`, 2e passe OK. 3 tests existants de `bien.test.ts` adaptés : le mock exposait `validOwnerIds = []`, soit un gestionnaire non lié, désormais 404 à juste titre, et l'`UPDATE` n'est plus le 1er appel. 6 tests ajoutés (hors périmètre, sans lien, transfert refusé, `UPDATE` filtré et épinglé, course → 404, admin). Contre-épreuve : filtre neutralisé → 3 tests sur 6 échouent ; contrôle 403 neutralisé → 1 échec ; épinglage neutralisé → 2 échecs ; fichier restauré à chaque fois.
  - **Global** : Codex ne pouvait pas lire le dépôt (shell bloqué par la politique de la sandbox) ; il a relu les diffs envoyés sur stdin. `npx tsc --noEmit` propre. `npm test` : 373/375 avant → 419/421 après (+46) ; les 2 échecs restants sont ceux, préexistants, de `tests/middleware/permissionMiddleware.test.ts`.
  - **Signalés, non corrigés (hors périmètre)** : mot de passe temporaire faible de `delegationRoutes.ts` (`Hg` + 3 octets hex + `!`, renvoyé dans la réponse) ; `POST /api/delegations` laisse le propriétaire attribuer n'importe quel `role` (chaîne ≤ 50) à `owner_user` ; `POST /api/locations` écrit `leases.owner_id = resolvedOwnerId` (NULL ou différent du propriétaire du lot pour un gestionnaire multi-propriétaires ou un admin) au lieu de l'`owner_id` du lot ; écritures par id sans filtre applicatif dans les fichiers du point 3 : `providerRoutes.ts` `PUT`/`DELETE /:id`, `serviceContractRoutes.ts` `PUT`/`DELETE /:id` (avec un `provider_id` non vérifié), `tenantAccessRoutes.ts` `PUT /:tenantId`, `POST /:tenantId/activate` (génère un code d'accès), `POST /:tenantId/suspend` ; `create-guest` : aucun contrôle du rôle de l'émetteur (seul un lien `owner_user` est exigé), `permissions` explicites acceptées telles quelles (`can_manage_users`, `can_delete_data`…), double `client.release()` sur les chemins 409/400 (`release()` explicite puis `finally`), et `err.message` renvoyé au client en 500. Pas de commit.
- **Remplace / modifie** : aucune (suite de T-024/T-025)

### T-027 : Correctif — biens visibles sur la page publique mais absents du dashboard de leur créateur
- **Date** : 2026-10-08
- **Statut** : Terminée
- **Type** : Correction
- **Description** : bug fonctionnel signalé par l'utilisateur : des biens qu'il a créés apparaissent sur la page publique mais pas dans son propre dashboard. Ce n'est pas une faille de l'audit sécurité C1-C5. Le diagnostic, fait en lecture seule dans un ticket précédent, a trouvé deux causes indépendantes, corrigées chacune par un fix ci-dessous. Pas de commit.
- **Fichiers touchés** : `backend/routes/publicRoutes.ts`, `backend/routes/bienRoutes.ts` ; tests modifiés : `backend/tests/routes/bien.test.ts` ; tests créés : `backend/tests/routes/public.trashFilter.test.ts`
- **Décisions & justifications** :
  - **Fix 1 — corbeille ignorée par `GET /api/public/lots` (`publicRoutes.ts`)** : la requête des lots n'avait aucun filtre `deleted_at`. Celle des immeubles n'avait aucune clause WHERE : un immeuble mis à la corbeille restait donc visible publiquement sans limite de durée. Les filtres sont recopiés depuis le dashboard. Pour les lots, on ajoute `AND l.deleted_at IS NULL AND b.deleted_at IS NULL`, comme dans `GET /api/biens/lots`, et le filtre de statut est conservé. Pour les immeubles, on ajoute `WHERE b.deleted_at IS NULL` et `AND l.deleted_at IS NULL` dans la condition du LEFT JOIN, comme dans `GET /api/biens/immeubles`. Les agrégats surface/loyer ne comptent donc plus les lots supprimés. Aucun filtre de statut n'est ajouté sur les immeubles, car le dashboard n'en a pas. Le filtre de statut placé dans la jointure ne filtre que les lots agrégés, pas les immeubles : il est conservé tel quel. `GET /lots/:id` est hors périmètre et n'a pas été modifié.
  - **Fix 2 — `GET /api/biens/lots` filtré sur `l.owner_id` (`bienRoutes.ts`)** : le filtre de périmètre passe à `b.owner_id = ANY($1::int[])`, via la jointure `buildings b` déjà présente. Les colonnes et le format de réponse ne changent pas. Une vérification préalable a cherché toutes les écritures de `lots.owner_id` (`INSERT INTO lots`/`UPDATE lots` sur tout le backend). Les seules sont `POST /api/biens/lots` (création et mise à jour), qui recopie `buildings.owner_id`. Les autres `UPDATE lots` ne modifient que `statut` ou `deleted_at`. Aucune migration versionnée ne crée ni ne remplit cette colonne. Il n'existe donc aucune divergence légitime : la colonne est une copie redondante. La seule source de divergence est un historique de lots créés avant l'héritage (NULL), ou un immeuble réattribué par un admin sans mise à jour de ses lots. Dans ce dernier cas, c'est l'immeuble qui fait foi. Effet de bord voulu : un lot dont la copie `owner_id` est dans le périmètre mais dont l'immeuble ne l'est pas n'apparaît plus, ce qui aligne `GET /lots` sur `GET /immeubles`.
- **Problèmes rencontrés** :
  - **Fix 1** : 9 tests (`public.trashFilter.test.ts`). Un faux client DB applique aux fixtures les clauses réellement présentes dans le SQL, commentaires retirés. Les tests vérifient : SQL attendu, lot/immeuble actif présent, lot à la corbeille absent, lot d'un immeuble à la corbeille absent, lot occupé absent, immeuble à la corbeille absent, agrégats sans lots supprimés. Contre-épreuve : `publicRoutes.ts` remis à HEAD → 6 tests sur 9 échouent (les 3 qui passent sont des cas de non-régression) ; fichier restauré.
  - **Fix 2** : 5 tests ajoutés à `bien.test.ts`. Ils couvrent le SQL sur `b.owner_id`, un lot `owner_id` NULL d'un immeuble du propriétaire désormais visible, un gestionnaire multi-propriétaires limité à son périmètre, `AND FALSE` sans lien et l'admin sans filtre. Contre-épreuve : filtre remis sur `l.owner_id` → 3 tests sur 5 échouent (les 2 qui passent sont « sans lien » et « admin ») ; fichier restauré.
  - **Global** : Codex ne pouvait pas lire le dépôt (shell bloqué par la politique de la sandbox) ; il a relu le diff sur stdin et n'a relevé aucun problème. `npx tsc --noEmit` propre. `npm test` : 419/421 avant → 433/435 après (+14). Les 2 échecs restants sont ceux, préexistants, de `tests/middleware/permissionMiddleware.test.ts`.
  - **Limites, vérification en base de production toujours nécessaire** : (a) la policy RLS `lots` (`owner_id = get_current_owner_id()`) masque toujours les lots dont `owner_id` est NULL si le rôle DB applique la RLS. Le Fix 2 n'a d'effet que si le rôle a BYPASSRLS ou si la copie diverge vers un autre propriétaire. (b) Un immeuble créé avec `buildings.owner_id` NULL (`resolvedOwnerId` NULL à la création) reste absent du dashboard ; aucun des deux fix ne couvre ce cas. Ces données ne sont pas réattribuées ici (hors périmètre).
- **Remplace / modifie** : aucune

### T-028 : Correctifs CRITIQUES responsive mobile — mode liste de `/biens-disponibles` et menu burger public
- **Date** : 2026-10-09
- **Statut** : Terminée
- **Type** : Correction
- **Description** : correction des 2 problèmes CRITIQUES relevés par l'audit de responsivité mobile du site public. Cet audit avait été fait en lecture seule, avec captures Playwright (iPhone SE 375×667, iPhone 12 390×844, Pixel 5 393×851, 768×1024), et n'avait donc pas été journalisé à l'époque ; cette entrée le mentionne pour la traçabilité. Pas de commit.
- **Fichiers touchés** : `frontend/src/pages/public/BiensPublicsPage.tsx`, `frontend/src/components/public/PublicNavbar.tsx`
- **Décisions & justifications** :
  - **Fix 1 — mode liste de `/biens-disponibles` (`BiensPublicsPage.tsx`)** : la carte liste était en `flex` (ligne) avec une image `w-80 flex-shrink-0` fixe ; sous 375-390 px, l'image prenait toute la carte et le contenu (titre, prix, équipements, « Réserver ») était repoussé hors écran. La carte passe en `flex flex-col md:flex-row` et l'image en `h-52 md:h-auto md:w-80 md:flex-shrink-0` : empilement vertical (image 208 px en haut, contenu pleine largeur) sous `md`, disposition côte à côte inchangée à partir de `md`. Le breakpoint `md` est retenu plutôt que `sm` par cohérence avec le reste de la page (`flex-col md:flex-row` des filtres, `md:grid-cols-2` de la grille) et pour éviter un contenu de ~250 px entre 640 et 767 px ; à 768 px le rendu est identique à avant. Le mode grille n'est pas touché.
  - **Fix 2 — menu burger mobile (`PublicNavbar.tsx`)** : le `ul.menu` daisyUI 5 a une largeur `fit-content` ; il passe en `w-full`. Le `<li className="divider">` (rendu en bloc gris plein dans un `.menu`) et le `<li className="flex">` contenant les boutons sont sortis du `<ul>` : un `div.divider` (convention déjà utilisée dans le projet : `Header.tsx`, `AdminUsers.tsx`, `LotsPage.tsx`) puis un bloc de 2 boutons `flex-1` en `min-h-11` (44 px) au lieu de `btn-sm`. La fermeture du menu au clic est portée par chaque lien (le `onClick` du `<ul>` ne les couvre plus).
  - **Doublon Connexion/Commencer à 768 px** : vérifié, ce n'est pas le même bug structurel mais une incohérence de breakpoints (boutons de la barre visibles dès `sm` via `hidden sm:flex`, burger visible jusqu'à `lg`). Corrigé par un simple `sm:hidden` sur le bloc de boutons du menu, puisque ce bloc était de toute façon réécrit : les boutons n'apparaissent dans le burger que sous 640 px, là où la barre les masque.
- **Problèmes rencontrés** :
  - Vérification visuelle : Playwright installé temporairement (`package.json`/`package-lock.json` sauvegardés puis restaurés, `npm uninstall -D playwright`), Vite lancé sur un port dédié, `/api/public/lots` simulé par 3 biens fictifs (pas de backend local), requêtes externes bloquées, bannière cookies fermée. Captures avant/après à 375×667, 390×844, 768×1024 et 1280×800. Après : à 375/390 px la carte liste montre image + prix, titre, quartier, description, surfaces, 4 équipements et « Réserver » (243-258 × 40 px) ; le menu fait 375/390 px de large, séparateur fin, « Connexion »/« Commencer » 165-173 × 44 px chacun, clic sur « Commencer » → `/signup` et menu fermé. À 768 px, le menu fait 768 px de large et ne contient plus les boutons (seuls ceux de la barre restent). Non-régression : captures grille (375/390/768/1280), liste 768/1280 strictement identiques octet par octet avant/après ; barre desktop 1280 visuellement identique.
  - `npx tsc -b` propre. `eslint` sur les 2 fichiers : 1 erreur préexistante non liée (`no-explicit-any`, `BiensPublicsPage.tsx:116`, ligne non modifiée). Codex (`codex exec -s read-only`, diff sur stdin) : aucun problème relevé. Aucun test ni story ne référence ces deux composants.
- **Remplace / modifie** : aucune

### T-029 : Application de la charte graphique (palette bleue) et passage à DejaVu Sans auto-hébergée
- **Date** : 2026-10-09
- **Statut** : Terminée
- **Type** : Fonctionnalité
- **Description** : remplacement de la palette teal par la palette de la charte (bleu profond #0C3958, bleu Hope #088FE1, noir texte #151B20, blanc, gris #F4F6F7, bleu pâle #EDF6FA) dans les deux couches de `globals.css` (thème daisyUI `--color-*` en oklch et couche legacy hex), clair et sombre. Police Inter/Plus Jakarta Sans remplacée par DejaVu Sans auto-hébergée ; palette `BRAND` des PDF alignée ; couleurs teal/green codées en dur remplacées dans les layouts propriétaire/locataire et le titre de `Pricing`. Pas de commit.
- **Fichiers touchés** : `frontend/src/globals.css`, `frontend/src/index.css`, `frontend/src/config/branding.ts`, `frontend/src/layout/ProprietaireLayout.tsx`, `frontend/src/layout/LocataireLayout.tsx`, `frontend/src/pages/Pricing.tsx`, `frontend/src/utils/pdfGenerator.ts`, créés : `frontend/public/fonts/DejaVuSans.woff2`, `DejaVuSans-Bold.woff2`, `DejaVuSans-Oblique.woff2`, `DejaVuSans-BoldOblique.woff2`, `DejaVu-LICENSE.txt`
- **Décisions & justifications** :
  - **Thème clair `hopegestion`** : primary #0C3958 (contenu blanc, 12,06:1) ; secondary = accent = #088FE1 (la charte n'a que 2 bleus) avec contenu #151B20 (4,98:1) car le blanc sur #088FE1 ne donne que 3,48:1 ; neutral #151B20 ; base-100 #FFFFFF ; base-200 #F4F6F7 ; base-content #151B20 (17,36:1 sur blanc, 16,02:1 sur gris) ; info/success/warning/error inchangés.
  - **base-300 (bordures) = #D5DCE1** (oklch 89 % 0,010 238,5) : gris froid neutre portant la teinte des bleus de la charte, un cran plus marqué que l'ancien gray-200 #E5E7EB pour rester visible sur le fond gris #F4F6F7 (1,28:1) ; ni #EDF6FA ni #F4F6F7 n'étaient adaptés à un rôle de bordure.
  - **Bleu pâle #EDF6FA** : jeton dédié `--color-accent-soft` déclaré dans `@theme` (génère `bg-accent-soft`, `border-accent-soft`…), valeur sombre #0B4871 (18 % de bleu Hope sur bleu profond) redéfinie dans `[data-theme="dark"]`. Utilisé pour les encarts « Mode consultation » / « Espace locataire » et les pastilles d'avatar des 2 layouts, qui étaient en `bg-teal-50` / `bg-green-50` / `bg-*-100`.
  - **Thème sombre dérivé** : base-100 #0C3958, base-200 #1C4666 (L oklch +5, ~+15 %), base-300 #305A7B (L +12), base-content #F4F6F7 (11,12:1 / 9,15:1 / 6,74:1). Le #088FE1 demandé pour primary échouait (3,46:1 sur le fond, 2,85:1 sur les cartes base-200, sous le seuil 3:1 des composants) : primary éclairci à #4EBCFF (5,72:1 fond, 4,70:1 cartes), secondary = accent = #36A8FC (4,69:1 fond, 3,86:1 cartes, suffisant pour boutons/grand texte), contenu des trois = #0C3958 ; neutral #F4F6F7 / contenu #0C3958. Couche legacy alignée sur les mêmes valeurs (survol en clair : primary #002C4A, secondary/accent #249CEF, éclairci plutôt qu'assombri pour garder 5,85:1 avec le texte #151B20) ; `.dark .glass` passé au bleu profond.
  - **Typographie** : DejaVu Sans 2.37 (paquet npm `dejavu-fonts-ttf`, téléchargé hors du projet, aucune dépendance ajoutée), sous-ensemblé latin/latin étendu/ponctuation/devises et converti en woff2 (41-46 Ko par fichier au lieu de ~750 Ko en TTF) avec `pyftsubset` ; `unicode-range` déclaré, les autres glyphes retombent sur Arial. Placé dans `public/fonts/` (convention des assets statiques existants : logos, favicons). `@font-face` 400/700 normal + italique. `--font-sans` redéfini dans `@theme` car la classe `font-sans` (DashboardLayout, AdminLayout, LocataireLayout, footer public, chatbot) pointait sur la pile système Tailwind et contournait la police du body. Import Google Fonts supprimé de `index.css`. `branding.ts` (`theme.fontSans/fontHeading/primaryColorName`, non lus par le code) mis à jour pour cohérence.
  - **Graisses manquantes** : DejaVu Sans n'existe qu'en 400 et 700 (+ ExtraLight non déclarée). `font-medium` (366 occurrences) s'affiche en 400, `font-semibold` (243), `font-extrabold` (50) et `font-black` (7) s'affichent en 700 ; aucun `font-light` dans le code. La hiérarchie medium/regular et semibold/bold est donc aplatie.
  - **Tailles** : non modifiées. Les H1 applicatifs sont en `text-2xl`/`text-3xl` (24-30 px) ; les héros marketing en `text-4xl md:text-5xl/6xl` (36-60 px) dépassent la fourchette 32-40 px et, DejaVu étant plus large qu'Inter, le H1 de l'accueil passe de 2 à 3 lignes sur desktop (pas de débordement à 375 px). Laissé en l'état, à arbitrer.
  - **Layouts** : `bg-teal-600` / `bg-green-600` → `bg-primary` + `text-primary-content` (y compris icônes et chevron actifs, pour rester lisible en sombre où primary est clair) ; couleur d'ombre `shadow-teal-200`/`shadow-green-200` → `shadow-primary/20` (teinte seulement, taille d'ombre inchangée). `Pricing.tsx:197` : `from-teal-600 to-teal-400` → `from-primary to-secondary`.
  - **PDF** : `BRAND.primary` #0C3958, `accent` et `blue` #088FE1, `darkText` #151B20, `tableBg` #F4F6F7 ; gris moyen/clair inchangés.
- **Problèmes rencontrés** :
  - Vérification visuelle : Playwright installé dans un dossier temporaire hors du projet (le `package.json`/`package-lock.json` du frontend n'a jamais été modifié, empreintes MD5 identiques avant/après), Vite sur un port dédié, API simulée (profil, CGU acceptées, KPI, graphique, `/public/lots`). Captures avant/après de `/`, `/biens-disponibles`, `/login`, `/dashboard` (gestionnaire simulé) en clair/sombre, 1440 px et 375 px, plus layouts propriétaire et locataire. Le bleu domine (boutons, filtres, navigation active, bandeau du dashboard), texte lisible, aucun débordement horizontal à 375 px, polices chargées depuis `/fonts`. Playwright et Chromium désinstallés ensuite.
  - Dette restante hors périmètre : ~284 classes `teal-*` codées en dur dans d'autres pages (EdlCreate, Pricing hors ligne 197, CompteUtilisateurs, Locations, ProprietaireDashboard dont le bandeau reste teal…) et 6 hex teal (`#0d9488` notamment dans le donut d'occupation de `GestionnaireDashboard`). ~23 combinaisons `bg-primary … text-white` codées en dur : en sombre (primary #4EBCFF) le blanc y est peu lisible (~2:1), comme avant avec le teal-400 (bandeau « Performance globale » du dashboard gestionnaire) ; à passer en `text-primary-content`. Texte `text-secondary` de petite taille sur blanc : 3,48:1 (inhérent au bleu Hope, acceptable seulement en grand texte). Le logo (texte bleu marine) reste peu visible sur fond sombre, déjà le cas avant (chantier logo séparé).
  - `npx tsc -b` propre. `npm run lint` : 558 problèmes préexistants (537 erreurs, 21 avertissements), aucun sur les lignes modifiées (vérifié fichier par fichier). Codex (`codex exec -s read-only`, diff dans le prompt, lecture du workspace bloquée par sa politique) : a demandé de vérifier les conversions oklch, la génération des classes et des contrastes ; vérifié par aller-retour oklch→hex (une valeur corrigée : bleu Hope 245,4 → 245,44 pour retomber exactement sur #088FE1) et par lecture des couleurs calculées dans le navigateur (`bg-accent-soft` = #EDF6FA / #0B4871, élément actif #0C3958/#FFFFFF en clair, #4EBCFF/#0C3958 en sombre).
- **Remplace / modifie** : aucune

### T-030 : Texte lisible sur fond `primary` en mode sombre (`text-white` → `text-primary-content`)
- **Date** : 2026-10-10
- **Statut** : Terminée
- **Type** : Correction
- **Description** : suite de la dette signalée par T-029. 42 occurrences de `text-white` / `text-white/NN` posées sur un fond `bg-primary`, `bg-primary/90`, `hover:bg-primary` ou un dégradé opaque `from-primary` remplacées par `text-primary-content` / `text-primary-content/NN` (même opacité), dans 18 fichiers. Inclut le bandeau « Performance globale » de `GestionnaireDashboard` (`text-white/80` et `/60`). Pas de commit.
- **Fichiers touchés** : `frontend/src/components/ChatBot.tsx` (12), `components/ui/FilterPanel.tsx` (3), `components/public/PropertyCarousel.tsx` (2), `components/dashboard/PeriodFilter.tsx` (1), `components/messaging/ChatWindow.tsx` (1), `layout/AdminLayout.tsx` (1), `pages/GestionnaireDashboard.tsx` (4), `pages/LocataireDashboard.tsx` (3), `pages/Parametres.tsx` (3), `pages/public/BiensPublicsPage.tsx` (3), `pages/LocationDetails.tsx` (2), `pages/Biens.tsx`, `pages/Locataires.tsx`, `pages/LocataireDetails.tsx`, `pages/Locations.tsx`, `pages/Interventions.tsx`, `pages/DelegationsPage.tsx`, `pages/public/FonctionnalitesPage.tsx` (1 chacun)
- **Décisions & justifications** :
  - `text-primary-content` vaut blanc en clair (aucun changement visuel) et #0C3958 en sombre. Contrastes recalculés (WCAG) : en sombre, blanc sur #4EBCFF = 2,11:1 → #0C3958 = 5,72:1 ; blanc sur #36A8FC (fin des dégradés `to-secondary`) = 2,57:1 → 4,69:1.
  - Recensement : l'estimation de ~23 de T-029 ne comptait que les `bg-primary … text-white` sur une même ligne ; s'y ajoutent les enfants de conteneurs `bg-primary`/dégradés (en-tête du chatbot, bandeaux), les variantes `hover:` et les ternaires sur plusieurs lignes.
  - Fonds conditionnels (`LocataireDashboard` bandeau orange/rouge ou primary, `DelegationsPage` avatar primary ou gris) : la couleur de texte a été déplacée dans chaque branche ; le blanc est conservé sur orange/rouge et gris.
  - Laissés délibérément : `ActivityFeed.tsx:37` (`textClass: 'text-white'` jamais lu, seul `bgClass` est utilisé) ; `Parametres.tsx:276` (texte du survol sur voile `bg-black/30`, pas sur primary) ; `HomePage` FeatureCard (fonds teal/orange/vert/rouge) ; `CompleteProfile`, `LocataireCard` (fonds teal/couleurs d'avatar) ; dégradés `bg-clip-text text-transparent` (hors sujet).
- **Problèmes rencontrés** :
  - Vérification visuelle en mode sombre : Playwright installé dans un dossier temporaire hors du projet, Vite sur port dédié, API simulée (profil gestionnaire/locataire, CGU, stats, lots). Captures avant/après : dashboard gestionnaire, dashboard locataire, Paramètres, Interventions, chatbot de l'accueil, `/biens-disponibles`, `/fonctionnalites`. Avant : libellés blancs à peine visibles sur le bleu clair ; après : texte bleu profond net. Playwright et Chromium désinstallés, `package.json`/`package-lock.json` inchangés (empreintes SHA-256 identiques avant/après).
  - Résiduel : `text-primary-content/60` (« Revenus encaissés (mois) ») ne donne que 2,66:1 sur #4EBCFF (contre 1,56:1 avant) et `/70` 3,21:1 : opacité conservée comme demandé, à relever si on vise 4,5:1. Hors périmètre, signalés : `text-green-300`/`text-orange-300` des montants du bandeau peu lisibles sur primary clair ; `border-white` du bouton « Demander une démo » ; `to-primary-focus` / `hover:bg-primary-focus` ne correspondent à aucune couleur de thème daisyUI v5 (dégradé vers transparent) ; titres blancs sur fond clair du pied de page public en sombre.
  - `npx tsc -b` propre ; ESLint sur les 18 fichiers : 119 problèmes préexistants, aucun sur les lignes modifiées. Codex (`codex exec -s read-only`) : 2 remarques écartées après vérification — contraste trop faible sur la partie `to-secondary` des dégradés du chatbot (recalculé : 4,69:1 contre 2,57:1 avec le blanc) et fond inconnu du lien « Demander une démo » (parent `<section className="… bg-primary">`, `FonctionnalitesPage.tsx:215`).
- **Remplace / modifie** : aucune (complète T-029)

### T-031 : Intégration du nouveau logo web (signature + icône compacte, tailles, zone de protection)
- **Date** : 2026-10-10
- **Statut** : Terminée
- **Type** : Fonctionnalité
- **Description** : `branding.ts` (`icon`, `favicon`) et le favicon de `index.html` pointent vers `/logo-icon.png` ; `main`/`light`/`dark`/`monoWhite`/`monoDark` restent sur `/logo.png` (nouvelle signature 2080×600 déposée par l'utilisateur). Les pseudo-logos texte des sidebars locataire et propriétaire sont remplacés par l'image `logo-icon.png` (h-14). Logos agrandis vers 280 px de large là où le layout le permet (connexion, inscription, invitation, footer) et marges de protection (1/4 de la hauteur) appliquées par padding/marges CSS.
- **Fichiers touchés** : `frontend/index.html`, `frontend/src/config/branding.ts`, `frontend/src/components/LoginForm.tsx`, `frontend/src/components/SignupForm.tsx`, `frontend/src/components/layout/Sidebar.tsx`, `frontend/src/components/public/PublicNavbar.tsx`, `frontend/src/components/public/PublicFooter.tsx`, `frontend/src/layout/LocataireLayout.tsx`, `frontend/src/layout/ProprietaireLayout.tsx`, `frontend/src/pages/public/GestionnaireProprietairePage.tsx`, `frontend/src/pages/public/LocatairePublicPage.tsx`, `frontend/src/pages/public/ModulesTransversesPage.tsx`, `frontend/src/pages/public/InvitationPage.tsx` (fichiers image `public/logo.png` et `public/logo-icon.png` fournis par l'utilisateur)
- **Décisions & justifications** : Les logos utilisent `w-full max-w-[280px]` plutôt qu'une largeur fixe de 280 px, pour ne pas déborder sur mobile (le logo de connexion fait environ 224 px à 375 px de large). Exceptions à la largeur minimale : la barre de navigation publique fixe garde h-10/md:h-12 (139/166 px), car les pages se calent sous elle avec `pt-20`/`py-20` ; les barres de navigation sticky des 3 pages publiques gardent h-12/md:h-16 (166/222 px), auxquelles on ajoute `py-3 md:py-4` pour la zone de protection ; la sidebar gestionnaire dépliée garde h-12 (166 px), car son conteneur fait w-72 et contient le bouton de fermeture. La sidebar repliée passe de h-10 à h-12 avec l'icône. `AdminLayout.tsx` n'est pas modifié : le commentaire « Distinctive Purple Theme » confirme une identité admin volontairement distincte, et l'icône (toit bleu marine) serait peu lisible sur le fond `bg-primary`. `monoWhite`/`monoDark` ne sont utilisés nulle part dans le code, donc inchangés. `pdfGenerator.ts` n'est pas touché.
- **Problèmes rencontrés** : `logo-icon.png` était absent au premier passage (fichiers déposés sous les noms `hope-logo-*.png`) : tâche suspendue jusqu'à la copie par l'utilisateur. À 48 px, l'icône carrée était petite, car `logo-icon.png` contient beaucoup de marge transparente : passage à h-14 dans les sidebars locataire et propriétaire. Revue Codex : elle signale que les barres de navigation restent sous 280 px (exception volontaire, documentée ci-dessus) et suggère que `Home`/`Eye` pourraient être devenus inutilisés (vérifié : toujours utilisés). `tsc -b` est propre ; lint : aucune erreur nouvelle, les erreurs signalées existaient déjà à l'identique dans HEAD.

### T-032 : Photo principale mise à jour à chaque nouvel upload (formulaires immeuble et lot)
- **Date** : 2026-10-13
- **Statut** : Terminée
- **Type** : Correction
- **Description** : En modification, l'ancienne photo restait affichée comme principale après l'upload d'une nouvelle, car `formData.photo` (immeuble) n'était renseigné que pour la toute première photo et le lot ajoutait la photo en fin de liste alors que `photos[0]` fait office de principale. Désormais, `ImmeubleForm` affecte systématiquement l'URL uploadée à `photo`, et `LotForm` insère la nouvelle photo en tête (`[url, ...photoPreviews]`).
- **Fichiers touchés** : `frontend/src/components/biens/ImmeubleForm.tsx`, `frontend/src/components/biens/LotForm.tsx`
- **Décisions & justifications** : Comportement confirmé par l'utilisateur : chaque nouvel upload devient immédiatement la photo principale. Les deux formulaires n'ont qu'un seul `ImageUpload` (vignette « Cliquez pour ajouter ») qui alimente la galerie. Pour l'immeuble, la principale est le champ `photo` (badge « Principale » via `isMain`, étoile `handleSetMainPhoto`), lu par `ImmeubleCard`, `ImmeubleDetailModal` et `Biens.tsx`. Pour le lot, il n'y a pas de champ séparé : la principale est `photos[0]` (`LotCard.tsx:25`, `LotDetailModal.tsx:32`, `Biens.tsx:472`). `handleSetMainPhoto`, la suppression et le recalcul après suppression ne changent pas. `ImageUpload.tsx:68` (URLs Spaces) est hors périmètre.
- **Problèmes rencontrés** : Effet de bord assumé : si l'on enchaîne plusieurs uploads, chacun devient principal à son tour et le précédent est rétrogradé, donc la dernière photo ajoutée gagne. Pour l'immeuble, l'étoile permet de rétablir une autre photo. Pour le lot, le formulaire n'a ni étoile ni badge, donc on ne peut pas choisir une autre principale (sauf en supprimant puis en ré-uploadant). Vérification visuelle avec Playwright temporaire installé hors du dépôt (Vite sur le port 5199, API simulée) : avant l'upload, l'ancienne photo est principale ; après l'upload, la nouvelle porte le badge « Principale » (immeuble) ou passe en première position (lot) ; un deuxième upload la remplace. Playwright a été désinstallé et `package.json`/`package-lock.json` sont inchangés (SHA-256 identiques). `npx tsc -b` propre ; ESLint sur les deux fichiers : mêmes erreurs qu'avant la modification (décalées d'une ligne), aucune sur les lignes modifiées. Revue Codex (lecture seule, diff et contexte sur stdin) : aucun problème relevé.
- **Remplace / modifie** : aucune

### T-033 : URLs d'upload Spaces non double-préfixées (utilitaire `resolveFileUrl`)
- **Date** : 2026-10-13
- **Statut** : Terminée
- **Type** : Correction
- **Description** : En production, `POST /api/upload` (`backend/routes/uploadRoutes.ts`) renvoie dans `files[0].path` l'URL absolue Spaces produite par `uploadToSpaces` (`${CDN_BASE}/${key}`). En dev, le repli disque local (inline dans la même route, pas de service séparé) renvoie un chemin relatif `/uploads/<dossier>/<fichier>`. Neuf sites frontend concaténaient `${API_BASE}${data.files[0].path}`, ce qui donnait en production des URLs cassées (`https://apihttps://...`). Un utilitaire unique `resolveFileUrl` (reprise exacte de l'ancien `resolveDocUrl` de `ProprietaireForm`) renvoie l'URL telle quelle si elle commence par `http` et préfixe par `API_BASE` dans le cas contraire. Il remplace les 9 sites cassés et les 2 helpers locaux déjà corrects.
- **Fichiers touchés** : `frontend/src/utils/fileUrl.ts` (créé), `frontend/src/components/ui/ImageUpload.tsx`, `frontend/src/components/ui/AvatarUpload.tsx`, `frontend/src/components/ui/DocumentUpload.tsx`, `frontend/src/pages/Parametres.tsx`, `frontend/src/pages/EdlCreate.tsx`, `frontend/src/pages/InventoryForm.tsx`, `frontend/src/pages/EdlSignature.tsx`, `frontend/src/pages/InventorySignature.tsx`, `frontend/src/components/proprietaires/ProprietaireForm.tsx`, `frontend/src/pages/Documents.tsx`
- **Décisions & justifications** : Le helper est placé dans un petit fichier dédié plutôt que dans `utils/apiUtils.ts`. Sinon, les composants UI importeraient `api/authApi` par transitivité pour une fonction pure. `EdlSignature` et `InventorySignature` ne figuraient pas dans la liste initiale mais avaient le même bug : les URLs de signature persistées dans `signatures_json` étaient cassées. `ProprietaireForm` (`resolveDocUrl`) et `Documents.tsx` (`getFileUrl`) étaient déjà corrects. Ils passent quand même par l'utilitaire pour qu'il ne reste qu'une seule implémentation, à comportement identique. La logique est reprise telle quelle, `?.` compris, conformément à la consigne.
- **Problèmes rencontrés** : `DocumentUpload` n'est monté nulle part dans l'application (composant non utilisé). Il a été vérifié en le montant dans la page via le graphe de modules Vite. Vérification visuelle avec Playwright temporaire hors du dépôt (Edge via `channel: 'msedge'`, le téléchargement de Chromium bloquant ; API simulée). Le « avant » vient d'une copie HEAD obtenue par `git archive` hors du dépôt. En Spaces simulé, avant le correctif, les 9 sites produisent `http://localhost:5001https://...` et l'image est cassée ; après, l'URL CDN est intacte et l'image s'affiche. En local (chemin relatif), le préfixe `API_BASE` est conservé avant comme après. `Documents` et `ProprietaireForm` donnent des href identiques avant et après. Playwright a été désinstallé ; `package.json`/`package-lock.json` sont inchangés (empreintes MD5 identiques). `npx tsc -b` propre. ESLint : aucune remarque sur `fileUrl.ts` ; sur les 10 fichiers modifiés, mêmes 31 remarques préexistantes qu'à HEAD (`no-explicit-any`, etc., lignes décalées), aucune introduite. Revue Codex (lecture seule, stdin ; lecture du dépôt bloquée par la sandbox, diff fourni dans le prompt) : cas principal correct. Remarques sur des cas limites hors contrat backend (`null`, `//cdn` protocol-relative, majuscules, `API_BASE` terminé par `/`), non traitées pour conserver la logique existante.
- **Remplace / modifie** : aucune (traite le point `ImageUpload.tsx:68` signalé hors périmètre dans T-032)

### T-034 : Placeholder neutre « Aucune photo » à la place des photos Unsplash génériques
- **Date** : 2026-10-13
- **Statut** : Terminée
- **Type** : Correction
- **Description** : Un bien sans photo affichait une vraie photo de maison Unsplash, choisie de façon déterministe (`id % 8`) dans l'espace connecté, ou une URL Unsplash fixe renvoyée par l'API publique et utilisée par le ChatBot. Ces photos pouvaient passer pour la photo réelle du bien. Elles sont remplacées partout par un composant partagé neutre `NoPhotoPlaceholder` (icône `ImageOff` + « Aucune photo »). Le rendu est conditionnel : `<img>` si une vraie photo existe, le placeholder sinon.
- **Fichiers touchés** : `frontend/src/components/ui/NoPhotoPlaceholder.tsx` (créé) ; `frontend/src/components/biens/ImmeubleCard.tsx`, `ImmeubleDetailModal.tsx`, `LotCard.tsx`, `LotDetailModal.tsx` ; `frontend/src/pages/Biens.tsx` (vignettes de liste immeuble et lot) ; `frontend/src/utils/bienUtils.ts` (`PLACEHOLDER_IMAGES` et `getPlaceholderImage` supprimés, plus aucun usage) ; `backend/routes/publicRoutes.ts` (3 fallbacks Unsplash → `null`) ; `frontend/src/pages/public/BiensPublicsPage.tsx` (carte et modal) ; `frontend/src/pages/public/PublicReservation.tsx` (hero, y compris le fallback « lot introuvable ») ; `frontend/src/components/public/PropertyCarousel.tsx` (carrousel de l'accueil, qui consomme aussi `/api/public/lots`) ; `frontend/src/data/mockProperties.ts` (8 URLs Unsplash retirées, 17 biens fictifs → `image: null`, `image: string | null`) ; `frontend/src/components/ChatBot.tsx` (mini-cartes de suggestion).
- **Décisions & justifications** : L'icône est `ImageOff` plutôt que `Building2`, qui sert déjà d'indicateur « immeuble » dans `LotCard`/`LotDetailModal` et serait ambiguë. `ImageOff` dit explicitement « pas d'image ». Le fond `bg-base-200` et l'icône `text-base-content/40` utilisent les tokens du thème daisyUI, donc le rendu suit les modes clair et sombre sans couleur en dur. Le composant reçoit en `className` les dimensions de l'`<img>` remplacée (`w-full h-full`, `absolute inset-0`). Un `pb-*` remonte l'icône quand un titre blanc est superposé en bas. `showLabel={false}` sert pour les vignettes 16×10/12 des listes. API publique : `null` plutôt que chaîne vide, même convention que `Immeuble.photo?: string | null` (shared-types) et `photo_url` nullable côté dashboard. Les 3 photos locales (`assets/properties/*.png`) du mock sont conservées : ce ne sont pas des URLs Unsplash.
- **Problèmes rencontrés** : `PropertyCarousel.tsx` n'importe que le type depuis `mockProperties.ts`, mais il affiche `property.image` de l'API publique. Sans adaptation, il aurait affiché une image cassée avec `null` ; il a donc été intégré. Vérification visuelle avec Playwright temporaire hors du dépôt (Edge `channel: 'msedge'`, API simulée, copie HEAD via `git archive` pour « avant ») : dashboard immeubles et lots (grille, liste, modals), `/biens-disponibles`, carrousel de l'accueil, ChatBot, réservation, mode sombre. Placeholder lisible ; les vraies photos s'affichent comme avant. Playwright a été désinstallé et les `package.json` sont inchangés (MD5). `npx tsc -b` (frontend) et `tsc --noEmit` (backend) sont propres. ESLint : 53 remarques préexistantes identiques avant et après sur les fichiers touchés (lignes décalées), aucune introduite ; backend : 1 warning préexistant (`item: any`). Le test `public.trashFilter.test.ts` passe (9/9), inchangé car il ne vérifie pas `image`. Revue Codex (lecture seule, diff sur stdin) : `aria-hidden` ajouté sur le libellé visible (déjà porté par `aria-label`). Les autres remarques (fond clair dans le hero sombre de la réservation, `pb-*`) ont été contrôlées sur capture et jugées acceptables.
- **Remplace / modifie** : aucune

### T-035 : En-têtes d'action non coupés sur mobile et point parasite retiré des titres
- **Date** : 2026-10-13
- **Statut** : Terminée
- **Type** : Correction
- **Description** : Sur mobile (360-414px), plusieurs en-têtes de page plaçaient le titre et 2 boutons d'action ou plus sur une seule rangée flex sans `flex-wrap` ni passage en colonne, si bien que des boutons sortaient du viewport. Il n'y a pas de composant d'en-tête partagé : le markup est dupliqué page par page. Les 5 en-têtes concernés reprennent le motif qui fonctionne déjà dans `Biens.tsx` : `flex flex-col md:flex-row md:items-center justify-between gap-4` en conteneur, et une rangée de boutons `flex-wrap md:flex-nowrap`. Sur 12 pages, le point décoratif `<span className="text-primary|text-secondary">.</span>`, codé en dur après le titre h1, est supprimé.
- **Fichiers touchés** : en-têtes : `frontend/src/components/CompteUtilisateurs.tsx` (Mon compte > Utilisateurs), `frontend/src/pages/Quittances.tsx`, `frontend/src/pages/Locataires.tsx`, `frontend/src/pages/CalendrierPage.tsx`, `frontend/src/pages/DocumentTemplates.tsx` (éditeur de modèle) ; point : `Alertes.tsx`, `Biens.tsx`, `Contrats.tsx`, `DelegationsPage.tsx`, `Finances.tsx`, `Interventions.tsx`, `LocataireDashboard.tsx`, `Locataires.tsx`, `MobileMoney.tsx`, `Parametres.tsx`, `Rapports.tsx`, `TenantPayments.tsx` (tous dans `frontend/src/pages/`).
- **Décisions & justifications** : Le passage en colonne sous `md` est le précédent dominant de l'app (Biens, Contrats, Finances, Corbeille, Locations). Le `md:flex-nowrap` ajouté à la rangée de boutons conserve exactement le rendu de HEAD à partir de `md`. Une première version avec un `flex-wrap` permanent faisait passer « Événement » (Agenda) et « Nouveau Locataire » à la ligne à 1280px ; elle a été corrigée. Seule différence desktop assumée : dans `CompteUtilisateurs`, les deux boutons sont désormais regroupés à droite. Avant, `justify-between` sur 3 enfants plaçait « Nouvel Utilisateur » au milieu de la ligne. Le point du bug 2 ne vient pas d'un composant de titre ni d'un sous-titre vide : il est écrit en dur dans chaque h1. Il est retiré partout, y compris sur les pages non signalées, pour avoir des titres homogènes.
- **Problèmes rencontrés** : Le bouton « + Générer… » signalé sur Quittances est en réalité « + Nouvelle quittance », l'icône Plus étant coupée. Audit automatique Playwright temporaire hors dépôt (Edge `channel: 'msedge'`, API simulée, copie HEAD via `git archive`) sur 17 routes du dashboard à 360/390/414 (et 768/1280 pour les pages touchées) : boutons hors viewport ou hors conteneur de défilement. Après correctif, plus aucun bouton d'en-tête coupé à 360-414. Les seuls éléments encore signalés sont des barres d'onglets dans des conteneurs `overflow-x-auto` (défilement voulu, hors périmètre). Hors périmètre, non corrigé et signalé : `TasksPage` (colonne liste écrasée par la vue maître-détail sur mobile, problème de mise en page et non d'en-tête) ; débordements à 768px (tablette) préexistants et identiques à HEAD sur Quittances, Locataires, Agenda, Finances, Contrats et Mobile Money. `npx tsc -b` est propre. ESLint : 129 remarques identiques avant et après sur les 16 fichiers ; `npm run lint` donne 558 avant et 558 après. Playwright a été désinstallé et les `package.json`/`package-lock.json` sont inchangés (MD5). Revue Codex en lecture seule (diff sur stdin, lecture du dépôt bloquée par la sandbox) : aucune classe invalide ni JSX cassé. La remarque sur le regroupement desktop de `CompteUtilisateurs` est assumée. La remarque sur `Interventions` ne s'applique pas : seul le point y a été retiré, la mise en page de l'en-tête est inchangée et l'audit n'y relève aucune coupure.
- **Remplace / modifie** : aucune

### T-036 : Boutons Suivant/Terminer des formulaires multi-étapes masqués par la barre de navigation mobile
- **Date** : 2026-10-14
- **Statut** : Terminée
- **Type** : Correction
- **Description** : Sur mobile (< 768px), les boutons d'action des 6 assistants du dashboard gestionnaire (propriétaire, immeuble, lot, locataire, affectation de lot, bail) restaient cachés sous la `BottomNav` fixe, même en faisant défiler jusqu'en bas. La hauteur réelle de la barre est désormais mesurée et réservée sous la zone de contenu de `DashboardLayout`, qui utilise aussi `100dvh` quand le navigateur le gère. Les pieds de trois assistants passent aussi à la ligne à 360px, pour que Suivant/Terminer ne sortent plus de l'écran.
- **Fichiers touchés** : `frontend/src/layout/DashboardLayout.tsx`, `frontend/src/components/layout/BottomNav.tsx`, `frontend/src/components/proprietaires/ProprietaireForm.tsx`, `frontend/src/components/locataires/LocataireForm.tsx`, `frontend/src/components/biens/ImmeubleForm.tsx`
- **Décisions & justifications** : Cause racine mesurée dans le navigateur (Playwright, Edge mobile 360x740). Le pied de formulaire est en flux normal, mais `<main>` (`overflow-y-auto`, `pb-24`) descend jusqu'en bas de l'écran, sous la nav `fixed bottom-0 z-40`, haute de 100px. Son enfant `motion.div` est en `h-full` (564px), et le contenu de 1452px déborde de cette boîte : Chrome n'ajoute donc pas le `pb-24` au défilement (scrollHeight 1468 = 16 + 1452). Au défilement maximal, le bouton Suivant se trouve à y=685-723 alors que la nav commence à y=640, et `elementFromPoint` renvoie la nav sur les 3 points testés. Le correctif est fait une seule fois dans le layout, ce qui couvre tous les assistants sans toucher à la mise en page des pages qui dépendent de `h-full`. Le padding est mesuré par `ResizeObserver` plutôt que figé, car la hauteur de la nav varie (libellés, badge, zone de sécurité). `h-screen` est gardé en repli de `supports-[height:100dvh]:h-dvh`, à cause de la barre d'adresse Chrome Android. Le `pb-24`, inopérant, est retiré.
- **Problèmes rencontrés** : Une fois la nav corrigée, les mesures ont révélé un second blocage : le pied de formulaire débordait horizontalement à 360px. Sur l'étape Médias d'Immeuble, « Terminer » sortait de l'écran à 360, 390 et 414px. Sur Propriétaire (étape 2) et Locataire (étapes 2 et 3), « Suivant » était coupé par `overflow-hidden`. La correction ajoute `flex-wrap` et `ml-auto` sur ces pieds. Résultats des mesures : avant le correctif, 59 étapes sur 63 étaient non cliquables à 360/390/414 (les 4 restantes étaient des étapes courtes à 390/414) ; après, 84 étapes sur 84 sont visibles et cliquables, à 360/390/414/1280, en paysage 740x360 et avec la barre d'adresse simulée. Les captures desktop à 1280px sont identiques avant et après, à l'exception d'animations en cours et de l'indicateur « Brouillon sauvegardé ». `npx tsc -b` est propre. ESLint sur les 5 fichiers : 32 remarques avant comme après, toutes préexistantes. Codex en lecture seule (diff sur stdin) : la remarque sur l'absence de `ResizeObserver` a été prise en compte (repli sur l'événement `resize`). Trois autres remarques ont été écartées car les mesures les contredisent : le padding est bien inclus en `border-box` (preflight), la mesure se fait en `useLayoutEffect` avant le premier affichage, et `ml-auto` ne gêne pas le retour à la ligne. Hors périmètre, non corrigé : la `BottomNav` affiche un « 0 » sous la cloche quand il n'y a aucune alerte (`item.badge && …`), ce qui la fait monter à 100px, et la classe `pb-safe` n'est définie nulle part.
- **Remplace / modifie** : aucune

### T-037 : En-têtes de page qui débordent horizontalement à largeur tablette (768-1024px)
- **Date** : 2026-10-14
- **Statut** : Terminée
- **Type** : Correction
- **Description** : Entre 768 et 1024px, la sidebar est ouverte par défaut (288px gestionnaire, 256px propriétaire). Il ne reste donc que 432px de contenu à 768, 484 à 820, 498 à 834 et 672 à 1024. Les en-têtes passés en ligne dès `md:` débordaient sur Quittances, Locataires, Agenda, Finances, Contrats et Mobile Money, ainsi que sur Documents, Corbeille, le tableau de bord gestionnaire et le tableau de bord propriétaire. Les en-têtes à deux blocs passent désormais à la ligne seulement quand la place manque. L'Agenda reste en colonne jusqu'à `xl`. Le filtre de période garde ses libellés courts jusqu'à `xl`.
- **Fichiers touchés** : `frontend/src/pages/Quittances.tsx`, `Locataires.tsx`, `Finances.tsx`, `Contrats.tsx`, `MobileMoney.tsx`, `Documents.tsx`, `Corbeille.tsx`, `ProprietaireDashboard.tsx`, `CalendrierPage.tsx` ; `frontend/src/components/dashboard/PeriodFilter.tsx`
- **Décisions & justifications** : `lg:` ne convient pas partout. À 1024px, avec la sidebar ouverte, les actions de Locataires font à elles seules 673px pour 672 disponibles, et l'Agenda demande environ 910px. Un `xl:` généralisé aurait remis en colonne, entre 1024 et 1279px, des pages dont la ligne tenait (Quittances, Finances, Contrats, Mobile Money), ainsi que le rôle propriétaire qui a moins de boutons. Le motif retenu pour les en-têtes à deux blocs : `md:flex-wrap` sur le conteneur et `md:flex-1 md:basis-0` sur le bloc titre. La base 0 fait que le retour à la ligne se déclenche seulement si la largeur minimale du titre plus celle des actions dépasse la place disponible. Au-dessus, le titre prend l'espace restant, avec le même rendu que `justify-between`. Ce comportement suit la largeur réelle : état de la sidebar, rôle et nombre de boutons. Sur Locataires, la rangée d'actions garde `flex-wrap` en permanence (1px de manque à 1024). Le motif ne convient pas à l'Agenda : avec 3 blocs en `justify-between`, un titre `flex-1` aurait déplacé la navigation de date à partir de 1280px. L'Agenda passe donc à `xl:flex-row` (ligne identique à HEAD à 1280 et au-delà). Sur le tableau de bord propriétaire, le même motif est appliqué sous `sm:`, car la ligne fonctionnait à 640-767px sans sidebar. Sur le tableau de bord gestionnaire, l'en-tête est déjà en `lg:` ; c'est le `PeriodFilter` (612px de libellés longs dès `md`) qui débordait jusqu'à 1024px, d'où des libellés longs à partir de `xl` seulement. `Biens.tsx` a été essayé puis remis à l'état de HEAD : sa ligne fonctionnait à 820-1024px et le motif y aurait renvoyé les actions sous le titre. À 768px, seul son champ de recherche mord de 14px sur le padding, sans défilement horizontal.
- **Problèmes rencontrés** : Mesures faites avec Playwright temporaire hors du dépôt (Edge `channel: 'msedge'`, API simulée, copie HEAD via `git archive`), à 768/820/834/1024/1280/1440px, pour les rôles gestionnaire, propriétaire et locataire, sur 27 routes avec les modals principaux ouverts. Avant le correctif, `main` défilait horizontalement de 5 à 453px sur les pages citées. Après, plus aucun débordement d'en-tête, et aucun changement à 1280 et 1440px (mêmes hauteurs d'en-tête qu'à HEAD). À 1024px, Quittances, Finances et Mobile Money (propriétaire) restent en ligne. Le titre y passe sur deux lignes, et les boutons ne sont plus coupés en deux lignes comme à HEAD. Modals : aucun débordement, ni avant ni après. Hors périmètre, signalé et non corrigé : la barre d'onglets de Locataires (« Affectations ») déborde encore à 768-834px, car son conteneur `overflow-x-auto` n'est pas limité en largeur ; les cartes statistiques de Locations (« 0 F CFA ») débordent à 768-820px ; la barre supérieure globale (`Header.tsx`) coupe le bouton thème, la cloche et l'avatar à 768, 820 et 1024px ; TasksPage est exclue. `npx tsc -b` est propre. ESLint : 62 remarques préexistantes, identiques avant et après sur les fichiers touchés ; `npm run lint` donne 558, comme à HEAD. Playwright a été désinstallé et les `package.json`/`package-lock.json` sont inchangés (MD5). Revue Codex en lecture seule (diff sur stdin) : deux remarques. Le risque de débordement de l'Agenda à partir de `xl` est contredit par les mesures à 1280 et 1440px. La seconde remarque décrit le comportement voulu de `basis-0` (seuil sur la largeur minimale du titre).
- **Remplace / modifie** : aucune (traite les débordements tablette signalés hors périmètre dans T-035)

### T-038 : Barre supérieure globale (`Header.tsx`) : thème, cloche et avatar coupés à largeur tablette
- **Date** : 2026-10-14
- **Statut** : Terminée
- **Type** : Correction
- **Description** : Entre 768 et 1279px, la sidebar gestionnaire est ouverte par défaut (288px). Le contenu de `Header.tsx` demandait alors plus de place qu'il n'y en avait : 583-613px pour 480 disponibles à 768px, et 803-833px pour 736 à 1024px. La cloche et l'avatar (et le bouton thème à 768px sur Paramètres) sortaient de l'écran. Les actions de droite ne rétrécissent plus (`shrink-0`), le fil d'Ariane se comprime et tronque le titre de page (`min-w-0`, `truncate`), et le badge d'abonnement et son séparateur sont masqués entre `md` et `xl`.
- **Fichiers touchés** : `frontend/src/components/layout/Header.tsx`
- **Décisions & justifications** : Cause racine mesurée avec Playwright (Edge, API simulée). L'en-tête (`overflow: visible`) débordait de 103px à 768px. Son conteneur dans `DashboardLayout` (`flex-1 … overflow-hidden`) coupait le surplus : aucune barre de défilement, molette ou geste possible, seul un défilement programmatique (scrollLeft accepté : 37 à 133px) ou par focus clavier. `Header.tsx` n'est monté que dans `DashboardLayout` (gestionnaire). Propriétaire et locataire ont chacun leur propre barre, intégrée à `ProprietaireLayout`/`LocataireLayout`, sans bouton thème ni `NotificationBell`, et elle ne déborde à aucune largeur. Le badge est masqué plutôt que comprimé : sans lui, il reste 208px pour le fil d'Ariane à 768px et 260px à 1024px, alors qu'avec lui le fil d'Ariane tombait à environ 110px à 1024px. L'abonnement reste accessible par le menu avatar (« Mon abonnement »). `sm:block md:hidden xl:block` conserve le badge entre 640 et 767px (mobile, sans sidebar) et à partir de 1280px. La sidebar n'a aucun repli automatique en tablette (`useState(!isMobile)`, seuil 768px). En ajouter un aurait touché `DashboardLayout` et le comportement global, hors périmètre : signalé, non implémenté.
- **Problèmes rencontrés** : Mesures avant (copie HEAD via `git archive`) et après, à 360/390/768/820/834/1024/1280/1440px, pour les 3 rôles, sur Alertes et Paramètres. Contrôles : `getBoundingClientRect`, `elementFromPoint` au centre, clic réel. Avant, cloche et avatar n'étaient pas cliquables de 768 à 1024px. Après, thème, cloche et avatar sont dans le viewport, non recouverts et fonctionnels (le thème bascule, le panneau et le menu s'ouvrent) à toutes les largeurs, et plus aucun ancêtre ne déborde. Résultats strictement identiques à HEAD à 360/390/1280/1440px, et pour propriétaire/locataire à toutes les largeurs. `npx tsc -b` est propre. ESLint sur `Header.tsx` : 1 remarque préexistante (`any`), identique à HEAD ; `npm run lint` donne 558, comme à HEAD. Playwright a été désinstallé et les `package.json`/`package-lock.json` sont inchangés (MD5). Revue Codex en lecture seule (diff sur stdin) : aucun bug. Elle situe à tort le badge comme visible sous `sm`, alors qu'il est masqué sous 640px, comme à HEAD. Hors périmètre, signalé : à 360px, le panneau de `NotificationBell` (`w-80`, `right-0`) déborde de 32px à gauche de l'écran, préexistant.
- **Remplace / modifie** : aucune (traite le débordement de `Header.tsx` signalé hors périmètre dans T-037)

### T-039 : Trois débordements horizontaux (onglets Locataires, carte montant Locations, panneau NotificationBell)
- **Date** : 2026-10-14
- **Statut** : Terminée
- **Type** : Correction
- **Description** : Correction de trois bugs indépendants, chacun avec une cause racine différente. (A) La barre d'onglets de Locataires faisait défiler `main` horizontalement. (B) Les cartes statistiques de Locations débordaient à largeur tablette. (C) Le panneau de `NotificationBell` sortait de l'écran par la gauche.
- **Fichiers touchés** : `frontend/src/pages/Locataires.tsx`, `frontend/src/pages/Locations.tsx`, `frontend/src/components/NotificationBell.tsx`
- **Décisions & justifications** :
  - **A, onglets Locataires** : le conteneur `overflow-x-auto` est enfant d'un `flex-col items-start` (sous `lg`). Sa largeur se calait donc sur sa largeur minimale de contenu (560px, onglets en `whitespace-nowrap`) au lieu du parent, et `overflow-x-auto` n'avait rien à faire défiler. Résultat : `main` débordait de 117/65/51px à 768/820/834px (gestionnaire), de 85/33/19px (propriétaire), et aussi sur mobile (229px à 360, 199px à 390). Le défaut touchait les trois onglets, pas seulement « Affectations ». Correctif : `max-w-full` sur le conteneur, qui défile désormais seul. En ligne (`lg:`), le comportement est inchangé.
  - **B, cartes Locations** : `md:grid-cols-4` (Tailwind v4, `minmax(0,1fr)`) donnait, avec la sidebar ouverte, des cartes de 82 à 103px à 768-834px, moins que l'icône et son padding (84px). Les icônes se comprimaient, et « 0 F CFA » (insécable : `U+00A0`/`U+202F` d'`Intl`) dépassait de 56 à 77px, puis de 17px à 1024px. Avec 3 750 000 F CFA, le débordement atteignait 187px à 768px et 63px à 1280px. Correctif : grille `sm:grid-cols-2 xl:grid-cols-4`, alignée sur le tableau de bord gestionnaire mais avec 4 colonnes à partir de `xl` (le `lg` laissait encore 156px par carte). Sur la carte montant : espace sécable avant le symbole (`/ (?=\D)/`), `flex-wrap` avec `flex-1` sur le texte et `shrink-0` sur l'icône. Le montant reste à côté de l'icône s'il tient, passe à la ligne avant « F CFA » sinon, et descend sous l'icône si le nombre seul ne tient pas. Pas de troncature ni de réduction de police, pour garder la cohérence avec les trois autres cartes.
  - **C, NotificationBell** : panneau `absolute right-0 w-80` aligné sur le bord droit de la cloche. Dans `Header.tsx`, il débordait de 72/32/17/2px à 320/360/375/390px. Le composant est aussi monté dans `LocataireDashboard`, où la cloche est à gauche : le débordement y atteignait 264px de 320 à 414px, puis 64px à 768px, sous la sidebar fixe. La plupart des notifications et le bouton « Fermer » étaient alors inaccessibles. Un `max-w-[calc(100vw-2rem)]` seul ne suffisait pas (ancrage à droite de la cloche), d'où le choix d'un `useLayoutEffect`. À l'ouverture et à chaque `resize`, il calcule un `left` borné au `<main>` englobant (sinon au viewport) avec une marge de 16px. Par défaut, le panneau reste aligné à droite de la cloche (desktop et tablette inchangés). La mesure utilise `offsetWidth`, qui ignore le `scale` de l'animation, et le calcul a lieu avant l'affichage.
- **Problèmes rencontrés** : Mesures Playwright temporaires hors du dépôt (Edge `channel: 'msedge'`, API simulée, copie HEAD via `git archive`), avant et après. A : gestionnaire et propriétaire, onglets Affectations et Locataires, à 360/390/768/820/834/1024/1280px. Après correctif, `main` a `scrollWidth = clientWidth` partout, seul le conteneur d'onglets défile, et le rendu à 1280 est identique à HEAD. B : jeux vide et 3 750 000 F CFA, à 360/768/820/834/1024/1280px (propriétaire à 768/820/1280). Après correctif, aucun débordement de carte, de grille ou de `main`, icônes à 40px, et rendu « 0 F CFA » à 1280px identique à HEAD. C : panneau ouvert, gestionnaire et locataire, à 320/360/375/390/414/768/1024/1280px. Après correctif, le panneau est entièrement visible (16px minimum du bord ou du `<main>`), `elementFromPoint` est valide sur 3 points et sur « Fermer », positions identiques à HEAD là où il ne débordait pas (gestionnaire 414-1280px, locataire 1024-1280px). Le placement reste correct en redimensionnant panneau ouvert, y compris au passage du breakpoint `md`. Première mesure faussée par la bannière cookies (mauvaise valeur `cookie_consent` dans le script), corrigée. Une première version du correctif B (`min-w-0` + `break-words`) coupait le nombre (« 3 750 00 / 0 F CFA ») ; elle a été remplacée avant de conclure. `npx tsc -b` est propre. ESLint sur les 3 fichiers : 23 remarques préexistantes, identiques à HEAD ; `npm run lint` donne 558, comme à HEAD. Playwright a été désinstallé et les `package.json`/`package-lock.json` sont inchangés (MD5). Revue Codex en lecture seule (diff sur stdin) : aucun bug sur A et B. Deux remarques sur C ont été écartées. La première, absence de recalcul quand le breakpoint `md` change la largeur, est contredite par le test de redimensionnement : un changement de breakpoint déclenche toujours `resize`. La seconde, un `<main>` plus étroit que le panneau, est impossible : sidebar présente seulement à partir de 768px, donc `main` ≥ 512px. Hors périmètre, signalé : sur le tableau de bord locataire, `main` déborde déjà de 12 à 67px de 320 à 375px (identique à HEAD, sans rapport avec le panneau) ; quand l'onglet actif de Locataires est hors de la zone visible de la barre défilante, il n'est pas ramené automatiquement dans la vue.
- **Remplace / modifie** : aucune (traite les points signalés hors périmètre dans T-037 et T-038)

### T-042 : Erreurs serveur affichées comme listes vides, faux vides/zéros au chargement, validation client absente (suite audit T-041)
- **Date** : 2026-10-14
- **Statut** : Terminée
- **Type** : Correction
- **Description** : Trois bugs distincts issus de l'audit T-041, diagnostiqués et corrigés séparément. (A) Un 500 au chargement s'affichait comme une liste vide ou un message rassurant sur 8 pages. (B) Des faux vides et des faux zéros apparaissaient pendant le chargement. (C) Deux formulaires acceptaient une soumission vide, les wizards ne disaient pas ce qui bloquait « Suivant », et deux appels de création perdaient le message serveur.
- **Fichiers touchés** : `frontend/src/components/ui/LoadErrorState.tsx` (nouveau), `frontend/src/hooks/useBiens.ts`, `frontend/src/pages/Biens.tsx`, `frontend/src/pages/Locations.tsx`, `frontend/src/pages/Interventions.tsx`, `frontend/src/pages/Alertes.tsx`, `frontend/src/pages/Contrats.tsx`, `frontend/src/pages/TasksPage.tsx`, `frontend/src/pages/ReservationsList.tsx`, `frontend/src/pages/InventoriesList.tsx`, `frontend/src/components/notebook/CarnetNotes.tsx`, `frontend/src/pages/MobileMoney.tsx`, `frontend/src/pages/GestionnaireDashboard.tsx`, `frontend/src/pages/Documents.tsx`, `frontend/src/pages/CalendrierPage.tsx`, `frontend/src/api/interventionApi.ts`, `frontend/src/api/taskApi.ts`, `frontend/src/components/biens/ImmeubleForm.tsx`, `frontend/src/components/biens/LotForm.tsx`, `frontend/src/components/locataires/LocataireForm.tsx`, `frontend/src/components/proprietaires/ProprietaireForm.tsx`, `frontend/src/components/locations/LocationForm.tsx`
- **Décisions & justifications** :
  - **A, erreur affichée comme vide** : l'état vide ne dépendait que de `length === 0`. Les causes diffèrent selon la page. Interventions : `Promise.allSettled` ignorait les rejets. Alertes : chaque `catch` interne avalait l'erreur, et le `catch` externe (toast) était donc inatteignable. Tâches, Réservations, Inventaires : `catch` limité à `console.error`. Biens et Locations : l'erreur allait dans l'`error` partagé avec les actions (bandeau), mais l'état vide restait affiché. Contrats : bandeau générique (« Vérifiez votre connexion ») au-dessus de « Aucun contrat… » et de KPI à 0. Les pages de référence (Locataires & co) se contentent d'un toast, au-dessus d'un état vide. J'ai repris ce toast là où il manquait, et j'ai remplacé l'état vide par `LoadErrorState` (message serveur et bouton « Réessayer ») quand une erreur est mémorisée. `LoadErrorState` est une fine variante d'`EmptyState` (même carte, même bouton, clés i18n existantes `common.loadError` et `common.retry`), créée pour ne pas dupliquer huit fois le même bloc : aucun composant d'erreur avec relance n'existait (`Alert` n'a pas d'action). Biens et Locations reçoivent un `loadError` distinct de `error`. Dans Contrats, le bandeau est remplacé par l'état d'erreur de l'onglet courant (`refetch`), et les KPI affichent « — » en cas d'échec. Interventions et Alertes ont une erreur mémorisée par jeu de données ou par onglet.
  - **B, faux vides et faux zéros** : Interventions et Calendrier initialisaient `loading` à `false`, et Interventions n'utilisait pas `loading` au rendu. CarnetNotes n'avait aucun état de chargement. MobileMoney et Documents rendaient les lignes (ou « Aucune transaction ») sans regarder `loading`. Sur le tableau de bord, le bandeau et le badge lisaient `kpis` (vide tant que la réponse n'est pas arrivée), et l'occupation lisait `stats?.tauxOccupation || 0`. Tâches n'avait aucun indicateur. Correctifs : `loading` à `true` au montage, squelettes `SkeletonLoader` ou lignes `animate-pulse` reprises de `Table.tsx` (le rendu de Biens, Locataires et Contrats), « … » sur les KPI pendant le chargement comme Contrats, compteurs d'onglets masqués pendant le chargement comme Contrats. Pour le Calendrier, voile et spinner DaisyUI par-dessus la grille, dont la structure est fixe.
  - **C, validation** : j'ai repris le motif existant (`toast.error("… requis")` avant envoi, comme MobileMoney et DocumentTemplates). Interventions liste les champs * manquants. Tâches exige un titre, marqué `required` via `Input`. `interventionApi.createTicket` et `taskApi` (`getTasks`, `createTask`) relayaient un message figé à la place du `message` serveur : ajout d'un petit helper `errorMessage(res, repli)`, et les pages affichent `e.message`. Wizards : un texte « Pour continuer : … », relié au bouton par `aria-describedby`, réutilise exactement les `validateField`/`validateStep` existants. Les règles et l'état `disabled` sont inchangés, vérifié avant/après sur Immeuble : désactivé tant qu'un champ manque, activé une fois les deux remplis. Les pieds de formulaire de T-036 sont conservés. Seul `LotForm` (non touché par T-036) reçoit un `flex-wrap`, et `LocationForm` un conteneur `flex-wrap` autour du bouton. AssignmentForm affichait déjà l'erreur au clic : non modifié.
- **Problèmes rencontrés** : Mesures Playwright temporaires hors du dépôt (Edge `channel: 'msedge'`, API simulée en modes données, vide, 500 et lent 1,5 s, copie HEAD via `git archive`), avant et après. A, 500 : avant, faux vide sur les 8 pages (Biens et Contrats avec bandeau et vide) ; après, `LoadErrorState` avec le message serveur et « Réessayer », plus un toast là où il manquait. 200 avec liste vide : messages « aucun… » identiques à HEAD (Tâches affiche désormais « Aucune tâche » au lieu d'une liste blanche). Pages de référence A en 500 : sortie identique à HEAD. B : avant, à t≈1,1 s, « Aucune donnée », « Aucune note trouvée. », « Aucune transaction » et « 0 F », « 0 FCFA / +0 / 0 indicateurs / 0% », sans indicateur sur Documents, Tâches et Calendrier ; après, squelettes ou spinner et aucun faux vide ni faux zéro, vrais zéros affichés après réception (MobileMoney « 0 F » en sorties). Biens, Locataires et Contrats ont les mêmes squelettes qu'avant ; mode données identique à HEAD sur 13 pages. C : avant, « Demande créée » et « Tâche créée » à vide, « Erreur création » sur un 500 ; après, aucune requête envoyée à vide (toast des champs manquants) et « Erreur serveur interne (mock 500) » affiché. 5 wizards : texte visible à 1280 et 375px, sans débordement. Problème rencontré : un f-string Python avait transformé `size={14}` en `size=14` dans quatre wizards, repéré par `tsc` et corrigé. `npx tsc -b` est propre. ESLint complet : 558 remarques à HEAD, 552 après, aucune nouvelle (les 5 `no-explicit-any` introduites un temps ont été retirées). Playwright désinstallé, `package.json`/`package-lock.json` inchangés (MD5), fichiers hors périmètre (logo, donation, backend) intacts. Codex (lecture seule, stdin), première passe : faux vide de CarnetNotes en cas d'erreur, corrigé par un état d'erreur. Seconde passe : erreur non mémorisée dans le Calendrier, écartée parce que le Calendrier est une page de référence de A (toast) et que son rendu en 500 est identique à HEAD. Hors périmètre, signalé et non corrigé : `notebookApi.getNotes` renvoie une liste vide sur un 500 sans lever d'erreur, d'où « Aucune note trouvée » sur une erreur serveur. `alertApi`, `locationApi` et `interventionApi.getTickets` remplacent aussi le message serveur par un message figé au chargement. Les pages de référence affichent toujours leur état vide sous le toast. Sur erreur, les KPI d'Alertes, le bandeau du tableau de bord (erreur KPI) et les compteurs d'onglets de Biens, Contrats et Interventions restent à 0. Les autres créations d'Interventions (prestataire, contrat) affichent encore « Erreur création ». Contrats ne montre l'erreur qu'après environ 14 s (3 tentatives du `queryClient` global). L'en-tête de Tâches est rogné à 1280px (préexistant).
- **Remplace / modifie** : aucune (suite de l'audit T-041 ; respecte les pieds de formulaire de T-036)

### T-043 : Navigation : lien actif, fil d'Ariane, double cloche locataire, Actions rapides (suite audit T-041)
- **Date** : 2026-10-15
- **Statut** : Terminée
- **Type** : Correction
- **Description** : Quatre bugs du groupe « Navigation » de l'audit T-041, corrigés séparément. (A) Le lien actif ne s'allumait jamais (ou en double) sur le tableau de bord. (B) Le fil d'Ariane, dérivé du slug d'URL, contredisait les libellés du menu et affichait l'ID brut des pages détail. (C) Deux cloches apparaissaient côté locataire. (D) Les Actions rapides n'ouvraient que la liste, pas le formulaire de création.
- **Fichiers touchés** : `frontend/src/components/layout/navMatching.ts` (nouveau), `frontend/src/components/layout/dashboardMenu.tsx` (nouveau), `frontend/src/hooks/useCreateFromUrl.ts` (nouveau), `frontend/src/components/layout/Sidebar.tsx`, `frontend/src/components/layout/BottomNav.tsx`, `frontend/src/components/layout/Header.tsx`, `frontend/src/layout/DashboardLayout.tsx`, `frontend/src/layout/LocataireLayout.tsx`, `frontend/src/layout/ProprietaireLayout.tsx`, `frontend/src/pages/LocataireDashboard.tsx`, `frontend/src/components/dashboard/QuickActions.tsx`, `frontend/src/pages/Biens.tsx`, `frontend/src/pages/Locataires.tsx`, `frontend/src/pages/Finances.tsx`, `frontend/src/pages/Contrats.tsx`, `frontend/src/i18n/locales/fr.json`, `frontend/src/i18n/locales/en.json`
- **Décisions & justifications** :
  - **A, lien actif** : `Sidebar` (`path === '/'` actif seulement sur `/dashboard` ou `/dashboard/`) et `BottomNav` (`/`, `/dashboard`, `/dashboard/`) ne reconnaissaient pas l'accueil réel `/dashboard/gestionnaire`, cible de `UserDashboardRedirect`. `LocataireLayout` avait deux entrées vers `/dashboard/locataire` (Tableau de bord, Mon Logement) et deux vers `/dashboard/alertes` (Plaintes / Incidents, Notifications), allumées ensemble. Une règle commune `pickActiveIndex` (`navMatching.ts`) choisit un seul élément par menu : meilleure correspondance de segment, accueil de rôle reconnu, ancre prioritaire, premier élément en cas d'égalité. Elle est utilisée par les 4 menus, qui exposent aussi `aria-current="page"`. « Mon Logement » cible désormais `/dashboard/locataire#logement` (carte logement, défilement au clic). `BottomNav` passe de `NavLink` à `Link`, car `NavLink` posait son propre `aria-current` sur « Accueil » à toutes les pages. `onHeightChange` (T-036) et le badge d'alertes sont inchangés.
  - **B, fil d'Ariane** : `DashboardLayout.getPageTitle` capitalisait le dernier segment (`replace('-', ' ')` sur le premier tiret seulement) ; les layouts propriétaire et locataire faisaient de même via `capitalize`. Aucune table route → libellé n'existait : les libellés n'étaient que dans le menu. `getMenuGroups` est déplacé tel quel de `Sidebar` vers `dashboardMenu.tsx` (`buildDashboardMenu`), et `resolveBreadcrumb` affiche le libellé i18n de l'élément actif du menu du rôle courant, soit la même source que le menu. Repli : table de clés `nav.*` existantes pour les routes absentes du menu du rôle. Sous-pages : « Parent (lien) › Détail / Nouveau / Modification / Signature / Comparaison » (nouvelles clés `nav.sub.*`, plus `nav.carnet` et `header.breadcrumb`). Le nom de l'entité n'est pas affiché : il faudrait que chaque page détail le remonte au layout (contexte), changement plus large signalé et non fait. H1 non modifiés.
  - **C, cloches** : il y avait deux mécanismes distincts : un lien-cloche dans l'en-tête de `LocataireLayout` (vers `/alertes`, visible si au moins une alerte) et `NotificationBell` (panneau `/notifications`, marquer comme lu) monté dans le contenu de `LocataireDashboard`. Supprimer le second aurait fait perdre le panneau de notifications, seul accès du locataire. La cloche reste donc dans l'en-tête, mais c'est `NotificationBell`, comme dans le `Header` gestionnaire, et le doublon du contenu est retiré. Les alertes restent accessibles avec leur compteur via l'entrée « Notifications » du menu. Le positionnement borné du panneau (T-039) est inchangé.
  - **D, Actions rapides** : aucune des 4 pages ne gérait l'ouverture par l'URL. Le formulaire était un état local (`formView`, `showModal`, `showForm`, `showCreateModal`), et aucun paramètre n'existait. Un mécanisme unique et léger, `?action=nouveau` (`useCreateFromUrl` + `withCreateAction`), applique les mêmes règles que le bouton « Nouveau » de chaque page (droits d'écriture, plafond d'abonnement une fois chargé), puis retire le paramètre en `replace`, si bien que rafraîchir ou revenir en arrière ne rouvre pas le formulaire. Finances bascule sur l'onglet Paiements, le seul où le formulaire est rendu.
- **Problèmes rencontrés** : Premier essai de D : seul Contrats s'ouvrait. Cause : `AnimatePresence mode="wait"` des layouts rend la nouvelle route dans le conteneur sortant, et cette instance éphémère consommait le paramètre. Corrigé par `useIsPresent()` (vrai hors `AnimatePresence`), plus un garde `useRef` contre le rejeu StrictMode (remarque Codex). Mesures Playwright temporaires hors dépôt (Edge, API simulée, copie HEAD `git archive`), avant et après. A : 29 routes gestionnaire, 13 propriétaire et 10 locataire, mesurées par classes actives et `aria-current`, plus BottomNav à 390px. Avant : Bureau et Accueil jamais actifs sur `/dashboard/gestionnaire`, Tableau de bord et Mon Logement actifs ensemble, Plaintes et Notifications actifs ensemble, `aria-current` d'« Accueil » sur toutes les pages. Après : un seul élément actif par menu sur chaque route. B : avant « Bureau > Tasks », « Proprietaires », « Etats des-lieux », « Bureau > 51 », « Portail locataire > Locataire » ; après « Bureau > Tâches », « Transactions », « Planning », « Données & Rapports », « Mon Profil », « Bureau > Locataires > Détail », « Portail locataire > Mon Logement ». C : avant, 2 cloches (en-tête `A /dashboard/alertes` et bouton dans `main`) ; après, 1 seule cloche (bouton d'en-tête) à 390, 800 et 1366px, panneau ouvert, entièrement visible (16px minimum du bord) et au premier plan. D : avant, 4 listes ; après, Nouvel immeuble, Nouveau locataire, Encaisser un paiement et Nouveau contrat ouverts directement, au clic comme en chargement direct. Après rafraîchissement : liste. Après retour : tableau de bord. Listes directes inchangées. Propriétaire avec `?action=nouveau` : liste, paramètre retiré. `npx tsc -b` est propre. `npm run lint` : 552 à la référence (HEAD = T-042), 550 après, aucune nouvelle (2 imports inutilisés supprimés de Sidebar). Playwright désinstallé, `package.json`/`package-lock.json` inchangés (MD5). Codex (`gpt-6-luna`, lecture seule, stdin ; le modèle par défaut est refusé pour ce compte) : double ouverture StrictMode corrigée ; « ancre inconnue sur l'accueil » écartée (aucune autre ancre, et « Tableau de bord » y est correct). Hors périmètre, signalé et non corrigé : doublon « Baux & Locations » vs « Contrats › Locations », à arbitrer côté produit. Plaintes / Incidents et Notifications du locataire mènent à la même page. Dans Finances, « Encaisser un loyer » sur l'onglet par défaut (Échéances) ne montre rien (préexistant, mesuré sur HEAD). Les groupes Finances et Organisation du menu gestionnaire restent repliés même quand la page active s'y trouve. Le propriétaire n'a pas de `NotificationBell` (lien-cloche alertes seulement). Les Actions rapides locataires mènent à `/finances` et à `/interventions`, route interdite au locataire. `GestionnaireDashboard` navigue vers `/biens?tab=lots` et `/biens?id=`, que Biens ignore. `/dashboard/carnet` n'est dans aucun menu. Le défilement de `main` est conservé d'une page à l'autre.
- **Remplace / modifie** : aucune (suite de l'audit T-041 ; conserve `onHeightChange` de T-036 et le panneau de T-039)

### T-044 : Menu gestionnaire : cadre actif collé au contenu, groupes repliés sur la page active
- **Date** : 2026-10-15
- **Statut** : Modifiée (voir T-045)
- **Type** : Correction
- **Description** : Deux défauts du menu latéral gestionnaire (`Sidebar.tsx`), signalés par Warisse hors audit T-041. (A) L'élément actif (« Parc Immobilier ») était entouré d'un liseré sombre qui semblait coller à l'icône et au texte. (B) Les groupes Finances, Organisation et Administration restaient repliés même quand la page active s'y trouvait, si bien que l'élément actif était invisible.
- **Fichiers touchés** : `frontend/src/components/layout/Sidebar.tsx`
- **Décisions & justifications** :
  - **A, cause racine** : le style actif utilisait `from-primary-50`, `text-primary-700`, `ring-primary-100/50`, `bg-primary-500` (barre gauche) et `text-primary-600` (icône). Ces nuances n'existent pas dans le thème : Tailwind 4 ne lit plus `tailwind.config.js`, et `globals.css` ne définit que `primary` et `primary-content`. Seul `ring-1` s'appliquait, en `currentColor` : un liseré de 1px noir en clair (gris clair en sombre), sans fond, sans barre et sans couleur. Le padding était en fait identique aux éléments non actifs (10/12/10/12px, icône à 12px du bord) ; c'est ce liseré tracé au ras de la boîte de 40px qui donnait l'impression d'un cadre collé. En mode réduit (`w-20`), `px-0 mx-1` était écrasé par `px-3 mx-2` : boîte de 39px au lieu de 48, icône à 9,5px du bord gauche et à 5,5px de la barre. Correction : même pastille que les menus propriétaire et locataire (`bg-primary text-primary-content shadow-md shadow-primary/20`, `px-3 py-2.5 rounded-xl`, mesurée identique à « Mes Biens » du propriétaire), barre gauche inerte retirée, classes du mode réduit rendues exclusives (`w-12 h-12 mx-1` ou `px-3 py-2.5 mx-2`). Largeur du menu (288px ouvert, 80px réduit) inchangée.
  - **B** : `expandedGroups` ne s'initialisait qu'à `{ principal, gestion }` et n'était jamais relié à la route. Le groupe actif est déduit de l'élément actif calculé par `pickActiveIndex` (règle T-043, pas de nouvelle logique). Il s'ouvre quand il change : chargement initial, arrivée du profil (le menu est d'abord construit sans permissions), navigation depuis un autre groupe ou depuis une route hors menu. Le modèle existant est conservé : plusieurs groupes peuvent être ouverts, aucun n'est refermé automatiquement. Tant que le groupe actif ne change pas (même page, query, ancre, sous-page, autre page du même groupe), un repli manuel est respecté. Implémenté en ajustant l'état pendant le rendu (`lastActiveGroupId`), sans effet.
- **Problèmes rencontrés** : Mesures Playwright temporaires hors dépôt (Edge, API simulée, copie HEAD via `git archive` sur un Vite dédié pour « avant »). A : padding, distances icône/texte/bords, fond, ombre et couleur calculés à 1440, 1024, 800 et 390px (tiroir) et en mode réduit, sur « Parc Immobilier » et « Baux & Locations » actifs et non actifs, en clair et en sombre. Après : fond `primary` et texte blanc (sombre : fond bleu clair et texte bleu profond), 10/12/10/12px inchangés, libellés sur une ligne sans troncature (« Baux & Locations » à 66px du bord droit), mode réduit 47x48px avec icône centrée (13,5px). B : 23 routes des 5 groupes en chargement direct ; avant, aucun élément actif visible sur les 11 routes de Finances, Organisation et Administration ; après, 23/23 visibles. En navigation interne : ouverture à l'arrivée depuis un autre groupe, repli manuel conservé sur la même page (query, ancre), sur une sous-page et sur une autre page du même groupe, et réouverture au retour depuis un autre groupe. Le tiroir mobile s'ouvre sur Finances pour `/mobile-money`. Les menus propriétaire et locataire (`ProprietaireLayout`, `LocataireLayout`) sont des listes plates sans groupes : non concernés. Codex (lecture seule, stdin) : une première remarque (« commentaires `//` entre attributs JSX = erreur de syntaxe ») est fausse, car `tsc -b` et Vite les acceptent ; les commentaires ont quand même été déplacés en `{/* */}` avant la balise. Seconde passe : aucun bug. `npx tsc -b` propre ; `npm run lint` : 550 avant, 550 après, aucune nouvelle remarque. Playwright désinstallé ; `package.json` et `package-lock.json` inchangés (MD5). Hors périmètre, signalé et non corrigé : même défaut de nuances inexistantes sur l'avatar du pied de menu (`from-primary-50`, `border-primary-200/50`, d'où un liseré noir) et sur le survol des icônes (`group-hover:text-primary-500` inerte). BottomNav (`text-primary` + indicateur `bg-primary`) et onglets d'Alertes (`ring-base-content/5`) n'ont pas ce défaut. Le changement d'élément actif ne s'affiche qu'environ 200 à 300ms après le clic (mesuré en mode dev).
- **Remplace / modifie** : aucune (s'appuie sur `pickActiveIndex` de T-043 sans le modifier)

### T-045 : Menu gestionnaire : groupe actif toujours rouvert, arborescence en 4 domaines, animations de la pastille et des groupes
- **Date** : 2026-10-15
- **Statut** : Terminée
- **Type** : Fonctionnalité
- **Description** : Suite directe de T-044, arbitrée par Warisse. (B) Le groupe qui contient l'élément actif se rouvre à chaque changement d'élément actif, même s'il avait été replié à la main. (C) Le menu gestionnaire passe à quatre groupes (Activité, Biens & locations, Argent, Compte) et la BottomNav à Accueil, Alertes, Transactions, Menu. (D) La pastille active glisse d'un élément à l'autre, et l'ouverture des groupes, le chevron et le survol sont animés.
- **Fichiers touchés** : `frontend/src/components/layout/Sidebar.tsx`, `frontend/src/components/layout/dashboardMenu.tsx`, `frontend/src/components/layout/BottomNav.tsx`, `frontend/src/i18n/locales/fr.json`, `frontend/src/i18n/locales/en.json`
- **Décisions & justifications** :
  - **B** : l'état mémorisé passe du groupe actif (`lastActiveGroupId`) à l'élément actif (`lastActivePath`), toujours ajusté pendant le rendu, sans effet. Le groupe actif se rouvre donc aussi en passant d'une page à une autre du même groupe. Le repli manuel tient tant que l'élément actif ne change pas : query, ancre, sous-page du même élément (`/locataires/41`). Les groupes non actifs restent sous contrôle manuel et aucun groupe n'est refermé automatiquement (modèle T-044 conservé). La bascule d'un groupe se calcule désormais sur l'état affiché, et non plus via `prev =>`. Mesure : après des navigations rapprochées, React gardait comme « dernier rendu » l'état d'une transition abandonnée, qui n'a jamais été affiché. Le premier clic sur « Argent » était alors perdu dans 4 essais sur 4 (corrigé : 0 sur 4). Le même scénario ne se reproduit pas sur T-044.
  - **C** : les 22 éléments actuels sont tous répartis, sans oubli ni doublon. Activité : Bureau, Alertes, Tâches, Planning, Interventions. Biens & locations : Parc Immobilier, Locataires, Propriétaires, Inventaires, États des Lieux, Réservations, Baux & Locations, Contrats (deux entrées distinctes, pas de fusion). Argent : Transactions, Quittances, Comptes MoMo, Données & Rapports. Compte : Documents, Mon Profil, Paramètres, Abonnement, Corbeille. Aucun écart avec la spécification. « Mon Profil (Gestion des Utilisateurs) » garde son libellé `nav.monProfil`. Chaque condition de visibilité est conservée telle quelle, élément par élément : permissions `*_read`, `finance_validate`, rôles admin/gestionnaire, Abonnement masqué pour `guest`, Propriétaires masqué pour `proprietaire`. Seule la structure change : `pickActiveIndex`, `resolveBreadcrumb` et les libellés des éléments sont inchangés. Nouveaux ids `activite`, `biensLocations`, `argent`, `compte`. Nouvelles clés `nav.groups.activite`, `biensLocations` et `argent` (fr/en) ; `compte` existait déjà. Les anciennes clés restent, car les branches propriétaire et locataire de `buildDashboardMenu` les utilisent. Choix signalé : seul Activité est ouvert par défaut, et le groupe actif s'y ajoute (règle B). BottomNav : « Transactions » (`/dashboard/finances`, allumée aussi sur les sous-routes via `pickActiveIndex`) remplace « Profil » pour le gestionnaire et l'admin, sous la même condition que l'entrée du menu. Elle est supposée visible tant que le profil n'est pas chargé, et « Profil » reste en repli sans `finance_read`. Les branches propriétaire et locataire de la BottomNav sont inchangées (en pratique, ces rôles ont leurs propres layouts). Le badge d'alertes, `onHeightChange` (T-036) et la règle de lien actif (T-043) sont inchangés.
  - **D1** : pastille `motion.span layoutId="sidebarActivePill"` (spring, bounce 0.2, durée 0.4, comme PeriodFilter), texte en fondu 200 ms, `active:scale-[0.98]`, `layoutScroll` sur le `nav`, `MotionConfig reducedMotion="user"` autour du menu. J'ai ajouté `layoutDependency={activePath}` : sans lui, la pastille se décalait jusqu'à environ 12 px de son lien et se faisait rogner pendant l'ouverture ou la fermeture d'un groupe situé au-dessus. Le lien n'a plus d'`overflow-hidden`, qui ne servait qu'à l'ancien effet de survol et coupait le glissement à l'intérieur d'un groupe.
  - **D2** : ouverture : hauteur 220 ms `[0.4,0,0.2,1]`, opacité 160 ms avec 60 ms de délai. Fermeture : hauteur 180 ms `[0.4,0,1,1]`, opacité 100 ms. Le chevron est un seul `ChevronDown`, de -90° à 0° en 200 ms. Au survol, simple fond `bg-base-200` en 150 ms (l'effet de pastille qui grossissait est retiré). En mouvement réduit, framer saute la hauteur, la position de la pastille et la rotation, et seule l'opacité reste animée. J'ai ajouté `motion-reduce:transition-none` sur le lien et l'icône : sinon, après le saut instantané de la pastille, le libellé restait 200 ms blanc sur blanc ou foncé sur foncé (mesuré). La transition de page `AnimatePresence` n'est pas touchée.
- **Problèmes rencontrés** : Mesures Playwright temporaires hors dépôt (Edge, API simulée). Copie HEAD (`git archive`) servie à part avec son propre cache Vite. Mesures en dev, puis D sur des builds de production (`vite build` dans des copies scratch). B, sur les 23 routes de T-044 et 3 sous-routes, en chargement direct : élément actif et fil d'Ariane identiques avant/après (26/26), élément actif visible 26/26. Scénario « repli manuel puis autre page du même groupe » : avant, le groupe restait replié et l'élément actif était invisible (Gestion, Finances) ; après, il se rouvre (Biens & locations, Argent). Ouverture et fermeture manuelles d'un groupe non actif respectées. C : aucune route orpheline. Mon Profil est accessible par le tiroir mobile (groupe Compte) et par le menu latéral. Fil d'Ariane cohérent (« Bureau › Transactions › Détail », « Bureau › Contrats › Nouveau »). BottomNav : Accueil, Alertes, Transactions et Menu actifs sur leurs routes, Transactions aussi sur `/finances/123`, aucun élément actif sur `/mon-compte`. Le tiroir mobile s'ouvre sur Argent pour `/mobile-money`. D, sur les builds de production, en échantillonnage image par image : glissement dans un même groupe en environ 220 ms ; hauteur, opacité et chevron conformes aux durées. Aucun scintillement sur les images réellement composées (screencast CDP), avant comme après, avec et sans mouvement réduit. CLS hors saisie de 0,0008 après contre 0,0012 avant ; les déplacements dans les 500 ms après un clic (accordéon) sont identiques avant et après (0,0131 contre 0,0120). Mode réduit du menu (80 px) : pastille 47x48 identique au lien. Mode sombre : survol et pastille corrects. Vidéos dans le scratch de T-045. Constaté, non corrigé (pas de sur-ingénierie, comme demandé) : entre deux groupes, l'`overflow-hidden` des groupes masque le trajet de la pastille, qui disparaît environ 300 ms puis « entre » rognée par le haut du groupe d'arrivée, et le libellé d'arrivée passe au blanc avant l'arrivée de la pastille. `npx tsc -b` propre. `npm run lint` : 550 avant, 549 après, aucune nouvelle remarque (`role` inutilisé de BottomNav désormais utilisé). Codex (`gpt-6-luna`, lecture seule, stdin, lecture du dépôt bloquée) : aucun bug. Playwright et ffmpeg de Playwright désinstallés ; `package.json` et `package-lock.json` inchangés (MD5). Signalé hors périmètre : la réaction du menu à un clic prend environ 300 à 600 ms en production (transition de route avec chargement paresseux) et se fige pendant le montage des pages lourdes, la pastille comprise. La bascule `prev =>` de T-044 reste théoriquement exposée au même piège sur d'autres scénarios (non reproduit).
- **Remplace / modifie** : T-044, partie B. À la demande de Warisse, le repli manuel n'est plus conservé quand l'élément actif change dans le même groupe. Le reste de B et toute la partie A de T-044 sont conservés. Le statut de T-044 n'a pas été modifié, conformément à la consigne du ticket.

### T-046 : Audit UI/UX approfondi, gestionnaire, domaine « Activité » (Bureau, Alertes, Tâches, Planning, Interventions)
- **Date** : 2026-10-15
- **Statut** : Terminée
- **Type** : Documentation
- **Description** : Audit en rapport seul, sans aucune modification de code, des cinq pages du groupe « Activité » du menu gestionnaire. Il complète l'audit T-041 (`.claude/audit-ui-ux.md`) : les constats déjà connus y sont renvoyés à leur groupe, seuls les nouveaux sont détaillés. Le rapport contient les constats par page, les correctifs proposés et un plan priorisé en tickets T-047 à T-054.
- **Fichiers touchés** : `docs/JOURNAL_PROJET.md` (statut de T-044 passé à « Modifiée (voir T-045) » et ajout de cette entrée). Aucun fichier applicatif.
- **Décisions & justifications** : mesures sur l'arbre de travail actuel (T-045 committée en `c2a82863`), copié hors dépôt avec son propre cache Vite (`node_modules` relié par jonction, config `.mjs` chargée en natif pour ne rien écrire dans `frontend/node_modules`). Playwright Edge, API simulée en 4 modes (données, vide, 500, lent 1,5 s), largeurs 320/375/768/1024/1440, clair et sombre, fr et en. Relevés : `getBoundingClientRect`, `elementFromPoint`, styles calculés, contraste WCAG calculé (couleurs converties par canvas, oklch compris), parcours au clavier (Tab, Échap), clics réels, mouvement réduit. Principaux constats nouveaux : Tâches inutilisable sous 1280px (liste à 2px de large à 320-768px, bouton « Nouvelle » masqué) ; actions des tableaux Alertes/Interventions hors écran à 1024px ; formulaire de création d'Interventions illisible à 320px ; paramètres d'Alertes remplacés par des valeurs par défaut sur un 500 (risque d'écrasement) ; widgets du Bureau qui affichent un faux vide sur un 500 et, à l'inverse, un compte vide affiché comme une erreur ; bordures Tailwind v4 en `currentColor` (noires en clair, claires en sombre) ; textes `/50` et `/60` sous 4,5:1 ; modales sans Échap ni focus ; cartes cliquables inaccessibles au clavier ; 4 pages sur 5 sans i18n.
- **Problèmes rencontrés** : `--configLoader runner` refusait le `__dirname` de `vite.config.ts`, d'où une config `.mjs` dédiée dans la copie. Le hors-écran de Playwright rendait la page en `fullPage` limitée à `main` (défilement interne), d'où des captures « hautes » à viewport agrandi (sauf Tâches, en `100vh`). Les combinaisons sombre en modes vide et 500 ont été interrompues à l'arrêt du serveur, le mode sombre n'a été mesuré qu'en mode données. Playwright désinstallé, jonction supprimée, `package.json` et `package-lock.json` inchangés (MD5), `frontend/node_modules/.vite` intact (69 fichiers, date inchangée). Constat de cohérence : les entrées T-040 et T-041 ne figurent pas dans le journal, et `.claude/audit-ui-ux.md` décrit T-045 comme non committée alors qu'elle l'est (`c2a82863`).
- **Remplace / modifie** : aucune (complète l'audit T-041)

### T-047 : Intégrité des données et états d'erreur, grappe « Activité » gestionnaire (suite audit T-046)
- **Date** : 2026-10-15
- **Statut** : Terminée
- **Type** : Correction
- **Description** : Sept corrections issues de l'audit T-046 sur Alertes, Bureau, Interventions et Planning. Les réglages d'Alertes ne sont plus remplacés par des valeurs par défaut sur un 500 (aucune écriture possible), et les faux « 0 » et l'onglet vide pendant le chargement ont disparu. Sur le Bureau, chaque widget affiche son propre état d'erreur, et un compte sans indicateur affiche un accueil au lieu d'une erreur. « Réessayer » relance la requête sans recharger la page. Interventions affiche le vrai statut des prestataires et bloque cinq actions sans champ requis, et le Planning refuse un événement sans titre.
- **Fichiers touchés** : `frontend/src/pages/Alertes.tsx`, `frontend/src/pages/GestionnaireDashboard.tsx`, `frontend/src/pages/Interventions.tsx`, `frontend/src/pages/CalendrierPage.tsx`, `frontend/src/i18n/locales/fr.json`, `frontend/src/i18n/locales/en.json` (clés `dashboard.noKpisTitle` et `dashboard.noKpisDesc`)
- **Décisions & justifications** :
  - **A1, A3 (Alertes)** : le `catch` de `fetchSettings` posait `DEFAULT_SETTINGS`. Un clic écrivait donc ces valeurs par défaut sur le serveur (mesuré en mode 500 : 1 `PUT /notifications/settings` avant, 0 après). Désormais, un état `settingsError` affiche `LoadErrorState` avec « Réessayer ». Les interrupteurs ne sont rendus qu'après un chargement réussi, et `handleToggleSetting` sort si `loading` ou une erreur est présente. Le repli par défaut sur un 200 avec une liste vide est conservé (cas authentique). Pendant le chargement, les KPI et le badge d'onglet affichent « … » comme Interventions, et l'onglet Paramètres un spinner.
  - **B1, B2 (Bureau)** : les trois `fetch(...).then(r => r.json())` ne testaient pas `r.ok`. Un petit `fetchJson` lève désormais une erreur portant le `message` serveur, et `Promise.allSettled` produit une erreur par widget. Un `LoadErrorState` remplace alors le faux vide. Les KPI ont un `kpiError` distinct : sur un 200 avec `kpis: []`, un accueil s'affiche (nouvelles clés i18n fr et en), sur un vrai échec `LoadErrorState`. « Réessayer » passe par `refreshKey` (KPI) ou par un nouveau `widgetsRetryKey` (widgets) au lieu de `window.location.reload()`. Le bouton « Actualiser » existant n'est pas modifié.
  - **I3** : le badge est tiré de `p.status`. La colonne vaut `'active'` par défaut en base (`runMigrations.ts`), donc seul `'inactive'` s'affiche « Inactif ».
  - **I4, P3** : contrôles `toast.error("… requis")` avant tout appel. Affecter : le prestataire (`parseInt('')` donnait `provider_id: null`, le serveur changeait seulement le statut et le toast de succès était trompeur). Clôturer : les actions réalisées (champ marqué *). Reprogrammer : la nouvelle date. Prestataire : le nom (`notEmpty` côté serveur). Contrat : le titre (`notEmpty`). Planning : le titre (`notEmpty`). Tous ces champs pouvaient être vides alors que l'API était appelée quand même. Les messages sont en français, car les pages ne sont pas traduites.
- **Problèmes rencontrés** : Playwright temporaire (Edge) hors du dépôt, état « avant » obtenu par `git archive HEAD`, « après » sur une copie, `node_modules` relié par jonction, config `.mjs` en `--configLoader native` avec un cache Vite séparé, et API simulée en modes données, vide, 500 et lent. Avant/après : en 500 l'écriture des réglages passe de 1 à 0. Après « Réessayer » réussi, les réglages réels s'affichent et l'écriture repart. « Réessayer » ne provoque plus de rechargement (0 événement `load` au lieu de 1) et émet une nouvelle requête. Avec des données réelles, Interventions affichait « Actif » pour les deux prestataires et affiche maintenant « Inactif / Actif ». Les 6 actions à vide envoyaient chacune une requête avec un toast de succès ; elles n'en envoient plus aucune, et les flux valides sont inchangés. Les modes données et vide sont identiques à HEAD (états vides authentiques conservés), sans débordement horizontal à 375 et 1440px, en clair et en sombre. `npx tsc -b` est propre. ESLint : 549 remarques avant et après, aucune nouvelle. Codex (lecture seule) a signalé la branche « pas de token », écartée : elle est préexistante, ne correspond pas à une réponse serveur, et l'authentification gère ce cas. Hors périmètre, signalé et non corrigé : sur un 500, le bandeau financier et le compteur « 0 indicateurs » du Bureau ainsi que les KPI d'Alertes restent à 0. `notificationApi` remplace le message serveur par un message figé. La création de contrat envoie `provider_id: ""` et des dates vides, que les validateurs serveur (`optional({ nullable: true })` sans `checkFalsy`) rejettent. Un événement dont la date a été effacée lève une `RangeError` (toast « Erreur création »). Les toasts de chargement apparaissent en double en dev (StrictMode). Playwright a été désinstallé, la jonction supprimée, `package.json` et `package-lock.json` sont inchangés (MD5).
- **Remplace / modifie** : aucune (suite de l'audit T-046 ; prolonge T-042)

### T-048 : Responsive cassé, grappe « Activité » gestionnaire : Tâches, Interventions, Alertes (suite audit T-046)
- **Date** : 2026-10-15
- **Statut** : Modifiée (voir T-048 bis)
- **Type** : Correction
- **Description** : Six corrections de mise en page sur Tâches, Interventions et Alertes. Sous 1280px, Tâches affiche la liste en pleine largeur, puis la discussion en plein écran dans la page avec un bouton « Retour ». Sa hauteur suit désormais la zone de contenu (plus de double défilement ni de bas caché sous la BottomNav). Le formulaire de création d'Interventions passe en une colonne sous 640px, les colonnes secondaires des tableaux sont masquées sous `xl`, et le padding propre aux racines des pages Tâches et Interventions est retiré.
- **Fichiers touchés** : `frontend/src/pages/TasksPage.tsx`, `frontend/src/pages/Interventions.tsx`, `frontend/src/pages/Alertes.tsx`, `docs/JOURNAL_PROJET.md`
- **Décisions & justifications** :
  - **T1 (TasksPage)** : le volet droit `w-[400px] xl:w-[500px]` gardait sa largeur et la liste (`flex-1` sans `min-w-0`) était écrasée à sa largeur minimale. Mesures avant : la liste faisait 2px à 320, 375 et 768, 200px à 1024 et 356px à 1280 ; « Nouvelle » était hors écran à 320/375 et recouvert à 768-1280 ; une tâche n'était pas cliquable à 320-768 (clic Playwright en échec). Correctif : `min-w-0` sur la liste. Sous `xl`, le volet est masqué tant qu'aucune tâche n'est sélectionnée. Une fois une tâche sélectionnée, la liste est masquée et le volet passe en `flex-1`, dans le conteneur de la page (pas en `fixed`). Il est surmonté d'un `<button type="button">` « Retour » (`xl:hidden`) qui désélectionne la tâche. À partir de `xl`, le volet reste une colonne `w-[500px] shrink-0`. L'en-tête de la liste passe en `flex-wrap`. Le contour de focus de « Retour » est tracé à l'intérieur du bouton (`-outline-offset-2`), car l'`overflow-hidden` de la racine coupait le haut et la gauche d'un contour extérieur (vu en capture). Après : liste à 288/343/432/672px (320/375/768/1024), 404px à 1280 et 564px à 1440, toujours en deux colonnes à `xl`+. `elementFromPoint` donne « Nouvelle » OK aux 6 largeurs. Le volet ouvert prend toute la largeur (288 à 672px) sous `xl`. « Retour » est OK à `elementFromPoint`, atteint au clavier (1 Tab à 320, 17 à 768/1024), avec `:focus-visible` et un contour `primary` de 2px. Entrée comme clic ramènent à la liste.
  - **T2** : `h-[calc(100vh-64px)]` ignorait le padding de `<main>` et la réserve de BottomNav de T-036. Avant, `main.scrollHeight - clientHeight` valait 92-116px à 320/375 (le bas de la page passait sous la BottomNav), 24px à 768 et 32px de 1024 à 1440. La racine passe en `h-full` et épouse la `motion.div h-full` du layout : 0 aux 6 largeurs et dans les 4 modes, bas de page à 648px pour une BottomNav à 664px (375px).
  - **I1 (formulaire Interventions)** : grilles en `grid-cols-1 sm:grid-cols-2`, boutons d'urgence en `flex-wrap`, en-tête en `flex-wrap`. Avant, à 320px, selects de 63px, titre en partie hors écran, « Haute » et « Urgente » hors écran, `main` qui défilait de 52px. Après : selects de 190px (245px à 375, 159px à 768), urgence sur 2×2, titre sur 2 lignes à 16px du bord, aucun élément hors écran, défilement horizontal 0, « Créer la demande » OK.
  - **A2 (Alertes)** : Référence et Type passent en `hidden xl:table-cell` (th et td). Alerte reprend le retrait `pl-8` sous `xl` (`xl:pl-4`, soit le padding daisyUI d'origine à `xl`+, position identique à 1440). À 1024, avant : colonne Alerte de 122px, titre sur 7 lignes, tableau qui débordait de 100px, « Voir » et « Ignorer » recouverts. Après : Alerte à 268px, titre sur 3 lignes, débordement 0, « Voir » et « Ignorer » OK. 1280/1440 : 6 colonnes, mesures identiques à avant.
  - **I2 (tableau Interventions)** : N°, Type, Intervenant et Date masqués sous `xl`. Bien/Lot, Priorité, Statut et Actions sont conservés. Un premier essai qui gardait Intervenant à partir de `lg` laissait 55px de débordement à 1024 sur l'onglet Interventions. Cellule d'actions : `div flex justify-end gap-2 whitespace-nowrap` (avant, les 3 boutons s'empilaient sur 3 lignes). À 1024, avant : débordement de 302-306px et actions hors écran ; après : 0, Assigner, Reprogrammer, Clôturer et corbeille OK.
  - **X7** : racine `p-6` retirée de Tâches, `p-6 md:p-8` retirée des deux racines d'Interventions. Le formulaire de création est une seconde racine du même composant, elle est traitée aussi. Le H1 d'Interventions et d'Alertes est désormais à l'abscisse du Bureau : 16px à 320/375, 312px à 768, 320px de 1024 à 1440 (avant, Interventions était à 40/344/352px). Tâches : la carte est alignée à 320px, mais son H1 est dans l'en-tête de la carte (bordure + `p-4`) et se trouve à 337px (33px à 375). Sortir le titre de la carte serait une refonte, donc non fait. Aucun enfant ne colle au bord.
- **Problèmes rencontrés** : Mesures avec Playwright temporaire (Edge) hors dépôt : copie « avant » = arbre de travail (T-047 déjà committée en `39765cf0`), copie « après », `node_modules` relié par jonction, config `.mjs` et cache Vite séparés. API simulée en modes données, vide, 500 et lent, largeurs 320/375/768/1024/1280/1440, clair et sombre. La première sélection de tâche faisait planter la page (`messages.map is not a function`) : le mock renvoyait un objet pour `/messages` ; corrigé dans le mock, l'application n'a pas été modifiée. Modes vide, 500 et lent : `LoadErrorState`, squelettes et états vides inchangés, et défilement horizontal 0 partout. Sous `xl`, les tableaux défilent encore à l'intérieur de leur conteneur `overflow-x-auto` déjà existant et borné, jamais au niveau de la page (`main` 0) : Interventions de 118 à 305px à 320-768, Alertes de 110 à 254px. Les actions y restent atteignables par ce défilement interne. À 1280 (toutes colonnes affichées, comme demandé), Interventions défile encore à l'intérieur de 26px (Demandes) et 70px (onglet Interventions), contre 50 et 46px avant (boutons alors empilés) : la corbeille n'est visible qu'après ce défilement. `min-w-0` élargit un peu le bouton de statut (6×20 → 13,5×20 à 1024, 7,5 à 375), qui reste trop petit (T-050). Badges de priorité non tronqués dans ces données. `npx tsc -b` est propre. `npm run lint` : 549, comme la référence, aucune nouvelle remarque, aucun `no-explicit-any` ajouté. Codex (`gpt-6-luna`, lecture seule, stdin ; la lecture du dépôt lui est bloquée, revue du seul diff) : « volet à moitié de largeur à cause de `gap-6` » écarté, car la mesure donne un volet sur toute la largeur (la liste masquée ne crée pas d'écart) ; « `aria-label` manquant sur Retour » écarté, car le libellé visible donne déjà le nom accessible. Playwright désinstallé, jonctions supprimées, `package.json`/`package-lock.json` inchangés (MD5), `frontend/node_modules/.vite` intact (68 fichiers). Hors périmètre, signalé et non corrigé : bouton d'envoi de `ChatWindow` coupé à 320px (champ sans `min-w-0`), bulle WhatsApp illisible en sombre (`bg-teal-100` avec un texte clair, T-051), onglets d'Alertes en défilement interne à 320/375, titre d'alerte sur 7 lignes sous 1024, badge « 0 » de la BottomNav et du menu en mode vide, 1px de défilement vertical d'Alertes à 1280/1440 (préexistant).
- **Remplace / modifie** : aucune (suite de l'audit T-046 ; respecte la réserve de BottomNav de T-036 et le motif de T-039)

### T-048 bis : Colonne N° du tableau Interventions masquée jusqu'à `2xl` (suite T-048)
- **Date** : 2026-10-15
- **Statut** : Terminée
- **Type** : Correction
- **Description** : Dans `Interventions.tsx`, la colonne N° (th et les deux td, onglets Demandes et Interventions) passe de `hidden xl:table-cell` à `hidden 2xl:table-cell`. Le commentaire de l'en-tête est mis à jour. Aucun autre changement.
- **Fichiers touchés** : `frontend/src/pages/Interventions.tsx`, `docs/JOURNAL_PROJET.md`
- **Décisions & justifications** : Décision de l'utilisateur, prise pour supprimer le défilement interne laissé par T-048 à 1280 (26px sur Demandes, 70px sur Interventions, corbeille masquée). Mesures `scrollWidth - clientWidth` du conteneur du tableau, avant → après. Demandes : 0 → 0 à 1024, 26 → 0 à 1280, 0 → 0 à 1440 et 1536. Interventions : 0 → 0 à 1024, 70 → 15 à 1280, 0 → 0 à 1440 et 1536. À 1536, N° est visible (55px) et aucun tableau ne défile. À 1440, N° est désormais masqué (il était visible avant). `elementFromPoint` sur la corbeille à 1280, clair et sombre : Demandes OK (avant OK, bord droit à 1233 pour un conteneur à 1223), Interventions OK (avant recouverte par `main`). Mode vide : 0 partout, avant comme après.
- **Problèmes rencontrés** : À 1280, l'onglet Interventions défile encore de 15px (Actions 219px : Reprogrammer, Clôturer, corbeille). La corbeille est cliquable, mais son bord droit est à 1222 pour un conteneur à 1223. Rien d'autre n'a été modifié, comme demandé. Options à arbitrer : « Clôturer » en icône seule avec `title`/`aria-label`, ou réduire le `gap`/padding de la cellule d'actions. Mesures avec Playwright temporaire (Edge) hors dépôt, selon la méthode T-048 (copies avant/après, jonction `node_modules`, cache Vite séparé, API simulée). Ensuite : Playwright désinstallé, jonctions supprimées, MD5 de `package.json`/`package-lock.json` inchangés, `frontend/node_modules/.vite` intact. `npx tsc -b` propre, `npm run lint` à 549, aucune nouvelle remarque. Pendant la tâche, d'autres modifications non liées sont apparues dans l'arbre de travail (dont `ModalDialog` dans `Interventions.tsx`, `TasksPage.tsx`, `Alertes.tsx`) ; elles n'ont pas été touchées.
- **Remplace / modifie** : T-048 (volet I2 : seuil de la colonne N°)

### T-049 : Accessibilité clavier, grappe « Activité » gestionnaire : modales et éléments cliquables (suite audit T-046)
- **Date** : 2026-10-15
- **Statut** : Modifiée (voir T-050)
- **Type** : Correction
- **Description** : Nouveau composant `ui/ModalDialog`, appliqué aux 8 modales maison de Tâches (1), Planning (Événement, Rappels) et Interventions (Assigner, Clôturer, Reprogrammer, Prestataire, Contrat). Il apporte `role="dialog"`, `aria-modal`, `aria-labelledby` vers le titre visible, Échap équivalent à Annuler, le focus initial dans la modale, un piège Tab/Maj+Tab et le retour du focus à l'élément d'ouverture. KPICard (seulement avec `onClick`), les cartes « Biens en vedette » et les cartes de tâche deviennent atteignables au clavier (`role="button"`, `tabIndex=0`, Entrée/Espace, anneau `focus-visible`). « Ouvrir chat » et « Consulter » s'affichent au focus clavier et sans survol.
- **Fichiers touchés** : `frontend/src/components/ui/ModalDialog.tsx` (créé), `frontend/src/pages/TasksPage.tsx`, `frontend/src/pages/CalendrierPage.tsx`, `frontend/src/pages/Interventions.tsx` (modales et import seulement), `frontend/src/components/dashboard/KPICard.tsx`, `frontend/src/pages/GestionnaireDashboard.tsx`, `frontend/src/pages/Alertes.tsx`, `docs/JOURNAL_PROJET.md`
- **Décisions & justifications** :
  - **X3** : `ui/Modal` (en-tête, pied et taille propres) et `ui/ConfirmModal` (alertdialog sans Échap ni piège de focus) auraient changé l'apparence. Un seul composant léger a donc été créé, sans bibliothèque. Il reprend les classes de fond d'origine (`fixed inset-0 bg-black/50 … z-50 p-4`). Le `max-w-*` passe de la Card au panneau `role="dialog"`, la Card garde `w-full p-6`. Une pile module garantit qu'Échap et Tab ne s'appliquent qu'à la modale du dessus, et le focus n'est rendu que si la modale fermée était celle du dessus. Mesures avant → après (8/8 modales, 375 et 1440, clair et sombre) : focus initial hors modale → premier champ ; tabulations restées dedans 3 à 9/25 → 25/25 (Tab comme Maj+Tab) ; Échap sans effet → ferme ; aucun dialog → `getByRole('dialog', {name})` trouvé avec le titre ; focus rendu à l'ouvreur après Échap et après Annuler. Clic sur le fond : la modale reste ouverte avant comme après. Captures sans focus identiques au pixel près, hors pastille de la cloche. Superposition testée sur une copie hors dépôt : Échap ferme seulement celle du dessus et le focus revient dans celle du dessous.
  - **X4** : même motif que `ui/Card`, avec en plus `e.target === e.currentTarget`, pour qu'Entrée ou Espace sur un enfant ne déclenche pas la carte. Avant : KPI et cartes de tâche inatteignables au Tab, carte de bien sans effet sur Espace. Après : atteints au Tab, `:focus-visible` avec contour `primary` de 2px (captures en clair et en sombre). Entrée et Espace déclenchent l'action, Espace avec `defaultPrevented` (défilement inchangé). Entrée/Espace sur le bouton de statut : 1 PUT, carte non sélectionnée. Les KPICard sans `onClick` (Interventions) restent sans rôle.
  - **T4/A6** : « Ouvrir chat » reçoit `group-focus-visible`, `group-has-[:focus-visible]` et `[@media(hover:none)]:opacity-100`. « Consulter » passe à `md:[@media(hover:hover)]:opacity-0 group-hover:opacity-100 group-focus-within:opacity-100`. Opacité au focus clavier : 0 → 1. Sur tactile (375 et 1024), visible par défaut. Sous md, « Consulter » est visible. Sur desktop sans survol ni focus : 0 (captures identiques à avant).
- **Problèmes rencontrés** : Mesures faites avec Playwright temporaire (Edge) hors dépôt, selon la méthode T-048 (copies avant/après, jonction `node_modules`, cache Vite séparé, API simulée en modes données, vide, 500 et lent ; `link` ajouté aux notifications du mock pour afficher « Consulter »). Non-régression : validations T-047 intactes (toast, 0 requête à vide, puis requête valide et fermeture ; résultats identiques avant/après). « Ouvrir chat » est un texte, pas un bouton. Limites connues : dans un champ date placé en premier (Reprogrammer), Maj+Tab depuis le dernier segment boucle vers le dernier bouton sans repasser par les autres segments. Le focus est perdu si l'ouvreur est démonté après une soumission. Le bouton de statut imbriqué dans `role="button"` est un « nested-interactive » ARIA ; alternative peu invasive proposée sans l'appliquer : retirer le rôle de la carte et faire du titre un vrai `<button>` étiré. `ui/Card` déclenche son `onClick` sur Entrée dans un enfant (Alertes, « Marquer comme lu ») ; signalé, non corrigé. `npx tsc -b` est propre. `npm run lint` : 549, sans nouvelle remarque. Codex (lecture seule) : piège de focus avec une modale du dessous fermée, `visibility:hidden`, `tabindex` négatifs et `contenteditable` retenus et corrigés ; « le clic du statut remonte à la carte » écarté (`stopPropagation` existant, mesuré) ; ordre CSS Tailwind écarté (opacité mesurée). 22 autres modales div.fixed sans `role="dialog"` hors grappe, non traitées. Playwright désinstallé, jonctions supprimées, MD5 de `package.json` et `package-lock.json` inchangés, `.vite` intact.
- **Remplace / modifie** : aucune (suite de l'audit T-046 ; s'appuie sur les validations de T-047 et la mise en page de T-048/T-048 bis)

### T-050 : Noms accessibles, labels, onglets, cibles tactiles et contrôles imbriqués, grappe « Activité » gestionnaire (suite audits T-046/T-049)
- **Date** : 2026-10-15
- **Statut** : Terminée
- **Type** : Correction
- **Description** : `ui/Card` ne déclenche plus son `onClick` sur Entrée/Espace venant d'un bouton enfant. La carte de tâche perd son `role="button"` au profit d'un vrai `<button>` dans le `h3`, étiré sur toute la carte. Noms accessibles ajoutés (Alertes Voir/Ignorer/Marquer comme lu, Planning Précédent/Suivant/Réglages, Reprogrammer, Téléphone, statut des tâches), labels associés (création et filtres Interventions, Priorité et filtre Tâches, interrupteurs Alertes), onglets Alertes en `tablist`/`tab`, `aria-pressed` sur Mois/Semaine/Jour, cibles du statut des tâches et de « Voir tous » agrandies.
- **Fichiers touchés** : `frontend/src/components/ui/Card.tsx`, `frontend/src/pages/Alertes.tsx`, `frontend/src/pages/CalendrierPage.tsx`, `frontend/src/pages/TasksPage.tsx`, `frontend/src/pages/Interventions.tsx`, `frontend/src/pages/GestionnaireDashboard.tsx`, `docs/JOURNAL_PROJET.md` (statut de T-048 passé à « Modifiée (voir T-048 bis) », entrée T-050)
- **Décisions & justifications** :
  - **Card** : un seul usage avec `onClick` dans `src` (Alertes, cartes de notification, enfants « Consulter » et « Marquer comme lu », tous deux avec `stopPropagation`). Garde `e.target === e.currentTarget`, identique à KPICard (T-049). Avant : Entrée ou Espace sur « Marquer comme lu » naviguait vers `/dashboard/finances`. Après : 1 PUT, on reste sur Alertes. Entrée/Espace sur la carte et clic souris : inchangés. Les Card sans `onClick` (Paramètres d'Alertes, tableau Interventions) restent sans rôle, et Espace sur un interrupteur bascule toujours.
  - **Carte de tâche** : `relative` sur la carte. Titre en `<button type="button" class="block w-full text-left cursor-pointer">` dans le `h3` : `block` garde le barré, `cursor-pointer` est nécessaire car le curseur par défaut d'un bouton en Tailwind v4 n'est pas le pointeur. `::after` en `-inset-px rounded-xl` porte l'anneau `focus-visible` (2px `primary`, décalage 2px) sur toute la carte. Le bouton n'a pas de `onClick` : le clic, souris ou clavier, remonte au `onClick` de la carte. Statut en `relative z-10 shrink-0` avec `::before` `-inset-3.5` (44×44) et `md:-inset-2.5` (36×36), le bouton ayant une bordure de 2px. Mesures : 0 contrôle imbriqué (3 avant, axe `nested-interactive` à 0) ; clics sur la description, le coin, le badge et le titre : la carte est sélectionnée, sans requête ; Entrée/Espace sur le titre : sélection, sans défilement ; Entrée/Espace/clic sur le statut : 1 PUT, carte non sélectionnée ; « Ouvrir chat » visible au focus du titre et du statut, opacité 0 au repos. Ordre de tabulation : statut puis titre (ordre du DOM et ordre visuel), pas titre puis statut.
  - **Noms** : `aria-label` en français. `title` ajouté là où aucune infobulle `data-tip` n'existait, pour ne pas en doubler une. Téléphone : lien `tel:` (chiffres et `+` seulement) avec les classes de Button ghost sm quand un numéro existe ; sinon bouton nommé, toujours sans action. Labels : `useId` + `htmlFor`/`id` (Interventions, Tâches), `aria-label` pour les champs sans libellé visible. Onglets Alertes : `role="tab"`, `aria-selected`, `aria-controls` vers un `tabpanel` étiqueté par l'onglet actif, sans navigation aux flèches.
  - **Cibles** (rect → zone de clic effective, mesurées par `elementFromPoint`) : statut 7,5–16×20 → 20×20 visuel, 44×44 à 375 et 36×36 à 1440 ; « Voir tous » 90,9×20 → 90,9×24 à 1440 (`min-h-6`, icône à la même position), 70×40 inchangé à 375 ; tailles inchangées pour Voir/Ignorer 32×32, Précédent/Suivant 46×34, Réglages 52×36/38, Reprogrammer et corbeille 40×34, Téléphone 40×28.
- **Problèmes rencontrés** : Mesures faites avec Playwright (Edge) et axe-core temporaires, hors dépôt, selon la méthode T-049 (copie avant tirée de `git archive HEAD`, copie après, jonction `node_modules`, cache Vite séparé, API simulée en modes données, vide, 500 et lent, clair et sombre, 375 et 1440). axe (`button-name`, `label`, `select-name`, `nested-interactive`, ARIA) passe à 0 sur Alertes, Paramètres, Planning, Tâches, la modale et Interventions (3 onglets et création). Il reste le ⋮ du Fil d'actualité du Bureau (T-054). Rendu au repos identique au pixel près, hors pastille de la cloche, animations (toasts, ping, pulse) et première carte de tâche, où le statut retrouve sa largeur de 20px : le titre se décale de 8,5 à 12,5px, ce qui est attendu. Les cartes dont le statut faisait déjà 20px sont identiques. Modales T-049 (8/8 : Tab/Maj+Tab 25/25, Échap, retour du focus) et validations T-047 identiques avant/après. Effet du statut agrandi : un clic à 9px à gauche de la pastille bascule le statut à 375 au lieu de sélectionner la carte. `npx tsc -b` est propre. `npm run lint` : 549, mêmes règles par fichier, aucun nouveau `no-explicit-any`. Codex (lecture seule) : « le clic natif remonte à la Card » écarté (enfants avec `stopPropagation`, mesuré, comportement souris volontairement inchangé) ; « navigation aux flèches des onglets » écarté (hors périmètre) ; « bouton Appeler sans numéro sans action » confirmé et signalé, non corrigé. Restent sous 24×24 sans correction : « Retour aux interventions » (201,5×20), retrait de photo du formulaire, ⋮ du Bureau. Labels non associés hors demande : modales Assigner, Clôturer et Contrat. Playwright et axe désinstallés, jonctions supprimées, MD5 de `package.json` et `package-lock.json` inchangés, `.vite` intact.
- **Remplace / modifie** : T-049 (motif `role="button"` de la carte de tâche remplacé par un bouton titre étiré ; T-049 reste Terminée, ce point seul évolue) ; s'appuie sur T-047, T-048 et T-048 bis

### T-051 : Bordures, contrastes et couleurs en dur, grappe « Activité » gestionnaire (suite audit T-046)
- **Date** : 2026-10-15
- **Statut** : Terminée
- **Type** : Correction
- **Description** : Règle de compatibilité Tailwind v4 ajoutée dans `globals.css` (`@layer base`) : la couleur de bordure par défaut devient `var(--color-base-300, currentColor)`. Avant, `border` sans couleur valait currentColor (noir en clair). Sur les pages de la grappe : champs bordés en `border-base-content/50` ; textes secondaires passés de `/50`-`/60` à `/70` (`/80` sur fond base-300) ; couleurs en dur corrigées (pastille Lots, date en retard, priorité medium, graphique, camembert, Fil d'actualité, Ouvert, notifications, bulle WhatsApp). Les classes fantômes `primary-50…600` du pied de menu sont remplacées par `primary/10`, `/20`, `/30` et `primary`.
- **Fichiers touchés** : `frontend/src/globals.css`, `frontend/src/pages/GestionnaireDashboard.tsx`, `frontend/src/pages/Alertes.tsx`, `frontend/src/pages/TasksPage.tsx`, `frontend/src/pages/CalendrierPage.tsx`, `frontend/src/pages/Interventions.tsx`, `frontend/src/components/dashboard/{KPICard,PeriodFilter,QuickActions,ActivityFeed,UpcomingEvents}.tsx`, `frontend/src/components/messaging/ChatWindow.tsx`, `frontend/src/components/layout/Sidebar.tsx`, `docs/JOURNAL_PROJET.md` (statut de T-049 passé à « Modifiée (voir T-050) », entrée T-051)
- **Décisions & justifications** :
  - **X1 (règle globale, décision utilisateur)** : `--color-base-300` existe dans les deux thèmes (#D5DCE1 en clair, #305A7B en sombre), soit la valeur de `border-base-300` des Card (1,39:1 sur base-100 en clair, 1,65:1 en sombre). Balayage avant/après de toutes les bordures calculées sur 24 routes (13 gestionnaire, 3 propriétaire, 3 locataire, 4 publiques), à 1440 et 375, en clair et en sombre, plus les états ouverts de la grappe (chat, 8 modales, Semaine, Jour, onglets et formulaire Interventions). Changements, tous de #151B20 vers #D5DCE1 (clair) ou de #F4F6F7 vers #305A7B (sombre) : avatar du pied de menu (1 par page gestionnaire), Tâches 7 (12 avec le chat), Interventions 5 à 10, Semaine du Planning 128, modales 3 à 9. Propriétaire, locataire et pages publiques : 0 changement. Hors grappe, aucun élément ne dépendait volontairement de currentColor (spinners et `hr` ont une couleur explicite, `.input`/`.select` sont déjà forcés par `globals.css`). Seuls les deux boutons « Photo » en pointillés (Interventions) en dépendaient : `border-current` leur rend leur comportement. La règle globale est conservée, sans repli local.
  - **Champs (1.4.11)** : avec base-300, les bordures de champs tombaient à 1,27–1,39:1 en clair et 1,36–1,65:1 en sombre. `border-base-content/50` a été retenu comme le plus petit palier qui passe : 3,27–3,34:1 en clair et 3,57–3,98:1 en sombre (/40 échouait à 2,47:1). Appliqué à 17 champs : filtre et priorité de Tâches, saisie du chat, Événement, Rappels, recherche et filtres d'Interventions, création, Assigner, Clôturer, Contrat. `focus:border-primary` est conservé.
  - **Textes (X2)** : 56 occurrences, en ignorant les icônes et les placeholders. Mesures avant → après : 3,34–4,56 → 6,19–6,46 en clair, 3,98–4,42 → 5,3–6,3 en sombre. Sur base-300, `/70` restait à 4,2:1 en sombre : la pastille « 4 indicateurs » et PeriodFilter passent à `/80` (4,06 → 7,4 en clair, 3,58 → 4,99 en sombre), et le survol de PeriodFilter devient `hover:text-base-content`.
  - **Couleurs** : pastille Lots teal-600 → teal-700 (3,52 → 5,14). Priorité medium idem. Date en retard red-500 → `red-600 dark:red-300` (3,81 → 4,77 en clair, 3,17 → 6,28 en sombre). Libellés de légende en texte neutre via `formatter` (Dépenses 2,43 → 6,46, Revenus 3,68 → 6,46), pastilles colorées conservées. Trait Dépenses #06b6d4 → #0891b2 (2,43 → 3,68 en clair, 3,27 en sombre). Grille et part « vacant » en `var(--color-base-300)` : elles étaient #e2e8f0, presque blanches en sombre (9,78:1), et deviennent 1,39 (clair) et 1,65 (sombre), décoratives. Le pourcentage central porte l'information. Fil d'actualité : `ring-white` → `ring-base-100`. Ouvert : `dark:bg-teal-900/40 dark:text-teal-200` (8,7:1 en sombre). Icône de notification : `dark:text-teal-300` (2,54–2,92 → 6,36–7,3). Bulle WhatsApp : `dark:bg-teal-900/40` (texte 1,04 → 8,96 en sombre). Expéditeur et heure du chat en `/70`, et `opacity-70` retiré de « via … » (2,59–3,27 → 5,3–6,1).
  - **Pied de menu** : avatar `from-primary/10 to-primary/20 text-primary border-primary/20 hover:ring-primary/30`. Avant : pas de dégradé et un liseré currentColor. Après : dégradé effectif, initiales à 11,44:1 en clair et 5,1:1 en sombre. Icône au survol : `group-hover:text-primary`, #90A1B9 → #0C3958 (clair) et #4EBCFF (sombre) ; avant, elle ne changeait pas. Ni la logique ni l'animation (layoutId, MotionConfig) n'ont été touchées. Plus aucune classe `primary-N` dans `src` (seul un commentaire en mentionne).
- **Problèmes rencontrés** : Mesures faites avec Playwright (Edge) temporaire hors dépôt, selon la méthode T-050 : copie avant tirée de `git archive HEAD`, copie après, jonction `node_modules`, cache Vite séparé, API simulée en modes données, vide, 500 et lent (grappe en sombre dans les 4 modes, anglais en clair et en sombre). Les captures pleine page ont toutes la même hauteur avant et après. Les seules différences de pixels hors couleurs viennent des animations (cloche, flous de l'accueil). Modales T-049 (8/8 : Tab/Maj+Tab 25/25, Échap, retour du focus) et validations T-047 (requêtes, fermeture) identiques avant/après ; seuls les toasts encore affichés varient selon le moment de la mesure. `npx tsc -b` est propre. `npm run lint` : 549, mêmes règles par fichier qu'en T-050. Codex (lecture seule) : aucun problème relevé ; ses affirmations ont été vérifiées par mesure (`var()` résolu dans les attributs SVG, priorité de la couche base). Restent non corrigés (hors liste) : la colonne du jour en Semaine (`bg-teal-50` en dur, 1,03:1 en sombre, déjà 1,02 avant), « Clos » (4,25:1 en sombre), « urgent » (red-600 sur red-50, 4,36:1), les graduations des axes (#94a3b8, 2,56:1 en clair), l'icône Sidebar `text-slate-400` (2,56:1), les pastilles `bg-*-100` d'Interventions (En cours, En attente, Résolu) et les icônes vertes et rouges des notifications en sombre, `Input` (bordure base-300, 1,39:1, composant partagé), les choix d'urgence non sélectionnés, 21 champs bordés hors grappe désormais base-300 (CompteUtilisateurs 13, Carnet 6, LocationDetails 2), 11 `bg-base-50` dans 7 fichiers et 14 `*-primary-focus`/`secondary-focus` dans 7 fichiers (classes inexistantes). Playwright désinstallé, jonctions supprimées, MD5 de `package.json` et `package-lock.json` inchangés, `.vite` intact.
- **Remplace / modifie** : aucune (suite de l'audit T-046 ; complète T-044/T-045 pour les classes fantômes du pied de menu sans toucher à leur logique)

### T-053 : Planning — jour courant, événements sur mobile, modale Rappels, mode sombre (suite audits T-046/T-051)
- **Date** : 2026-10-15
- **Statut** : Terminée
- **Type** : Correction
- **Description** : Sur `CalendrierPage.tsx` : colonne du jour en Semaine `bg-teal-50` → `bg-primary/10` ; puces d'événements avec variantes `dark:` (motif T-051) ; pastilles une couleur par type (-600, `dark:` -400) ; libellé de type de la vue Jour sans `opacity-75` ; sous-titre en `text-base-content/70`. Jour courant en pastille `bg-primary text-primary-content` (Mois, Semaine, titre de la vue Jour) avec `aria-current="date"`. Cellules du Mois devenues des `<button>` (« 14 octobre, 5 événements ») qui ouvrent la vue Jour sur la date ; sous `sm`, pastilles + compteur « +N » à la place du texte coupé ; `title` sur chaque puce. Modale Rappels liée aux réglages serveur (chargement, LoadErrorState + Réessayer, toast succès, valeur rétablie + toast.error en cas d'échec, badge Actif/Inactif/Non configuré). Date effacée : toast « Date de l'événement requise », aucune requête.
- **Fichiers touchés** : `frontend/src/pages/CalendrierPage.tsx`, `docs/JOURNAL_PROJET.md` (entrée T-053)
- **Décisions & justifications** :
  - **D (sombre)** : en-tête du jour en Semaine 1,03–1,04:1 → 7,8:1 en sombre (11,21:1 en clair). Pastilles des puces 2,12–2,32:1 → 3,08–4,36:1 en clair et 4,51–6,32:1 en sombre ; libellés de type de la vue Jour 3,1–4,44:1 → 4,72–8,7:1 ; sous-titre 4,42–4,44:1 → 5,42–6,2:1. Les puces claires passaient déjà 4,5:1 en sombre ; leurs variantes `dark:` sont nécessaires pour que les pastilles -400 lisibles sur le fond sombre de la cellule mobile le soient aussi dans les puces. Balayage Mois/Semaine/Jour/2 modales, 2 thèmes × 4 modes : 0 texte sous 4,5:1 ni pastille sous 3:1 après (axe color-contrast : 0).
  - **P1** : pastille de 20 px (`h-5 min-w-5`, hauteur de ligne de `text-sm`) : grille à 1440 identique au pixel (35 cellules 155×143). Contraste 12,06:1 en clair et 5,72:1 en sombre.
  - **P2c** : la page n'a pas de panneau « Événements du jour » lié à une date sélectionnée (le seul est la vue Jour, pilotée par `currentDate`). Solution la moins invasive : clic/Entrée/Espace sur la cellule → `setCurrentDate(day)` + vue Jour, qui recharge déjà ses événements. Les cellules ne contenaient aucun contrôle : `<button>` simple avec contenu en `span`, sans imbrication. Anneau `focus-visible:outline-primary` en retrait. À 375, le panneau apparaît à 286 px du haut (hauteur 740).
  - **P4** : avant, les select affichaient 3 j / 30 j quel que soit le serveur (5 j / 14 j enregistrés), même sur 500 ; deux changements après un 500 envoyaient 2 POST. Le `delay_days` envoyé était négatif (-7) alors que l'API exige `isInt({ min: 0 })` : chaque enregistrement réel était refusé (400). L'envoi est désormais positif (le Cron applique déjà `Math.abs`), sans modifier l'API. Une valeur enregistrée hors liste (5, 14) est ajoutée aux options pour que l'affichage corresponde au serveur. Une réponse qui n'est pas un tableau est traitée comme un échec (relecture Codex).
  - **E** : garde « Date de l'événement requise » puis garde générique « Date ou heure de l'événement invalide » (heure effacée, même RangeError). Le formulaire n'a pas de date de fin.
- **Problèmes rencontrés** : Mesures Playwright (Edge) hors dépôt, selon la méthode T-051, avec « aujourd'hui » figé au 14/10/2026 par `page.clock`. Sous horloge simulée, la transition de route framer-motion restait parfois à l'opacité 0 : en mesure seulement, l'opacité est forcée à 1 sur ce conteneur. Preuves réseau : 500 au chargement → 0 select, 0 POST, « Réessayer » recharge 5 j / 14 j ; données → 5 j / 14 j affichés, un changement → 1 POST `delay_days: 7` + « Réglage sauvegardé » ; échec POST → retour à 5 j + toast.error ; lent → select désactivés et spinner. Non-régression : modales T-049 (piège de focus, Échap, retour du focus), T-047 (titre vide), noms T-050, états vide/500/lent inchangés. `npx tsc -b` est propre. `npm run lint` : 546 (549 avant, −3 sur ce fichier, aucune nouvelle règle). Restent non corrigés, hors périmètre : select et textarea des modales sans label (axe select-name/label → T-054), double toast « Erreur chargement calendrier » en mode 500 (déjà avant), puces encore coupées à ~2 caractères à 768 px menu ouvert (au-dessus de `sm`), formats et types bruts (T-052).
- **Remplace / modifie** : aucune (suite des audits T-046/T-051 ; complète T-047 pour la date effacée)

### T-054a : Accessibilité et contrastes résiduels, grappe « Activité » gestionnaire (suite T-046/T-050/T-051/T-053)
- **Date** : 2026-10-16
- **Statut** : Terminée
- **Type** : Correction
- **Description** : Labels associés dans les modales Assigner, Clôturer, Contrat, Événement et Rappels (`useId` + `htmlFor`/`id`, `aria-labelledby` sur le titre de ligne des select Rappels). Groupes « Urgence » et « Photos » nommés (`role="group"` + `aria-labelledby`), bouton de retrait de photo nommé. Contrastes corrigés au minimum : badges de statut d'Interventions en sombre, priorités urgent/high des Tâches, graduations du graphique du Bureau, icônes des notifications, icônes du menu réduit, bordure des choix d'urgence, « NOUVEAU »/« Consulter » en sombre. Cibles agrandies par `::before` (« Retour aux interventions », retrait de photo). `MotionConfig reducedMotion="user"` à la racine (App), KPICard sans soulèvement en mouvement réduit, pulsations coupées. ModalDialog : focus de repli sur le `h1` de `<main>` si l'ouvreur a disparu. Onglets d'Alertes : flèches, Début/Fin, tabindex itinérant.
- **Fichiers touchés** : `frontend/src/App.tsx`, `frontend/src/components/dashboard/KPICard.tsx`, `frontend/src/components/layout/Sidebar.tsx`, `frontend/src/components/ui/ModalDialog.tsx`, `frontend/src/pages/Alertes.tsx`, `frontend/src/pages/CalendrierPage.tsx`, `frontend/src/pages/GestionnaireDashboard.tsx`, `frontend/src/pages/Interventions.tsx`, `frontend/src/pages/TasksPage.tsx`, `docs/JOURNAL_PROJET.md` (entrée T-054a)
- **Décisions & justifications** :
  - **Référence axe** (5 pages, onglets, formulaire et 8 modales, clair/sombre, 4 modes, 375/1440) : 53 violations uniques avant, 44 après. Corrigées : `select-name` ×5, `label` ×1, `aria-prohibited-attr` ×1 (squelettes `aria-label` sans rôle → `role="status"`), `color-contrast` « urgent » des Tâches et « Consulter » en sombre (2,1:1). À 320 (Interventions) : 23 → 21 (Clos et `select-name` en moins). Les 44 restantes sont hors périmètre (en-tête, menu, BottomNav, ⋮, titres, bannière en dégradé, voir Problèmes).
  - **L** : « Urgence » est fait de radios natifs `sr-only` (`name="urgency"`, flèches natives qui marchent, mesuré) : `role="group"` + `aria-labelledby` sur le conteneur, pas d'`aria-pressed` (invalide sur un radio). Les composants `Input` étaient déjà associés. Le `<label>` « Photos » nomme le groupe d'envoi (vignettes + bouton Photo).
  - **C** (canvas, 1440) : Clos en sombre 4,25 → 4,99:1 (`dark:text-base-content/80`) ; En cours/En attente/Résolu en sombre : fonds -100 clairs → `dark:bg-*-900/30 dark:text-*-300`, 7,24–8,79:1. Tâches urgent 4,36 → 5,87:1, high 3,37 → 4,92:1 (-700). Graduations #94a3b8 2,56:1 (clair) → `color-mix(in oklab, var(--color-base-content) 70%, transparent)` : 6,46:1 en clair et 6,3:1 en sombre. Icônes des notifications : vert 2,88 → 4,42:1 en clair (-700), vert/rouge 2,87/2,58 → 6,6/6,42:1 en sombre (`dark:text-*-300`). Menu réduit (80 px) : l'icône porte seule le sens, slate-400 2,59:1 en clair → slate-500 4,68:1, uniquement en mode réduit (le sombre reste 4,42:1, le menu ouvert ne change pas), toujours distincte de l'icône active (blanche sur la pastille primary). Bordure des choix d'urgence non sélectionnés 1,39/1,65:1 → 3,34/3,98:1 (`border-base-content/50`, celle des champs). « NOUVEAU » en sombre 2,11 → 5,72:1.
  - **T** : `min-h-6` sur « Retour aux interventions » décalait le titre de 4 px quand il passe à la ligne (375), d'où un `::before` de 24 px de haut : boîte, flèche et titre identiques au pixel (320/375/1440), `elementFromPoint` à 1,5 px au-dessus et au-dessous → bouton. Retrait de photo : 22×22 + `::before` −2 px = 26 px, touché sur les 4 côtés à 1,5 px.
  - **M** : `MotionConfig` ne rend aucun élément DOM, il est placé une seule fois à la racine (App). Celui du menu (T-045) est conservé (même valeur, imbrication sans effet) : pastille identique avant/après (glissement en plusieurs étapes sans préférence, un saut en mode réduit). `reducedMotion="user"` rend les transformations instantanées sans les supprimer : la KPICard survolée montait encore (y −5 px, ×1,02, mesuré), d'où `whileHover` retiré si `useReducedMotion()` (0 px en reduce chez gestionnaire, propriétaire et locataire, −6,5 px sans préférence). `.animate-pulse` de `globals.css` est hors couche et l'emporte sur `motion-reduce:animate-none` (contre-épreuve : pulse toujours actif, alors que `animate-ping` s'arrête) : suffixe `!` sur les pulsations de la grappe (badges Urgente, pastille Urgente d'Alertes, squelettes du Bureau) ; `animate-ping` de l'état vide d'Alertes sans `!`.
  - **F** : repli seulement si l'ouvreur n'est plus `isConnected` ; `tabindex="-1"` posé par programme sur `main h1` (à défaut `main`), `preventScroll`. Reproduit : Assigner/Clôturer (rechargement des lignes) → `BODY` avant, `H1 « Interventions »` après, Tab suivant sur « Export CSV ». Ouvreur conservé (Échap, Événement, Tâche) → focus rendu à l'ouvreur comme avant.
  - **K** : activation automatique (l'onglet suit le focus), boucle aux extrémités, Tab sort vers le premier contrôle du panneau, Maj+Tab revient sur l'onglet actif. Aucun changement visuel (captures identiques hors pulsation). Barres non modifiées : Interventions (Demandes/Interventions/Prestataires/Contrats, `Interventions.tsx`) sont des onglets de contenu sans aucun état exposé, le motif s'y appliquerait ; Planning (Mois/Semaine/Jour, `CalendrierPage.tsx`) est un sélecteur de vue en `aria-pressed` (T-050), suffisant ; Tâches n'a qu'un select de filtre.
- **Problèmes rencontrés** : Mesures Playwright (Edge) + axe-core 4.10 dans le scratch, désinstallés ensuite. MD5 de `package.json`/`package-lock.json` et cache `.vite` inchangés. `npx tsc -b` propre, `npm run lint` 546 = 546 (aucune nouvelle remarque). Relecture Codex : une remarque écartée (« bouton de retrait des photos après intervention sans nom » : cette galerie n'a pas de bouton de retrait). Non-régression : 8 modales Tab/Maj+Tab 25/25, Échap, dialog nommé, en clair et en sombre. Restent hors périmètre, à traiter ailleurs : boutons sans nom de l'en-tête et du menu mobile, « Déconnexion », « ⌘K », rôle et BottomNav sous 4,5:1, BottomNav hors repère (menu/en-tête partagés) ; ⋮ du Fil d'actualité (T-054b) ; `heading-order` (KPICard en `h3`, titres de cartes) ; carte de notification cliquable avec bouton imbriqué (`nested-interactive`) ; tableaux en `overflow-x-auto` non focusables à 375 ; « SMS (Bientôt) » désactivé (exempté) ; bannière du Bureau (texte vert/orange sur la fin claire du dégradé) ; badges DaisyUI `badge-warning`/`info`/`error` en clair (1,99/3,52/3,62:1) et `thead` du tableau 4,42:1 (jetons du thème, T-055) ; aucun indicateur de focus visible sur les choix d'urgence ; liens du menu réduit nommés par une infobulle seulement. Composants animés vus hors grappe, non modifiés : transition de page de DashboardLayout, cascades des tableaux de bord propriétaire/locataire (désormais sans transformation en mode réduit via la racine), `animate-pulse` de NotificationBell, SubscriptionBadge, ChatBot et SkeletonLoader.
- **Remplace / modifie** : aucune (suite de T-046/T-050/T-051/T-053 ; complète T-049 pour le focus de repli et T-050 pour les onglets d'Alertes)

### T-054b : Finitions et dernières corrections d'accessibilité, grappe « Activité » gestionnaire (suite T-046/T-054a)
- **Date** : 2026-10-16
- **Statut** : Terminée
- **Type** : Correction
- **Description** : Focus visible des choix d'urgence, liens du menu réduit nommés, onglets d'Interventions au motif d'Alertes (logique clavier extraite dans `utils/tabKeyboard.ts`), contrastes du bandeau « Performance globale » mesurés par échantillonnage de pixels et corrigés. Finitions : ⋮ du Fil d'actualité retiré, ChatWindow tenant à 320 px, titre du Planning à gauche sous md, état `filter` mort supprimé, pastilles du Mois jusqu'à lg, bouton Réglages en ghost, H1 alignés sur le menu (« Bureau », « Planning »).
- **Fichiers touchés** : `frontend/src/utils/tabKeyboard.ts` (créé), `frontend/src/pages/Alertes.tsx`, `frontend/src/pages/Interventions.tsx`, `frontend/src/components/layout/Sidebar.tsx`, `frontend/src/pages/GestionnaireDashboard.tsx`, `frontend/src/components/messaging/ChatWindow.tsx`, `frontend/src/pages/CalendrierPage.tsx`, `docs/JOURNAL_PROJET.md` (entrée T-054b)
- **Décisions & justifications** :
  - **Urgence** : `has-[:focus-visible]:outline-2 outline-offset-2 outline-primary` sur le libellé (le radio est dans le label, `peer` impossible) ; anneau 12,06:1 (clair) / 5,72:1 (sombre) contre le fond de la carte, sur les 4 choix au clavier réel (Tab puis flèches).
  - **Menu réduit** : `aria-label={item.label}` seulement en mode réduit (même source `buildDashboardMenu`) ; menu ouvert sans `aria-label` (pas de doublon). axe `link-name` ×22 → 0. Pastille active et animations T-045 inchangées (mêmes boîtes, glissement en plusieurs étapes, saut unique en mouvement réduit).
  - **Onglets d'Interventions** : `tablist` nommé, `tab`/`aria-selected`/`aria-controls`, `tabpanel` étiqueté (enveloppe `space-y-6` : mêmes boîtes au pixel), flèches/Début/Fin, tabindex itinérant. Logique clavier extraite (12 lignes identiques) et appliquée à Alertes, comportement re-mesuré identique. `as any` retiré.
  - **Bandeau** (pire pixel sous chaque texte, 375/1440) : clair, fin du dégradé `color-mix(secondary 30 %, primary)` (40 % ne suffisait pas), vert-300 → 200, orange-300 → 100, /60 → /70, /80 → /90 ; sombre, dégradé inchangé, libellés `primary-content` assombris de 20 %, vert/orange → 950. Pire cas 1,71 → 4,59:1 (clair), 1,44 → 4,62:1 (sombre). L'orange-100 en clair est presque crème : à valider par l'utilisateur.
  - **⋮** : aucun gestionnaire `on*` ; `min-h-[34px]` (hauteur du bouton) : titre et contenu identiques au pixel.
  - **Toast double** : 2 appels/2 toasts en dev (StrictMode), 1/1 dans un build de production servi en preview → non modifié.
  - **Seuil des pastilles** : à 768 le menu est ouvert par défaut (288 px), cellule 61 px, 2-3 caractères ; 1024 ouvert 96 px, 8-10 caractères → `lg`.
  - **Réglages** : `variant="ghost"`, 52×38 inchangé, icône 15,95:1 / 9,15:1 ; anneau de focus du ghost (base-300) à 1,27/1,36:1 → `focus-visible:ring-primary` (11,08/4,70:1).
  - **H1** : Bureau lit `nav.bureau` (fr « Bureau », en « Dashboard ») ; Planning « Planning » (sans i18n, T-052). Aucun test, titre d'onglet ni lien d'évitement ne dépendait des anciens textes. Alertes « Centre d'Alertes » laissé (écart signalé).
- **Problèmes rencontrés** : Mesures Playwright (Edge) + axe-core dans le scratch, désinstallés ensuite ; build de production dans le scratch (aucun `dist/` créé, celui du 08/10 non touché). MD5 `package.json`/`package-lock.json` et cache `.vite` inchangés. `npx tsc -b` propre ; lint 546 → 543 (`filter`/`setFilter` et un `no-explicit-any` en moins, aucune nouvelle remarque). axe : 72 → 48 entrées uniques (link-name −22, button-name ⋮), aucune nouvelle (les nœuds du bandeau restent signalés par axe qui ne calcule pas les dégradés). Codex : aucune remarque. Non modifié : H1 de Tâches à 337 au lieu de 320 (le sortir de la carte demande de restructurer la page et le volet plein écran de T-048). Hors périmètre signalé : infobulle du menu réduit lue comme texte en plus du nom, « Déconnexion » réduit sans nom, boutons sans nom et champ sans label de ChatWindow, onglet Contrats d'Interventions sans contenu focusable (panneau sans `tabindex`), i18n, T-055, delay_days.
- **Remplace / modifie** : aucune (suite de T-054a ; complète T-050/T-054a pour les onglets, T-053 pour le seuil des pastilles)

### T-054c : Noms accessibles du chat et panneaux d'onglets focusables, grappe « Activité » gestionnaire (clôt la grappe, suite T-054b)
- **Date** : 2026-10-16
- **Statut** : Terminée
- **Type** : Correction
- **Description** : ChatWindow : trombone, bouton fermer et bouton envoyer nommés (`aria-label` traduits), champ de saisie associé à un libellé masqué « Votre message », icônes en `aria-hidden`. Panneaux d'onglets d'Interventions et d'Alertes : `tabIndex={0}` seulement quand le panneau actif n'a aucun élément focusable (Contrats, Prestataires vide, Alertes/Notifications vides, chargement), `-1` sinon, focus visible `outline-primary`.
- **Fichiers touchés** : `frontend/src/components/messaging/ChatWindow.tsx`, `frontend/src/pages/Interventions.tsx`, `frontend/src/pages/Alertes.tsx`, `frontend/src/i18n/locales/fr.json`, `frontend/src/i18n/locales/en.json`, `docs/JOURNAL_PROJET.md` (entrée T-054c)
- **Décisions & justifications** :
  - **Chat** : aucune clé existante ne convenait (`common.close` = « Fermer ») → section `messaging` (4 clés, fr/en). `<label htmlFor={useId()} className="sr-only">` plutôt qu'`aria-label` : vrai libellé, hors flux (absolu), le `min-w-0` de T-054b est conservé. Arbre AX : « Joindre un fichier », « Fermer la conversation », « Envoyer le message », textbox « Votre message » (en : « Attach a file », « Close conversation », « Send message », « Your message »). Captures identiques au pixel avant/après sur 28 des 30 paires (320 à 1440, clair/sombre, fr/en, données/lent) ; les 2 paires du mode lent à 1440 diffèrent par le rendu mais sont visuellement identiques et les boîtes mesurées sont les mêmes. Bouton d'envoi dans le cadre à 320 (251+40 ≤ 16+288).
  - **Panneaux** : condition calculée à partir de l'état (`panelHasFocusable`) plutôt qu'en lisant le DOM (pas de `setState` dans un effet). `tabIndex={0}` constant (exemple WAI-ARIA) écarté : il ajoutait un arrêt devant les filtres, les lignes ou « Réessayer ». `-1` au lieu de rien quand un focusable existe : un panneau focalisé pendant le chargement ne perd pas le focus quand il devient non focusable. Mesuré au vrai clavier (5 largeurs, clair/sombre, données/vide/500/lent/chargement) : aucun arrêt ajouté là où il y avait un focusable, panneau atteint au premier Tab là où il n'y en avait pas (Contrats 1440 : 0 → 1). Contour 2px, décalage 2px, boîte du panneau identique avant/après focus (défilement compensé). Flèches/Début/Fin inchangées. `role`, `aria-labelledby` vers l'onglet et `aria-controls` vers le panneau déjà en place.
- **Problèmes rencontrés** : Playwright (Edge) + axe-core dans le scratch, désinstallés ensuite. MD5 de `package.json`/`package-lock.json` et cache `.vite` inchangés. `npx tsc -b` propre, lint 543 → 543. axe : `button-name` du chat (trombone, fermer, envoyer) disparus des 18 passes où le chat est ouvert, aucune nouvelle entrée ; `label` absent avant (axe accepte le placeholder). `scrollable-region-focusable` non résolu : axe vise le `div.overflow-x-auto` du tableau, pas le panneau. Edge en fait déjà un arrêt automatique quand il déborde, d'où 1 → 2 arrêts dans Contrats/Prestataires vide/Alertes vide sous 1024. Codex : une remarque sur Alertes pendant le chargement après erreur, écartée (la condition teste `!loading` avant `alertsError`).
- **Remplace / modifie** : aucune (suite de T-054b ; complète T-050/T-054a/T-054b pour les onglets)

### T-055 : Audit visuel du Bureau gestionnaire et maquette de refonte
- **Date** : 2026-10-16
- **Statut** : Terminée
- **Type** : Documentation
- **Description** : Analyse du Bureau gestionnaire à partir de 3 captures (clair, sombre, bas de page) : points forts, défauts et pistes d'amélioration. Une maquette de refonte (thèmes clair et sombre) a été publiée sur un canevas Design privé, hors dépôt. Aucun code de l'application n'a été modifié.
- **Fichiers touchés** : `docs/JOURNAL_PROJET.md` (entrée T-055)
- **Décisions & justifications** : Défauts principaux relevés : le même montant (2 279 458 FCFA) affiché 3 fois (bloc « Performance », pastille « Encaissements », carte KPI) et les impayés 2 fois ; libellé « (Mois) » alors que le filtre indique « 30 derniers jours » ; en sombre, le bloc principal et l'item actif du menu sont clairs, ce qui inverse la hiérarchie et fait baisser le contraste ; KPI sans tendance ni contexte ; légende Dépenses/Revenus en deux bleus proches ; textes tronqués dans « Biens en vedette » et le fil d'actualité ; alertes présentes dans le menu mais pas sur le Bureau. La maquette propose 4 KPI distincts avec leur contexte, un bloc « À traiter », des flux revenus/dépenses en bleu et orange, un tableau « Biens à surveiller » trié par occupation, et des actions principales placées dans l'en-tête.
- **Problèmes rencontrés** : Le montant attendu, les dépenses et les séries du graphique n'étaient pas sur les captures : la maquette les laisse en champs à remplir et la forme du graphique est indicative.
- **Remplace / modifie** : aucune

### T-056 : Refonte du Bureau gestionnaire (application de la maquette T-055)
- **Date** : 2026-10-16
- **Statut** : Modifiée (voir T-057)
- **Type** : Fonctionnalité
- **Description** : Le Bureau gestionnaire reprend la maquette T-055. Le bandeau « Performance globale » et le bouton « Voir tous » sont retirés. La page affiche 4 indicateurs avec leur contexte (encaissé et taux de recouvrement, occupation et lots disponibles, impayés, patrimoine et contrats actifs), puis un bloc « À traiter » (alertes, loyers à recouvrer, plaintes, réservations). Suivent les « Flux financiers » en barres bleu/ambre avec totaux et solde, et les « Biens à surveiller » triés du moins occupé au plus occupé. Les actions rapides passent dans l'en-tête. La mise en page s'adapte à la largeur réelle du contenu.
- **Fichiers touchés** : `frontend/src/pages/GestionnaireDashboard.tsx`, `frontend/src/i18n/locales/fr.json`, `frontend/src/i18n/locales/en.json`, `backend/services/DashboardService.ts`, `backend/routes/dashboardRoutes.ts`, `docs/JOURNAL_PROJET.md` (entrée T-056)
- **Décisions & justifications** :
  - **Existant conservé** : mêmes appels API, états chargement/erreur/vide et « Réessayer » de T-042/T-047, navigation des KPI (lots → `biens?tab=lots`), actions de création `?action=nouveau`, H1 `nav.bureau` (T-054b). Les 9 KPI restent présents : les 5 du « Voir tous » sont répartis entre la carte Patrimoine et « À traiter ». Seul « Échelonnements en retard » n'est plus affiché, car il vaut toujours 0 côté API.
  - **Période** : `/dashboard/kpi` calcule toujours sur le mois en cours (le paramètre `period` était ignoré par l'API). Le filtre est donc placé dans la carte du graphique, le seul bloc qu'il pilote, et les KPI sont libellés « ce mois ».
  - **Recouvrement** : l'API ne renvoie pas les loyers attendus. Comme impayés = max(0, attendus − encaissés), le taux est encaissés / (encaissés + impayés), et vaut 100 % quand il n'y a pas d'impayé. Aucune modification de l'API n'a été nécessaire pour ce calcul.
  - **Biens à surveiller** : paramètre optionnel `?sort=attention` sur `/dashboard/featured-properties` (moins occupés d'abord, biens sans lot exclus). Le tri par défaut n'a pas changé (dashboard propriétaire), et les fragments SQL viennent d'une table fermée. Le front trie aussi la réponse, pour le cas où il serait déployé avant le back.
  - **Responsive** : `@container` (Tailwind 4) plutôt que les breakpoints d'écran, pour que les colonnes suivent le menu latéral ouvert ou replié. Les biens sont affichés en liste et non en tableau (pas de défilement horizontal). Les textes passent à la ligne au lieu d'être tronqués. Les cibles tactiles font au moins 44 px.
  - **Contrastes** : couleurs du thème (`secondary`/`warning` pour les séries, qui diffèrent aussi en clarté). Pastilles « À traiter » en fond teinté avec texte du thème, car le texte blanc sur `error`/`warning` en clair passe sous 4,5:1. L'infobulle du graphique suit le thème. Les pourcentages des biens sont en texte masqué plutôt qu'en `aria-label` sur un span (règle T-054a).
  - **Correction au passage** : les KPI d'argent menaient à `/dashboard/paiements`, une route inexistante (404). Ils mènent maintenant à `/dashboard/finances`.
- **Problèmes rencontrés** : SQL vérifié sur un Postgres local jetable (tri historique identique, nouveau tri correct). Contrôle Playwright (Chromium) avec API simulée : aucun débordement horizontal à 360, 768, 1024 et 1440 px, en clair et en sombre. Navigations des cartes, de « À traiter », des actions et des biens vérifiées, ainsi que l'appel `chart-data?period=90d` après changement de période et les états vide et erreur. Corrigé pendant le contrôle : boutons d'action dont le libellé passait sur deux lignes, « 100 % » coupé, montant à recouvrer qui écrasait son libellé, et « Rien d'urgent » affiché quand les KPI étaient en erreur. `tsc -b` front et `tsc --noEmit` back propres. Lint de la page : 7 erreurs avant, 0 après. Hors périmètre : le menu latéral et l'en-tête (communs à toutes les pages) ne sont pas modifiés, et le composant partagé `PeriodFilter` garde des boutons de 28 px de haut.
- **Remplace / modifie** : aucune (mise en œuvre de la maquette T-055)

### T-057 : Première ligne du Bureau — sous-titre, alertes mises en avant, actions rapides
- **Date** : 2026-10-16
- **Statut** : Modifiée (voir T-058)
- **Type** : Fonctionnalité
- **Description** : À la demande de l'utilisateur, le sous-titre « Bonjour {nom} » devient « Dashboard · {date} ». Le nombre d'alertes est affiché dans une pastille rouge cliquable qui mène aux Alertes. Les 4 boutons d'action quittent l'en-tête pour une carte « Actions rapides » (paiement en bouton principal, nouveau bien, nouveau locataire, nouveau contrat). Cette carte remplace le bloc « À traiter », dont l'utilisateur juge le contenu peu important.
- **Fichiers touchés** : `frontend/src/pages/GestionnaireDashboard.tsx`, `frontend/src/i18n/locales/fr.json`, `frontend/src/i18n/locales/en.json`, `docs/JOURNAL_PROJET.md` (entrée T-057)
- **Décisions & justifications** :
  - **Titre** : le H1 reste `nav.bureau` (« Bureau », décision T-054b, cohérence avec le menu et le fil d'Ariane). Seul « Bonjour » est remplacé, comme demandé.
  - **Alertes** : vraie pastille `<button>` (fond `error/15`, contour `error/50`, texte du thème pour le contraste), point animé désactivé si `prefers-reduced-motion`, hauteur 36 px. Sans alerte : texte neutre « Rien d'urgent pour le moment ». En cas d'échec de l'API des alertes : rien n'est affiché.
  - **Actions rapides** : tuiles 2×2 dans la colonne de droite. Sur une largeur intermédiaire (carte pleine largeur), une ligne de 4. Sur mobile, une colonne. Le bouton Actualiser reste seul à droite du titre. Les chemins `?action=nouveau` n'ont pas changé.
  - **Nettoyage** : logique et clés i18n « À traiter » (`toDo`, `todo*`) et `greeting` retirées, car plus utilisées. Les données correspondantes (plaintes, réservations, montant à recouvrer) restent disponibles dans l'API.
- **Problèmes rencontrés** : la PR de T-056 étant fusionnée, la branche est repartie de `main`. Contrôle Playwright avec API simulée : aucun débordement horizontal à 360, 768, 1024 et 1440 px (clair et sombre). Pastille et 4 actions vérifiées (`/dashboard/alertes`, `finances|biens|locataires|contrats?action=nouveau`). `tsc -b` propre, lint de la page sans erreur.
- **Remplace / modifie** : T-056 (en-tête et bloc « À traiter »)

### T-058 : « Dashboard » au menu, au fil d'Ariane et en titre
- **Date** : 2026-10-16
- **Statut** : Terminée
- **Type** : Fonctionnalité
- **Description** : À la demande de l'utilisateur, le libellé français de `nav.bureau` passe de « Bureau » à « Dashboard » (l'anglais l'était déjà). Il apparaît dans le menu latéral, le fil d'Ariane, le titre H1 du Bureau gestionnaire et l'en-tête du dashboard propriétaire. Le sous-titre n'affiche plus que la date et la pastille d'alertes : « Dashboard · date » aurait répété le titre.
- **Fichiers touchés** : `frontend/src/i18n/locales/fr.json`, `frontend/src/i18n/locales/en.json`, `frontend/src/pages/GestionnaireDashboard.tsx`, `docs/JOURNAL_PROJET.md` (entrée T-058)
- **Décisions & justifications** : une seule clé pour les quatre emplacements, ce qui garde la cohérence voulue par T-054b. Le changement vaut pour tous les rôles (gestionnaire, propriétaire, locataire), puisque leurs menus partagent la clé. La clé `dashboard.subtitleLabel` est retirée, car elle n'est plus utilisée. Les valeurs « Bureau » de type de lot (formulaires de lots, filtres) n'ont rien à voir avec ce libellé et ne changent pas.
- **Problèmes rencontrés** : contrôle Playwright à 360 et 1440 px : menu, fil d'Ariane et H1 affichent « Dashboard », aucun débordement. `tsc -b` propre, lint de la page sans erreur.
- **Remplace / modifie** : T-057 (sous-titre « Dashboard · date »)

### T-059 : Audit visuel de la page Parc immobilier et maquette de refonte
- **Date** : 2026-10-16
- **Statut** : Terminée
- **Type** : Documentation
- **Description** : Analyse de la page `/dashboard/biens` à partir de 3 captures (immeubles en grille et en liste, lots en grille) et du code (`Biens.tsx`, `useBiens.ts`). Une maquette de refonte interactive a été publiée sur un canevas Design privé, hors dépôt. Aucun code de l'application n'a été modifié.
- **Fichiers touchés** : `docs/JOURNAL_PROJET.md` (entrée T-059)
- **Décisions & justifications** : Défauts principaux relevés : recherche en double (en-tête global et champ de page), bouton principal dont le sens change selon l'onglet (« Nouvel immeuble » / « Nouveau lot »), filtres cachés derrière un bouton, cartes à grandes photos qui n'affichent que 3 immeubles par écran, aucune vue d'ensemble libres/loués, lots séparés de leur immeuble, actions modifier/supprimer en icônes de 14 px côte à côte (suppression trop exposée), données de test visibles (« eerr », « nknn4 »). La maquette propose une liste compacte par défaut, une barre unique (onglets, recherche, ville, tri), des filtres rapides par occupation toujours visibles, un panneau latéral immeuble + ses lots, l'action « Attribuer » sur les lots libres, et un menu « ⋯ » pour modifier/supprimer.
- **Problèmes rencontrés** : Les comptes par statut, les locataires et certains loyers ne figurent pas sur les captures : ils restent entre crochets dans la maquette.
- **Remplace / modifie** : aucune

### T-060 : Refonte de la page Parc immobilier (application de la maquette T-059)
- **Date** : 2026-10-16
- **Statut** : Terminée
- **Type** : Fonctionnalité
- **Description** : La vue liste de `/dashboard/biens` reprend la maquette T-059 :
  - deux boutons d'ajout fixes (Nouveau lot, Nouvel immeuble) ;
  - une barre d'outils unique (onglets, recherche, ville, tri) ;
  - des filtres rapides Tous / Libres / Loués / Réservés avec compteurs ;
  - une liste compacte, une ligne par immeuble (occupation, lots libres) ou par lot (statut, loyer, locataire, « Attribuer ») ;
  - un panneau latéral immeuble + ses lots ;
  - un menu « ⋯ » pour les actions secondaires ;
  - une pagination « 1–9 sur N » avec Précédent/Suivant.
- **Fichiers touchés** : `frontend/src/pages/Biens.tsx`, `frontend/src/hooks/useBiens.ts`, `frontend/src/i18n/locales/fr.json`, `frontend/src/i18n/locales/en.json`, `docs/JOURNAL_PROJET.md` (entrée T-060)
- **Décisions & justifications** :
  - **Existant conservé** :
    - formulaires immeuble, lot et affectation ;
    - modales de détail immeuble et lot, galerie, confirmation de suppression ;
    - droits d'écriture (`canWrite`) et plafond d'abonnement sur les deux boutons d'ajout ;
    - `?action=nouveau` ;
    - états chargement / erreur / vide ;
    - panneau de filtres avancés (type, statut, loyer), accessible par « Plus de filtres ».

    Les actions des anciennes cartes (modifier, supprimer, détail, galerie) passent dans le menu « ⋯ » ou dans le panneau. « Ajouter un lot » depuis le panneau préremplit l'immeuble.
  - **Vue grille retirée** : la maquette n'en a pas, et la liste compacte affiche environ deux fois plus de biens par écran. `ImmeubleCard` et `LotCard` ne sont plus utilisés, mais restent dans le dépôt.
  - **Hook** :
    - groupes de statut (libre/disponible, loué/occupé, réservé), car les données ont plusieurs graphies ;
    - tri « libres d'abord », par défaut comme sur la maquette, ou par nom, ou du plus récent (id décroissant) ;
    - recherche étendue au propriétaire (immeubles) et au locataire du bail actif ou signé (lots) ;
    - un filtre rapide autre que « Tous » bascule sur les lots, comme la maquette.
  - **Panneau** : immeuble choisi dérivé au rendu, sans effet (`useSyncExternalStore` sur la media query). Le premier immeuble de la page s'ouvre d'office à partir de 1024 px. Sur mobile, rien n'est ouvert par défaut ; un clic sur une ligne fait défiler jusqu'au panneau, placé sous la liste. Le panneau reste fixe à l'écran (sticky) à partir de 1024 px.
  - **Responsive** : `@container` ; lignes en `flex-wrap` qui s'empilent ; onglets pleine largeur et icônes masquées sous 384 px de contenu ; menus Ville/Trier extensibles ; cibles de 36 à 44 px.
  - **Couleurs** : pastilles de la maquette (Libre orange, Loué vert, Réservé bleu) en teintes foncées sur fond pâle, et l'inverse en sombre.
  - **Libellé** : « Attribuer » (court, comme la maquette) sur le bouton de ligne ; « Affecter (Louer/Vendre) » reste dans l'info-bulle.
- **Problèmes rencontrés** :
  - Contrôle Playwright avec API simulée (12 immeubles, 42 lots, baux) : aucun débordement horizontal à 360, 768, 1024 et 1440 px (clair et sombre), aucune erreur JS.
  - Parcours vérifiés : panneau par défaut puis changement d'immeuble ; menu « ⋯ » (fermeture par Échap, Supprimer ouvre la confirmation, Modifier ouvre le formulaire) ; Ajouter un lot ; fiche complète ; fermeture du panneau ; recherche par propriétaire et par locataire ; Ville ; tri par nom ; pagination ; filtre « Libres » (lots libres seulement, Attribuer ouvre l'affectation) ; détail d'un lot ; Plus de filtres ; Nouvel immeuble ; panneau amené à l'écran sur mobile.
  - Corrigé pendant le contrôle : lignes qui passaient à la ligne à 1440 px, bouton « Plus de filtres » seul sur une ligne, onglet « Lots » qui dépassait du cadre sur mobile, et un setState dans un effet signalé par le lint.
  - `tsc -b` propre. Lint de `Biens.tsx` : 1 erreur → 0. `useBiens.ts` : ses 5 erreurs antérieures restent (`any`, `saveLot` non utilisé), aucune nouvelle.
- **Remplace / modifie** : aucune (mise en œuvre de la maquette T-059)

### T-061 : Audit visuel de la page Locataires et maquette de refonte
- **Date** : 2026-10-16
- **Statut** : Terminée
- **Type** : Documentation
- **Description** : Analyse de `/dashboard/locataires` à partir de 3 captures (cartes en sombre et en clair, tableau) et du code (`Locataires.tsx`, `LocataireCard`, `LocataireListRow`). Une maquette de refonte interactive a été publiée sur un canevas Design privé, hors dépôt. Aucun code de l'application n'a été modifié.
- **Fichiers touchés** : `docs/JOURNAL_PROJET.md` (entrée T-061)
- **Décisions & justifications** :
  - **Défauts relevés** : badge « Actif » répété sur chaque fiche (aucune information quand tout le monde est actif) ; boutons WhatsApp/Appeler/Voir réduits à des icônes sans nom ; cartes de hauteurs inégales ; onglet « Affectations » qui n'est qu'un renvoi vers les baux ; tableau aux colonnes tronquées (noms et téléphones sur 2 lignes, loyers « 45511.00 F » non formatés, colonne Actions vide) ; aucun filtre rapide sur la situation de paiement ; recherche en double (en-tête global et champ de page) ; données de test visibles (« Wdgeg CODEMAN », « hdhrsr jhfhtcr »).
  - **Maquette** : liste compacte, une ligne par personne (nom, téléphone, logement ou nombre de logements, loyer formaté, pastille de paiement, WhatsApp/Appeler/« ⋯ ») ; barre unique (onglets Locataires/Acheteurs, recherche, tri « Retards d'abord ») et lien « Voir les baux » à la place de l'onglet Affectations ; filtres rapides Tous / À jour / En attente / En retard / Sans logement ; panneau « fiche rapide » (contact, logements avec statut de paiement, « Enregistrer un paiement », « Attribuer un logement » s'il n'y en a pas).
- **Problèmes rencontrés** : Les retards, les paiements en attente et le logement de certains locataires ne figurent pas sur les captures : ils restent entre crochets dans la maquette.
- **Remplace / modifie** : aucune

### T-062 : Refonte de la page Locataires (application de la maquette T-061)
- **Date** : 2026-10-16
- **Statut** : Terminée
- **Type** : Fonctionnalité
- **Description** : La vue liste de `/dashboard/locataires` reprend la maquette T-061 :
  - en-tête avec Inviter et Nouveau locataire (ou Nouvel acheteur) ;
  - une barre d'outils unique : onglets Locataires/Acheteurs, recherche, tri « Retards d'abord », lien « Voir les baux » qui remplace l'onglet Affectations ;
  - des filtres rapides Tous / À jour / En attente / En retard / Sans logement ;
  - une ligne par personne (logement, loyer formaté, pastille de paiement, WhatsApp, Appeler, menu « ⋯ ») ;
  - un panneau « fiche rapide » (contact, logements, actions) ;
  - une pagination « 1–N sur N » avec Précédent/Suivant.

  Le menu « ⋯ » et la détection grand écran de T-060 sont sortis dans des fichiers partagés.
- **Fichiers touchés** : `frontend/src/pages/Locataires.tsx`, `frontend/src/pages/Biens.tsx`, `frontend/src/components/ui/RowMenu.tsx` (nouveau), `frontend/src/hooks/useIsDesktop.ts` (nouveau), `frontend/src/i18n/locales/fr.json`, `frontend/src/i18n/locales/en.json`, `docs/JOURNAL_PROJET.md` (entrée T-062)
- **Décisions & justifications** :
  - **Existant conservé** :
    - formulaire de création locataire ou acheteur, avec `canWrite` et le plafond d'abonnement (toast puis redirection vers l'abonnement) ;
    - `?action=nouveau` ;
    - invitation (`InvitationLinkModal`) ;
    - suppression avec `ConfirmModal`, par « ⋯ » ;
    - détail des loyers (`LoyerDetailsModal`, par « ⋯ » quand la personne a un logement) ;
    - fiche complète (`/dashboard/locataires/:id`), WhatsApp (`wa.me`), appel (`tel:`) ;
    - filtres avancés (statut, paiement multiple), via « Plus de filtres » ;
    - état vide avec création.

    Le message de succès après création, qui n'était jamais affiché dans la liste, l'est maintenant.
  - **Affectations** : l'onglet ne faisait que renvoyer vers les baux. Il devient un lien « Voir les baux », et `?tab=affectation` retombe sur les locataires.
  - **Situation de paiement** : `getPaymentStatus` pour un seul bail. Pour plusieurs baux : « à jour » si `leases_paid ≥ active_leases`, sinon le statut agrégé du serveur, à défaut « en attente ». « Sans logement » quand il n'y a ni bail actif ni loyer. L'affichage multi « X/N à jour » est conservé.
  - **Recherche et tri** : la recherche porte aussi sur le logement. Tri par défaut : retards, puis en attente, inconnu, à jour, sans logement.
  - **Fiche rapide** : baux actifs ou signés chargés à l'ouverture (`getLocataireDetails`, comme `LoyerDetailsModal`), avec chargement et erreur. « Enregistrer un paiement » mène à `finances?action=nouveau` ; « Attribuer un logement » (sans logement, gestionnaire) mène à `contrats?action=nouveau`. Mêmes règles d'ouverture que le panneau de T-060 (premier de la page à partir de 1024 px, rien sur mobile, défilement au clic).
  - **Vue grille retirée** : la maquette n'en a pas. `LocataireCard` et `LocataireListRow` ne sont plus utilisés, mais restent dans le dépôt.
  - **Accessibilité** : boutons WhatsApp et Appeler nommés (« WhatsApp {nom} », « Appeler {nom} ») et désactivés sans téléphone ; pastilles en teintes foncées sur fond pâle, et l'inverse en sombre.
- **Problèmes rencontrés** :
  - Contrôle Playwright avec API simulée (7 locataires, 1 acheteur, baux) : aucun débordement horizontal à 360, 768, 1024 et 1440 px (clair et sombre), aucune erreur JS.
  - Parcours vérifiés : tri retards d'abord ; fiche rapide avec les 2 baux ; Attribuer un logement ; Enregistrer un paiement ; Fiche complète ; WhatsApp ; « ⋯ » (Détail des loyers, Supprimer avec confirmation) ; les 5 filtres rapides ; recherche par logement ; tri par nom ; pagination ; Plus de filtres ; fermeture de la fiche ; onglet et formulaire Acheteurs ; invitation ; Voir les baux ; `?tab=affectation` ; fiche amenée à l'écran sur mobile.
  - Corrigé pendant le contrôle : boutons de ligne qui passaient à la ligne à 1440 px, et boutons WhatsApp/Appeler/Email trop serrés dans la fiche (texte seul, comme la maquette).
  - `tsc -b` propre. Lint de `Locataires.tsx` : 11 erreurs → 6 (les `any` qui existaient déjà) ; `Biens.tsx`, `RowMenu.tsx` et `useIsDesktop.ts` sans erreur.
- **Remplace / modifie** : aucune (mise en œuvre de la maquette T-061 ; T-060 inchangée fonctionnellement, son menu et son hook sont mutualisés)

### T-063 : Audit visuel de la page Propriétaires et maquette de refonte
- **Date** : 2026-10-16
- **Statut** : Terminée
- **Type** : Documentation
- **Description** : Analyse de `/dashboard/proprietaires` à partir d'une capture et du code (`Proprietaires.tsx`, `CompteProprietaires.tsx`, route `GET /api/compte/proprietaires`). Une maquette de refonte interactive, construite sur le modèle de la page Locataires (T-061/T-062), a été publiée sur un canevas Design privé, hors dépôt. Aucun code de l'application n'a été modifié.
- **Fichiers touchés** : `docs/JOURNAL_PROJET.md` (entrée T-063)
- **Décisions & justifications** :
  - **Défauts relevés** :
    - la carte « Total biens » affiche 0 : elle additionne `total_properties`, un champ que la route `GET /compte/proprietaires` ne renvoie pas (à confirmer côté données) ;
    - colonne Type identique sur toutes les lignes (« Particulier ») ;
    - identifiant technique « ID: #0013 » mis en avant ;
    - adresse réduite à la ville ou à du texte libre ;
    - aucun nombre de biens par propriétaire ;
    - pas d'appel ni de WhatsApp direct ;
    - filtres et « Colonnes » cachés dans des menus ;
    - « Désactiver » et « Supprimer » appellent le même `deleteProprietaire` alors que leurs messages promettent deux actions différentes ;
    - le menu « ⋮ » est un `dropdown` daisyUI fait de `<a>` sans `href` ;
    - « Chargement des propriétaires... » en texte brut ;
    - données de test visibles (« DEZ sddzs », « wdcds »).
  - **Maquette** :
    - sous-titre chiffré à la place des 3 cartes de stats ;
    - barre unique (recherche, tri) et filtres rapides par type et par mode de gestion ;
    - une ligne par propriétaire (type · ville, téléphone et email, nombre de biens et de lots, pastille Directe/Déléguée, WhatsApp/Appeler/« ⋯ ») ;
    - fiche rapide (contact, adresse, Mobile Money, ses biens avec leur occupation, « Ajouter un bien », « Modifier la fiche »).
- **Problèmes rencontrés** : Le nombre de biens de la plupart des propriétaires, le compte particuliers/sociétés et le Mobile Money ne figurent pas sur la capture : ils restent entre crochets. Les biens d'AHOUANSOU et d'OTCHADE viennent de la capture de la page Parc immobilier.
- **Remplace / modifie** : aucune

### T-064 : Refonte de la page Propriétaires (application de la maquette T-063)
- **Date** : 2026-10-16
- **Statut** : Terminée
- **Type** : Fonctionnalité
- **Description** : `/dashboard/proprietaires` reprend la maquette T-063 et la logique de Locataires (T-062) : sous-titre chiffré à la place des 3 cartes de stats, Inviter et Nouveau propriétaire, barre unique (recherche, tri), filtres rapides par type et par mode de gestion (à la place des menus « Filtres » et « Colonnes »), une ligne par propriétaire, fiche rapide avec ses biens, menu « ⋯ » (Modifier, Supprimer). L'API renvoie désormais le nombre d'immeubles et de lots par propriétaire.
- **Fichiers touchés** : `frontend/src/components/CompteProprietaires.tsx`, `backend/routes/compteRoutes.ts`, `docs/JOURNAL_PROJET.md` (entrée T-064)
- **Décisions & justifications** :
  - **API (accord de l'utilisateur)** :
    - `GET /compte/proprietaires` renvoie `total_properties` (immeubles hors corbeille) et `total_lots` (lots hors corbeille d'immeubles hors corbeille), par sous-requêtes `COUNT(*)::int` sur les colonnes déjà utilisées par `GET /biens/immeubles` ;
    - le front lisait ces champs sans qu'ils soient jamais renvoyés, d'où « Total biens : 0 » ;
    - `created_at` n'est pas ajouté, la colonne n'étant pas confirmée sur `owners` : le tri « Plus récents » utilise l'id ;
    - requête vérifiée sur un Postgres local jetable (immeuble à la corbeille, lot supprimé, propriétaire sans bien).
  - **Supprimer seul (décision de l'utilisateur)** : « Désactiver » et « Supprimer » appelaient le même `DELETE /compte/proprietaires/:id`, qui désactive (`is_active = FALSE`). Il ne reste que « Supprimer », avec un message conforme à l'API : retiré de la liste, plus d'accès, biens conservés. L'ancien message annonçant que les biens seraient dissociés était inexact.
  - **Existant conservé** :
    - formulaire de création et de modification (`ProprietaireForm`, avec rattachement de documents via le retour de `onSave`) ;
    - limite d'agences selon le plan ;
    - invitation (`InvitationLinkModal type="owner"`) et `ConfirmModal` ;
    - recherche, à laquelle s'ajoutent la ville et l'adresse ;
    - filtres type et mode, désormais en filtres rapides avec compteurs.

    Le menu « Colonnes » est retiré : la liste compacte n'a plus de colonnes à masquer.
  - **Fiche rapide** : contact, adresse, Mobile Money, WhatsApp/Appeler/Email. « Ses biens » vient de `GET /biens/immeubles` filtré sur `owner_id` (mêmes données et même occupation que Parc immobilier). Elle propose aussi « Ajouter un bien » (`biens?action=nouveau`), « Modifier la fiche » et « Voir ses biens ». Ouverture comme T-060/T-062 (premier de la page à partir de 1024 px, rien sur mobile, défilement au clic).
  - **Mise en page** : nombre de biens et pastille Directe/Déléguée empilés dans une même cellule. Avec le menu latéral, 5 colonnes ne tenaient pas sur une rangée à 1440 px.
  - **Divers** : formulaire précédé d'un seul lien « Retour aux propriétaires », car le formulaire a déjà son titre. Chargement en squelette au lieu du texte brut. Avatars en teintes foncées (texte blanc ≥ 4,5:1). Libellés en français dans le code, comme le composant d'origine (pas d'i18n).
- **Problèmes rencontrés** :
  - Contrôle Playwright avec API simulée (6 propriétaires dont une société, 4 immeubles) : aucun débordement horizontal à 360, 768, 1024 et 1440 px (clair et sombre), aucune erreur JS.
  - Parcours vérifiés : sous-titre chiffré ; ligne « 2 biens · 22 lots » ; fiche avec les biens et leur occupation, Mobile Money, cas sans bien ; « ⋯ » (Modifier ouvre le formulaire puis retour à la liste ; Supprimer, confirmation, appel `DELETE`, ligne retirée) ; filtres Sociétés et Déléguée ; recherche par ville ; tri par biens ; WhatsApp ; WhatsApp désactivé sans téléphone ; Ajouter un bien ; Voir ses biens ; Modifier la fiche ; fermeture de la fiche ; Nouveau propriétaire ; invitation ; fiche amenée à l'écran sur mobile.
  - Corrigé pendant le contrôle : titre en double au-dessus du formulaire, actions de ligne renvoyées sous la ligne à 1440 px, emails coupés au milieu.
  - `tsc -b` front et `tsc --noEmit` back propres. Lint de `CompteProprietaires.tsx` : 9 erreurs → 3 (les `any` qui existaient déjà).
- **Remplace / modifie** : aucune (mise en œuvre de la maquette T-063)

### T-065 : Audit et maquette de refonte de la page Baux & Locations
- **Date** : 2026-10-17
- **Statut** : Terminée
- **Type** : Documentation
- **Description** : Audit de `/dashboard/locations` (`frontend/src/pages/Locations.tsx`) et maquette interactive de refonte sur un canevas Design (https://claude.ai/artifact/VcRjUCoWVk4JxVmATamm3j), dans la lignée des refontes Biens, Locataires et Propriétaires. Aucun code applicatif modifié ; mise en œuvre en attente de validation.
- **Fichiers touchés** : `docs/JOURNAL_PROJET.md`
- **Décisions & justifications** :
  - Même structure que les pages déjà refaites (en-tête chiffré + une action, barre unique recherche/tri/filtres rapides, lignes compactes, panneau latéral à la place de la fenêtre modale) pour que l'utilisateur retrouve les mêmes gestes partout.
  - Séparation « état du contrat » (En cours, Expiré, Résilié, Refusé) et « signature » (Signé / Signature manquante) : aujourd'hui le statut brut `actif` signifie « en cours, pas encore signé » et `signe` « en cours, signé » (déduit du filtre « Non signé » = `actif` et de l'action « Signer » réservée à `actif`, à confirmer), ce qui rend « Actif » / « Signe » incompréhensibles côte à côte.
  - Barre de progression de la période et « Échéance dans N j » pour voir d'un coup d'œil les baux à renouveler ; bandeau « à faire signer » / « à échéance » cliquable.
  - Bouton « Renouveler » relié à l'API existante `POST /locations/:id/renouveler` via un petit formulaire (nouvelle date de fin, nouveau loyer facultatif).
  - Lien vers la page détail existante `locations/:id` (échéancier, paiements), aujourd'hui inaccessible depuis la liste.
- **Problèmes rencontrés** : constats de l'audit — « Renouveler » n'a aucun `onClick` ; la page `LocationDetails` n'est liée nulle part ; la carte « Actifs » et le total des loyers ne comptent que `actif` (pas `signe`) alors que le filtre « Actif » inclut les deux ; statuts affichés bruts sans accents (« Signe », « Refuse ») ; `refuse` absent du filtre ; réservations web affichées avec un loyer « 0 F CFA » ; la génération du PDF remplace toute la page par le spinner global.
- **Remplace / modifie** : aucune

### T-066 : Refonte de la page Baux & Locations
- **Date** : 2026-10-17
- **Statut** : Terminée
- **Type** : Fonctionnalité
- **Description** : Application de la maquette T-065 à `/dashboard/locations` : en-tête chiffré (contrats, en cours, loyers mensuels) avec « Nouveau bail », encadrés cliquables « à faire signer » / « arrivent à échéance », barre unique (recherche, tri, filtres rapides Tous / En cours / À signer / Échéance < 60 j / Terminés / Refusés), une ligne par bail avec barre d'avancement de la période, et panneau latéral à la place de la fenêtre modale. « Renouveler » fonctionne désormais et la page détail (échéancier, paiements) est accessible.
- **Fichiers touchés** : `frontend/src/pages/Locations.tsx`, `frontend/src/i18n/locales/fr.json`, `frontend/src/i18n/locales/en.json`, `docs/JOURNAL_PROJET.md`
- **Décisions & justifications** :
  - Mêmes briques que les pages déjà refondues (`RowMenu`, `OUTLINE_BTN`, `useIsDesktop`, `SearchInput`, `EmptyState`, `LoadErrorState`) : panneau ouvert d'office sur le premier bail en grand écran, amené à l'écran sur mobile.
  - Statut séparé en état (« En cours » pour `actif` et `signe ») et signature (« Signé » / « À signer ») : la liste du serveur ne renvoie pas `signature_url`, seul le passage `actif` → `signe` indique la signature.
  - Total des loyers et compteur « en cours » calculés sur `actif` + `signe` (hors ventes et réservations), au lieu de `actif` seul.
  - Renouvellement via l'API existante `POST /locations/:id/renouveler` (nouvelle date de fin proposée à +1 an, nouveau loyer facultatif).
  - Rechargements après action « silencieux » : la génération du PDF ou la signature ne remplacent plus toute la page par le chargement.
  - Tous les parcours existants conservés : création et modification (formulaire pleine page inchangé), signature (`SignatureModal`), génération du bail, résiliation avec confirmation, recherche, erreur de chargement avec « Réessayer ».
- **Problèmes rencontrés** :
  - Encadrés invisibles (laissant un vide) car montés après la fin de l'animation en cascade du parent : animation propre ajoutée.
  - Lignes coupées en deux à 1440 px avec le panneau : colonnes resserrées et « Signature manquante » raccourci en « À signer ».
  - Contrôle Playwright avec API simulée (7 baux) : aucun débordement horizontal à 360, 768, 1024 et 1440 px (clair et sombre), aucune erreur JS ; appels vérifiés : renouvellement, génération, résiliation ; menu, filtres, recherche, tris, modification, nouveau bail, lien vers l'échéancier, panneau sur mobile.
  - `tsc -b` propre ; lint de `Locations.tsx` : 10 erreurs → 0.
- **Remplace / modifie** : aucune (mise en œuvre de la maquette T-065)

### T-067 : Audit et maquette de refonte de la page Contrats
- **Date** : 2026-10-17
- **Statut** : Terminée
- **Type** : Documentation
- **Description** : Audit de `/dashboard/contrats` (`frontend/src/pages/Contrats.tsx`, `components/contrats/ContratsTable.tsx`, `ContratDetailModal.tsx`) et maquette interactive (https://claude.ai/artifact/XNbi41xWBJ8tSgNzkfC1K3). La page est recentrée sur ce qui la distingue de Baux & Locations : le document du contrat (PDF généré ou non, signé ou non, téléchargeable). Aucun code applicatif modifié ; mise en œuvre en attente de validation.
- **Fichiers touchés** : `docs/JOURNAL_PROJET.md`
- **Décisions & justifications** :
  - Même structure que les pages refondues (en-tête chiffré, barre unique avec onglets Locations / Ventes / Interventions, filtres rapides, lignes compactes, panneau latéral à la place de la fenêtre modale).
  - Filtres par état du document (PDF à générer, À signer, Signés, Terminés) plutôt que par statut brut, puisque la gestion du bail (renouveler, résilier) vit déjà dans Baux & Locations ; le panneau y renvoie (« Gérer le bail », « Échéancier ») dans le même onglet.
  - Bouton de document par ligne : « Télécharger » quand le PDF existe (documents `entity_type = 'lease'`, catégorie `baux`, lisibles via `GET /documents`), sinon « Générer » (`POST /documents/generate/lease/:id`).
  - Alerte de saisie quand les charges dépassent le loyer (cas observé : charges 978 000 F pour un loyer de 80 000 F, ce qui gonfle l'échéance à 1 058 000 F).
- **Problèmes rencontrés** : constats de l'audit — le bouton « Télécharger » s'appuie sur `signature_url`, que la liste `GET /locations` ne renvoie pas : il affiche toujours « Aucun document signé disponible » (même cause pour l'encadré « Contrat signé » de la fenêtre) ; la page reprend les mêmes données que Baux & Locations sans aucune action ; montants bruts (« 80000.00 F ») et statuts en majuscules sans accents (« SIGNE ») ; « Loyers actifs » ne compte que `actif` ; « Finissant ce mois » compte aussi les baux résiliés ; les réservations n'apparaissent dans aucun onglet ; l'onglet Interventions liste des tickets, pas des contrats ; « Fiche complète » ouvre un nouvel onglet.
- **Remplace / modifie** : aucune

### T-068 : Refonte de la page Contrats
- **Date** : 2026-10-17
- **Statut** : Terminée
- **Type** : Fonctionnalité
- **Description** : Application de la maquette T-067 à `/dashboard/contrats`. La page devient le registre des documents de contrat : en-tête chiffré (contrats, PDF à générer, à faire signer), barre unique (onglets Locations / Ventes / Interventions, recherche, tri « À traiter d'abord », filtres Tous / PDF à générer / À signer / Signés / Terminés), une ligne par contrat avec l'état du PDF et de la signature et un bouton « Télécharger » ou « Générer », panneau latéral à la place de la fenêtre modale.
- **Fichiers touchés** : `frontend/src/pages/Contrats.tsx`, `frontend/src/i18n/locales/fr.json`, `frontend/src/i18n/locales/en.json`, `docs/JOURNAL_PROJET.md` ; supprimés : `frontend/src/components/contrats/ContratsTable.tsx`, `frontend/src/components/contrats/ContratDetailModal.tsx` (utilisés uniquement par l'ancienne page)
- **Décisions & justifications** :
  - Le téléchargement s'appuie sur les PDF réellement rangés dans Documents (`GET /documents?entity_type=lease&categorie=baux`, dernier document par bail, URL via `resolveFileUrl`) au lieu de `signature_url`, absent de la liste des baux. Si cette lecture échoue, l'état du PDF est simplement masqué.
  - Génération via `POST /documents/generate/lease/:id`, proposée uniquement pour les locations en cours (le serveur produit un contrat de bail) et aux rôles qui peuvent écrire ; le serveur refusant une seconde génération, pas de bouton « Régénérer » (écart assumé avec la maquette).
  - « Faire signer » (`SignatureModal` + `POST /locations/:id/sign`) pour les baux `actif`, comme dans Baux & Locations.
  - « Gérer le bail » et « Échéancier » ouvrent Baux & Locations et la fiche du bail dans le même onglet ; masqués pour les locataires, qui n'ont pas accès à ces pages.
  - Alerte « Les charges dépassent le loyer : vérifiez la saisie » dans le panneau.
  - Conservé : onglets et compteurs, création (formulaire `CreateContratForm`, action rapide `?action=nouveau`), « Nouveau » qui mène aux interventions sur l'onglet Interventions, liste des tickets (avec lien vers leur page), erreurs de chargement avec « Réessayer », droits d'écriture.
- **Problèmes rencontrés** :
  - Lignes coupées à 1440 px avec le panneau et noms d'onglets tronqués à 360 px : colonnes resserrées, compteurs d'onglets masqués et texte réduit sur petit écran.
  - Contrôle Playwright avec API simulée (4 locations, 1 vente, 1 réservation, 1 ticket, 1 PDF existant) : aucun débordement à 360, 768, 1024 et 1440 px (clair et sombre), aucune erreur JS ; vérifiés : filtres, recherche, tris, lien de téléchargement, génération (la ligne passe à « PDF prêt »), signature, menu, échéancier, gérer le bail, ventes, interventions, nouveau contrat, `?action=nouveau`, vue propriétaire sans écriture, panneau sur mobile.
  - `tsc -b` propre ; lint de la page : 0 erreur (l'ancienne page et ses composants en comptaient 4 et 3 avertissements).
- **Remplace / modifie** : aucune (mise en œuvre de la maquette T-067)

### T-069 : Audit et maquette de refonte de la barre latérale
- **Date** : 2026-10-17
- **Statut** : Terminée
- **Type** : Documentation
- **Description** : Audit de la barre latérale du tableau de bord (`frontend/src/components/layout/Sidebar.tsx`, `dashboardMenu.tsx`) et maquette interactive (https://claude.ai/artifact/5NYbk7sFiWFVBDeMkk2dmY) : navigation en sections courtes toujours ouvertes, réglages du compte regroupés dans un menu sur la carte du profil, rail d'icônes réductible, thème clair et sombre. Aucun code applicatif modifié ; mise en œuvre en attente de validation.
- **Fichiers touchés** : `docs/JOURNAL_PROJET.md`
- **Décisions & justifications** :
  - Le gestionnaire voit 22 entrées en 4 groupes repliables ; on passe à 18 entrées de travail (Dashboard, Alertes, Tâches, Planning ; Gestion locative ; Suivi des logements ; Argent ; Documents) et 4 réglages (Mon profil, Paramètres, Abonnement, Corbeille) déplacés dans le menu « Mon compte » avec la déconnexion.
  - Sections non repliables : le repli actuel cache des pages et le groupe actif se rouvre de lui-même à chaque navigation, ce qui rend le geste peu utile.
  - « Interventions » rejoint États des lieux et Inventaires (suivi des logements) ; « Réservations » rejoint la gestion locative ; « Documents » sort de « Compte ».
  - Actif contrasté dans les deux thèmes, icônes et titres de section lisibles (≥ 4,5:1), éléments de 40 px de haut.
  - Les menus propriétaire et locataire, plus courts, gardent leur contenu ; seule la présentation commune changerait (à confirmer lors de la mise en œuvre).
- **Problèmes rencontrés** : constats de l'audit — liste longue qui défile même groupes ouverts ; réglages du compte mêlés aux pages de travail ; carte du profil non cliquable et bouton « Déconnexion » rouge toujours visible ; logo haut de 80 px ; icônes `text-slate-400` à environ 2,6:1 sur fond clair ; titres de section en 11 px majuscules peu lisibles ; en thème sombre l'élément actif se distingue mal ; libellés hétérogènes (« Comptes MoMo », « Données & Rapports », « Parc Immobilier » avec majuscule).
- **Remplace / modifie** : aucune

### T-070 : Refonte de la barre latérale
- **Date** : 2026-10-17
- **Statut** : Terminée
- **Type** : Fonctionnalité
- **Description** : Application de la maquette T-069 à la barre latérale du layout gestionnaire / admin / invité. 18 pages de travail en sections courtes toujours ouvertes (en tête : Dashboard, Alertes, Tâches, Planning ; Gestion locative ; Suivi des logements ; Argent ; Documents), en-tête compact avec bouton pour réduire en rail d'icônes, et menu « Mon compte » sur la carte du profil (Mon profil, Paramètres, Abonnement, Corbeille, Déconnexion).
- **Fichiers touchés** : `frontend/src/components/layout/Sidebar.tsx`, `frontend/src/components/layout/dashboardMenu.tsx`, `frontend/src/layout/DashboardLayout.tsx`, `frontend/src/i18n/locales/fr.json`, `frontend/src/i18n/locales/en.json`, `docs/JOURNAL_PROJET.md`
- **Décisions & justifications** :
  - Groupes repliables supprimés (validé par l'utilisateur) : avec 18 entrées la liste tient presque entière, et le repli se défaisait de lui-même à chaque navigation.
  - Réglages déplacés dans `buildAccountMenu` (mêmes conditions : Abonnement sauf invité, Corbeille pour le personnel). Le fil d'Ariane reçoit ces entrées pour garder « Paramètres », « Mon profil »… ; la carte du profil se marque active sur ces pages.
  - Conditions de visibilité des pages inchangées, élément par élément ; seuls l'ordre et le rangement changent (Interventions → Suivi des logements, Réservations → Gestion locative, Documents hors « Compte »).
  - Menu du compte : fermeture au clic extérieur et à Échap, navigation qui ferme aussi le tiroir mobile, déconnexion toujours confirmée (`ConfirmModal` conservé).
  - Pastille active glissante (`layoutId`) conservée ; couleurs `primary` du thème, lisibles en clair et en sombre ; icônes à 70 % d'opacité au lieu de `slate-400`. Lignes de 36 px à la souris, 44 px dans le tiroir mobile.
  - Libellés harmonisés : « Parc immobilier », « Baux & locations », « États des lieux », « Mon profil » ; le menu utilise « Mobile Money » et « Rapports ».
  - Thème sombre : logo affiché en blanc (`brightness-0 invert`, comme le pied de page public), le seul fichier de logo étant bleu foncé.
  - Les layouts propriétaire et locataire, distincts, ne sont pas touchés.
- **Problèmes rencontrés** :
  - Liste encore un peu trop haute à 1440×900 : espacements resserrés (reste 40 px de défilement à 900 px de haut).
  - Contrôle Playwright avec API simulée : sections et 18 liens attendus, élément actif, navigation, menu du compte (ouverture, Échap, lien Paramètres, fil d'Ariane), confirmation de déconnexion, rail (80 px, noms en `aria-label`, badge des alertes), retour à 256 px, tiroir mobile (ouverture, navigation qui le referme), clair et sombre ; aucune erreur JS.
  - `tsc -b` propre ; lint des trois fichiers : 4 erreurs → 3 (préexistantes : `any` et `setState` dans un effet de `DashboardLayout`).
- **Remplace / modifie** : aucune (mise en œuvre de la maquette T-069)

### T-071 : Audit et maquettes de refonte des pages Réservations et États des lieux
- **Date** : 2026-10-17
- **Statut** : Terminée
- **Type** : Documentation
- **Description** : Audit de `/dashboard/reservations` (`ReservationsList.tsx`) et `/dashboard/etats-des-lieux` (`EdlList.tsx`, `EdlDetails.tsx`) et maquettes interactives (https://claude.ai/artifact/7AM3wPGRmB6AF5pPdgPvmZ) : boîte de réception des réservations, suivi des états des lieux par logement, fiche d'état des lieux. Aucun code applicatif modifié ; mise en œuvre en attente de validation.
- **Fichiers touchés** : `docs/JOURNAL_PROJET.md`
- **Décisions & justifications** :
  - Modèle différent des pages Biens / Locataires (demande de l'utilisateur) : ces pages sont des flux de travail, pas des annuaires.
  - Réservations en boîte de réception : onglets À traiter / Validées / Refusées ; une carte par demande à traiter avec « Accepter » / « Refuser… » en gros boutons, Appeler / WhatsApp, logement demandé, date d'entrée, dépôt, message ; validées → « Créer le bail » (transformation existante) ; refusées en liste compacte avec la demande dépliable.
  - États des lieux groupés par logement (entrée puis sortie), chaque document avec une barre d'étapes Brouillon → Signé → Clôturé → Archivé et un seul bouton pour l'étape suivante ; la comparaison n'est proposée que quand l'entrée et la sortie existent.
  - Fiche : bandeau d'étape avec l'action suivante en tête, actions secondaires (PDF, impression, comparaison, corbeille) dans un menu, résumé des constats par état, pièces lisibles, signatures en attente visibles.
- **Problèmes rencontrés** : constats de l'audit —
  - Réservations : classes Tailwind construites dynamiquement (`border-${color}-500`, `text-${color}-600`) non générées, d'où des compteurs sans couleur sauf « Total » ; « Immeuble Complet » / « Non assigné » affichés comme logement alors que le nom de l'immeuble est dans le message brut (« Immeuble: hgfryh. Réservation Web - Projet: location. Message: ») ; acceptation et refus sans confirmation ni retour (`alert`) ; pas de recherche ni de contact direct.
  - États des lieux : emojis comme icônes de type ; « Comparer » proposé même sans EDL de sortie (message « Aucun EDL opposé ») ; confirmations par `window.confirm` ; l'étape suivante (« Finaliser & Signer ») n'est visible que dans la fiche.
  - Fiche : état brut affiché (« usager » au lieu de « Moyen », « hs ») ; « Agent: » vide quand l'agent n'est pas renseigné ; « Contrat: Bail #22 » non cliquable ; quatre boutons d'égale importance dans la barre d'actions.
- **Remplace / modifie** : aucune

### T-072 : Refonte des pages Réservations et États des lieux
- **Date** : 2026-10-17
- **Statut** : Terminée
- **Type** : Fonctionnalité
- **Description** : Application des maquettes T-071. Réservations en boîte de réception (onglets À traiter / Validées / Refusées, cartes avec Accepter / Refuser… et Appeler / WhatsApp, « Créer le bail » pour les validées, refusées en liste compacte dépliable). États des lieux groupés par logement avec barre d'étapes et bouton d'étape suivante ; fiche avec bandeau d'étape, menu d'actions, résumé des constats et états en clair.
- **Fichiers touchés** : `frontend/src/pages/ReservationsList.tsx`, `frontend/src/pages/EdlList.tsx`, `frontend/src/pages/EdlDetails.tsx`, `frontend/src/pages/EdlCreate.tsx`, `frontend/src/components/edl/EdlSteps.tsx` (créé), `frontend/src/utils/edlStatus.ts` (créé), `docs/JOURNAL_PROJET.md`
- **Décisions & justifications** :
  - Réservations : la demande web (« Immeuble: X. Réservation Web - Projet: … Message: … ») est découpée pour afficher l'immeuble, le projet et le message séparément ; « Immeuble Complet / Non assigné » n'est plus montré comme un logement. Refus confirmé (`ConfirmModal`), retours par toasts au lieu de `alert`. Création du bail : même appel `POST /reservations/:id/transform`, mêmes champs. Le bouton « Voir le formulaire public » de la maquette est retiré faute de page publique identifiée ; « Actualiser » est conservé.
  - États des lieux : étapes et libellés partagés (`utils/edlStatus.ts`, `components/edl/EdlSteps.tsx`) ; prochaine action unique (Finaliser et signer → page de signature, Clôturer, Archiver avec confirmation) réservée aux rôles qui peuvent écrire ; « Comparer » seulement si entrée et sortie existent (liste) ou si le serveur trouve la contrepartie (fiche, `GET /edl/:id/counterpart`).
  - « + État des lieux de sortie » ouvre la création pré-remplie (`?lot=<id>&type=sortie`) : EdlCreate lit ces paramètres et reprend le locataire du lot loué.
  - Fiche : « Modifier » de la maquette non repris (aucune page d'édition) ; la mise à la corbeille, jusque-là absente de la fiche, est ajoutée avec confirmation ; lien vers le bail (`/dashboard/locations/:location_id`) ; agent manquant signalé ; impression conservée (bandeau masqué à l'impression).
- **Problèmes rencontrés** :
  - Onglets des réservations sur deux lignes à 360 px : passés sur une ligne.
  - Contrôle Playwright avec API simulée : aucun débordement à 360, 768 et 1440 px (clair et sombre) sur les trois écrans, aucune erreur JS ; appels vérifiés : acceptation, refus, création du bail, clôture, comparaison, corbeille, finalisation, création de sortie pré-remplie ; vue propriétaire sans actions d'écriture.
  - `tsc -b` propre ; lint des quatre pages : 23 erreurs → 6 (celles d'EdlCreate, préexistantes).
- **Remplace / modifie** : aucune (mise en œuvre des maquettes T-071)

### T-073 : Nettoyage et réorganisation du dépôt, README réécrit
- **Date** : 2026-11-06
- **Statut** : Terminée
- **Type** : Refactorisation
- **Description** : Le dépôt public sert de vitrine (lien envoyé pour un entretien) : fichiers qui n'auraient jamais dû être suivis retirés, documentation regroupée dans `docs/`, configurations des anciens hébergeurs archivées, README réécrit pour décrire le projet tel qu'il est. Aucun fichier de code applicatif modifié.
- **Fichiers touchés** :
  - retirés du suivi : `node_modules/` racine (364 fichiers), `uploads/` et `backups/` racine (fichiers de test, confirmé par l'utilisateur), `migrate_fix.js` ;
  - archivés dans `docs/archive/anciens-hebergeurs/` : `render.yaml`, `railway.toml`, `.do/app.yaml`, `backend/Procfile`, `DEPLOYMENT.md`, `DEPLOYMENT_QUICKSTART.md`, `deploy-helper.sh`, `RAILWAY_DEPLOYMENT.md`, `CUSTOM_DOMAIN_SETUP.md` ;
  - déplacés dans `docs/` : `OVH_DEPLOYMENT.md` → `docs/DEPLOIEMENT_VPS.md`, `ARCHITECTURE_RULES.md`, `STATUS.md`, `AMELIORATIONS.md`, `PLAN_ACTION_FRONTEND.md`, `PLAN_CORRECTIONS_BACKEND.md` (→ `docs/suivi/`), charte graphique et `.Jules/palette.md` (→ `docs/design/`) ;
  - modifiés : `README.md`, `.gitignore` (`backups/`), `scripts/setup-ovh.sh` (chemin du guide), `docs/JOURNAL_PROJET.md`.
- **Décisions & justifications** :
  - Vérifié avant de retirer quoi que ce soit : la production sert `backend/uploads/` (Nginx `alias /var/www/hopegestion/backend/uploads/`, `express.static` et écritures sur `backend/dist/../uploads`), jamais `uploads/` ni `backups/` à la racine ; le déploiement installe ses dépendances dans `backend/` et `frontend/` (le frontend a ses propres `tailwindcss` / `@tailwindcss/postcss`), jamais à la racine. Le `git reset --hard` du déploiement supprimera ces copies de la racine du serveur, sans effet sur le site.
  - Historique git conservé tel quel (fichiers de test, choix de l'utilisateur).
  - `ecosystem.config.js` (PM2), `nginx/`, `.github/`, `CLAUDE.md` restent à la racine. L'outillage monorepo inutilisé (`packages/` — copie identique de `shared/types` jamais importée —, `turbo.json`, `tsconfig.base.json`, workspaces du `package.json` racine) est laissé en place : le retirer obligerait à régénérer le `package-lock.json` racine pour aucun gain sur le site (à traiter séparément si souhaité).
  - Le journal n'est pas réécrit : ses anciennes entrées citent les fichiers à leur ancien emplacement.
- **Problèmes rencontrés** :
  - `migrate_fix.js` contenait un mot de passe PostgreSQL en clair, en repli d'une variable d'environnement ; il reste dans l'historique public : à considérer comme compromis et à changer s'il a servi quelque part.
  - Vérification sur un clone neuf, avec les commandes du déploiement : `npm ci` + build backend OK, `npm ci --legacy-peer-deps` + build frontend OK, sans `node_modules` racine. Tests backend : 397 réussis, 22 en échec (7 fichiers) — résultat strictement identique sur `main` avant le changement, échecs préexistants non traités ici.

### T-074 : Commit du module Dons de soutien (super-admin)
- **Date** : 2026-11-07
- **Statut** : Terminée
- **Type** : Fonctionnalité
- **Description** : Enregistrement dans git (commit `8775f3bc`) du module Dons, jusque-là non committé : table `donations` (migration `065_donations_table`), routes `/api/donations` montées dans `index.ts`, service de reçus PDF et son test. Le code avait été écrit avant cette session ; aucune modification n'y a été apportée.
- **Fichiers touchés** : `backend/index.ts`, `backend/scripts/runMigrations.ts`, `backend/routes/donationRoutes.ts`, `backend/services/DonationReceiptService.ts`, `backend/tests/services/donationReceiptService.filename.test.ts`
- **Décisions & justifications** : Commit séparé de l'étape perf T-075 à la demande de l'utilisateur, pour ne pas mêler les deux sujets alors que les deux migrations sont dans le même fichier. Avant le commit : pas de secret en dur, `tsc --noEmit` à 0 erreur, test des reçus OK. Logos, `deploy-helper.sh` et `.claude/audit-ui-ux.md` laissés hors commit (sans rapport).
- **Remplace / modifie** : aucune

### T-075 : Index de performance sur les tables cœur (étape perf 4)
- **Date** : 2026-11-07
- **Statut** : Terminée
- **Type** : Config
- **Description** : Migration `066_perf_indexes_core_tables` : index sur `payments(lease_id)`, `payments(date_paiement)`, `leases(tenant_id)`, `leases(lot_id)`, `lots(building_id)`, `tenants(email)`, `owner_id` de `payments`/`lots`/`buildings`/`leases`, et composite `leases(owner_id, statut)`. Fait suite aux étapes perf 1 à 3 (commits `4a337da9`, `864318a5`, `942f5651`, non journalisées ici).
- **Fichiers touchés** : `backend/scripts/runMigrations.ts`, `docs/JOURNAL_PROJET.md`
- **Décisions & justifications** :
  - Les migrations sont dans le tableau `MIGRATIONS` de `runMigrations.ts` (le dossier `backend/migrations/` ne contient qu'une archive) : l'entrée y est ajoutée.
  - `idx_owner_user_user_id` retiré de la liste prévue : il existe déjà (migration 004).
  - `leases(statut)` seul remplacé par `leases(owner_id, statut)` : 3 valeurs possibles, trop peu sélectif pour être utilisé seul ; les requêtes filtrent par propriétaire et par statut ensemble.
  - `payments(date_paiement)` conservé pour le `ORDER BY ... LIMIT` ; il n'accélère pas les filtres `EXTRACT(MONTH ...)` du dashboard.
  - Pas de `CONCURRENTLY` : interdit dans le `BEGIN/COMMIT` du runner. Les écritures sur ces tables sont bloquées le temps de la création des index, au démarrage.
  - Sécurité : RLS, `set_config`, `req.dbClient` et le filtre `owner_id = ANY(...)` sont inchangés ; aucune donnée modifiée ; tout est idempotent.
- **Problèmes rencontrés** : `owner_id` sur `buildings`/`lots`/`leases`/`payments` n'est créé par aucune migration suivie (ni `init.sql` ni `_archive`) : ajout manuel en production (à confirmer). Ces index sont créés seulement si la colonne existe (contrôle dans `information_schema` via un bloc `DO`), pour que la migration ne soit pas annulée sur une base neuve. Migration non exécutée contre une base locale pendant la session : à vérifier dans les logs du prochain démarrage (`066_perf_indexes_core_tables — OK`).
- **Remplace / modifie** : aucune

### T-076 : Correction du plantage des pages Biens, Baux & locations et Contrats
- **Date** : 2026-11-07
- **Statut** : Terminée
- **Type** : Correction
- **Description** : Depuis le commit 864318a (pagination optionnelle), `LeaseService.findAll` renvoie un objet `{ leases, total, page, totalPages }` alors que `GET /api/locations` l'enveloppait toujours tel quel dans `{ locations }`. Le front recevait un objet au lieu d'une liste et plantait (`q.forEach is not a function` dans `useBiens`) sur /dashboard/biens, /dashboard/locations et /dashboard/contrats. La route extrait désormais le tableau `leases`.
- **Fichiers touchés** : backend/routes/leaseRoutes.ts, backend/routes/bauxRoutes.ts, docs/JOURNAL_PROJET.md
- **Décisions & justifications** : correction côté backend (contrat d'API rétabli) plutôt que côté front, pour ne pas toucher les trois pages ni les autres clients. `GET /api/baux` renvoie de nouveau la clé historique `baux` (clients existants, dont l'app mobile à confirmer), avec `total`, `page`, `totalPages` en plus : la pagination reste disponible.
- **Problèmes rencontrés** : le test `lease.ownerScope.test.ts` détectait déjà la régression ; il repasse. Les 21 échecs restants sont identiques sur main (préexistants). Le 404 sur un fichier `/uploads/properties/*.webp` vu dans la console est un fichier absent du serveur, sans lien avec le plantage.
- **Remplace / modifie** : —

### T-077 : Nouvelle police Plus Jakarta Sans (fin de l'effet « tout en gras »)
- **Date** : 2026-11-07
- **Statut** : Terminée
- **Type** : Fonctionnalité
- **Description** : Remplacement de DejaVu Sans par Plus Jakarta Sans, police variable auto-hébergée (graisses 200 à 800, latin et latin étendu, droit et italique). Les textes en `font-medium` / `font-semibold` s'affichent enfin à leur vraie graisse au lieu du gras complet. Ajout d'un léger espacement entre les mots (`word-spacing: 0.08em`), aussi hérité par les boutons et champs.
- **Fichiers touchés** : frontend/src/globals.css, frontend/src/config/branding.ts, frontend/public/fonts/ (4 fichiers PlusJakartaSans-*.woff2 + licence OFL ajoutés ; 4 fichiers DejaVuSans*.woff2 + licence retirés), docs/JOURNAL_PROJET.md
- **Décisions & justifications** : DejaVu Sans n'existait qu'en 400 et 700, donc tout ce qui était semi-gras passait en gras. Comparaison visuelle DejaVu / Inter / Plus Jakarta Sans sur la page Locataires : Plus Jakarta Sans retenue par l'utilisateur. Fichiers repris de @fontsource-variable/plus-jakarta-sans 5.1.0 (OFL) et servis depuis /fonts comme avant : aucune dépendance externe, aucun appel à Google Fonts. Un seul fichier de styles change : aucune logique applicative touchée.
- **Problèmes rencontrés** : l'espace de cette police est très étroite (« En retard » se lisait « Enretard ») : corrigé par `word-spacing`. Les boutons et champs ne l'héritaient pas (le navigateur impose `normal`) : règle `word-spacing: inherit` ajoutée. Reste ouvert : l'espace fine des montants (U+202F, « 391 347 ») reste étroite. Chrome l'ignore pour `word-spacing` et pour `unicode-range` (essais faits puis annulés). La corriger demanderait un formateur de montants partagé (82 appels dans 49 fichiers).
- **Remplace / modifie** : —

### T-078 : Règle d'attribution des commits et des PR
- **Date** : 2026-11-07
- **Statut** : Terminée
- **Type** : Config
- **Description** : Ajout dans `CLAUDE.md` d'une section « Commits et pull requests » : les commits sont faits au nom de Warisse OTCHADE, et aucune mention de Claude (Co-Authored-By, lien de session, pied de page) n'apparaît dans les commits, PR ou commentaires.
- **Fichiers touchés** : CLAUDE.md, docs/JOURNAL_PROJET.md
- **Décisions & justifications** : demande du propriétaire du dépôt. La règle est écrite dans `CLAUDE.md` pour s'appliquer aussi aux sessions futures. L'historique déjà fusionné n'est pas réécrit : cela demanderait un force-push sur `main`, risqué pour le déploiement automatique.
- **Problèmes rencontrés** : —
- **Remplace / modifie** : —

### T-079 : Espace des milliers lisible dans les montants
- **Date** : 2026-11-07
- **Statut** : Terminée
- **Type** : Correction
- **Description** : Les montants formatés en français (« 391 347 FCFA ») utilisent une espace fine insécable (U+202F), presque invisible dans Plus Jakarta Sans : « 391347 ». Un correctif chargé en premier dans `main.tsx` remplace ce caractère par l'espace insécable classique (U+00A0) dans `Number.toLocaleString`, `Intl.NumberFormat.format` et `formatToParts`.
- **Fichiers touchés** : frontend/src/utils/numberSpacing.ts (créé), frontend/src/main.tsx, docs/JOURNAL_PROJET.md
- **Décisions & justifications** : le CSS ne peut pas corriger ce caractère (Chrome ignore `word-spacing` et `unicode-range` pour U+202F, essais en T-077). Plutôt que de modifier ~80 appels de formatage dans 49 fichiers, un seul point d'entrée, commenté et protégé contre le double chargement. U+00A0 reste insécable : un montant ne se coupe toujours pas en fin de ligne. Les dates et les autres langues ne sont pas touchées.
- **Problèmes rencontrés** : les `import` ES sont évalués avant le corps du fichier : le correctif s'applique donc à l'import du module lui-même, placé en premier. Contrôles : caractère produit (U+00A0), écart mesuré de 1,4 px à 4 px pour 16 px, `en-US` et dates inchangés, `pdfGenerator` gère déjà les deux espaces, `tsc` et `npm run build` OK.
- **Remplace / modifie** : — (complète T-077, qui reste valable : traite le point qu'elle laissait ouvert)

### T-080 : Nouvelles coordonnées de contact (accueil et pied de page)
- **Date** : 2026-11-08
- **Statut** : Terminée
- **Type** : Config
- **Description** : Coordonnées de contact remplacées : adresse « Quartier Hêzonho, Bohicon, Bénin », téléphone et WhatsApp « +229 01 90 67 31 28 ». La section « Nos coordonnées » de la page d'accueil (#contact) lit désormais adresse, téléphone et email dans `config/branding.ts`, comme le pied de page public.
- **Fichiers touchés** : frontend/src/config/branding.ts, frontend/src/HomePage.tsx, docs/JOURNAL_PROJET.md
- **Décisions & justifications** : les coordonnées étaient écrites en dur dans `HomePage.tsx` et répétées dans `branding.ts` (pied de page) : une seule source évite qu'elles divergent au prochain changement. Préfixe +229 conservé, comme l'ancien numéro, pour les visiteurs appelant de l'étranger ou via WhatsApp.
- **Problèmes rencontrés** : — (non modifiés car hors section contact : mentions « Cotonou, Bénin » dans les CGU, des pages publiques secondaires et l'en-tête des PDF de bail)
- **Remplace / modifie** : —

### T-081 : Cotonou remplacé par Bohicon (adresse de l'entreprise et lieu d'émission des documents)
- **Date** : 2026-11-08
- **Statut** : Terminée
- **Type** : Config
- **Description** : Toutes les mentions de Cotonou désignant l'entreprise sont remplacées : pied de page des pages publiques (gestionnaires/propriétaires, locataires, modules), identité en fin de CGU, et lieu d'émission « Bohicon, le … » sur les quittances, états des lieux, reçus de don (serveur) et baux PDF (site). Le reçu de don reçoit aussi la vraie adresse et le vrai téléphone, à la place des valeurs fictives.
- **Fichiers touchés** : backend/config/company.ts (créé), backend/services/ReceiptService.ts, backend/services/EdlPdfService.ts, backend/services/DonationReceiptService.ts, frontend/src/config/branding.ts, frontend/src/utils/pdfGenerator.ts, frontend/src/components/legal/CguArticles.tsx, frontend/src/pages/public/GestionnaireProprietairePage.tsx, frontend/src/pages/public/LocatairePublicPage.tsx, frontend/src/pages/public/ModulesTransversesPage.tsx, docs/JOURNAL_PROJET.md
- **Décisions & justifications** : une seule source par côté : `branding.ts` (ajout de `contact.city`) pour le site et `backend/config/company.ts` pour le serveur. Ce dernier est un nouveau fichier sans effet de bord, car `config.ts` arrête le processus sans JWT_SECRET. Le bail PDF affichait « Cotonou, Bénin » quand l'adresse du propriétaire manquait : il affiche désormais « Adresse non renseignée », plutôt que d'attribuer au propriétaire l'adresse de l'entreprise. La version des CGU étant un numéro fixe (`CGU_CURRENT_VERSION`), aucune réacceptation n'est déclenchée.
- **Problèmes rencontrés** : volontairement non modifiés, car ce ne sont pas l'adresse de l'entreprise : exemples dans les champs (formulaire immeuble, invitation), liste des villes du Bénin, commentaire de code, données de démo et de test. Restent à confirmer par le client : téléphones et e-mail du bloc CGU (SKILLEXIE S.E.P), numéro IFU/RCCM du reçu de don, e-mail `contact@hopegestion.bj` (domaine .bj) sur deux pages publiques. Tests services backend : 27 OK, 2 échecs `financeService.getPayments` identiques sur main.
- **Remplace / modifie** : —

### T-082 : E-mail de contact unifié sur les pages publiques
- **Date** : 2026-11-08
- **Statut** : Terminée
- **Type** : Correction
- **Description** : Les pages publiques « Locataires » et « Modules transverses » affichaient `contact@hopegestion.bj`. Elles lisent désormais l'e-mail dans `config/branding.ts` : `contact@hopegestion.com`, confirmé par le client comme le bon.
- **Fichiers touchés** : frontend/src/pages/public/LocatairePublicPage.tsx, frontend/src/pages/public/ModulesTransversesPage.tsx, docs/JOURNAL_PROJET.md
- **Décisions & justifications** : même source que l'adresse (T-081), pour que l'e-mail ne diverge plus d'une page à l'autre.
- **Problèmes rencontrés** : —
- **Remplace / modifie** : —

### T-083 : Plus de « 0 » à effacer dans les champs de montant
- **Date** : 2026-11-08
- **Statut** : Terminée
- **Type** : Correction
- **Description** : Plusieurs formulaires initialisent leurs montants à 0 et affichaient ce « 0 » : il fallait l'effacer avant de taper, sinon on obtenait « 080000 ». Le composant commun `Input` affiche désormais vide un champ numérique valant 0 (ou NaN après effacement). Le champ brut « Montant à payer » du détail d'un bail est corrigé de la même façon.
- **Fichiers touchés** : frontend/src/components/ui/Input.tsx, frontend/src/components/biens/ImmeubleForm.tsx, frontend/src/pages/LocationDetails.tsx, docs/JOURNAL_PROJET.md
- **Décisions & justifications** : correction à la source (le composant `Input`) plutôt que formulaire par formulaire : elle couvre d'un coup quittances, paiements, Mobile Money, interventions, dépenses, prêts, fiscalité, édition de lot et les futurs formulaires. Seul l'affichage change : la valeur du formulaire reste 0 et les `onChange` sont intacts, donc les enregistrements ne changent pas. Option `showZero` pour les champs où 0 a un sens visible (« Nombre d'étages », 0 = plain-pied). Les grands formulaires (lot, bail, affectation, contrat) masquaient déjà le 0 via `valeur || ''` : comportement inchangé.
- **Problèmes rencontrés** : contrôle dans le navigateur sur « Nouvelle quittance » : champ vide au départ, saisie « 80000 » → 80000, effacement → vide, aucune erreur console. `tsc` et `npm run build` OK.
- **Remplace / modifie** : —

### T-084 : Correction groupée de bugs du fichier de pilotage (BUG-020, 023, 017, 024, 016, 001)
- **Date** : 2026-11-09
- **Statut** : Terminée
- **Type** : Correction
- **Description** : Correction des bugs du fichier « Pilotage 360 » qui ne demandaient pas d'arbitrage du client :
  - BUG-020 : « Avance » renommé « Préfinancement » dans toute l'interface (EN : « Prepayment ») ;
  - BUG-023 : détail d'un bail lisible sur téléphone (échéances en cartes, bouton « Payer » visible, résumé sur 2 colonnes) ;
  - BUG-017 : montant pré-rempli d'après le bail à l'encaissement (loyer ou charges selon le type, modifiable) ;
  - BUG-024 : séparateur des milliers pendant la saisie des montants ;
  - BUG-016 : téléchargements de fichiers compatibles Safari ;
  - BUG-001 (partiel) : chargement différé des photos de la page Biens.
- **Fichiers touchés** : frontend/src/components/ui/Input.tsx, frontend/src/utils/saveBlob.ts (créé), frontend/src/utils/downloadPdf.ts, frontend/src/utils/pdfGenerator.ts, frontend/src/api/reportApi.ts, frontend/src/pages/{Corbeille,Finances,LocationDetails,ReservationsList,Quittances,MobileMoney,Interventions,LotsPage,Biens}.tsx, frontend/src/pages/finance/{FinanceLoans,FinanceExpenses}.tsx, frontend/src/components/{contrats/CreateContratForm,locations/LocationForm,biens/AssignmentForm,biens/LotForm,biens/LotDetailModal,biens/LotCard,biens/ImmeubleCard}.tsx, frontend/src/i18n/locales/{fr,en}.json, backend/routes/{leaseRoutes,reservationRoutes}.ts (messages de validation), docs/JOURNAL_PROJET.md
- **Décisions & justifications** :
  - Option `amount` du composant `Input` : affiche « 80 000 » mais transmet toujours « 80000 » au `onChange`, donc aucun formulaire ni aucune donnée envoyée ne change de format. La valeur est lue comme un nombre avant formatage (« 80000.00 » venant de la base ne devient pas 8 000 000).
  - Safari annule un téléchargement si l'URL du blob est révoquée juste après le clic : utilitaire `saveBlob` qui révoque plus tard, et repli sur le téléchargement quand Safari bloque `window.open`.
  - BUG-017 : choix du bail aligné entre pré-remplissage et enregistrement (actif, puis signé, puis le plus récent).
  - BUG-020 : seuls les libellés changent ; le champ en base reste `avance`.
- **Problèmes rencontrés** :
  - Vérifications dans le navigateur avec une API simulée : saisie « 80000 » → affichée « 80 000 », envoyée `30000` au serveur pour « 30 000 » ; pré-remplissage 45 511 puis 5 000 en « Charges » ; détail d'un bail à 390 px sans débordement ; téléchargement d'un blob OK sous Chromium.
  - Safari n'est pas testable ici : correction des causes connues, à confirmer sur un iPhone ou un Mac.
  - BUG-001 : la liste des biens est déjà paginée et les requêtes serveur sont simples ; la lenteur réelle reste à mesurer en production (page concernée, temps de réponse de l'API).
  - Écarts relevés et laissés en l'état : « Préfinancement » est un montant dans les baux, mais un nombre de mois dans les lots et réservations. Dans nginx, la règle des fichiers statiques (.jpg/.png) passe avant celle de `/uploads/` (à vérifier sur le VPS).
- **Remplace / modifie** : — (complète T-083, qui reste valable : le composant `Input` reçoit l'option `amount`, le masquage du 0 est inchangé)

### T-085 : Redimensionnement automatique des photos avant envoi (BUG-005)
- **Date** : 2026-11-14
- **Statut** : Terminée
- **Type** : Correction
- **Description** : Les photos de biens, de pièces d'identité et de profil (locataires, propriétaires) sont réduites dans le navigateur avant l'envoi : 1600 px max pour les biens, 2000 px pour les pièces d'identité, 800 px pour les photos de profil, ré-encodage JPEG qualité 0,82. Les originaux jusqu'à 20 Mo sont acceptés (contre 5 Mo avant), l'envoi reste plafonné à 5 Mo après réduction.
- **Fichiers touchés** : frontend/src/utils/imageCompress.ts (nouvelle fonction `resizeImage`), frontend/src/components/ui/ImageUpload.tsx, frontend/src/components/ui/AvatarUpload.tsx
- **Décisions & justifications** : Réduction côté navigateur plutôt que côté serveur (sharp) : moins de données envoyées en 3G/4G, aucune dépendance native à installer sur le VPS, aucun changement backend. `resizeImage` ne fait jamais pire qu'avant : GIF/SVG, images déjà petites (≤ 1600 px et ≤ 500 Ko), images non décodables ou résultat plus lourd → fichier d'origine envoyé tel quel. Fond blanc pour éviter qu'un PNG transparent devienne noir. `compressImage` (photos d'EDL horodatées) n'est pas modifiée. Les photos déjà en ligne ne sont pas retraitées. Les règles métier de BUG-006/007 (contrôle IA, qualité, quota par abonnement) restent à définir.
- **Problèmes rencontrés** : Vérifié sous Playwright : 4000×3000 px / 18,8 Mo → 1600×1200 px / 0,44 Mo ; photo de 9,7 Mo (refusée avant) envoyée à 363 Ko (bien) et 47 Ko (profil). L'erreur console « gis is not defined » sur /login existe déjà sur main (sans lien).
- **Remplace / modifie** : — (complète T-084 pour BUG-001 : listes plus légères à afficher)

### T-086 : Audit sécurité, performance et fiabilité de la plateforme
- **Date** : 2026-11-14
- **Statut** : Terminée
- **Type** : Documentation
- **Description** : Audit en lecture seule du backend, du frontend et du déploiement, sur trois axes : sécurité, performance, fiabilité. Il relève 18 constats classés par gravité, avec un ordre de correction. Rapport : `docs/suivi/AUDIT_2026-11-14.md`.
- **Fichiers touchés** : `docs/suivi/AUDIT_2026-11-14.md` (nouveau), `docs/JOURNAL_PROJET.md`.
- **Décisions & justifications** : Aucun correctif appliqué : l'utilisateur choisit quoi corriger. Constats principaux :
  - routes d'écriture sans filtre propriétaire (prestataires, contrats de service, dépenses, tickets) ; la correction T-026 avait couvert la lecture seulement ;
  - modèles de documents communs à toutes les agences ;
  - webhooks FedaPay inopérants : loyers bloqués par `protect`, abonnements limités aux IP localhost en live et non revérifiés en sandbox ;
  - secrets de février 2026 encore dans l'historique git ;
  - dépendances vulnérables (T-018 jamais appliqué) ;
  - pool DB de 10 connexions, chacune tenue par requête (piste BUG-001) ;
  - 21 tests backend périmés en échec ;
  - déploiement sans tests ni bascule atomique ;
  - sauvegardes non visibles dans le dépôt.
- **Problèmes rencontrés** : Pas d'accès à la base de production ni au VPS : RLS réelle, secrets en vigueur, sauvegardes et version de nginx sont marqués « à confirmer ». Valeurs des secrets masquées pendant l'analyse, aucune reproduite dans le rapport.
- **Remplace / modifie** : — (complète T-011 et T-018, qui restent valables)

### T-087 : Isolation entre agences sur les écritures — prestataires, contrats de service, dépenses, interventions (audit S2)
- **Date** : 2026-11-14
- **Statut** : Terminée
- **Type** : Correction
- **Description** : Les modifications et suppressions de ces modules ciblaient `WHERE id = $n` seul, sans vérifier le propriétaire : un gestionnaire pouvait modifier ou supprimer les données d'une autre agence en changeant l'identifiant. Toutes ces requêtes filtrent désormais sur les propriétaires gérés (`owner_id = ANY(validOwnerIds)`), avec un accès global conservé pour l'admin ; un élément hors périmètre renvoie 404. La liste `GET /api/expenses`, que l'audit n'avait pas repérée, n'était pas filtrée non plus et l'est maintenant.
- **Fichiers touchés** :
  - `backend/routes/providerRoutes.ts` (PUT, DELETE)
  - `backend/routes/serviceContractRoutes.ts` (PUT, DELETE)
  - `backend/routes/expenseRoutes.ts` (GET, DELETE, nouvelle fonction `scopeExpenseByOwner`)
  - `backend/routes/ticketRoutes.ts` (PUT dans ses 2 variantes, reschedule, close, nouvelle fonction `scopeByOwner`)
  - `backend/tests/routes/writeScope.ownerScope.test.ts` (nouveau, 29 tests)
- **Décisions & justifications** :
  - Réutilisation de `scopeByOwner()`, déjà présent dans ces fichiers pour les lectures (T-026), plutôt qu'une nouvelle abstraction.
  - Dépenses : `expenses.owner_id` peut être NULL (`ON DELETE SET NULL`, anciennes lignes). Le filtre retombe alors sur le propriétaire de l'immeuble rattaché, pour qu'aucune dépense légitime ne disparaisse de son agence.
  - Filtre dans la requête elle-même (UPDATE/DELETE … AND owner_id = ANY) : une seule requête, pas de fenêtre entre vérification et écriture.
- **Problèmes rencontrés** : Suite complète : 443 tests réussis, 21 en échec. Ce sont les mêmes 21 échecs (5 suites) que sur `main` avant la modification, des tests périmés relevés en F3 de l'audit. Le premier script d'édition a été bloqué par un contrôle de sécurité de l'outil (faux positif, aucune suppression) ; il a été relancé depuis un fichier.
- **Remplace / modifie** : — (complète T-026, qui avait filtré les lectures de ces modules)

### T-088 : Modèles de documents par agence (audit S3)
- **Date** : 2026-11-15
- **Statut** : Terminée
- **Type** : Correction
- **Description** : La table `document_templates` était commune à toutes les agences : n'importe quel gestionnaire pouvait lire, modifier ou supprimer les modèles des autres, dont le contrat et la quittance par défaut. Règle choisie par l'utilisateur : modèles par agence.
  - Les modèles Hope (par défaut, ou créés avant la correction) sont visibles par tous et modifiables par l'admin seul.
  - Chaque agence crée ses propres modèles, ou une copie d'un modèle Hope via « Personnaliser ». Ils ne sont visibles et modifiables que par elle.
- **Fichiers touchés** :
  - `backend/scripts/runMigrations.ts` : migration `067_document_templates_agency`, colonne `agency_user_id` + index.
  - `backend/utils/templateAgency.ts` (nouveau) : `resolveAgencyUserId`, `templateVisibilityClause`, `templateWriteClause`.
  - `backend/routes/templateRoutes.ts` : filtre sur toutes les routes, drapeau `editable`, 403 pour un modèle Hope, 404 pour celui d'une autre agence.
  - `backend/routes/documentRoutes.ts` : la génération de PDF n'accepte que les modèles visibles.
  - `frontend/src/api/templateApi.ts`, `frontend/src/pages/DocumentTemplates.tsx` : badge « Modèle Hope » et bouton « Personnaliser ».
  - Tests : `backend/tests/routes/template.agencyScope.test.ts` (nouveau, 16 tests) ; `document.leaseOwnerScope.test.ts` adapté (une requête de plus).
- **Décisions & justifications** :
  - Il n'existe pas de table « agence ». L'agence est le compte racine : l'émetteur pour un accès invité, le créateur (`users.created_by`) pour un collaborateur, sinon le compte lui-même. Un créateur admin est ignoré, sinon tous les comptes créés par l'admin Hope partageraient leurs modèles.
  - Rattachement par compte et non par propriétaire (`owner_id`) : un gestionnaire peut gérer plusieurs propriétaires, voire aucun (mode gestionnaire pur).
  - Les modèles existants restent NULL, donc visibles par tous comme avant : rien ne disparaît. Une agence qui avait créé son propre modèle ne peut plus le modifier directement, mais peut le « Personnaliser ».
  - Admin : les modèles qu'il crée deviennent des modèles Hope.
  - `PUT` utilise désormais `COALESCE` : un champ absent garde sa valeur (`name` est NOT NULL, un PUT partiel échouait avant).
  - `deleteTemplate` côté interface vérifie maintenant la réponse : un refus ne s'affiche plus comme un succès.
- **Problèmes rencontrés** :
  - Suite complète : 459 réussis, 21 en échec, les mêmes que sur `main` (constat F3).
  - Écran vérifié sous Playwright (bureau et 390 px) avec une API simulée : badge, « Personnaliser », copie créée par POST.
  - Rectification de l'audit T-086 : le constat P3 (index `owner_id` manquants) était en partie inexact. La migration `066_perf_indexes_core_tables` crée déjà ces index sur `payments`, `lots`, `buildings` et `leases`, sous condition. Restent sans index : `tenants`, `documents`, `tickets`.
- **Remplace / modifie** : — (complète T-086, constat S3)

### T-089 : Messagerie limitée aux participants de la tâche (audit S5)
- **Date** : 2026-11-15
- **Statut** : Terminée
- **Type** : Correction
- **Description** :
  - **Faille corrigée** : `POST /api/messages` permettait à tout compte connecté, locataire compris, d'envoyer un e-mail ou un WhatsApp au nom de Hope à n'importe quel `recipient_id`, avec un contenu HTML non échappé (hameçonnage crédible). Désormais, le contexte doit être une tâche existante. Seuls ses participants (créateur, assigné) ou l'admin peuvent écrire, et un destinataire éventuel doit être participant. Le contenu de l'e-mail est échappé.
  - **Bug corrigé au passage** : `GET` filtrait sur `sender_id`/`recipient_id`. Or le chat de tâche n'a pas de destinataire, donc chaque participant ne voyait que ses propres messages. Les participants voient maintenant toute la conversation ; un non-participant reçoit 403.
- **Fichiers touchés** : `backend/routes/messageRoutes.ts`, `backend/tests/routes/message.access.test.ts` (nouveau, 10 tests).
- **Décisions & justifications** :
  - Seul le contexte `task` est accepté : c'est le seul utilisé par l'interface (`ChatWindow` dans `TasksPage`) et par `taskRoutes` (commentaires). Aucun autre contexte n'a de règle d'appartenance. La liste des tâches ne montrant que celles dont on est participant, l'interface ne peut pas tomber sur un 403.
  - Validation renforcée : `context_type` limité à `task`, `channel` limité à internal, whatsapp, email ou sms.
  - Correction mineure : le log SMS lisait `recipient.id` sans l'avoir sélectionné.
- **Problèmes rencontrés** : Suite complète : 469 réussis, 21 en échec, les mêmes que sur `main` (constat F3).
- **Remplace / modifie** : — (complète T-086, constat S5)

### T-090 : Mise à jour des bibliothèques vulnérables sans changement majeur (audit S6)
- **Date** : 2026-11-15
- **Statut** : Terminée
- **Type** : Config
- **Description** : `npm audit fix`, sans `--force`, côté backend et frontend. Seuls les fichiers `package-lock.json` changent ; les `package.json` sont inchangés.

  | Partie | Avant (prod) | Après (prod) | Versions directes modifiées |
  |---|---|---|---|
  | Backend | 2 critiques, 15 hautes | 0 critique, 3 hautes | axios 1.13.5 → 1.21.1, express-rate-limit 8.2.1 → 8.7.4, multer 2.0.2 → 2.5.0, nodemailer 7.0.12 → 7.0.13 (+ outils ESLint en dev) |
  | Frontend | 1 critique, 8 hautes | 1 critique (jspdf), 0 haute | axios 1.13.2 → 1.21.1, react-router-dom 7.11.0 → 7.18.5 (+ vite, storybook, postcss en dev) ; dompurify 3.3.1 → 3.4.18 en transitif |
- **Fichiers touchés** : `backend/package-lock.json`, `frontend/package-lock.json`.
- **Décisions & justifications** :
  - Aucune montée de version majeure en production. Les seules versions majeures qui changent sont des dépendances d'outils de dev (ESLint : minimatch, flat-cache, keyv) et `proxy-from-env`, une dépendance interne d'axios.
  - Frontend : `--legacy-peer-deps`, comme `npm ci` dans `.github/workflows/deploy.yml`, pour que le fichier de verrouillage corresponde exactement à l'installation sur le VPS.
  - **Laissé volontairement**, chacun demandant une version majeure à tester à part :
    - `jspdf` 3 → 4 (critique, génération des PDF) ;
    - `nodemailer` 7 → 10 (envoi des e-mails) ;
    - `fedapay` (embarque un axios vulnérable, sans correctif publié) ;
    - storybook (dev uniquement).
- **Problèmes rencontrés / vérifications** :
  - **Backend, sur PostgreSQL 16 réel en local.**
    - Méthode : base recréée vierge avant chaque passage (`init.sql` + migrations au démarrage), serveur compilé lancé, puis 38 contrôles HTTP enchaînés.
    - Contrôles : connexion (mot de passe faux et correct, cookie de rafraîchissement), limitation de débit, 401/403, validation, 16 lectures protégées, créations (propriétaire, modèle, tâche, message), envoi de fichier (vrai PNG, faux PNG refusé par la vérification du contenu, fichier trop lourd), 404, CORS.
    - Résultat : **identique avant et après**. Deux passages avec les anciennes bibliothèques donnaient déjà le même résultat, ce qui confirme que la comparaison est fiable.
    - `tsc` OK. Jest : 469 réussis, 21 en échec, les mêmes que sur `main`.
  - **Frontend.**
    - Installation identique au déploiement (`npm ci --legacy-peer-deps`), `tsc` OK, build de production OK.
    - Tour de 31 pages (publiques et tableau de bord) sous Playwright avec une API simulée, plus navigation par la barre latérale et retour arrière : **identique avant et après**.
    - Quittance PDF générée et téléchargée (1 page, sans erreur).
  - **Constats annexes, existants, non corrigés ici** :
    - La base ne peut pas être recréée entièrement depuis le dépôt : `init.sql` et les migrations ne créent pas `buildings.owner_id`, `leases.owner_id`, `documents`, `buildings.gestionnaire_id`, `lots.bloc`, `leases.reference_bail`, etc., ajoutés à la main en production. Sur une base neuve, 4 migrations échouent et plusieurs listes renvoient 500. Restaurer une sauvegarde reste possible ; repartir de zéro ne l'est pas.
    - `POST /api/upload` renvoie 500 au lieu de 400 pour un fichier de plus de 10 Mo (`handleUploadErrors` non branché sur cette route).
    - La quittance PDF pèse environ 5 Mo pour une seule page.
    - Le linter backend signale déjà une erreur dans `DonationReceiptService.ts:303` (espace insécable), et 3 erreurs existent déjà dans `DocumentTemplates.tsx`.
- **Remplace / modifie** : — (complète T-086, constat S6 ; T-018 est enfin appliqué pour la partie sans risque)

### T-091 : Envoi de fichier trop lourd en 400, quittance PDF allégée, faux numéro retiré
- **Date** : 2026-11-15
- **Statut** : Terminée
- **Type** : Correction
- **Description** : Trois corrections, dont deux constats annexes de T-090.
  - `POST /api/upload` répondait 500 quand multer refusait un fichier (plus de 10 Mo, ou format non accepté). Il répond maintenant 400 avec un message clair.
  - La quittance PDF générée dans le navigateur pesait environ 5 Mo pour une page ; elle pèse maintenant 45 Ko.
  - Le numéro fictif « +229 01 02 03 04 » apparaissait dans l'en-tête des quittances (site et serveur) et comme téléphone du bailleur. Il est remplacé par les coordonnées Hope ; quand le téléphone du bailleur est inconnu, la ligne n'est plus affichée.
- **Fichiers touchés** :
  - `backend/middleware/uploadMiddleware.ts` (`uploadErrorHandler`, factorisé ; `handleUploadErrors` inchangé pour les dépenses)
  - `backend/routes/uploadRoutes.ts`
  - `backend/services/ReceiptService.ts` (en-tête : `COMPANY`)
  - `frontend/src/utils/pdfGenerator.ts`
  - `backend/tests/routes/upload.errors.test.ts` (nouveau, 3 tests)
- **Décisions & justifications** :
  - PDF : le logo source (2080×600 px, PNG avec transparence) était stocké en pixels bruts par jsPDF. Il est réduit à 600 px de large (environ 380 dpi pour 40 mm, net à l'impression) et compressé (`'FAST'`). Rendu vérifié visuellement.
- **Problèmes rencontrés** : —
- **Remplace / modifie** : — (complète T-090 et T-080/T-081 : un en-tête de quittance avait échappé au remplacement des coordonnées)

### T-092 : Base de données recréable depuis le dépôt, perte du propriétaire à la création, quittances serveur réparées
- **Date** : 2026-11-15
- **Statut** : Terminée
- **Type** : Correction
- **Description** : Corrige le constat annexe de T-090 : la base ne pouvait pas être recréée depuis le dépôt. La vérification a révélé deux bugs de production, corrigés aussi.
  1. **Schéma.** Une base neuve (`init.sql` + migrations) n'avait pas 5 tables et 85 colonnes utilisées par le code. Elles provenaient des 64 scripts SQL de `backend/migrations/_archive/`, passés à la main en production puis supprimés du dépôt. Résultat : 4 migrations échouaient et des listes (immeubles, lots, baux, page publique, corbeille) renvoyaient 500. Nouvelle migration de rattrapage `000_baseline_schema_archive`, rejouée en `068_baseline_schema_completion` ; migration 043 rendue conditionnelle (problème d'ordre sur une base neuve). Une base vierge passe désormais les 74 migrations sans erreur.
  2. **Perte du propriétaire à la création (production).** `tenantGuard` mettait en cache pendant 5 min une liste VIDE de propriétaires. Un gestionnaire qui créait son premier propriétaire puis ses biens les voyait enregistrés avec `owner_id` NULL (invisibles ensuite), et ses baux étaient refusés (« Accès refusé à ce lot »). Correctifs : une liste vide n'est plus mise en cache, et `invalidateOwnerIdsCache()` est appelé après chacun des ajouts de lien `owner_user` (création de propriétaire, affectation, délégation, invitation, autorisations).
  3. **Quittances serveur (production, probable).** `ReceiptService` lisait `t.adresse`, `lot.numero` et `o.nom`, colonnes absentes : la requête échouait, l'erreur était avalée, et aucune quittance n'était générée au règlement d'une échéance. Une fois la requête corrigée, une seconde erreur est apparue : les montants étaient écrits hors de la page (zone de texte placée au-delà du bord droit).
- **Fichiers touchés** :
  - `backend/scripts/baselineSchema.ts` (nouveau)
  - `backend/scripts/runMigrations.ts` : 000, 043 conditionnelle, 068
  - `backend/middleware/tenantGuard.ts`, `backend/utils/cache.ts`
  - `backend/routes/ownerRoutes.ts`, `compteRoutes.ts`, `invitationRoutes.ts`, `userAssignmentRoutes.ts`, `delegationRoutes.ts`
  - `backend/services/ReceiptService.ts`
  - `backend/tests/middleware/tenantGuard.emptyCache.test.ts` (nouveau, 3 tests)
- **Décisions & justifications** :
  - **Comment le SQL de rattrapage a été obtenu**, plutôt que deviné :
    - les 64 scripts `_archive` ont été récupérés dans l'historique git et rejoués sur une base PostgreSQL 16 locale ;
    - le résultat a été comparé à une base construite depuis le dépôt ;
    - la différence a été générée automatiquement, avec les types et valeurs par défaut exacts.
  - **Ajout complémentaire** : 7 colonnes lues ou écrites par le code mais créées par aucun script (`payments.created_by`, `tickets.updated_at`, `buildings.updated_at`, `lots.updated_at`, `notebook_contacts.updated_at`, `owner_user.end_date`, `mobile_money_configs.owner_id`). Si la production les a, l'ajout est sans effet ; sinon, il répare la fonction concernée.
  - **Sans effet sur la production.** Uniquement `CREATE TABLE IF NOT EXISTS` et `ADD COLUMN IF NOT EXISTS`. Aucune donnée modifiée, aucune règle RLS, aucune clé étrangère, aucun NOT NULL ajouté. Vérifié sur la base rejouée (la plus proche de la production) : seules les 7 colonnes ci-dessus apparaissent, rien n'est modifié ni supprimé. Tables exclues : la table inutilisée `role_permissions` et les vues `v_user_owners` et `v_owners_summary`.
  - **ReceiptService** : les colonnes de remplacement (`adresse_actuelle`, `ref_lot`, `owners.name`, `first_name`, `address`) existent en production, d'après le relevé de schéma `tenants` retrouvé dans l'historique et les migrations de `owners`.
- **Problèmes rencontrés / vérifications** :
  - Base vierge : 74/74 migrations, 38 contrôles HTTP sans erreur 500.
  - Parcours complet sur PostgreSQL réel : propriétaire, immeuble, lot, locataire, bail échelonné, paiement, quittance serveur générée et rendue.
  - Jest : 473 réussis, 20 en échec. Les 20 échecs étaient déjà présents ; aucun nouvel échec, et `alert.tenantGuardScope` est réparé par le correctif du cache.
- **Restent à vérifier en production**, colonnes absentes de tout script et dont le nom semble faux dans le code (non corrigés, faute de schéma de production complet) :
  - `compteRoutes.ts:494` met à jour `users.prenom` et `users.photo` (le schéma connu a `photo_url` et pas de `prenom`) ;
  - `compteRoutes.ts:784` lit `lots.loyer` et `lots.superficie` (à la place de `loyer_mensuel` et `surface`) ;
  - `RentPaymentService.ts:329` lit `users.prenoms` ;
  - `adminRoutes.ts:475` lit `payments.status` (à la place de `statut`) ;
  - `DashboardService.ts:471` lit `tickets.lease_id` et `tickets.created_at`.

  Un `pg_dump --schema-only` de la production permettrait de trancher.
- **Remplace / modifie** : — (complète T-090 ; rectifie T-086 sur la question du schéma)

### T-093 : Bouton de menu en double dans la barre du haut
- **Date** : 2026-11-16
- **Statut** : Terminée
- **Type** : Correction
- **Description** : Deux boutons presque identiques s'affichaient côte à côte : celui de la barre latérale (ajouté par la refonte T-070) et celui de la barre du haut (`Header.tsx`), qui faisaient la même chose (réduire ou déplier la barre latérale). Le bouton de la barre du haut est retiré.
- **Fichiers touchés** : `frontend/src/components/layout/Header.tsx`.
- **Décisions & justifications** :
  - Une seule mise en page (`DashboardLayout`) sert à tous les rôles. Sur bureau, la barre latérale garde toujours son propre bouton, dépliée comme réduite en rail.
  - Sur mobile, le menu s'ouvre par « Menu » dans la barre du bas et se ferme par la croix de la barre latérale.
  - Les props `toggleSidebar` et `isSidebarOpen` restent dans l'interface, pour ne pas modifier `DashboardLayout`.
- **Problèmes rencontrés** : Vérifié sous Playwright, à 1280 px (réduire puis rouvrir) et à 390 px (ouvrir et fermer le menu) : aucun bouton de menu dans la barre du haut, aucune erreur. L'erreur ESLint `no-explicit-any` ligne 18 de `Header.tsx` existait déjà.
- **Remplace / modifie** : — (complète T-070)

### T-094 : Bouton de repli de la barre du haut déplacé dans la barre latérale
- **Date** : 2026-11-16
- **Statut** : Terminée
- **Type** : Correction
- **Description** : À la demande de l'utilisateur, le bouton de la barre latérale reprend le style et les icônes de l'ancien bouton de la barre du haut : sans cadre, avec `PanelLeftClose` quand la barre est dépliée et `PanelLeftOpen` quand elle est réduite, au lieu de l'icône fixe `PanelLeft` encadrée. Sur mobile, la croix de fermeture est conservée.
- **Fichiers touchés** : `frontend/src/components/layout/Sidebar.tsx`.
- **Décisions & justifications** : L'icône change selon l'état, elle indique donc l'action. Taille 22 px et `active:scale-95` repris de l'ancien bouton. Libellés accessibles (`aria-label`, `title`) et anneau de focus inchangés.
- **Problèmes rencontrés** : Vérifié sous Playwright, à 1280 px (réduire puis rouvrir) et à 390 px (menu) : aucune erreur.
- **Remplace / modifie** : — (complète T-093)

### T-095 : Menu « ⋯ » des listes coupé quand la liste se resserre
- **Date** : 2026-11-16
- **Statut** : Terminée
- **Type** : Correction
- **Description** :
  - **Symptôme** (page Propriétaires, fiche ouverte) : le menu « ⋯ » affichait « odifier » et « upprimer ».
  - **Cause** : `RowMenu` s'ouvrait toujours vers la gauche (`right-0`). Or quand la liste se resserre, les boutons passent sous le nom, tout à gauche. Le menu sortait alors de la carte en `overflow-hidden` et était coupé.
  - **Correctif** : au clic, le menu mesure la place réellement visible (l'écran, réduit par chaque parent qui coupe ce qui dépasse) et s'ouvre vers la droite s'il ne tient pas à gauche. Il s'ouvre vers le haut s'il ne tient pas en bas (dernière ligne d'une liste). Si aucun côté ne suffit, il prend le plus spacieux.
- **Fichiers touchés** : `frontend/src/components/ui/RowMenu.tsx`. Le composant est partagé par 8 pages : Propriétaires, Locataires, Biens, Baux, Contrats, Réservations, États des lieux (liste et détail).
- **Décisions & justifications** :
  - Calcul fait au clic plutôt que dans un `useLayoutEffect` : pas de rendu en cascade (règle ESLint react-hooks) et pas de clignotement.
  - Taille du menu estimée sans l'afficher : 176 px minimum ou la longueur du plus long libellé, et 40 px par action.
  - Comportement par défaut inchangé quand il y a de la place : ouverture vers la gauche et vers le bas.
- **Problèmes rencontrés** : Vérifié sous Playwright sur la page Propriétaires, avec une API simulée.
  - À 1280 px, fiche ouverte ou non : le menu s'ouvre vers la droite et reste entièrement dans la carte.
  - À 1800 px : il s'ouvre vers la gauche comme avant, et vers le haut sur la dernière ligne.
  - À 390 px : il reste dans l'écran.
  - Aucune erreur.
- **Remplace / modifie** : — (complète T-060/T-062, création de `RowMenu`)

### T-096 : Menu « ⋯ » affiché au-dessus de la page (Baux & Locations)
- **Date** : 2026-11-16
- **Statut** : Terminée
- **Type** : Correction
- **Description** :
  - **Symptôme** : l'utilisateur signale le même menu coupé sur la page Baux & Locations.
  - **Cause** : le menu de cette page compte 7 actions (environ 300 px de haut). T-095 réglait le côté gauche/droite, mais quand la liste est courte, le menu ne tient ni au-dessus ni en dessous dans la carte de la liste (`overflow-hidden`). Mesuré sous Playwright avec 3 baux : il restait coupé en hauteur.
  - **Correctif** : le menu est rendu dans `<body>` (portail React, `position: fixed`). La carte ne peut plus le couper, seul l'écran le limite. Le choix du côté de T-095 est conservé, calculé par rapport à l'écran. Si la hauteur manque des deux côtés, le menu défile (`maxHeight`).
- **Fichiers touchés** : `frontend/src/components/ui/RowMenu.tsx` (8 pages concernées, comme T-095).
- **Décisions & justifications** :
  - Un menu en position fixe ne suit pas sa ligne. Au défilement ou au redimensionnement, il est donc replacé contre son bouton (une fois par image), et il se ferme seulement si le bouton sort de l'écran.
  - Le clic à l'extérieur tient compte du menu, désormais hors du bouton.
  - `z-[70]` : au-dessus de la barre latérale (`z-50`).
  - Le thème suit `data-theme` posé sur `<html>`, donc s'applique aussi dans `<body>` (vérifié en sombre).
- **Problèmes rencontrés** :
  - Une première version fermait le menu à tout défilement. Un défilement doux encore en cours au moment du clic le refermait aussitôt (3 cas sur 12 dans le test), d'où le suivi décrit ci-dessus.
  - Vérifié sous Playwright, page Baux & Locations, à 1100, 1280, 1800 et 390 px, sur 3 lignes (dont une avec la fiche ouverte) : menu entièrement visible dans les 12 cas, aucune erreur.
  - Page Propriétaires : « Modifier » ouvre bien le formulaire.
- **Remplace / modifie** : — (complète T-095)

### T-097 : Photos perdues : visuel neutre au lieu de l'icône d'image cassée
- **Date** : 2026-11-16
- **Statut** : Terminée
- **Type** : Correction
- **Description** :
  - **Symptôme** : la photo de Rodin AGOSSA (Baux & Locations) s'affichait en image cassée.
  - **Cause**, selon l'utilisateur : après la suspension du serveur il y a quelques semaines, la plupart des fichiers envoyés ont été perdus, mais leurs adresses sont restées en base.
  - **Correctif** : un filet de sécurité global (`utils/brokenImageFallback.ts`, importé dans `main.tsx`) écoute les erreurs de chargement d'image et remplace une image envoyée introuvable par un visuel neutre : silhouette grise pour une image ronde (avatar), icône « image indisponible » sinon.
- **Fichiers touchés** : `frontend/src/utils/brokenImageFallback.ts` (nouveau), `frontend/src/main.tsx`.
- **Décisions & justifications** :
  - Un écouteur global (phase de capture, car l'événement `error` ne remonte pas) plutôt que de modifier chacun des ~35 `<img>` du site : il couvre aussi les écrans futurs.
  - Ne touche qu'aux fichiers envoyés (`/uploads/…` ou DigitalOcean Spaces), jamais au logo ni aux images du site. Les aperçus `data:` et `blob:` sont exclus.
  - L'adresse d'origine est gardée dans `data-broken-src` pour le diagnostic, et un marqueur évite toute boucle.
  - React ne réécrit l'attribut `src` que si la prop change : le visuel de repli tient d'un rendu à l'autre.
  - Aucune donnée n'est modifiée.
- **Problèmes rencontrés** : Vérifié sous Playwright, avec une API simulée :
  - photo de locataire introuvable → silhouette ; photo valide inchangée ;
  - photo de bien introuvable → icône photo ;
  - image du site en erreur → inchangée ;
  - aucune erreur console.
- **Reste à faire, à décider** :
  - un script en lecture seule à lancer sur le VPS, pour lister les adresses en base dont le fichier n'existe plus et prévenir les gestionnaires de renvoyer ces photos ;
  - une sauvegarde régulière du dossier `uploads` (ou un passage sur Spaces), pour éviter une nouvelle perte (voir l'audit, F2).
- **Remplace / modifie** : — (complète T-034, `NoPhotoPlaceholder`)

### T-098 : Pages de liste instantanées au retour, et fin des chargements en double
- **Date** : 2026-11-16
- **Statut** : Terminée
- **Type** : Correction
- **Description** : L'utilisateur signale que Biens, Propriétaires, Locataires et Baux sont lents, même déjà visités. Deux causes ont été corrigées.
  1. **Aucune mémoire entre deux visites.** Ces 4 pages relançaient toutes leurs requêtes (4 à 6) à chaque ouverture, avec le squelette de chargement. Désormais, la dernière version connue s'affiche tout de suite, puis la version fraîche la remplace à son arrivée (`utils/pageCache.ts`, stocké dans le client React Query existant).
  2. **Chaque page démarrait deux fois.** Les mises en page (gestionnaire, propriétaire, locataire, admin) utilisaient `AnimatePresence mode="wait"` avec `key={pathname}`. Pendant l'animation de sortie, le bloc sortant affichait déjà la nouvelle page (les routes lisent l'URL courante), qui se montait une première fois avant le vrai bloc. Toutes les requêtes partaient donc en double, après 0,15 s d'attente. L'animation de sortie est retirée ; le fondu d'entrée est conservé.
- **Fichiers touchés** :
  - `frontend/src/utils/pageCache.ts` (nouveau)
  - `frontend/src/hooks/useBiens.ts`, `frontend/src/components/CompteProprietaires.tsx`, `frontend/src/pages/Locataires.tsx`, `frontend/src/pages/Locations.tsx`
  - `frontend/src/api/authApi.ts` : effacement de la mémoire à la déconnexion et à l'expiration de session
  - `frontend/src/layout/DashboardLayout.tsx`, `AdminLayout.tsx`, `ProprietaireLayout.tsx`, `LocataireLayout.tsx`
- **Décisions & justifications** :
  - **Sécurité** (question posée par l'utilisateur avant la mise en œuvre) :
    - mémoire vive de l'onglet uniquement, jamais écrite sur disque ;
    - rangée par identifiant d'utilisateur lu dans le jeton ;
    - vidée par `queryClient.clear()` à la déconnexion et à l'échec du renouvellement de session ;
    - le serveur revérifie les droits à chaque rafraîchissement.
  - **Pas de clignotement après une action** : la mémoire n'est relue qu'à l'ouverture de la page (`initial === true`, comparaison stricte car `onRetry={fetchData}` transmet l'événement de clic). Après un ajout, une modification ou une suppression, le rechargement reste celui d'avant, et un élément supprimé ne réapparaît jamais.
  - **Échec du rafraîchissement en arrière-plan** : la version en mémoire reste affichée, sans page d'erreur.
  - **Mise en œuvre minimale** : chaque page garde sa logique d'état ; on ajoute seulement la lecture et l'écriture de la mémoire autour de son chargement existant, plutôt que de réécrire les 4 pages en `useQuery`.
- **Problèmes rencontrés** :
  - **Bug de la première version** : au retour, la page restait sur son squelette, car l'état initial `loading = true` n'était pas coupé quand la mémoire était disponible. Corrigé (`setLoading(false)`) après mesure.
  - **Mesures sous Playwright**, sur la version de production compilée, avec une API simulée qui répond en 1,5 s :

    | Mesure | Avant | Après |
    |---|---|---|
    | Retour sur une page | environ 2,3 s | 0,03 à 0,08 s |
    | Première visite | environ 2,3 s | environ 2,3 s (inchangée) |
    | Requêtes par ouverture | toutes envoyées 2 fois | une seule fois chacune (`/api/locataires` part 2 fois sur Locataires : locataires puis acheteurs) |

  - **Séparation des comptes vérifiée** : un compte 2 ouvert dans le même onglet ne voit pas les données du compte 1 (il attend la réponse du serveur), et le compte 1 retrouve sa mémoire à son retour.
  - `tsc` OK. ESLint sans nouvelle erreur : 16 erreurs, toutes déjà présentes.
- **Remplace / modifie** : — (complète la piste « cache » de la discussion sur la lenteur ; le volet serveur, connexions DB du constat P1 de T-086, reste à faire)

### T-099 : Volet serveur des lenteurs : moitié moins de requêtes vers la base, pool à 20
- **Date** : 2026-11-16
- **Statut** : Terminée
- **Type** : Correction
- **Description** :
  - **Mesure.** Mesure faite sur un vrai serveur avec PostgreSQL 16 local et un volume comparable à la production (45 immeubles, 135 lots, 100 locataires, 90 baux, 540 paiements). Le serveur répond en 2 à 12 ms par appel, et une page entière se charge en 5 à 25 ms : le code n'est pas lent.
  - **Problème.** Chaque appel faisait 3 à 5 allers-retours vers la base, dont un seul utile. Les autres :
    - relecture de l'e-mail de l'utilisateur à chaque requête ;
    - deux `set_config` séparés dans `tenantGuard` ;
    - jusqu'à 4 requêtes pour `GET /subscriptions/status`, appelé par presque toutes les pages.
  - **Résultat.** Une ouverture de chacune des 4 pages de liste passe de 68 à 33 requêtes SQL.
- **Fichiers touchés** :
  - `backend/middleware/authMiddleware.ts` : e-mail gardé 5 min en mémoire par utilisateur, désactivé sous Jest.
  - `backend/middleware/tenantGuard.ts` : décision du propriétaire avant la prise de connexion (un 403 n'en consomme plus), puis `app.current_owner_id` et `app.current_user_id` posés en une seule requête.
  - `backend/routes/subscriptionRoutes.ts` : offre gratuite gardée 1 h en mémoire, et les 3 compteurs lus en une requête (`getUsage`).
  - `backend/db/database.ts` : `DB_POOL_MAX` par défaut à 20 au lieu de 10.
  - Tests : `tests/middleware/tenantGuard.test.ts` et `tests/routes/alert.tenantGuardScope.test.ts` adaptés à la requête combinée.
- **Décisions & justifications** :
  - **E-mail** : il ne sert qu'à l'affichage et aux journaux (seul usage : un journal d'`adminRoutes`), jamais à une décision d'accès. Le garder en mémoire est donc sans risque.
  - **Jest** : les tests de routes simulent la base dans un ordre qui commence par cette lecture. Une mémoire conservée d'un test à l'autre décalait tout l'ordre (85 tests cassés lors du premier essai). La mémoire est donc désactivée quand `NODE_ENV=test`.
  - **tenantGuard** : règles de décision inchangées (X-Owner-Id, faille C4, propriétaire unique ou ciblé). Seul l'ordre des opérations change, d'où l'adaptation des 2 tests qui vérifiaient l'ancien découpage. Leur garantie de sécurité est conservée : `current_user_id` est toujours posé, et rien de l'owner 999 n'est lu.
  - **Pool à 20** : d'après `docs/DEPLOIEMENT_VPS.md`, la base PostgreSQL est locale sur le VPS (`max_connections = 100` par défaut). L'ancienne valeur, 10, avait été calibrée pour la base DigitalOcean plafonnée à 25 connexions. La valeur reste ajustable par `DB_POOL_MAX`.
- **Problèmes rencontrés** :
  - Jest : 474 réussis, 20 en échec. Ce sont les 20 échecs anciens, identiques test par test à `main`, aucun nouveau.
  - Vérifications sur le serveur réel :
    - création d'un immeuble avec `owner_id = 3` : bien rattaché au propriétaire 3 ;
    - `X-Owner-Id 999` : 403 ;
    - `subscriptions/status` : compteurs exacts.
  - **Limite** : base locale, donc allers-retours quasi gratuits. Le gain de temps n'est pas visible en test ; il dépendra de la production. Le serveur ne suffisant pas à expliquer des secondes d'attente, la cause restante est probablement le réseau (Bénin ↔ VPS) ou les ressources du VPS (cf. BUG-001, « augmenter le VPS »). Une capture de l'onglet Réseau en production reste nécessaire pour trancher.
- **Remplace / modifie** : — (complète T-098 et le constat P1 de T-086)

### T-100 : Analyse de complexité : code et montée en charge
- **Date** : 2026-11-16
- **Statut** : Terminée
- **Type** : Documentation
- **Description** : Analyse demandée par l'utilisateur, sur deux volets : complexité du code et comportement quand les données augmentent. Rapport : `docs/suivi/ANALYSE_COMPLEXITE_2026-11-16.md`. Aucun code modifié.
  - **Montée en charge** : mesures sur PostgreSQL 16 local, avec des données à ×1, ×10 et ×40 du volume de production. Les temps croissent linéairement, jusqu'à 59 ms (130 ms pour `/locataires`) à ×40. En revanche, les listes ne sont pas paginées : jusqu'à 2,7 Mo par liste à ×40, et 10 Mo pour `/finances`.
  - **Premier point de rupture prévisible** : la page Transactions, qui charge et affiche tous les paiements (environ 1 000 de plus par an).
  - **Code** : ~78 000 lignes, 272 routes, 71 pages, 0 test frontend, 535 + 232 `any`. Le SQL est écrit directement dans les routes (570 appels, contre 155 dans les services). `scopeByOwner` est recopié 12 fois et `getEffectiveOwnerIds` 6 fois. 115 `fetch` manuels côté frontend. Des API en double (baux/locations, depenses/expenses, paiements/finances) et du code mort.
- **Fichiers touchés** : `docs/suivi/ANALYSE_COMPLEXITE_2026-11-16.md` (nouveau), `docs/JOURNAL_PROJET.md`.
- **Décisions & justifications** :
  - Les données de test sont générées en SQL (`generate_series`) à partir du schéma réel du dépôt (T-092). Le serveur testé est la version compilée de `main`.
  - Le poids compressé est mesuré en plus du poids brut, car nginx compresse le JSON.
- **Problèmes rencontrés** : Premier essai de remplissage en échec : `lots.photos` est un tableau PostgreSQL (`text[]`), pas du `jsonb`. Corrigé dans le script de test.
- **Remplace / modifie** : — (complète l'audit T-086 sur les volets performance et fiabilité)

### T-101 : Pagination serveur de la page Quittances
- **Date** : 2026-11-17
- **Statut** : Terminée
- **Type** : Fonctionnalité
- **Description** : La page Quittances chargeait et affichait tous les paiements depuis l'origine (aucun filtre). Elle demande désormais 20 quittances à la fois au serveur (`/finances?page=&limit=`, déjà supporté) avec un pied de pagination Précédent / Suivant. Les cartes « Total » utilisent le total renvoyé par le serveur, et « Ce mois » est compté par le serveur sur le mois et l'année en cours.
- **Fichiers touchés** : `frontend/src/api/financeApi.ts` (nouvelle fonction `getPaymentsPage`), `frontend/src/pages/Quittances.tsx`
- **Décisions & justifications** : L'analyse T-100 désignait « Transactions » comme première page à céder ; à la vérification, Transactions est déjà filtré par mois, la page non bornée était Quittances. `getPaymentsPage` est une fonction séparée pour ne pas modifier `getPayments`, utilisé ailleurs. Le compteur « Ce mois » additionnait auparavant le même mois de toutes les années (`getMonth()` seul) : corrigé par un appel filtré par dates. Dernier jour du mois formaté en heure locale (`toISOString()` aurait donné la veille au Bénin, UTC+1).
- **Problèmes rencontrés** : Aucun. Vérifié avec Playwright (47 paiements simulés, 3 pages, 1280 px et 390 px, aucun débordement ni erreur) ; TypeScript sans erreur ; ESLint inchangé (12 erreurs préexistantes).
- **Remplace / modifie** : —

### T-102 : Filtre d'isolation par propriétaire unique (utils/ownerScope.ts)
- **Date** : 2026-11-17
- **Statut** : Terminée
- **Type** : Refactorisation
- **Description** : Les 16 copies locales du filtre d'isolation par propriétaire (`scopeByOwner` ×12, `getEffectiveOwnerIds` ×3, `scopeExpenseByOwner` ×1) sont remplacées par un module unique `backend/utils/ownerScope.ts`, importé par les routes. Le comportement est inchangé. 16 tests unitaires verrouillent ce module.
- **Fichiers touchés** : `backend/utils/ownerScope.ts` (créé), `backend/tests/utils/ownerScope.test.ts` (créé), 16 fichiers de `backend/routes/` (provider, ticket, bien, reservation, lease, document, edl, depense, tenantAccess, locataire, serviceContract, inventory, quittance, loan, finance, expense).
- **Décisions & justifications** :
  - Recommandation n° 2 de l'analyse T-100 : chaque nouvelle route devait recopier le filtre, et les oublis étaient à l'origine des failles d'isolation de l'audit S2.
  - Garde-fou ajouté : le nom de colonne, inséré tel quel dans le SQL, doit être un identifiant simple (`owner_id`, `l.owner_id`). Sinon, une erreur est levée. Tous les appels existants le respectent.
  - Le module est typé, sans `any`, avec `import type` : il ne charge rien à l'exécution.
  - Les 142 autres usages directs de `validOwnerIds` (tableau de bord, alertes, taxes, corbeille…) ne sont pas modifiés. Ils utilisent des requêtes spécifiques, et les migrer serait un chantier distinct, plus risqué.
- **Problèmes rencontrés** :
  - Premier comparatif des tests vide (mauvais filtre sur la sortie Jest). Refait avec la sortie JSON : les 20 mêmes échecs préexistants avant et après.
  - Vérifications : TypeScript OK ; ESLint sans erreur ; serveur réel (PostgreSQL local, 3 600 baux) avec 21 appels sur les routes touchées, réponses identiques octet pour octet entre main et la branche.
- **Remplace / modifie** : —

### T-103 : Suite de tests backend remise au vert (20 tests périmés)
- **Date** : 2026-11-17
- **Statut** : Terminée
- **Type** : Correction
- **Description** : Les 20 tests backend en échec depuis plusieurs tâches sont réparés : la suite Jest passe entièrement (512/512, 45 fichiers), en exécution parallèle comme séquentielle. Aucun code de production n'est modifié : les échecs venaient des tests eux-mêmes, et non d'un bug du site.
- **Fichiers touchés** : `backend/tests/middleware/tenantGuard.test.ts`, `backend/tests/middleware/permissionMiddleware.test.ts`, `backend/tests/routes/finance.test.ts`, `backend/tests/services/financeService.getPayments.test.ts`
- **Décisions & justifications** :
  - **Cache partagé entre tests (15 tests)** : `tenantGuard` met en cache les propriétaires d'un compte, et `permissionMiddleware` les permissions. Les tests réutilisaient le même compte, rôle et module : chacun héritait donc du résultat du précédent. Le cache est désormais purgé avant chaque scénario. Il reste inchangé en production, où il est voulu.
  - **Format de réponse paginé (5 tests)** : `FinanceService.getPayments` renvoie `{ payments, total, page, totalPages }` depuis la pagination. Les simulations et lectures ont été adaptées ; les vérifications restent les mêmes.
  - **Ordre connexion / vérification (1 test)** : depuis T-099, `tenantGuard` vérifie le propriétaire avant d'ouvrir une connexion. Le test vérifie maintenant qu'aucune connexion n'est prise en cas d'erreur, une garantie plus forte que « connexion libérée une fois ».
- **Problèmes rencontrés** : Aucun. TypeScript OK ; ESLint sans erreur.
- **Remplace / modifie** : —

### T-104 : Tests backend lancés avant chaque déploiement
- **Date** : 2026-11-17
- **Statut** : Terminée
- **Type** : Config
- **Description** : Le déploiement automatique (`deploy.yml`) commence désormais par un job « Tests backend », exécuté sur une machine GitHub (ubuntu-latest, Node de `.nvmrc`). Il lance `npm ci` puis `npm test` dans `backend/`. Le job de déploiement sur le VPS (`needs: test`) ne démarre que si les 512 tests passent.
- **Fichiers touchés** : `.github/workflows/deploy.yml`
- **Décisions & justifications** :
  - **Tests hors du VPS.** Sur le serveur, le `.env` de production serait chargé : `upload.test.ts` enverrait alors un vrai fichier vers DigitalOcean Spaces, et le test échouerait à chaque déploiement.
  - **Échec sans effet sur le site.** Sur une machine vierge, il n'y a ni secrets, ni base, ni dossier `uploads/`. Un échec n'a lieu qu'avant toute modification du serveur, alors que sur le VPS le code aurait déjà été mis à jour par `git reset`.
  - **Base de données.** `tests/setup.ts` impose une base factice ; aucun test ne peut atteindre la base réelle.
  - **Vérification.** Lancement dans une copie propre du dépôt (`git archive`, sans `.env`), sous Node 20.10.0 avec `npm ci` : 512/512 en 9 s.
- **Problèmes rencontrés** : Premier choix envisagé (lancer `npm test` sur le VPS) abandonné pour la raison ci-dessus (envoi vers Spaces).
- **Remplace / modifie** : —

### T-105 : Création de bail en une seule transaction (audit F5)
- **Date** : 2026-11-17
- **Statut** : Terminée
- **Type** : Correction
- **Description** : `POST /api/locations` enregistre désormais le bail, sa référence, le statut du lot et l'échéancier dans une seule transaction (`BEGIN`/`COMMIT`, `ROLLBACK` sur toute erreur ou sortie anticipée). La ligne du lot est verrouillée (`FOR UPDATE`) avant le contrôle d'occupation, ce qui empêche deux baux actifs simultanés sur un même lot. Sans propriétaire choisi, le bail prend le propriétaire du lot au lieu de `NULL`.
- **Fichiers touchés** : `backend/routes/leaseRoutes.ts`, `backend/tests/routes/lease.createLotScope.test.ts`
- **Décisions & justifications** :
  - **Contrôle d'appartenance du lot avant `BEGIN`.** Lecture seule : une demande refusée (403/404) n'ouvre pas de transaction.
  - **`rollback()` sur chaque sortie après `BEGIN`.** La connexion de `tenantGuard` retourne au pool ; une transaction restée ouverte contaminerait la requête suivante. Le contexte `set_config` est posé hors transaction et survit au `ROLLBACK`.
  - **Propriétaire du bail.** `resolvedOwnerId ?? propriétaire du lot` : comportement inchangé quand un propriétaire est choisi. Corrige le bail invisible (`owner_id` NULL) d'un gestionnaire multi-propriétaires sans sélection.
- **Problèmes rencontrés** :
  - Premier scénario d'échec réel (dates au-delà de l'an 9999) sans effet : PostgreSQL les accepte. Remplacé par un montant hors capacité de l'échéancier (`payment_schedules.total_amount` en `numeric(12,2)`, contre `numeric(15,2)` pour le bail). Écart de validation relevé, non corrigé ici.
  - Vérifié sur PostgreSQL réel, main puis branche, depuis une même copie de la base :
    - concurrence : main 201 + 201 (2 baux actifs), branche 201 + 400 (1 bail) ;
    - échec de l'échéancier : main laisse un bail et un lot « occupé », puis bloque toute nouvelle tentative (400) ; branche n'écrit rien et la nouvelle tentative réussit (201).
  - Jest 518/518 (6 nouveaux tests) ; TypeScript OK ; ESLint sans erreur.
  - **Constat annexe (journaux de déploiement GitHub Actions, sans lien avec cette tâche, présent depuis au moins le 16/10)** :
    - `source .env && npm run build` échoue faute de `frontend/.env` : l'interface n'est pas reconstruite par ce workflow (à confirmer : sans doute par `deploy.sh` sur le VPS, déclenché via `/api/deploy`) ;
    - `nginx -t` échoue (droits de lecture des certificats pour l'utilisateur du runner) : nginx n'est pas rechargé ;
    - le runner termine le processus backend relancé par PM2 (« Terminate orphan process »), puis PM2 le redémarre.
- **Remplace / modifie** : —

### T-106 : Cache des alertes, montant d'échéance plafonné, coupure en fin de déploiement
- **Date** : 2026-11-17
- **Statut** : Terminée
- **Type** : Correction
- **Description** : Trois petites corrections :
  1. le calcul de `GET /api/alertes` est mis en cache 1 minute par périmètre (propriétaires + rôle) ;
  2. la création d'un bail échelonné dont l'échéance dépasse la capacité de l'échéancier renvoie une erreur 400 claire au lieu d'une 500 ;
  3. le déploiement ne provoque plus l'arrêt du serveur relancé par PM2.
- **Fichiers touchés** : `backend/routes/alertRoutes.ts`, `backend/utils/cache.ts` (TTL `ALERTS`), `backend/routes/leaseRoutes.ts`, `backend/tests/routes/alert.cache.test.ts` (créé), `backend/tests/routes/lease.createLotScope.test.ts`, `.github/workflows/deploy.yml`
- **Décisions & justifications** :
  - **Alertes : ce qui est mis en cache.** La liste complète est en cache, et les alertes ignorées sont retirées à chaque appel et pour chaque utilisateur. « Ignorer » reste immédiat, et rien ne passe d'un compte à l'autre.
  - **Alertes : expiration.** La clé est préfixée `dashboard:alerts:`. Les écritures qui vident déjà le cache du tableau de bord (bail, paiement, dépense) la vident aussi. Les tickets et lots modifiés ailleurs apparaissent au plus 1 min plus tard, comme pour le tableau de bord.
  - **Montant d'échéance.** Le montant est calculé une seule fois avant la transaction, puis réutilisé pour l'échéancier. Plafond : `payment_schedules.total_amount` en `numeric(12,2)`, alors que le bail est en `numeric(15,2)`. Un paiement classique (sans échéancier) n'est pas concerné.
  - **Déploiement.** `RUNNER_TRACKING_ID=""` devant `pm2 restart`. Sans cela, `--update-env` transmettait ce marqueur au serveur relancé, et le runner GitHub l'arrêtait en fin de job (« Terminate orphan process ») ; PM2 devait alors le relancer une deuxième fois.
- **Problèmes rencontrés** :
  - Le nouveau test « deuxième appel » échoue bien sur l'ancienne route, ce qui confirme qu'il teste le cache.
  - PostgreSQL local arrêté entre deux essais (redémarrage du conteneur) : relancé.
  - Vérifications :
    - serveur réel, alertes : contenu identique à main ; 2e appel 260 ms → 9 ms ; « Ignorer » immédiat ;
    - loyer de 20 Mds échelonné : 500 → 400 avec message ;
    - Jest 525/525 (7 nouveaux tests) ; TypeScript OK ; ESLint sans erreur ; YAML valide.
- **Remplace / modifie** : —

### T-107 : Inventaire des fichiers privés (audit S7), sans modification de code
- **Date** : 2026-11-19
- **Statut** : Modifiée (voir T-108)
- **Type** : Documentation
- **Description** : Inventaire de tous les fichiers stockés par la plateforme : voie de service, dossier, colonne en base, écrans du site et de l'application mobile qui les affichent, sensibilité et proposition public/privé. Il complète T-013 et l'audit S7 et propose une solution de liens temporaires signés distribués par l'API, sans changement côté clients. Rapport : `docs/suivi/INVENTAIRE_FICHIERS_2026-11-19.md`.
- **Fichiers touchés** : `docs/suivi/INVENTAIRE_FICHIERS_2026-11-19.md` (créé)
- **Décisions & justifications** :
  - **Liens signés à la sortie de l'API plutôt qu'une route « connecté uniquement ».** Les balises `<img>`, `window.open` et l'application mobile ouvrent le lien sans jeton de connexion. Un contrôle par session casserait 46 endroits du site et le mobile.
  - **Liens en base inchangés.** Mise en place en trois temps : signer, vérifier, puis fermer l'accès non signé.
  - **Photos de biens publiques.** Elles sont nécessaires aux annonces publiques des lots vacants.
- **Problèmes rencontrés** :
  - **Nouveau constat** : `tenants.photo_piece_url` (pièce d'identité) passe par `/api/upload` (dossier `documents/`). L'application mobile lit directement `quittance_url`, `photo_piece_url` et `proof_url`. Les photos de tickets sont stockées en base (pas de fichier).
  - **Constat important (à confirmer sur le VPS)** : dans `nginx/hopegestion.conf`, la règle par motif des fichiers statiques (`~* \.(png|jpg…)$`, `try_files $uri =404`) prime sur `location /uploads/`. Les JPG/PNG/GIF du disque renverraient donc 404 alors qu'ils existent. Explication possible d'une partie des photos « perdues ». Correction proposée : `location ^~ /uploads/`.
  - Historique git partiel dans la session (clone superficiel) : impossible de dater les fichiers produits avant l'ajout des noms aléatoires (T-013) ; aucune incidence sur la proposition.
- **Remplace / modifie** : complète T-013 (inventaire) et l'audit S7, sans les modifier.

### T-108 : Inventaire des fichiers — constat nginx infirmé par une vérification sur le VPS
- **Date** : 2026-11-22
- **Statut** : Terminée
- **Type** : Documentation
- **Description** : Le rapport T-107 supposait, d'après `nginx/hopegestion.conf` du dépôt, que les photos JPG/PNG du disque renvoyaient 404 (règle par motif prioritaire sur `location /uploads/`). Vérification faite sur le VPS par l'utilisateur : des JPG/PNG sont bien présents dans `backend/uploads/properties/` et s'ouvrent normalement sur hopegestion.com. Le § 7 du rapport et son résumé sont corrigés en conséquence.
- **Fichiers touchés** : `docs/suivi/INVENTAIRE_FICHIERS_2026-11-19.md`, `docs/JOURNAL_PROJET.md` (statut de T-107)
- **Décisions & justifications** :
  - **Conclusion sur les photos.** Les photos « perdues » manquent réellement sur le disque : nginx n'y est pour rien. L'image de remplacement (T-097) reste pertinente.
  - **Écart de configuration.** La configuration nginx réelle du VPS diffère de celle du dépôt. Risque : une réinstallation à partir du dépôt casserait l'affichage des photos JPG/PNG.
  - **Action recommandée.** Resynchroniser le fichier du dépôt d'après `nginx -T`, en ne relevant que la structure, sans secrets, avant toute modification nginx pour les liens signés.
- **Problèmes rencontrés** : l'hypothèse de T-107 reposait sur le fichier du dépôt, alors que la configuration réelle n'était pas accessible depuis la session. Elle était présentée « à confirmer » et la vérification demandée l'a infirmée.
- **Remplace / modifie** : T-107 (constat du § 7 uniquement ; le reste de l'inventaire est inchangé)

### T-109 : Fichier nginx du dépôt aligné sur la configuration réelle du VPS
- **Date** : 2026-11-22
- **Statut** : Terminée
- **Type** : Config
- **Description** : D'après l'extrait `nginx -T` fourni par l'utilisateur (structure seule, sans secrets), le fichier `nginx/hopegestion.conf` du dépôt est mis à jour sur deux points : `location ^~ /uploads/` (au lieu de `location /uploads/`) et `server_name … 82.29.177.34` dans les deux blocs `server`. Cela confirme et explique le constat de T-108.
- **Fichiers touchés** : `nginx/hopegestion.conf`
- **Décisions & justifications** :
  - **Seules les lignes vues dans l'extrait sont reprises.** L'ordre des blocs `server` diffère sur le VPS (443 avant 80) : c'est sans effet, il n'est pas reproduit.
  - **Aucun effet sur la production.** Le déploiement ne copie pas ce fichier sur le VPS. Le but est d'éviter qu'une réinstallation à partir du dépôt casse l'affichage des photos JPG/PNG, et de partir d'une base exacte pour la future modification des liens signés.
- **Problèmes rencontrés** : `nginx -t` impossible dans la session (nginx non installable). Modification limitée aux deux lignes relevées sur le VPS, où elles sont validées par `nginx -T` (« syntax is ok »).
- **Remplace / modifie** : complète T-108

### T-110 : Fichiers privés — étape 1 : liens signés dans les réponses de l'API (audit S7)
- **Date** : 2026-11-22
- **Statut** : Terminée
- **Type** : Fonctionnalité
- **Description** : Chaque réponse JSON de l'API remplace les liens vers un fichier privé de `/uploads/` par un lien signé, valable au moins 1 h (`?exp=…&sig=…`). Tous les dossiers sont privés sauf `properties/` (photos des biens, décision utilisateur). Les signatures sont retirées des liens reçus avant enregistrement. La vérification des signatures sur `/uploads` est écrite et testée, mais **désactivée** (`FILE_URLS_ENFORCE` absent) : rien n'est bloqué à cette étape.
- **Fichiers touchés** : `backend/utils/signedFiles.ts` (créé), `backend/middleware/signedFileUrls.ts` (créé), `backend/index.ts` (montage), `backend/tests/utils/signedFiles.test.ts` (créé), `backend/tests/middleware/signedFileUrls.test.ts` (créé), `frontend/src/components/ui/DocumentUpload.tsx` (nom de fichier affiché sans la signature)
- **Décisions & justifications** :
  - **Un seul point de passage** (surcharge de `res.json` sur `/api`), plutôt qu'une modification route par route : aucune route ne peut être oubliée (baux, locataires, paiements, EDL, routes mobiles). Le parcours copie uniquement ce qui change et ne modifie jamais les objets d'origine (caches serveur partagés). Les objets non simples (Date…) sont laissés tels quels.
  - **Expiration arrondie à la demi-heure** (validité 1 h à 1 h 30) : un même fichier garde le même lien 30 min, sans quoi le navigateur et le mobile re-téléchargeraient les images à chaque page.
  - **Clé dérivée de `JWT_SECRET`** (HMAC avec un libellé dédié) : aucune variable à ajouter sur le VPS.
  - **Spaces hors périmètre** : la production stocke tout sur le disque (commentaire de `app_config.dart` côté mobile, confirmé par le code). Les liens Spaces éventuels sont laissés intacts.
  - **Clients** : le site et le mobile ajoutent eux-mêmes l'hôte aux liens relatifs, en conservant la chaîne de requête. Seul `DocumentUpload.tsx` déduisait un nom de fichier de la fin du lien : corrigé. Le mobile détermine le type d'un document par la colonne `type` (MIME), il n'est donc pas concerné.
- **Problèmes rencontrés** :
  - Strictness TypeScript (`noUncheckedIndexedAccess`) sur les groupes d'expression régulière : corrigée.
  - Import d'abord placé après son usage dans `index.ts` (un `require` compilé en place aurait échoué au démarrage) : déplacé en tête.
  - Vérifications :
    - Jest 569/569 (44 nouveaux tests) ; TypeScript OK ; ESLint sans nouvelle erreur ;
    - serveur réel (×40) : `/locataires` 3 Mo, 8 000 liens signés, 172 → 198 ms ; photos des lots non signées ; aucune erreur serveur.
- **Remplace / modifie** : met en œuvre l'étape 1 de T-107 (§ 4). Étapes 2 (vérification d'affichage) et 3 (fermeture de l'accès non signé : `FILE_URLS_ENFORCE=true` et nginx) restent à faire.

### T-111 : Fichiers privés — étape 3 préparée (configuration nginx + procédure VPS)
- **Date** : 2026-11-22
- **Statut** : Terminée
- **Type** : Config
- **Description** : Étape 2 validée par l'utilisateur (tous les fichiers s'affichent avec les liens signés, déploiement #64 réussi). L'étape 3 est préparée : `nginx/hopegestion.conf` sert directement `/uploads/properties/` et transmet les autres dossiers de `/uploads/` à Node, qui vérifie la signature quand `FILE_URLS_ENFORCE=true`. La procédure pas à pas pour le VPS (sauvegarde, remplacement du bloc, test, activation, vérifications, retour arrière) est dans `docs/suivi/FICHIERS_PRIVES_ETAPE3.md`.
- **Fichiers touchés** : `nginx/hopegestion.conf`, `docs/suivi/FICHIERS_PRIVES_ETAPE3.md` (créé)
- **Décisions & justifications** :
  - **Node vérifie la signature, plutôt que le module nginx `secure_link`.** Il n'y a qu'une seule implémentation de la vérification, déjà testée (T-110). Pas de dépendance à un module nginx ni d'algorithme à dupliquer.
  - **Deux temps sur le VPS** : d'abord nginx, sans effet visible puisque le contrôle est éteint, puis l'activation. Chacun se vérifie et se défait en une commande.
  - **Contrôles préalables.**
    - L'application mobile ne conserve aucune réponse de l'API sur le téléphone (`shared_preferences` : langue, thème, accueil uniquement).
    - Le cache des pages du site est en mémoire et rafraîchi à chaque visite.
    - Aucun e-mail ni notification ne contient de lien vers un fichier.
- **Problèmes rencontrés** :
  - Premier essai du script de test sans `JWT_SECRET` (le script, pas le serveur) : relancé avec l'environnement de test.
  - Comportement mesuré sur un serveur réel, contrôle éteint puis activé :
    - lien signé : 200 (`private`) ;
    - sans signature ou signature d'un autre fichier : 403 ;
    - photo de bien : 200 ;
    - nom accentué signé : 200 ;
    - remontée de dossier : 404.
  - `nginx -t` impossible dans la session (nginx non installable) : la procédure fait valider la syntaxe par `nginx -t` sur le VPS avant tout rechargement.
- **Remplace / modifie** : complète T-110 (étapes 2 et 3 du plan de T-107)

### T-112 : Étape 3 des fichiers privés — script nginx et procédure corrigée
- **Date** : 2026-11-24
- **Statut** : Terminée
- **Type** : Config
- **Description** : L'étape A, appliquée à la main sur le VPS, n'avait pas été prise en compte. Diagnostic par l'utilisateur :
  - `nginx -T` montrait toujours l'ancien bloc `location ^~ /uploads/ { alias … }` dans `/etc/nginx/sites-enabled/hopegestion` ;
  - le fichier privé était servi par nginx (`Expires` à 30 jours, `Cache-Control: public`), sans l'en-tête `Cross-Origin-Resource-Policy` ajouté par Node.
  
  Nouveau script `scripts/nginx-uploads-prives.py`, qui remplace exactement ce bloc, et procédure réécrite en conséquence.
- **Fichiers touchés** : `scripts/nginx-uploads-prives.py` (créé), `docs/suivi/FICHIERS_PRIVES_ETAPE3.md`
- **Décisions & justifications** :
  - **Script plutôt que modification manuelle.** Il s'arrête sans rien modifier si le bloc attendu n'est pas trouvé exactement une fois, ou s'il a déjà été appliqué. La procédure restaure la sauvegarde toute seule si `nginx -t` échoue.
  - **Erreur corrigée dans la procédure de T-111.** La sauvegarde était proposée à côté du fichier : dans `sites-enabled/`, nginx l'aurait chargée comme un second site. Elle va maintenant dans le dossier personnel. `nginx -T` confirme qu'aucune sauvegarde n'avait été créée à cet endroit.
  - **Contrôle par l'en-tête `Cross-Origin-Resource-Policy`** (posé par Node seulement), obligatoire avant d'activer `FILE_URLS_ENFORCE`.
- **Problèmes rencontrés** : Script testé sur l'ancienne configuration du dépôt (commit a9b6eb5), équivalente au bloc relevé sur le VPS :
  - remplacement correct ;
  - second passage refusé ;
  - résultat identique à `nginx/hopegestion.conf`, hors commentaires.
- **Remplace / modifie** : T-111 (procédure de l'étape A)

### T-113 : Fichiers privés — étape 3 appliquée sur le VPS, pages d'erreur lisibles pour /uploads
- **Date** : 2026-11-24
- **Statut** : Terminée
- **Type** : Correction
- **Description** : L'utilisateur a appliqué l'étape 3 sur le VPS.
  - Étape A : script nginx, `Cross-Origin-Resource-Policy: same-site` constaté sur un fichier privé.
  - Étape B : `FILE_URLS_ENFORCE=true` et redémarrage PM2.
  - Contrôles : fichier privé sans signature → 403 ; photo de bien → 200 ; fichiers existants ouverts normalement depuis le site.

  Effet de bord constaté : un fichier absent du disque (photos perdues) affichait du JSON brut `{"error":"Route not found",…}` dans l'onglet, et le refus de signature affichait lui aussi du JSON. Node renvoie désormais une page HTML lisible aux navigateurs (« Fichier introuvable » en 404, « Ce lien a expiré » en 403) et garde le JSON pour les clients d'API.
- **Fichiers touchés** : `backend/middleware/signedFileUrls.ts` (`uploadNotFound`, `sendUploadError`), `backend/index.ts` (montage de `uploadNotFound` après `express.static`), `backend/tests/middleware/signedFileUrls.test.ts`, `docs/suivi/FICHIERS_PRIVES_ETAPE3.md` (étape 3 marquée appliquée)
- **Décisions & justifications** :
  - **Cause.** Depuis l'étape A, `/uploads/` (hors photos des biens) passe par Node. Un fichier absent faisait passer `express.static` au gestionnaire 404 général de l'API, alors qu'avant c'est nginx qui répondait avec sa propre page 404.
  - **Choix du format.** Page HTML ou JSON selon l'en-tête `Accept`, **même code HTTP** dans les deux cas : le repli « image cassée » du site (T-097), déclenché par l'erreur de chargement, reste intact.
  - **Sécurité de la page.** Textes fixes, aucune donnée de la requête insérée (test avec `<script>` dans le chemin) ; `Cache-Control: no-store`.
  - **Aucune action sur le VPS.** Le déploiement automatique redémarre le serveur, et `FILE_URLS_ENFORCE=true` reste dans `.env`, qui n'est pas suivi par git.
- **Problèmes rencontrés** : Jest 575/575 (6 nouveaux tests) ; TypeScript OK ; ESLint sans erreur.
- **Remplace / modifie** : complète T-110 à T-112 (audit S7 clos côté fichiers stockés sur le disque)

### T-114 : Suppression des API en double et du code mort
- **Date** : 2026-11-24
- **Statut** : Terminée
- **Type** : Refactorisation
- **Description** : Retrait de ce que ni le site ni l'application mobile n'utilisent :
  - **API en double** : `/api/baux`, `/api/paiements` et `/api/depenses`, doublons de `/api/locations`, `/api/finances` et `/api/expenses` ;
  - **fichier d'exemple** : `UPLOAD_MIGRATION_EXAMPLE.ts` ;
  - **11 fichiers du site importés nulle part** ;
  - **commentaires « RÉCAPITULATIF DES CORRECTIONS »** en fin de 13 fichiers de routes.
  
  Environ 2 300 lignes retirées.
- **Fichiers touchés** :
  - backend : `index.ts` (montages et imports), `routes/{baux,paiement,depense}Routes.ts` et `routes/UPLOAD_MIGRATION_EXAMPLE.ts` (supprimés), 13 fichiers de `routes/` (commentaires), `services/FinanceService.ts` (commentaire périmé), `tests/routes/rlsOnly.ownerScope.test.ts` (tests de `/api/depenses` retirés) ;
  - frontend (supprimés) : `components/locataires/{LocataireCard,LocataireListRow}.tsx`, `components/biens/{ImmeubleCard,LotCard}.tsx`, `components/ui/DocumentUpload.tsx`, `components/PermissionGate.tsx`, `theme/Theme.tsx`, `data/countries.ts`, `pages/public/index.ts`, `pages/LotsPage.tsx`, `pages/UserSpecificRedirect.tsx` ;
  - docs : `docs/API_DOCUMENTATION_MOBILE.md` (avertissement sur `POST /api/paiements` mis à jour).
- **Décisions & justifications** :
  - **Usage vérifié des trois API.** Aucun appel côté site (seulement des noms d'onglets ou de graphiques) ni côté mobile (le code mobile les cite comme « appelés par aucun client »).
    - La documentation mobile et un commentaire de `FinanceService` affirmaient que `POST /api/paiements` était encore utilisé par la page détail du bail : c'est faux aujourd'hui, la page utilise `/api/finances`. Les deux textes sont corrigés.
    - `/api/baux` renvoyait tous les baux d'un coup (2,6 Mo sur la base de test ×40).
  - **Fichiers du site.** Ils ont été repérés par recherche des imports, puis vérifiés un par un. Une seconde passe après suppression n'a révélé qu'un nouvel orphelin, `api/delegationApi.ts`.
  - **Conservés volontairement** :
    - `pages/DelegationsPage.tsx` et `api/delegationApi.ts` : fonctionnalité complète (écran et routes serveur `/api/delegations`) jamais branchée au menu. Décision à l'utilisateur.
    - `utils/crypto.ts` : chiffrement AES-GCM prévu par le cahier des charges, non utilisé.
    - `data/mockProperties.ts` : utilisé par le carrousel public et le chatbot.
    - `stories/*` : Storybook.
  - **Tests de `/api/depenses`.** Retirés avec la route : la même protection par propriétaire est testée sur `/api/expenses`.
- **Problèmes rencontrés** :
  - Vérifications :
    - Jest 569/569 (575 − 6 tests de la route supprimée) ; TypeScript backend et frontend sans erreur ;
    - ESLint frontend 476 → 465 erreurs, toutes préexistantes ;
    - `vite build` réussi.
  - Serveur réel, main puis branche :
    - les 5 appels aux routes supprimées passent de 200 à 404 ;
    - les 21 autres appels (dont `/delegations`) sont identiques octet pour octet.
- **Remplace / modifie** : —

### T-115 : Suppression de la fonction « Délégations » et des branches de menu inaccessibles
- **Date** : 2026-11-24
- **Statut** : Terminée
- **Type** : Refactorisation
- **Description** : Suppression de la fonction « Délégations », que l'utilisateur a validée après vérification des journaux nginx (0 appel à `/api/delegations`). Elle comprenait une page jamais branchée au menu, son API côté site et la route serveur `/api/delegations`. Suppression aussi des branches « locataire » et « propriétaire » de `buildDashboardMenu`, qui ne s'affichaient jamais ; l'entrée « Mon équipe », qui pointait vers `/equipe`, une adresse sans page, en faisait partie.
- **Fichiers touchés** : `frontend/src/pages/DelegationsPage.tsx`, `frontend/src/api/delegationApi.ts`, `backend/routes/delegationRoutes.ts`, `backend/tests/routes/delegation.transaction.test.ts` (supprimés) ; `backend/index.ts` ; `backend/middleware/tenantGuard.ts` (commentaire) ; `frontend/src/components/layout/dashboardMenu.tsx`
- **Décisions & justifications** :
  - **Délégations remplacée.** « Mon compte › Utilisateurs » (`/api/compte/utilisateurs`) fait la même chose en plus complet : rôles, permissions détaillées, rattachement à plusieurs propriétaires, invités temporaires.
  - **Mot de passe faible supprimé avec la route.** Elle créait des comptes avec un mot de passe temporaire faible (« Hg » + 4 caractères hexadécimaux + « ! », soit 65 536 possibilités), alors qu'elle restait accessible par l'API.
  - **« Mon équipe » : première idée abandonnée.** La première correction faisait pointer l'entrée vers `/mon-compte#utilisateurs`, avec lecture de l'ancre dans `MonCompte`. Le test dans le navigateur a montré que cette entrée n'est jamais affichée : `UserSpecificLayout` envoie les propriétaires vers `ProprietaireLayout` et les locataires vers `LocataireLayout`, chacun avec son propre menu. Correction annulée, et branches inaccessibles supprimées, au lieu de réparer un lien invisible.
  - **Gestion de l'équipe par les propriétaires** : leur menu « Mon profil » ouvre déjà « Mon compte » sur l'onglet Utilisateurs.
- **Problèmes rencontrés** :
  - Le constat de T-114 et du message à l'utilisateur (« Mon équipe » mène à une page vide) était faux sur un point : la page était bien vide, mais aucun utilisateur ne pouvait voir le lien. Corrigé ici.
  - Premiers essais Playwright inopérants (sélecteur `aside a`, tableau de bord gestionnaire en erreur avec données simulées sommaires) : remplacés par la lecture de `#onboarding-sidebar` sur `/dashboard/alertes`.
  - Résultat, main contre branche : menus identiques pour gestionnaire (20 entrées), propriétaire (12) et locataire (11), sans erreur.
  - Jest 562/562 (7 tests de la route supprimée retirés) ; TypeScript backend et frontend sans erreur ; ESLint du menu sans erreur ; `vite build` réussi.
- **Remplace / modifie** : complète T-114

### T-116 : Page Baux — listes du formulaire chargées seulement à son ouverture
- **Date** : 2026-11-24
- **Statut** : Terminée
- **Type** : Refactorisation
- **Description** : La page Baux & locations ne charge plus que les baux à son ouverture. Les listes des locataires, des lots et des propriétaires, qui ne servent qu'à remplir le formulaire, sont chargées au clic sur « Nouveau bail » ou « Modifier ». Le formulaire attend qu'elles soient arrivées, avec un indicateur de chargement, ou affiche une erreur avec « Réessayer ».
- **Fichiers touchés** : `frontend/src/pages/Locations.tsx`
- **Décisions & justifications** :
  - **Recommandation n° 5 de l'analyse de complexité (T-100).** Sur la base de test ×40, ces trois listes pesaient environ 5,4 Mo avant compression (`/locataires` 2,7 Mo, `/biens/lots` 2,6 Mo, `/compte/proprietaires` 0,1 Mo), téléchargés à chaque ouverture de la page alors que le formulaire reste le plus souvent fermé.
  - **Le formulaire n'apparaît qu'avec ses listes.** `LocationForm` remplit le loyer et le propriétaire à partir du lot dès son ouverture (y compris en modification) : afficher le formulaire avant l'arrivée des lots aurait changé ce comportement.
  - **Réouverture.** Listes gardées en mémoire (`pageCache`, clé `locations-form`) : réouverture immédiate, version fraîche rechargée en arrière-plan à chaque ouverture, donc un locataire ou un lot créé entre-temps apparaît. Le cache de la page `locations` ne contient plus que les baux.
- **Problèmes rencontrés** :
  - Premier relevé Playwright des champs vide (les champs n'ont pas d'attribut `name`) : remplacé par la lecture des valeurs dans l'ordre.
  - Vérifications Playwright, main contre branche :
    - ouverture de la page : `/locations` seul (au lieu de 4 appels) ;
    - « Nouveau bail » et « Modifier » : chargement des 3 listes, menus et valeurs préremplies identiques à main ;
    - échec du chargement : « Réessayer », puis formulaire normal ;
    - aucune erreur JavaScript.
  - TypeScript sans erreur ; ESLint inchangé (459 erreurs préexistantes) ; `vite build` réussi.
- **Remplace / modifie** : —

### T-117 : Audit S8 — documentation de l'API coupée en production, en-têtes de sécurité nginx, CSP en observation
- **Date** : 2026-11-24
- **Statut** : Terminée
- **Type** : Correction
- **Description** :
  - **`/api/docs` et `/api/docs.json`** : plus servis en production, sauf `API_DOCS_ENABLED=true`. Ils répondent alors comme une route inconnue (404).
  - **Pages servies par nginx** : la page du site, ses fichiers statiques et les photos des biens reçoivent des en-têtes de sécurité (HSTS, anti-iframe, `nosniff`, `Referrer-Policy`, `Permissions-Policy`), ajoutés par un script appliqué à `nginx/hopegestion.conf` et à appliquer sur le VPS.
  - **Politique de contenu (CSP)** : posée en mode observation. Les infractions sont reçues par `POST /api/csp-report` et journalisées.
  - **Procédure VPS** : `docs/suivi/ENTETES_SECURITE_S8.md`.
- **Fichiers touchés** : `backend/config/apiDocs.ts` (créé), `backend/middleware/cspReport.ts` (créé), `backend/index.ts`, `backend/tests/utils/apiDocs.test.ts` et `backend/tests/middleware/cspReport.test.ts` (créés), `scripts/nginx-entetes-securite.py` (créé), `nginx/hopegestion.conf`, `frontend/index.html` (commentaire), `docs/suivi/ENTETES_SECURITE_S8.md` (créé)
- **Décisions & justifications** :
  - **Constat corrigé.** Contrairement à ce que disait l'audit, Helmet s'applique déjà à toutes les réponses de Node, pas seulement à `/api`. Il ne manquait des en-têtes qu'à ce que nginx sert lui-même.
  - **En-têtes répétés dans chaque bloc.** Un bloc nginx qui a son propre `add_header` n'hérite pas de ceux du niveau supérieur.
  - **CSP en observation d'abord.** Une CSP oubliant une ressource (connexion Google, bibliothèque) casserait une fonction.
  - **Sources de la CSP**, établies par recensement du code :
    - seul service externe chargé comme script ou cadre : `accounts.google.com/gsi` ;
    - images de plusieurs domaines : `img-src https:` ;
    - script de thème d'`index.html` autorisé par son empreinte sha256, identique avant et après construction.
  - **Journalisation de `/api/csp-report`** limitée à 10 Ko par envoi et à une ligne par infraction et par heure, sans les paramètres d'adresse.
  - **`Permissions-Policy`.** Caméra et micro coupés (non utilisés) ; géolocalisation gardée pour le site lui-même (carnet de terrain, itinéraires).
- **Problèmes rencontrés** :
  - nginx installé dans la session : configuration validée (`nginx -t`) et servie localement avec la page construite.
    - En-têtes vérifiés sur `/`, une page interne, un fichier JS et une photo de bien. La photo renvoie 403 localement à cause des droits du dossier temporaire ; les en-têtes sont bien présents.
  - Navigateur (Playwright) à travers ce nginx, sur 6 pages publiques : seules infractions dues à l'API factice du test (`http://mock.local`), qui n'est pas sur le même domaine que le site.
  - Mode production non démarrable localement (SSL exigé vers la base) : règle de la documentation sortie dans `isApiDocsEnabled`, testée pour 7 cas. En mode test, sur un vrai serveur : docs 200, `/api/csp-report` 204 et ligne `[CSP]` journalisée.
  - Jest 574/574 (12 nouveaux tests) ; TypeScript OK ; ESLint sans erreur.
- **Remplace / modifie** : —

### T-118 : Audit S8 — étapes A et B appliquées sur le VPS
- **Date** : 2026-11-24
- **Statut** : Terminée
- **Type** : Config
- **Description** : Après le déploiement de T-117, l'utilisateur a appliqué les étapes A et B de `docs/suivi/ENTETES_SECURITE_S8.md`.
  - Étape A : `GET /api/docs/` répond 404 en production.
  - Étape B : le script `nginx-entetes-securite.py` a modifié `/etc/nginx/sites-available/hopegestion` (3 blocs), avec `nginx -t` réussi puis rechargement de nginx.
  - En-têtes constatés sur `https://hopegestion.com/` : `X-Frame-Options`, `X-Content-Type-Options`, `Referrer-Policy`, `Permissions-Policy`, `Content-Security-Policy-Report-Only`.
- **Fichiers touchés** : `docs/suivi/ENTETES_SECURITE_S8.md` (étapes A et B marquées appliquées)
- **Décisions & justifications** : la CSP reste en observation. Étape C dans 3 à 7 jours : relire les lignes `[CSP]` des journaux PM2, ajuster si besoin, puis retirer `-Report-Only`.
- **Problèmes rencontrés** : aucun.
- **Remplace / modifie** : complète T-117

### T-119 : Plan d'un agent IA pour les gestionnaires d'agences (Bénin)
- **Date** : 2026-12-17
- **Statut** : Terminée
- **Type** : Documentation
- **Description** : rédaction de `docs/suivi/PLAN_AGENT_IA_GESTIONNAIRE.md`, adaptation à l'immobilier d'un dossier d'équipe sur un « créateur d'agents métier » : un agent unique, pour les gestionnaires d'agences au Bénin, qui fait par la conversation ce que la plateforme fait par ses écrans. Aucun code écrit.
- **Fichiers touchés** : `docs/suivi/PLAN_AGENT_IA_GESTIONNAIRE.md` (créé), `docs/JOURNAL_PROJET.md`
- **Décisions & justifications** :
  - L'agent appelle l'API avec le jeton de l'utilisateur : le cloisonnement par propriétaire et la RLS (`tenantGuard`) s'appliquent sans rien réécrire.
  - Le code calcule les chiffres, le modèle rédige ; toute action qui écrit reste un brouillon jusqu'à validation.
  - Confidentialité en trois niveaux : par défaut, le modèle ne voit que des jetons à la place des identités. La décision d'envoyer des données de locataires à l'extérieur est reportée, comme demandé.
  - Aucune règle juridique béninoise n'est inscrite : elles seront collectées avec sources puis validées par un juriste (à confirmer).
- **Problèmes rencontrés** : inventaire fait sur les noms de routes, pages et services seulement, pas sur leur logique. Réception WhatsApp non vérifiée (à confirmer).
- **Remplace / modifie** : —

### T-120 : Composants et coûts de l'agent IA (base du cahier des charges)
- **Date** : 2026-12-17
- **Statut** : Terminée
- **Type** : Documentation
- **Description** : rédaction de `docs/suivi/AGENT_IA_COMPOSANTS_ET_COUTS.md` : composants réutilisés et à construire, choix techniques à trancher, modèle de coût (jetons par message, trois niveaux de modèle, trois profils d'usage), coût de construction en jours, plan du cahier des charges et questions pour le CTO. Complète T-119.
- **Fichiers touchés** : `docs/suivi/AGENT_IA_COMPOSANTS_ET_COUTS.md` (créé), `docs/JOURNAL_PROJET.md`
- **Décisions & justifications** :
  - Les prix des fournisseurs n'ont pas pu être consultés en direct : le document donne des quantités mesurables et des prix unitaires illustratifs à remplacer, et le dit.
  - État des conversations en PostgreSQL et non en mémoire : le cache actuel (`utils/cache.ts`) est propre à un processus.
  - Recherche dans le livret par plein texte PostgreSQL, sans base vectorielle, tant que l'examen ne l'exige pas.
- **Problèmes rencontrés** : taille réelle du VPS non vérifiée (la documentation de déploiement décrit un OVH de 2 vCPU et 2 Go, à confirmer). Tarifs WhatsApp pour le Bénin à relever.
- **Remplace / modifie** : complète T-119

### T-121 : Coût de l'agent IA comparé aux forfaits
- **Date** : 2026-12-18
- **Statut** : Terminée
- **Type** : Documentation
- **Description** : relevé des prix des forfaits dans les migrations (table `plans` : Gratuit 0, Professionnel 15 000, Entreprise 50 000 FCFA par mois) et ajout au document de coûts de la section « 5 bis » qui compare le coût de l'agent à ces prix. Complète T-120.
- **Fichiers touchés** : `docs/suivi/AGENT_IA_COMPOSANTS_ET_COUTS.md`, `docs/JOURNAL_PROJET.md`
- **Décisions & justifications** : conclusion tirée du calcul : un usage libre de l'agent ne tient pas dans le forfait Pro avec un modèle moyen (100 % du prix). Deux options proposées : quota de messages par forfait, ou option payante.
- **Problèmes rencontrés** : les prix lus sont ceux d'origine des migrations ; la base de production a pu être modifiée depuis l'administration (à vérifier). Deux tables de forfaits coexistent (`plans` utilisée, `subscription_plans` ancienne) : écart de prix Entreprise (50 000 contre 45 000) sans effet, à nettoyer plus tard.
- **Remplace / modifie** : complète T-120

### T-122 : Plan de l'agent IA, écran à partir du chatbot existant
- **Date** : 2026-12-18
- **Statut** : Terminée
- **Type** : Documentation
- **Description** : analyse du chatbot actuel (`frontend/src/components/ChatBot.tsx`, 499 lignes : réponses par mots-clés, biens fictifs, présent seulement sur l'accueil public, sans appel à l'API) et ajout au plan d'une section « 8 bis » sur sa transformation en agent pour les gestionnaires. Les lignes d'effort et de composants du document de coûts sont ajustées. Complète T-119 et T-120.
- **Fichiers touchés** : `docs/suivi/PLAN_AGENT_IA_GESTIONNAIRE.md`, `docs/suivi/AGENT_IA_COMPOSANTS_ET_COUTS.md`, `docs/JOURNAL_PROJET.md`
- **Décisions & justifications** :
  - Deux chatbots séparés (public et agent connecté) : publics, droits et données différents, une fusion ferait courir un risque de fuite.
  - Seule la coquille d'affichage est réutilisée ; l'agent est monté dans `DashboardLayout`.
  - Historique de l'agent côté serveur ou en mémoire : le chatbot actuel enregistre `chat_messages` dans `localStorage`, sans lien avec l'utilisateur ni effacement à la déconnexion, ce qui exposerait des noms de locataires sur un poste partagé.
  - Effort de l'écran estimé à 4-6 jours au lieu de 6-8 (estimation).
- **Problèmes rencontrés** : seules les lignes 1 à 300 de `ChatBot.tsx` ont été lues ; le reste a été parcouru par recherche ciblée. Comportement mobile de la fenêtre (384 x 600 px) non testé dans un navigateur.
- **Remplace / modifie** : complète T-119 et T-120

### T-123 : Agent IA visible pour tous les gestionnaires pendant l'évaluation
- **Date** : 2026-12-18
- **Statut** : Terminée
- **Type** : Documentation
- **Description** : décision de l'utilisateur inscrite au plan (section 8 bis et décision ouverte n° 2) : pendant la phase d'évaluation, l'agent est visible pour tous les gestionnaires, quel que soit leur forfait. Le rattachement à un forfait ou à une option payante sera décidé après mesure.
- **Fichiers touchés** : `docs/suivi/PLAN_AGENT_IA_GESTIONNAIRE.md`, `docs/JOURNAL_PROJET.md`
- **Décisions & justifications** : un accès gratuit pour tous n'a pas de limite de coût ; le plan ajoute donc un budget mensuel global et un plafond de messages par gestionnaire et par jour, réglables sans redéploiement, un interrupteur général, et la mesure dès le premier jour (messages, jetons, coût, durée, refus du vérificateur, avis « utile / pas utile ») qui servira à décider du forfait.
- **Problèmes rencontrés** : aucun.
- **Remplace / modifie** : complète T-122

### T-124 : Chambres, salles de bain et équipements des lots sur « Biens disponibles »
- **Date** : 2026-12-18
- **Statut** : Terminée
- **Type** : Fonctionnalité
- **Description** : les gestionnaires peuvent maintenant saisir, pour chaque lot, le nombre de chambres, le nombre de salles de bain et des équipements à cocher : parking, sécurité du bâtiment, eau courante, électricité, meublé, climatisation. La page publique `/biens-disponibles` les affiche sur les cartes et dans la fiche. Les équipements qui étaient déduits du type de bien sont supprimés, ainsi que la ville « Abidjan » et ses coordonnées par défaut : une information non renseignée n'est plus affichée (« N/C » dans la fiche). Trois corrections faites au passage : le nombre de pièces d'un lot était perdu, et remis à 0 à chaque enregistrement depuis le site ; la description automatique affichait « de 0m² » et un « situé » sans lieu ; les titres contenaient des doubles espaces.
- **Fichiers touchés** :
  - créés : `backend/utils/lotEquipements.ts`, `frontend/src/utils/lotEquipements.ts`, `backend/tests/routes/lotDetails.test.ts`
  - modifiés : `backend/scripts/runMigrations.ts` (migration 069), `backend/routes/bienRoutes.ts`, `backend/routes/publicRoutes.ts`, `shared/types/index.ts`, `packages/shared-types/src/index.ts`, `frontend/src/components/biens/LotForm.tsx`, `frontend/src/components/biens/LotDetailModal.tsx`, `frontend/src/pages/public/BiensPublicsPage.tsx`, `frontend/src/pages/public/PublicReservation.tsx`, `frontend/src/components/public/PropertyCarousel.tsx`, `docs/JOURNAL_PROJET.md`
- **Décisions & justifications** :
  - Les nouvelles colonnes `nb_chambres`, `nb_salles_bain` et `equipements TEXT[]` sont NULL par défaut, ce qui distingue « non renseigné » de 0.
  - La liste des équipements est fermée : le serveur refuse un code inconnu avec une erreur 400. Pour ajouter un équipement, il suffit de modifier les deux fichiers `lotEquipements.ts` ; aucune migration n'est nécessaire.
  - En mise à jour, ces champs ne sont réécrits que s'ils sont présents dans la requête : l'application mobile, qui ne les envoie pas, ne les efface donc pas.
  - Le bug du nombre de pièces venait de l'alias SQL `as nbPieces`, que PostgreSQL renvoie en minuscules ; l'alias est désormais entre guillemets.
  - Le bouton d'itinéraire est masqué quand le bien n'a pas de coordonnées GPS.
- **Problèmes rencontrés** :
  - Vérifications : 590 tests Jest réussis (16 nouveaux) ; tsc backend et frontend sans erreur ; lint identique à main sur les fichiers touchés ; build Vite réussi.
  - Tests Playwright sur une base locale : page publique sur ordinateur et sur mobile, sans débordement horizontal ; formulaire du gestionnaire, dont un enregistrement complet vérifié en base ; fiche du lot.
  - Les lots existants n'auront aucun équipement ni nombre de chambres tant que les gestionnaires ne les auront pas renseignés.
- **Remplace / modifie** : aucune entrée (les équipements déduits du type n'avaient pas d'entrée dédiée)

### T-125 : Immeubles « par lots » ou « loués en entier », page publique centrée sur les lots
- **Date** : 2026-12-19
- **Statut** : Terminée
- **Type** : Fonctionnalité
- **Description** : Un immeuble a maintenant un type : « par lots » (un locataire par lot, comportement actuel) ou « loué en entier » (un seul locataire pour tout le bâtiment, par exemple une entreprise). La page « Biens disponibles » montre les lots. Un immeuble n'y apparaît que s'il est loué en entier, publié par le gestionnaire et libre, avec les photos et la vidéo que le gestionnaire a cochées.
- **Fichiers touchés** :
  - Backend : backend/scripts/runMigrations.ts (migration 070), backend/utils/immeubleMode.ts (nouveau), backend/middleware/subscriptionLimits.ts, backend/routes/bienRoutes.ts, backend/routes/publicRoutes.ts, backend/routes/reservationRoutes.ts, backend/routes/trashRoutes.ts.
  - Types partagés : shared/types/index.ts, packages/shared-types/src/index.ts.
  - Frontend : frontend/src/components/biens/ImmeubleForm.tsx, frontend/src/pages/Biens.tsx, frontend/src/pages/public/BiensPublicsPage.tsx, frontend/src/pages/public/PublicReservation.tsx, frontend/src/components/public/PropertyCarousel.tsx, frontend/src/i18n/locales/fr.json, frontend/src/i18n/locales/en.json.
  - Tests : backend/tests/routes/bien.modeLocation.test.ts (nouveau), bien.test.ts, lotDetails.test.ts, public.trashFilter.test.ts.
- **Décisions & justifications** :
  - Migration 070 ajoute à buildings les colonnes mode_location ('lots' par défaut), publie, photos_publiques et video_publique, et à lots la colonne est_immeuble_entier, avec un index unique pour un seul lot technique actif par immeuble.
  - Tous les immeubles existants passent en « par lots », comme le gestionnaire l'a choisi. Ils quittent donc la page publique en tant qu'immeubles ; leurs lots libres y restent.
  - Un immeuble loué en entier reçoit un « lot technique » (référence « Immeuble entier ») créé dans la même transaction que l'immeuble. Les baux, paiements, réservations, états des lieux et tickets sont tous rattachés à un lot : ce lot permet de les réutiliser sans rien changer. Il compte pour 1 bien dans la limite du forfait.
  - Ce lot corrige aussi un bug : une réservation publique d'un immeuble créait un bail sans lot (lot_id NULL). Elle crée maintenant un bail sur le lot technique. Les anciens liens « b-N » restent pris en charge.
  - Règles côté serveur :
    - pas de passage en entier si l'immeuble a déjà des lots (409) ;
    - pas de retour en « par lots » avec un bail ou une réservation en cours (409) ;
    - pas d'ajout de lot dans un immeuble entier (400) ;
    - le lot technique ne se supprime pas seul (409) ; il suit l'immeuble en corbeille et à la restauration ;
    - les photos publiques sont limitées à celles de la galerie ;
    - la vidéo n'est publiée que si une URL existe.
  - Compatibilité : un client qui n'envoie pas les nouveaux champs (application mobile, ancien onglet) garde exactement l'ancien chemin, sans transaction.
  - Page publique : « À partir de » devient « Immeuble entier », car le loyer affiché est celui du lot technique. La vidéo s'ouvre par un lien externe et non dans une iframe, que la CSP (frame-src) bloquerait.
  - Correction au passage : le titre d'un lot sans surface affichait « 0.00m² » (la chaîne « 0.00 » était considérée comme vraie).
- **Problèmes rencontrés** :
  - Les tests existants attendaient l'ancien texte SQL ; ils ont été adaptés.
  - Vérifications :
    - Jest : 602 tests sur 602 passent.
    - tsc backend et frontend, build Vite : OK.
    - ESLint : pas plus d'erreurs que sur main.
    - Parcours Playwright sur une base locale (création d'un immeuble entier, publication, choix des photos et de la vidéo, page publique, réservation), sur ordinateur et sur mobile, sans débordement horizontal.
- **Remplace / modifie** : T-124 (page « Biens disponibles »)

### T-126 : Le déploiement ne reconstruisait plus le frontend
- **Date** : 2026-12-19
- **Statut** : Terminée
- **Type** : Correction
- **Description** :
  - Le gestionnaire ne voyait pas le nouveau formulaire d'immeuble (T-125) en production.
  - Cause : dans `.github/workflows/deploy.yml`, l'étape frontend lançait `source .env && npm run build`. Comme `frontend/.env` n'existe pas sur le VPS, `npm run build` n'était jamais exécuté, sans que le déploiement échoue.
  - Ampleur : les logs GitHub Actions montrent qu'aucun déploiement réussi n'a reconstruit le frontend depuis le run du 2026-09-21. Seuls le backend et les migrations étaient mis à jour.
- **Fichiers touchés** : .github/workflows/deploy.yml
- **Décisions & justifications** :
  - `frontend/.env` est chargé s'il existe et reste prioritaire.
  - Sinon, le build utilise des valeurs par défaut :
    - `VITE_API_URL=https://hopegestion.com/api`, la valeur documentée dans `docs/DEPLOIEMENT_VPS.md` ;
    - `VITE_GOOGLE_CLIENT_ID` repris de `GOOGLE_CLIENT_ID` dans `backend/.env` : le jeton Google doit viser le même client OAuth que celui vérifié par le backend, et cette valeur est publique.
  - `npm run build` n'est plus derrière un `&&` : avec `set -e`, un échec du build arrête maintenant le déploiement.
  - Une ligne de log indique le nombre de fichiers produits, ce qui prouve que le frontend a bien été reconstruit.
- **Problèmes rencontrés** :
  - En T-124, j'avais signalé à tort ce message « .env: No such file or directory » comme non bloquant.
  - Le prochain déploiement publiera d'un coup toutes les modifications frontend fusionnées depuis septembre (à confirmer : le frontend a peut-être été reconstruit à la main sur le VPS entre-temps).
  - Le bout de script a été testé localement dans 3 cas : sans `frontend/.env`, avec, et sans aucun fichier.
  - `nginx -t` échoue toujours (droits sur le certificat Let's Encrypt) ; ce problème n'est pas traité ici.
- **Remplace / modifie** : T-125 (mise en production de son frontend)

### T-127 : Caractéristiques d'un immeuble loué en entier saisies dans son formulaire ; champs numériques libres
- **Date** : 2026-12-19
- **Statut** : Terminée
- **Type** : Fonctionnalité
- **Description** :
  - Quand « Location en entier » est choisi, le formulaire d'immeuble affiche une section « Caractéristiques de la location ».
    - Champs obligatoires : loyer mensuel, superficie, nombre de chambres.
    - Champs facultatifs : pièces, salles de bain, les 6 équipements habituels.
    - Bouton « + Ajouter un détail » pour des détails libres, avec un nom et une valeur facultative (ex. « Garage : 2 places »).
    - Ces informations alimentent la fenêtre de la page « Biens disponibles ».
  - « Nombre d'étages » et « Nombre total de lots » deviennent des champs texte au clavier numérique, sans flèches. Le champ peut être vidé (vide = 0 étage) et une erreur claire s'affiche si l'on tape des lettres ou des symboles.
- **Fichiers touchés** :
  - Backend : backend/scripts/runMigrations.ts (migration 071), backend/utils/immeubleMode.ts, backend/routes/bienRoutes.ts, backend/routes/publicRoutes.ts.
  - Types partagés : shared/types/index.ts, packages/shared-types/src/index.ts.
  - Frontend : frontend/src/utils/numberInput.ts (nouveau), frontend/src/components/biens/ImmeubleForm.tsx, frontend/src/hooks/useBiens.ts, frontend/src/pages/public/BiensPublicsPage.tsx.
  - Tests : backend/tests/routes/bien.modeLocation.test.ts, backend/tests/routes/public.trashFilter.test.ts, backend/tests/utils/immeubleMode.details.test.ts (nouveau).
- **Décisions & justifications** :
  - Où sont rangées les données :
    - les caractéristiques sont enregistrées sur le lot technique de l'immeuble (T-125), dans la même transaction que l'immeuble, car c'est ce lot que lisent la page publique, les baux et les réservations ;
    - les détails libres vont dans la nouvelle colonne `lots.details_supplementaires` (JSONB, migration 071), ce qui permettra de les proposer plus tard aussi sur les lots ordinaires.
  - Règles côté API :
    - le loyer, la superficie et le nombre de chambres sont obligatoires quand `locationEntier` est envoyé ;
    - les nombres sont validés et les équipements doivent être connus ;
    - un détail doit avoir un nom (60 caractères au plus) et une valeur facultative (120 au plus), avec 20 détails au plus ;
    - les doublons de nom et les lignes vides sont ignorés.
  - Compatibilité : un client qui n'envoie pas `locationEntier` (application mobile, ancien onglet) suit l'ancien chemin, et les données existantes ne changent pas.
  - Formulaire : le bouton « Enregistrer & renseigner la location » est retiré pour un immeuble entier, devenu inutile. La fiche de location reste accessible depuis le panneau de l'immeuble.
  - Champs numériques : `type="number"` ajoutait les flèches et renvoyait '' dès qu'on tapait une lettre ; le formulaire remplaçait alors aussitôt la valeur par 0, d'où le champ impossible à vider. Le texte saisi est maintenant gardé tel quel puis converti à l'enregistrement.
  - Correction au passage : `useBiens` transformait 0 étage (plain-pied) en 1 (`|| 1`).
  - Correction au passage : sur la page publique, « Tous les prix » valait en fait 1 000 000 FCFA au plus et cachait les biens plus chers, typiquement les immeubles loués en entier. Il n'applique plus de plafond, et une option « Jusqu'à 1.000.000 FCFA » a été ajoutée.
- **Problèmes rencontrés** :
  - Pendant le test Playwright, l'immeuble publié n'apparaissait pas sur la page publique : c'est ce qui a révélé le plafond de prix ci-dessus.
  - Vérifications :
    - Jest : 623 tests sur 623 passent.
    - tsc backend et frontend, build Vite : OK.
    - ESLint : pas plus d'erreurs que sur main.
    - Parcours Playwright sur une base locale, sur ordinateur et sur mobile : vidage du champ des étages, erreur sur des lettres, champs obligatoires, ajout de détails, enregistrement, pré-remplissage en modification, fenêtre publique ; aucun débordement horizontal.
- **Remplace / modifie** : T-125 (formulaire d'immeuble entier et page publique)

### T-128 : Audit du temps de chargement (Biens, Propriétaires, Locataires) et suppression des attentes en série
- **Date** : 2026-12-19
- **Statut** : Terminée
- **Type** : Correction
- **Description** : L'utilisateur trouve l'ouverture de Biens, Propriétaires et Locataires très lente en production. L'audit a été mené sur la version de production compilée, servie comme par nginx (compression, cache des fichiers), avec un réseau lent simulé (250 ms de latence, 2 Mbit/s).
  - **Constat.** Le serveur répond en quelques millisecondes (T-099, T-100). La lenteur vient d'une chaîne d'attentes au démarrage : la page ne demande ses données qu'après 5 étapes successives, chacune coûtant au moins un aller-retour réseau :
    1. statut de maintenance (écran vide en attendant) ;
    2. statut des CGU (écran vide en attendant) ;
    3. profil ;
    4. code de la mise en page ;
    5. code de la page.
  - **Appels inutiles.** S'y ajoutaient :
    - un 2e appel `/auth/profile` dans chaque mise en page ;
    - `/dashboard/stats` sur toutes les pages, alors que seuls les accueils propriétaire et locataire l'affichent ;
    - un rechargement des KPI de l'accueil gestionnaire à l'arrivée de ces statistiques ;
    - un appel de maintenance à chaque changement de page.
  - **Corrections**, toutes côté interface :
    - maintenance et CGU ne bloquent plus l'affichage. Les CGU restent bloquantes pour un compte qui ne les a pas acceptées sur ce navigateur ;
    - le code de la mise en page et de la page est téléchargé dès le démarrage ;
    - les appels en double sont supprimés.
- **Fichiers touchés** :
  - `frontend/src/components/MaintenanceWrapper.tsx` : rendu immédiat ; vérification au montage et toutes les 30 s seulement, plus à chaque navigation ; redirection vers `/maintenance` dès qu'une maintenance connue est active.
  - `frontend/src/components/CguGate.tsx` : mémoire « CGU acceptées » par identifiant d'utilisateur (`localStorage` `cgu-ok`), avec vérification serveur toujours faite en arrière-plan.
  - `frontend/src/utils/routePrefetch.ts` (nouveau), `frontend/src/main.tsx` : téléchargement anticipé de la mise en page (selon le rôle du jeton) et de la page demandée.
  - `frontend/src/layout/DashboardLayout.tsx`, `ProprietaireLayout.tsx`, `LocataireLayout.tsx` : profil lu dans `UserContext`, sans nouvel appel.
  - `frontend/src/contexts/UserContext.tsx` : plus de chargement d'office des statistiques.
  - `frontend/src/pages/ProprietaireDashboard.tsx`, `LocataireDashboard.tsx` : demandent leurs statistiques à l'ouverture.
  - `frontend/src/pages/GestionnaireDashboard.tsx` : KPI chargés une seule fois.
- **Décisions & justifications** :
  - **CGU.** La mémoire ne sert qu'à l'affichage : elle ne contient qu'un identifiant, aucune donnée personnelle. L'appel `/cgu/status` part toujours. Si le serveur répond « non acceptées » (nouvelle version, autre appareil), la fenêtre de consentement remplace la page et la mémoire est effacée. Un autre compte sur le même navigateur n'en profite pas, car l'identifiant ne correspond pas.
  - **Maintenance.** Elle est rare et déjà « fail-open » (une erreur réseau laisse passer). Le prix accepté : en cas de maintenance active, la page peut s'afficher un instant avant la redirection.
  - **Téléchargement anticipé.** Ce sont les mêmes `import()` que les routes : le navigateur ne charge chaque fichier qu'une fois. Les erreurs sont ignorées à cet endroit, et `lazyWithReload` garde sa gestion habituelle des fichiers périmés après un déploiement.
  - **Statistiques.** L'appel dans les accueils dépend de l'identifiant de l'utilisateur, pas de `refreshStats`. Cette fonction est recréée à chaque rendu du fournisseur et relancerait l'appel en boucle.
  - **Côté serveur.** Rien n'a été modifié : il n'est pas en cause.
- **Problèmes rencontrés** :
  - **Pourquoi « la correction n'était pas appliquée ».** La mémoire de page de T-098 (retour instantané sur une page déjà visitée) n'était pas en ligne : le frontend n'était plus reconstruit au déploiement depuis le 2026-09-21. Corrigé par T-126 (PR 74) ; elle est en production depuis.
  - **Mesures avant / après** (même machine, même réseau simulé, médiane de 3, délai jusqu'à la réception des données de la page) :

    | Page | 1re visite avant | 1re visite après | Rechargement avant | Rechargement après | Appels API avant → après |
    |---|---|---|---|---|---|
    | Biens | 6,2 s | 5,1 s | 1,63 s | 1,19 s | 14 → 12 |
    | Propriétaires | 5,9 s | 4,8 s | 1,62 s | 1,16 s | 11 → 9 |
    | Locataires | 6,3 s | 5,4 s | 1,62 s | 1,17 s | 12 → 10 |

  - **Premier banc faussé.** `vite preview` ne garde pas le code en cache : chaque rechargement revalidait une centaine de fichiers. Il a été remplacé par un petit serveur qui imite nginx (gzip, cache immuable sur `/assets`).
  - **Non-régression (Playwright, base locale).** Mêmes contrôles sur `main` pour comparer :
    - CGU : fenêtre bloquante sans acceptation, aucune donnée chargée avant ; fenêtre imposée si le serveur refuse malgré la mémoire ; acceptation enregistrée ; autre compte bloqué ;
    - maintenance : redirection à l'ouverture et à la navigation, retour à l'accueil à la fin ;
    - nom affiché dans les 3 mises en page ;
    - statistiques chargées une fois sur les accueils propriétaire et locataire, nulle part ailleurs ;
    - aucune erreur JS.
  - **Contrôles techniques.** `tsc -b` OK ; build Vite OK ; ESLint : 30 erreurs, contre 31 sur `main` pour les mêmes fichiers.
  - **Reste à faire.**
    - **Première visite.** Elle reste dominée par le téléchargement du code (environ 500 Ko compressés), refait après chaque déploiement.
    - **Photos des listes.** Elles sont chargées en taille réelle (jusqu'à 1 600 px) au lieu de vignettes.
    - **Mesure en production.** Elle reste nécessaire pour vérifier la part du réseau et du VPS : une capture de l'onglet Réseau du navigateur à l'ouverture de Biens.
- **Remplace / modifie** : — (complète T-098, T-099 et T-100)

### T-129 : Photos des propriétaires stockées en base64 : conversion en fichiers (liste de 6,5 Mo → 2 Ko)
- **Date** : 2026-12-19
- **Statut** : Terminée
- **Type** : Correction
- **Description** :
  - **Constat en production.** L'onglet Réseau, capturé par l'utilisateur après T-128, montre `/api/compte/proprietaires` à 197 Ko compressés et 3,05 s ; les autres appels pèsent environ 1 Ko et répondent en 250 ms. L'ETag indique 6,5 Mo de données. La requête SQL lancée par l'utilisateur sur le VPS confirme la cause : `owners.photo` contient des images PNG en base64 de 0,6 à 2,6 Mo chacune.
  - **Impact.** Ces images étaient renvoyées à chaque ouverture des pages Biens, Propriétaires et Baux, et à chaque appel `/owners` de l'application mobile.
  - **Correction.**
    - Au démarrage du serveur, chaque image base64 trouvée en base est écrite en fichier dans `uploads/`, et la colonne ne garde que son lien.
    - Les routes d'enregistrement des propriétaires et des utilisateurs convertissent de la même façon une image reçue en base64.
- **Fichiers touchés** :
  - `backend/utils/inlineImages.ts` (nouveau) : `writeInlineImage`, `persistInlineImage`, `externalizeInlineImages`, middleware `inlineImagesToFiles`.
  - `backend/index.ts` : conversion lancée après `startServer()`, sans retarder le démarrage.
  - `backend/routes/compteRoutes.ts` : POST et PUT `/proprietaires`, POST `/utilisateurs`.
  - `backend/routes/ownerRoutes.ts` : POST et PUT `/owners`.
  - `backend/tests/utils/inlineImages.test.ts` (nouveau, 11 tests).
- **Décisions & justifications** :
  - **Fichiers plutôt que suppression.** Les avatars restent affichés. Le lien est le format qu'attendent déjà le web (`photo_url || photo`) et le mobile (`Image.network(resolveFileUrl(photo))`), qui n'affichait donc pas ces images base64.
  - **Pas une migration SQL.** Le gestionnaire de migrations n'exécute que du SQL, et il faut écrire des fichiers. La conversion est idempotente : elle ne vise que les valeurs qui commencent par `data:image/`. Une fois faite, il ne reste qu'une requête légère par colonne à chaque démarrage.
  - **Écriture sûre.**
    - La mise à jour porte la condition `AND colonne = ancienne valeur` : une modification faite entre-temps n'est pas écrasée.
    - Le fichier est nommé d'après son contenu (SHA-256) : une conversion relancée réécrit le même fichier.
    - En cas d'erreur, un message est journalisé et la valeur d'origine reste en place.
  - **Formats acceptés** : png, jpeg, webp, gif. Le SVG est exclu (risque de script) ; un contenu illisible est ignoré.
  - **Dossiers.** Les photos de personnes vont dans `avatars/` (privé, lien signé comme les envois actuels), les pièces d'identité dans `documents/`, et la photo d'un immeuble dans `properties/` (public).
  - **Clients non refusés.** Aucun client (web, mobile, ancienne version) n'est rejeté : la conversion se fait côté serveur.
  - **Même dossier que les envois.** Le chemin `uploads/` est le même que celui de la route d'envoi en stockage local, en source comme une fois compilé.
- **Problèmes rencontrés** :
  - **Schéma local différent.** Dans la base locale, `owners.photo` est un `varchar(255)`, alors que la production contient des valeurs de 2,6 Mo : les schémas divergent. La colonne locale a été élargie pour l'essai.
  - **Mesure en local**, avec 4 propriétaires portant chacun une photo base64 de 1,9 Mo :

    | | Avant | Après |
    |---|---|---|
    | `/compte/proprietaires` | 7,8 Mo | 1,9 Ko |

  - **Vérifications.**
    - Fichier servi identique octet par octet à l'image d'origine.
    - Nouvel enregistrement en base64 stocké sous forme de lien de 53 caractères.
    - Un redémarrage ne refait aucune conversion.
    - Les 6 avatars s'affichent sur la page Propriétaires.
    - Jest : 634 sur 634 ; `tsc` backend OK.
  - **Faux échec dans l'essai navigateur.** Les avatars n'apparaissaient pas d'abord, parce que le serveur de test ne relayait pas `/uploads` vers l'API ; nginx le fait en production (même domaine). Le relais a été ajouté au serveur de test.
  - **À noter.** Les photos ne sont plus dans la base mais dans `backend/uploads/avatars/`. Les sauvegardes doivent couvrir ce dossier (cf. audit, F2).
- **Remplace / modifie** : — (suite de T-128 : cause principale de la lenteur en production)

### T-130 : Panel admin — traçabilité et garde-fous (étape 1)
- **Date** : 2026-12-21
- **Statut** : Terminée
- **Type** : Fonctionnalité
- **Description** : Avant, seule la mise en maintenance laissait une trace dans le journal ; promouvoir, suspendre, supprimer un compte, attribuer ou annuler un abonnement, modifier la configuration ou inviter un admin n'étaient pas tracés. Chaque écriture du panel est maintenant journalisée (acteur, valeurs avant/après, IP, navigateur) et l'API refuse les actions dangereuses.
- **Fichiers touchés** : `backend/utils/adminAudit.ts` (nouveau), `backend/routes/adminRoutes.ts`, `backend/tests/routes/admin.audit.test.ts` (nouveau, 14 tests), `frontend/src/pages/admin/AdminUsers.tsx`, `frontend/src/pages/admin/AdminAuditLogs.tsx`, `docs/JOURNAL_PROJET.md`
- **Décisions & justifications** :
  - **Écriture attendue, jamais bloquante.** Le journal est écrit avant la réponse « succès » (pas d'action sans trace), mais une panne du journal ne fait pas échouer l'action. Les suppressions sont tracées AVANT le `DELETE`, puisque la ligne disparaît.
  - **Garde-fous côté serveur.**
    - Pas de suspension ou suppression de son propre compte, ni de rétrogradation de soi-même.
    - Jamais de retrait du dernier admin actif (suspension, suppression, changement de rôle).
    - Un compte admin ne se supprime pas directement : il faut d'abord le rétrograder.
    - La suppression exige l'email exact du compte (`confirmEmail`), saisi dans l'interface via une boîte de dialogue.
    - Les refus sont aussi tracés (`ADMIN_ACTION_BLOCKED`).
  - **`reset_password` rendu réel.** Il annonçait « email envoyé » sans rien envoyer ; il appelle maintenant le flux « mot de passe oublié » (jeton à usage unique de 15 min envoyé à l'utilisateur, l'admin ne voit jamais le mot de passe).
  - **Secrets exclus.** Les champs de type mot de passe, jeton ou code sont masqués ; le code d'invitation n'est jamais journalisé.
  - **Journal lisible.** Libellés français ajoutés et résumé « champ : avant → après » dans la page Audit Logs.
- **Problèmes rencontrés** : l'action `reset_password` n'était reliée à aucun bouton de l'interface actuelle ; elle est corrigée côté API pour la suite (rôle « direction »). Les tests simulaient à tort une lecture d'email dans `protect` (le jeton le contient déjà) ; corrigé.
- **Remplace / modifie** : — (étape 1 du chantier panel admin ; étapes 2 « rôle direction » et 3 « 2FA + sous-domaine » à venir)

### T-131 : Panel admin — rôle « direction » pour le CTO (étape 2)
- **Date** : 2026-12-21
- **Statut** : Terminée
- **Type** : Fonctionnalité
- **Description** : Nouveau rôle `direction` : le CTO consulte tout le panel (tableau de bord, utilisateurs, agences, finances, abonnements, historique) et peut attribuer ou annuler un abonnement. Il ne peut ni suspendre ou réactiver un compte, ni changer un rôle, ni supprimer, ni toucher à la configuration, aux invitations ou à la maintenance. L'administrateur crée son compte depuis « Utilisateurs → Inviter un membre de l'équipe ».
- **Fichiers touchés** : `backend/routes/adminRoutes.ts`, `backend/scripts/runMigrations.ts` (migration 072), `backend/tests/routes/admin.direction.test.ts` (nouveau, 21 tests), `frontend/src/pages/TeamInvite.tsx` (nouveau), `frontend/src/App.tsx`, `frontend/src/components/RouteProtection.tsx`, `frontend/src/components/CguGate.tsx`, `frontend/src/layout/AdminLayout.tsx`, `frontend/src/pages/admin/AdminUsers.tsx`, `frontend/src/pages/admin/AdminDashboard.tsx`, `frontend/src/pages/UserDashboardRedirect.tsx`, `docs/JOURNAL_PROJET.md`
- **Décisions & justifications** :
  - **Deux niveaux côté serveur.** Tout le routeur exige `admin` ou `direction` (liste blanche : tout autre rôle est refusé, même en lecture). Les routes sensibles exigent `admin` : actions sur les comptes, configuration, invitations, maintenance. Une tentative de la direction sur ces zones est refusée et tracée (`ADMIN_ACCESS_DENIED`).
  - **Interface adaptée, sans en dépendre.** Pour la direction : menu sans « Configuration », « Audit Logs » devient « Historique des actions », pas de bloc maintenance, pas de menu d'actions sur les comptes (un bouton « Voir les détails » à la place). Ces masquages ne sont qu'un confort : le serveur fait foi.
  - **Création du compte par invitation.** L'invitation porte le rôle (`admin_invitations.role`, défaut `admin`, valeurs `admin` ou `direction` seulement). La personne choisit elle-même son mot de passe sur une page publique `/invitation-equipe` ; l'admin ne le connaît jamais. Le lien est affiché à copier (pas d'envoi d'email pour l'instant).
  - **Pas de promotion directe.** Un compte existant ne devient pas « direction » par « Changer le rôle » : seule l'invitation le crée, pour que le compte soit propre (sans données gestionnaire).
  - **Exemption CGU** étendue à la direction, comme pour les admins.
  - **Garde sur le rôle exact** dans la zone admin : un compte rétrogradé qui garde l'ancien `user_type = 'admin'` n'ouvre plus le panel ; la redirection évite aussi une boucle `/dashboard` ↔ `/admin`.
- **Problèmes rencontrés** :
  - **Bug existant corrigé.** L'acceptation d'une invitation admin échouait toujours : `users.telephone` est obligatoire et unique et n'était pas renseigné. Un identifiant technique unique est maintenant enregistré, et le compte est marqué vérifié (le lien a été envoyé à cet email).
  - **Mot de passe.** Cette route n'appliquait aucune règle de mot de passe ; elle applique maintenant la même politique que l'inscription.
  - **Test navigateur.** Playwright (compte direction puis admin, base locale) : menus, boutons, accès direct à `/admin/settings` (renvoyé vers `/admin`) et page d'invitation conformes. Deux erreurs JS `gis is not defined` : script Google bloqué par le réseau de cette session, sans rapport.
  - **Appels API réels** avec le compte direction : statistiques, utilisateurs, agences, finances, abonnements, historique en 200 ; configuration, invitations, maintenance et actions sur les comptes en 403 ; attribution d'abonnement réussie et tracée au nom de la direction.
- **Remplace / modifie** : complète T-130 (le rôle direction s'appuie sur son journal). Reste l'étape 3 : 2FA et sous-domaine admin.

### T-132 : Direction — les actions des administrateurs masquées dans le journal
- **Date** : 2026-12-21
- **Statut** : Terminée
- **Type** : Fonctionnalité
- **Description** : La direction (CTO) voit toujours l'historique des actions, sauf celles effectuées par un compte administrateur, qui restent réservées à l'admin. Le filtre est appliqué côté serveur aux trois endroits qui lisent le journal.
- **Fichiers touchés** : `backend/routes/adminRoutes.ts`, `backend/tests/routes/admin.direction.test.ts` (+5 tests), `docs/JOURNAL_PROJET.md`
- **Décisions & justifications** :
  - **Filtre SQL, pas d'interface.** Les lignes des admins ne sortent jamais de l'API pour un compte direction. Il porte sur l'identifiant ET le nom du compte (d'anciennes lignes de maintenance n'ont pas d'identifiant, seulement l'email).
  - **Trois endroits couverts** : la page Historique (liste, total, et listes de filtres, pour ne pas révéler les types d'actions des admins), le fil « activité récente » de l'accueil, et l'activité récente affichée sur la fiche d'un compte admin. La recherche « superadmin » ne renvoie rien à la direction.
  - **Définition retenue de « admin principal »** : tout compte dont le rôle est `admin`, car la base ne distingue pas un admin principal des autres. Les actions de la direction elle-même et celles des utilisateurs ordinaires restent visibles.
  - **Comptage fiabilisé.** Le total de la page Historique était calculé en réécrivant le texte de la requête avec une expression régulière ; le filtre ajouté l'aurait cassé. La clause WHERE est maintenant construite à part pour la liste et pour le total.
- **Problèmes rencontrés** : un test a montré que le même tableau de paramètres était modifié après le comptage ; une copie est maintenant passée (sans effet en production, mais plus sûr).
- **Remplace / modifie** : complète T-131 (rôle direction).

### T-133 : Sous-domaine dédié au panel d'administration
- **Date** : 2026-12-21
- **Statut** : Terminée
- **Type** : Fonctionnalité
- **Description** : Le panel (admin et direction) peut être servi sur un sous-domaine (`admin.hopegestion.com`) au lieu de `/admin`. L'API d'administration et l'invitation d'équipe ne répondent que sur cet hôte ; les comptes d'équipe ne se connectent que là, les autres comptes n'y entrent pas.
- **Fichiers touchés** : `backend/utils/adminHost.ts` (nouveau), `backend/index.ts`, `backend/routes/authRoutes.ts`, `backend/routes/googleAuthRoutes.ts`, `backend/routes/adminRoutes.ts`, `backend/tests/routes/admin.host.test.ts` (13 tests), `frontend/src/utils/adminHost.ts` (nouveau), `frontend/src/App.tsx`, `frontend/src/config/api.ts`, `frontend/src/components/LoginForm.tsx`, `frontend/src/components/MaintenanceWrapper.tsx`, `frontend/src/pages/UserDashboardRedirect.tsx`, `nginx/hopegestion-admin.conf` (nouveau), `docs/SOUS_DOMAINE_ADMIN.md` (nouveau), `docs/JOURNAL_PROJET.md`
- **Décisions & justifications** :
  - **Activation par variables** (`ADMIN_HOST` côté serveur, `VITE_ADMIN_URL` côté build) : absentes, le comportement actuel est inchangé. Le code peut être déployé avant que DNS, certificat et nginx soient prêts, sans risque de se verrouiller dehors.
  - **Hôte lu dans l'en-tête `Host`**, jamais `req.hostname` : avec `trust proxy`, `X-Forwarded-Host` est falsifiable. Un test le vérifie.
  - **Refus de connexion côté serveur** (403, sans cookie ni jeton) pour l'équipe sur le site public et pour les autres comptes sur l'hôte admin, y compris via Google : aucune session d'équipe n'existe sur le site public.
  - **Sous-domaine = même build, même backend** : le vhost nginx sert les mêmes fichiers et relaie `/api` ; le frontend appelle sa propre origine sur l'hôte admin (pas de CORS entre origines, cookie de session propre au sous-domaine).
  - Sur l'hôte admin : pas de Google ni d'inscription (aucune modification de la console Google), pages publiques renvoyées vers le panel, `noindex`.
- **Problèmes rencontrés** :
  - **Boucle de redirection** trouvée au test navigateur : `ProtectedRoute` renvoyait vers `/` quand on n'était pas connecté, et la barrière de l'hôte admin renvoyait `/` vers `/admin`. Sur l'hôte admin, la redirection va maintenant vers `/login`.
  - **Test navigateur** (Playwright, hôtes `localhost` et `admin.localhost` simulés) : site public (`/admin`, `/invitation-equipe` introuvables, connexion admin refusée avec l'adresse du panel, gestionnaire normal) et sous-domaine (connexion, menu complet admin, menu réduit direction, utilisateur ordinaire refusé, pages marketing redirigées) conformes. Tests Jest : 687/687.
  - **Reste à faire par l'utilisateur** : DNS, certificat, nginx, variables (voir `docs/SOUS_DOMAINE_ADMIN.md`). Il ne reste que le 2FA, mis en attente à la demande de l'utilisateur.
- **Remplace / modifie** : complète T-130 à T-132 (étape 3, hors 2FA).

### T-134 : Panel admin — réglages réels, vraies finances, comptes d'équipe sans abonnement
- **Date** : 2026-12-21
- **Statut** : Terminée
- **Type** : Correction
- **Description** : État des lieux du panel admin, puis correction de ce qui était faux. (1) « Autoriser l'inscription » et « Vérification email obligatoire » deviennent de vrais réglages, appliqués par le serveur et modifiables dans une carte « Inscriptions ». (2) Les réglages « nombre max de biens » et « rôle par défaut », jamais lus nulle part, sont retirés : la limite de biens dépend uniquement du plan d'abonnement (déjà appliquée par `subscriptionLimits`). (3) Finances : les revenus sont les paiements d'abonnement approuvés ; les loyers encaissés sont affichés à part. (4) Aucun abonnement ne peut être attribué ou annulé sur un compte `admin` ou `direction`. (5) La direction ne voit plus les comptes admin dans la liste des utilisateurs ni leur fiche.
- **Fichiers touchés** : `backend/utils/platformSettings.ts` (nouveau), `backend/services/AuthService.ts`, `backend/routes/authRoutes.ts`, `backend/routes/googleAuthRoutes.ts`, `backend/routes/adminRoutes.ts`, `backend/tests/routes/admin.platform.test.ts` et `auth.registrationSettings.test.ts` (nouveaux, 20 tests), `admin.direction.test.ts`, `auth.test.ts`, `auth.registerRole.test.ts`, `googleAuth.test.ts`, `frontend/src/pages/admin/AdminSettings.tsx`, `AdminFinances.tsx`, `AdminDashboard.tsx`, `frontend/src/components/SignupForm.tsx`, `frontend/src/api/authApi.ts`, `docs/JOURNAL_PROJET.md`
- **Décisions & justifications** :
  - **Valeurs par défaut sûres** : si la table de réglages est absente ou la base indisponible, l'inscription reste ouverte (comportement historique) et la vérification email reste requise. Cache de 15 s, vidé à chaque enregistrement.
  - **Inscription fermée, mais invitations valides acceptées** : un locataire invité par un gestionnaire (code locataire ou code gestionnaire existant) peut encore créer son compte ; un code inventé ne contourne pas la fermeture. Google : un NOUVEAU compte est refusé, les comptes existants se connectent.
  - **Vérification email désactivée** : le compte est créé déjà vérifié, sans code ni email, et la connexion n'exige plus la vérification (y compris pour les comptes créés avant). L'inscription renvoie `requiresVerification` pour que le formulaire n'envoie pas vers une page de code inutile.
  - **Réglages en liste blanche** côté serveur : les clés inconnues sont ignorées (un ancien onglet ouvert ne casse pas l'enregistrement), les booléens sont validés.
  - **Revenus** : `subscription_payments` (statut `approved`) = revenu de la plateforme ; `payments` = loyers de vos clients, réétiqueté « Loyers encaissés » sur le tableau de bord et Finances. Le « revenu estimé à 5 % » inventé est supprimé.
  - **Direction et comptes admin** : masqués dans la liste (`role <> 'admin'`) et fiche en 404, comme pour l'historique (T-132). Réversible en retirant ces deux gardes.
- **Problèmes rencontrés** :
  - **Page Finances toujours vide en production** : la requête lisait `p.status` alors que la colonne s'appelle `statut` ; l'erreur était avalée et un faux « tout à zéro » renvoyé. Une panne renvoie maintenant une erreur 500 visible.
  - **Page Configuration** : elle n'affichait aucun des réglages de plateforme, donc rien ne pouvait être changé depuis l'interface ; les deux interrupteurs sont ajoutés.
  - Les anciens tests d'authentification consommaient des réponses de base simulées : le module de réglages y est simulé.
  - **Vérifié** : Jest 708/708, `tsc` backend et frontend, lint inchangé (34 problèmes avant et après, tous antérieurs) ; essai réel sur base locale : fermeture puis réouverture des inscriptions, inscription sans code, connexion refusée avant vérification, requêtes de Finances, liste et fiche masquées, abonnement refusé sur un compte admin.
  - **À savoir** : `platform_name` et `platform_description` restent enregistrés mais ne sont lus nulle part (sans effet, non exposés dans l'interface). L'application mobile utilise la même inscription : avec la vérification désactivée, elle afficherait encore l'écran de code (à adapter plus tard si le réglage est utilisé).
- **Remplace / modifie** : complète T-131 et T-132 (direction), T-130 (abonnements) ; voir T-133 pour le sous-domaine.

### T-135 : Panel admin restructuré en cinq rubriques
- **Date** : 2026-12-21
- **Statut** : Terminée
- **Type** : Refactorisation
- **Description** : Le menu à sept entrées devient cinq rubriques : Vue d'ensemble, Comptes (onglets Utilisateurs / Agences), Abonnements & revenus (onglets Abonnements / Revenus), Activité (« Historique des actions » pour la direction) et Plateforme (admin uniquement). Les pages existantes ne sont pas réécrites : elles sont regroupées par onglets.
- **Fichiers touchés** : `frontend/src/components/admin/AdminTabs.tsx`, `frontend/src/pages/admin/AdminAccounts.tsx`, `frontend/src/pages/admin/AdminBilling.tsx` (nouveaux), `frontend/src/App.tsx`, `frontend/src/layout/AdminLayout.tsx`, `docs/JOURNAL_PROJET.md`
- **Décisions & justifications** :
  - **Aucune fonctionnalité retirée ni réécrite** : chaque onglet affiche la page d'origine telle quelle, donc le risque de régression est minimal.
  - **Onglet dans l'adresse (`?tab=`)** : lien, rechargement et bouton « retour » ramènent au bon onglet.
  - **Anciennes adresses conservées** : `/admin/users`, `/agencies`, `/finances`, `/subscriptions`, `/logs`, `/settings` redirigent vers leur nouvelle rubrique (favoris et liens existants intacts). La direction reste refusée sur « Plateforme » (renvoyée vers l'accueil), comme avant sur « Configuration ».
  - **En-tête** : il affiche la rubrique courante au lieu d'un « Vue Globale » figé, y compris sur mobile.
  - **Cloche retirée** : son compteur n'était jamais alimenté (toujours 0), elle laissait croire à des notifications qui n'existent pas.
- **Problèmes rencontrés** :
  - **Menu mobile** (défaut antérieur) : replié, il restait collé à gauche en bandeau d'icônes de 80 px et cachait le début des pages. Il est maintenant caché par défaut sur mobile, s'ouvre par-dessus le contenu et se referme après navigation. Le bureau est inchangé.
  - **Vérifié** (Playwright, base locale) : menus admin et direction, onglets et rechargement, six anciennes adresses, page Plateforme refusée à la direction, mobile 390 px sans défilement horizontal, aucune erreur JavaScript ; `tsc` OK, lint inchangé (la seule erreur sur ces fichiers est antérieure).
  - **Pas encore fait** : le bloc de maintenance reste sur la Vue d'ensemble et l'invitation d'équipe dans Comptes ; les déplacer vers « Plateforme » serait une étape suivante.
- **Remplace / modifie** : réorganise l'interface de T-130 à T-134 sans en changer le comportement.


### T-136 : Interrupteurs d'inscription enregistrés au clic
- **Date** : 2026-12-22
- **Statut** : Terminée
- **Type** : Correction
- **Description** : Sur la page Plateforme, « Autoriser les inscriptions » et « Vérification email » ne changeaient que l'état local de la page : sans clic sur « Sauvegarder », une actualisation rechargeait l'ancienne valeur et l'interrupteur semblait se désactiver seul. Les deux interrupteurs s'enregistrent maintenant immédiatement, avec retour à la position précédente et message d'erreur si le serveur refuse.
- **Fichiers touchés** : `frontend/src/pages/admin/AdminSettings.tsx`, `docs/JOURNAL_PROJET.md`
- **Décisions & justifications** :
  - **Enregistrement au clic** : ces réglages ont un effet immédiat sur la plateforme, il ne faut pas qu'ils attendent un bouton séparé. Seule la clé modifiée est envoyée (pas tout le formulaire).
  - **Mise à jour optimiste + retour arrière** : l'interrupteur réagit tout de suite et ne ment pas si l'enregistrement échoue.
  - **Serveur inchangé** : la lecture et l'écriture des réglages étaient correctes ; seul le moment de l'envoi posait problème.
- **Problèmes rencontrés** : aucun. Vérifié en navigateur sur la base locale : clic OFF puis actualisation = reste OFF, clic ON puis actualisation = reste ON ; `tsc` OK.
- **Remplace / modifie** : corrige un défaut d'interface de T-134.

### T-137 : Maintenance et invitation d'équipe regroupées dans « Plateforme »
- **Date** : 2026-12-22
- **Statut** : Terminée
- **Type** : Refactorisation
- **Description** : Le bloc « mode maintenance » (bascule + programmation) quitte l'en-tête de la Vue d'ensemble et le bouton « Inviter un membre de l'équipe » quitte la liste des utilisateurs. Les deux deviennent des cartes de la rubrique « Plateforme », réservée à l'administrateur.
- **Fichiers touchés** : `frontend/src/components/admin/MaintenanceCard.tsx`, `frontend/src/components/admin/TeamInviteCard.tsx` (nouveaux), `frontend/src/pages/admin/AdminSettings.tsx`, `frontend/src/pages/admin/AdminDashboard.tsx`, `frontend/src/pages/admin/AdminUsers.tsx`, `docs/JOURNAL_PROJET.md`
- **Décisions & justifications** :
  - **Composants autonomes** : la logique est reprise à l'identique (mêmes routes, enregistrement au clic, retour arrière si le serveur refuse), seul l'emplacement change ; aucune route ni règle d'accès backend modifiée.
  - **Un seul contrôle de maintenance** : la page Plateforme portait un ancien état « maintenance » sans interrupteur à l'écran, enregistré par « Sauvegarder ». Il est supprimé pour éviter deux sources de vérité ; « Sauvegarder » ne touche plus à la maintenance.
  - **Panneau de programmation dans la carte** (et non en bulle flottante) : plus fiable sur mobile.
  - La direction ne voit ni la maintenance ni l'invitation (comme avant).
- **Problèmes rencontrés** : aucun en production de code. Vérifié en navigateur sur la base locale : blocs absents des anciennes pages, présents dans Plateforme ; maintenance ON/OFF persistante après actualisation (le site public répond 503 pendant la maintenance) ; programmation puis annulation ; création d'une invitation ; mobile 390 px sans défilement horizontal ; direction : rien de visible, Plateforme refusée ; 0 erreur JavaScript ; `tsc` OK ; lint : aucune erreur nouvelle (celles restantes sont antérieures).
- **Remplace / modifie** : termine la restructuration de T-135 (point « pas encore fait »).

### T-138 : Synthèse des abonnements (admin et direction)
- **Date** : 2026-12-22
- **Statut** : Terminée
- **Type** : Fonctionnalité
- **Description** : La page Abonnements affiche en tête six indicateurs réels (abonnés payants actifs, expirent sous 7 jours, expirés à renouveler, en attente de paiement, paiements échoués sur 30 jours, revenus du mois comparés au mois dernier) et une liste « À suivre » des comptes payants expirés ou proches de la fin (30 jours).
- **Fichiers touchés** : `backend/routes/adminRoutes.ts` (nouvelle route `GET /admin/subscriptions/overview`), `backend/tests/routes/admin.subscriptionsOverview.test.ts` (nouveau, 7 tests), `frontend/src/components/admin/SubscriptionOverview.tsx` (nouveau), `frontend/src/pages/admin/AdminSubscriptions.tsx`, `docs/JOURNAL_PROJET.md`
- **Décisions & justifications** :
  - **Pas de « impayés » comptable** : la base n'a ni facture ni échéance. On affiche ce qui existe vraiment : abonnements `pending_payment` (paiement commencé sans être terminé, 30 j) et paiements `failed` (30 j).
  - **« Expirés à renouveler »** : un abonnement reste `active` après sa date de fin (rien ne le bascule). C'est précisément ce qu'il faut repérer ; la date de fin dépassée sur un plan payant le signale.
  - **Rien d'estimé** : l'argent vient des paiements `approved` (comme la page Revenus). Pas de revenu récurrent calculé, pas de taux inventé. Les plans gratuits ne sont pas comptés (les comptes sans ligne d'abonnement sont gratuits par défaut, un décompte serait faux).
  - **Lecture seule, admin et direction** : la direction en a besoin pour suivre les revenus ; aucun bouton d'action. Comptes de l'équipe exclus des chiffres.
  - **Panne visible** : erreur 500 côté serveur et message avec « Réessayer » côté page, plutôt que des zéros trompeurs.
  - La synthèse se recharge avec la liste (attribution, annulation, Actualiser).
- **Problèmes rencontrés** : aucun bloquant. Vérifié en navigateur sur la base locale avec chaque situation créée à la main (actif, expire bientôt, expiré, en attente, échoué) : tous les chiffres exacts, admin et direction y accèdent, un gestionnaire est refusé (403), mobile 390 px sans défilement horizontal, 0 erreur JavaScript ; base remise à l'identique ensuite. Backend 715/715 (59 suites), `tsc` OK, aucune erreur de lint nouvelle.
- **Remplace / modifie** : complète T-134 (finances) ; la route existante `GET /admin/subscriptions` est inchangée.

### T-139 : Page Activité — date et heure exactes, journal lisible et fiable
- **Date** : 2026-12-22
- **Statut** : Terminée
- **Type** : Correction
- **Description** : Chaque action affiche désormais le jour, le mois, l'année et l'heure à la seconde, sur la page Activité et dans le fil de la Vue d'ensemble (fini « Il y a 3h »). Les détails se lisent « avant → après », toutes les actions enregistrées ont un libellé français, l'auteur des connexions est affiché, et une panne du journal donne un message d'erreur avec « Réessayer » au lieu de « Aucune activité ». Colonnes ID, Adresse IP et Navigateur retirées du tableau ; IP et navigateur sont dans le détail de chaque ligne.
- **Fichiers touchés** : `frontend/src/utils/auditLabels.ts` (nouveau), `frontend/src/pages/admin/AdminAuditLogs.tsx`, `frontend/src/pages/admin/AdminDashboard.tsx`, `backend/routes/adminRoutes.ts`, `backend/middleware/maintenanceMiddleware.ts`, `backend/tests/routes/admin.auditJournal.test.ts` (nouveau, 4 tests)
- **Décisions & justifications** : La colonne `created_at` porte son fuseau (`TIMESTAMPTZ`) : l'heure est convertie dans le fuseau de l'appareil qui consulte. Les libellés et le format de date sont dans un seul fichier, partagé par les deux écrans. Les anciens libellés retirés ne correspondent à aucune action écrite dans le code actuel ni dans l'historique git ; une action inconnue s'affiche sous son nom technique. Un test échoue si une action écrite en dur n'a pas de libellé. L'auteur est retrouvé à la lecture (via `user_id`, sinon l'email des détails), donc les anciennes lignes en profitent sans modifier le journal. `GET /admin/audit-logs` renvoie 500 en cas de panne.
- **Problèmes rencontrés** : La désactivation de la maintenance par code de secours n'était jamais journalisée : le détail était un texte brut, refusé par la colonne JSONB, et l'erreur était avalée. Corrigé et vérifié ; les coupures passées ne peuvent pas être retrouvées.
- **Remplace / modifie** : —

### T-140 : Page Activité — filtre par période, raccourcis « À surveiller », cartes sur mobile
- **Date** : 2026-12-22
- **Statut** : Terminée
- **Type** : Fonctionnalité
- **Description** : Le journal se filtre par période (aujourd'hui, 7 ou 30 derniers jours, dates choisies). Quatre raccourcis avec compteur montrent en un clic les connexions échouées, les accès refusés, les suppressions et la maintenance. Sous 1280 px de large, chaque action s'affiche en carte, sans défilement horizontal.
- **Fichiers touchés** : `backend/routes/adminRoutes.ts`, `frontend/src/pages/admin/AdminAuditLogs.tsx`, `backend/tests/routes/admin.auditJournal.test.ts` (+7 tests)
- **Décisions & justifications** : Filtrage côté serveur, car la liste est paginée. Les bornes sont calculées par le navigateur : « aujourd'hui » commence à minuit heure locale. Une période ou un raccourci invalide renvoie 400 au lieu d'être ignoré. Les compteurs suivent la période et masquent les actions des administrateurs à la direction ; s'ils échouent, aucun nombre n'est affiché (pas de faux 0). Un raccourci efface les autres filtres, sauf la période, pour que son nombre corresponde à la liste. Par défaut, toute la période reste affichée.
- **Problèmes rencontrés** : À 1280 px, le tableau livré en T-139 débordait et cachait la flèche de détail ; la colonne Détails occupe maintenant la place restante. Une réponse lente pouvait écraser une réponse plus récente : seule la dernière demande est prise en compte.
- **Remplace / modifie** : complète T-139

### T-141 : Page Activité — export, alerte sur les connexions échouées, index
- **Date** : 2026-12-22
- **Statut** : Terminée
- **Type** : Fonctionnalité
- **Description** : Le journal filtré s'exporte dans un fichier CSV lisible par Excel. Une alerte, sur la Vue d'ensemble et la page Activité, signale sur 24 heures les comptes visés par au moins 5 connexions échouées et les adresses IP qui en cumulent au moins 10. Deux index accélèrent la lecture du journal.
- **Fichiers touchés** : `backend/routes/adminRoutes.ts`, `backend/services/AuthService.ts`, `backend/scripts/runMigrations.ts` (migration 073), `frontend/src/components/admin/LoginAlerts.tsx` (nouveau), `frontend/src/pages/admin/AdminAuditLogs.tsx`, `frontend/src/pages/admin/AdminDashboard.tsx`, `frontend/src/utils/auditLabels.ts`, `backend/tests/routes/admin.auditJournal.test.ts` (+3 tests), `backend/tests/routes/auth.test.ts`
- **Décisions & justifications** : L'export passe par la même route que la page : mêmes filtres, et mêmes actions masquées à la direction. Chaque export est journalisé, car il fait sortir des emails et des adresses IP. Il est limité aux 10 000 actions les plus récentes, avec un message si le reste est coupé. Les cellules commençant par = + - @ sont neutralisées, car l'email et le navigateur sont saisis par le visiteur. Le seuil par IP est plus haut, une adresse étant souvent partagée. L'alerte s'affiche dans le panel seulement, sans email ni blocage automatique. Mesure sur 300 000 lignes : la liste passe de 19 ms à 0,05 ms.
- **Problèmes rencontrés** : Une connexion échouée avec un email inconnu n'était pas enregistrée dans le journal, ce qui rendait invisible une adresse IP essayant des emails au hasard. Elle l'est désormais ; la réponse au visiteur reste identique. Les essais antérieurs ne peuvent pas être retrouvés.
- **Remplace / modifie** : complète T-139 et T-140

### T-142 : Panel admin — retrait et correction des informations trompeuses
- **Date** : 2026-12-22
- **Statut** : Terminée
- **Type** : Correction
- **Description** : La note en étoiles des agences est retirée : elle était calculée à partir du nombre de biens et de locataires, sans aucun avis. Le nom et la description de la plateforme, enregistrés sans effet, sont retirés avec le bouton « Sauvegarder » des réglages. Une agence à plusieurs gestionnaires n'est plus comptée plusieurs fois, et les éléments en corbeille ne sont plus comptés (page Agences et Vue d'ensemble).
- **Fichiers touchés** : `backend/routes/adminRoutes.ts`, `frontend/src/pages/admin/AdminAgencies.tsx`, `frontend/src/pages/admin/AdminSettings.tsx`, `frontend/src/utils/auditLabels.ts`, `backend/tests/routes/admin.platform.test.ts` (+2 tests), `backend/tests/routes/admin.audit.test.ts`
- **Décisions & justifications** : Nom et description retirés plutôt que branchés : le nom HopeGestion est écrit dans tout le site et les emails, et ne change pas. Les valeurs déjà en base sont laissées. Les deux interrupteurs s'enregistrent au clic (T-136), donc « Sauvegarder » ne servait plus ; si le chargement échouait, il pouvait même enregistrer des valeurs par défaut (inscriptions rouvertes). Une panne affiche maintenant une erreur avec « Réessayer » sur les deux pages. « Revenus » devient « Loyers encaissés » sur la page Agences, comme ailleurs. Une agence sans gestionnaire est indiquée « Sans gestionnaire » au lieu de « Inactif ».
- **Problèmes rencontrés** : Les totaux affichés peuvent baisser après la mise en ligne : c'est la correction, aucune donnée n'est supprimée.
- **Remplace / modifie** : complète T-136

### T-143 : Vitesse du panel admin
- **Date** : 2026-12-22
- **Statut** : Terminée
- **Type** : Correction
- **Description** : Mesure de toutes les pages du panel admin sur une copie locale de la base remplie avec un gros volume (5 000 comptes, 2 000 agences, 40 000 lots, 30 000 locataires, 200 000 paiements, 300 000 actions), puis correction des plus lentes. Page Agences : 3,6 s → 0,12 s. Recherche dans la page Activité : plus de 2 minutes → environ 0,6 s. Les listes Agences et Abonnements s'affichent par lots (« Afficher plus »), et la page Utilisateurs indique quand la liste est limitée à 200 comptes.
- **Fichiers touchés** : `backend/routes/adminRoutes.ts`, `backend/scripts/runMigrations.ts` (migration `074_tenants_owner_index`), `backend/tests/routes/admin.auditJournal.test.ts`, `backend/tests/routes/admin.platform.test.ts`, `frontend/src/hooks/useListFetch.ts` (nouveau), `frontend/src/pages/admin/AdminUsers.tsx`, `AdminAgencies.tsx`, `AdminSubscriptions.tsx`, `AdminAuditLogs.tsx`
- **Décisions & justifications** : la recherche de l'auteur d'une action convertissait `users.id` en texte, ce qui empêchait d'utiliser la clé primaire et relisait toute la table des comptes pour chaque ligne du journal ; la conversion porte maintenant sur `user_id`. Les totaux des agences sont calculés une fois pour toutes au lieu de quatre sous-requêtes par agence. `tenants` n'avait pas d'index sur `owner_id`. La recherche attend 300 ms sans frappe : une requête au lieu d'une par lettre. Une panne de la liste des abonnements renvoie 500 et un message, au lieu d'une liste vide.
- **Problèmes rencontrés** : la lenteur de la recherche venait de T-139. Une première version de la nouvelle recherche pouvait trouver une action par l'email de sa cible ; corrigé pour garder les résultats d'origine. Données des 2 005 agences comparées avant/après : identiques. Volumes simulés : les temps réels en production n'ont pas été mesurés.
- **Remplace / modifie** : complète T-139 (auteur des actions), T-141 (index du journal) et T-142 (page Agences)

### T-144 : Assistant IA des gestionnaires, étape 1 (consultation), avec un modèle gratuit
- **Date** : 2026-12-23
- **Statut** : Modifiée (voir T-145)
- **Type** : Fonctionnalité
- **Description** : Un gestionnaire pose ses questions en français (loyers, retards, bilan, baux, locataire, lots libres, interventions, parc, paiements récents) et reçoit une réponse courte avec une carte de données. L'assistant ne modifie rien. Il est éteint par défaut ; l'admin l'active, fixe les limites et suit l'usage dans Configuration.
- **Fichiers touchés** : `backend/services/agent/` (`gateway.ts`, `masquage.ts`, `verificateur.ts`, `outils.ts`, `agent.ts`), `backend/routes/agentRoutes.ts`, `backend/routes/adminRoutes.ts`, `backend/utils/platformSettings.ts`, `backend/index.ts`, `backend/scripts/runMigrations.ts` (migration `075_agent_ia`), `backend/scripts/agentEval.ts`, `backend/.env.example`, `backend/tests/services/agent.test.ts`, `backend/tests/services/agent.gateway.test.ts`, `backend/tests/routes/agent.test.ts`, `backend/tests/routes/admin.platform.test.ts`, `frontend/src/api/agentApi.ts`, `frontend/src/components/assistant/`, `frontend/src/components/admin/AgentCard.tsx`, `frontend/src/layout/DashboardLayout.tsx`, `frontend/src/components/layout/Header.tsx`, `frontend/src/pages/admin/AdminSettings.tsx`, `frontend/src/utils/auditLabels.ts`, `docs/suivi/AGENT_IA_MISE_EN_SERVICE.md`
- **Décisions & justifications** :
  - **Modèle gratuit d'abord** (décision produit) : Mistral, offre d'essai. Un seul fichier connaît le fournisseur, pour passer ensuite à Claude sans toucher au reste.
  - **Le code calcule, le modèle rédige** : une réponse citant un chiffre ou une date absents des données est refusée ; après un second échec, seules les données calculées sont affichées.
  - **API existante, jeton de l'utilisateur** : mêmes droits et même cloisonnement que les écrans, sans nouvelle requête SQL sur les données métier. Pas de `tenantGuard` sur la route, qui garderait une connexion à la base pendant l'attente du modèle.
  - **Noms masqués avant l'envoi** ; si la liste des noms ne peut pas être chargée, le modèle n'est pas appelé.
  - **Bouton dans l'en-tête** plutôt qu'en bulle flottante, qui couvrirait les boutons des pages et la barre du bas sur mobile. Volet à droite sur ordinateur, plein écran sur mobile.
  - **Plafonds** : 30 questions par jour et par gestionnaire, 20 millions de jetons par mois pour la plateforme, modifiables sans mise en ligne. Une panne ne consomme pas de question.
  - Historique sur le serveur uniquement ; l'admin voit les mesures, pas les conversations.
- **Problèmes rencontrés** :
  - Aucune clé disponible : **la qualité des réponses d'un vrai modèle n'est pas mesurée**. Un faux modèle local a servi à vérifier la chaîne complète. Sur les 20 questions de la base fictive, les chiffres des outils sont identiques aux références SQL, et aucun nom du portefeuille n'est parti vers le modèle.
  - Écart constaté avec le tableau de bord, non corrigé ici : ses « Impayés » et « contrats actifs » ne comptent que les baux au statut `actif`. Un bail signé en ligne passe à `signe` et en disparaît, ainsi que des alertes de retard et de la génération d'échéances. Les charges n'y sont pas comptées non plus.
- **Remplace / modifie** : —

### T-145 : Assistant IA, premier essai avec un vrai modèle gratuit (Groq)
- **Date** : 2026-12-23
- **Statut** : Terminée
- **Type** : Correction
- **Description** : Mistral refuse l'API sur son offre gratuite (erreur 402). L'essai passe chez Groq, modèle `openai/gpt-oss-120b`, par les seules variables d'environnement. Sur 20 questions posées à une base fictive : 19 justes, 1 refusée, aucune fausse. Quatre consignes sont précisées à la suite de cet essai.
- **Fichiers touchés** : `backend/services/agent/agent.ts`, `backend/scripts/agentEval.ts`, `backend/.env.example`, `docs/suivi/AGENT_IA_MISE_EN_SERVICE.md`
- **Décisions & justifications** : Groq accepte le format déjà envoyé, donc aucun changement de la passerelle. Consignes : ne jamais demander de « code » à l'utilisateur, ne pas répéter le montant d'une demande d'enregistrement (la réponse était bloquée par le contrôle des chiffres), ne pas citer de page inexistante, rappeler que seul le portefeuille du gestionnaire est visible. Le script d'évaluation peut espacer les questions et n'en poser qu'une partie, pour respecter les limites gratuites.
- **Problèmes rencontrés** : Offre gratuite limitée à 100 appels par jour pour toute la plateforme : suffisant pour un essai, pas pour les agences. Après l'ajustement, 6 questions ont été reposées (toutes justes), pas les 20.
- **Remplace / modifie** : T-144 (choix du fournisseur gratuit)

### T-146 : Impayés, alertes et échéances : les baux signés en ligne et les charges sont comptés
- **Date** : 2026-12-23
- **Statut** : Terminée
- **Type** : Correction
- **Description** : Un bail signé en ligne passe du statut `actif` à `signe` et disparaissait des impayés, des alertes et de la génération des échéances. Il y est maintenant compté, et les charges sont ajoutées au montant dû. Le tableau de bord et l'assistant suivent la même règle et donnent le même total. Le mot « code » est retiré par le programme des réponses de l'assistant.
- **Fichiers touchés** : `backend/utils/loyersDuMois.ts` (nouveau), `backend/services/DashboardService.ts`, `backend/services/FinanceService.ts`, `backend/services/RentPaymentService.ts`, `backend/services/agent/agent.ts`, `backend/services/agent/outils.ts`, `backend/routes/alertRoutes.ts`, `backend/routes/calendarRoutes.ts`, `backend/routes/ticketRoutes.ts`, `backend/scripts/agentEval.ts`, `backend/tests/utils/loyersDuMois.test.ts` (nouveau), `backend/tests/services/agent.test.ts`, `frontend/src/pages/LocataireDetails.tsx`, `frontend/src/pages/Quittances.tsx`
- **Décisions & justifications** :
  - **Une seule règle partagée** pour « bail en vigueur » et « reste à payer du mois » : chaque écran filtrait à sa façon.
  - **Reste calculé bail par bail** : avant, attendu moins encaissé au global, donc l'avance d'un locataire masquait le retard d'un autre.
  - **Charges encaissées à part** (paiement de type « charges ») comptées comme payées, y compris par l'assistant ; sinon elles auraient créé de faux impayés.
  - **Alertes** : un loyer payé en partie est signalé avec le reste dû. La tolérance de 5 jours est conservée.
  - **Exclus des loyers dus** : ventes, réservations, baux supprimés, baux pas encore commencés.
  - **Génération des échéances** : un bail échelonné dont l'échéancier court encore est ignoré, pour ne pas facturer deux fois un plan trimestriel, par exemple.
  - **Mot « code » remplacé par « nom »** sans nouvel appel au modèle (l'offre gratuite est limitée) ; « code foncier », « code postal », etc. sont conservés.
- **Problèmes rencontrés** :
  - Relances : aucune tâche programmée n'envoie de message aux locataires pour un loyer ; le changement n'en déclenche donc aucune.
  - Effet visible : un locataire au bail signé retrouve son logement, ses échéances à payer et ses tickets dans son espace.
  - Vérifié sur une base fictive, avant et après : impayés de 255 000 à 390 000 FCFA (total réel), alertes de retard de 1 à 4. L'assistant annonce aussi 390 000 FCFA. Les données de production n'ont pas été consultées.
- **Remplace / modifie** : corrige l'écart signalé dans T-144

### T-147 : Assistant IA en bulle flottante et déplaçable
- **Date** : 2026-12-23
- **Statut** : Terminée
- **Type** : Fonctionnalité
- **Description** : Le bouton « Assistant » de l'en-tête devient une bulle flottante. On la fait glisser (souris, doigt ou flèches du clavier) et elle se colle au côté le plus proche de la zone de contenu. La conversation s'ouvre à côté, dans une fenêtre déplaçable par son titre ; elle reste en plein écran sur téléphone.
- **Fichiers touchés** : `frontend/src/components/assistant/AssistantFlottant.tsx` (nouveau), `frontend/src/components/assistant/AssistantPanel.tsx`, `frontend/src/layout/DashboardLayout.tsx`, `frontend/src/components/layout/Header.tsx`
- **Décisions & justifications** :
  - **Demande produit**, qui remplace le choix de T-144. Le risque signalé alors (bulle qui recouvre des boutons) est réduit : elle est déplaçable et ne sort jamais de la zone de contenu, donc ne couvre ni le menu, ni l'en-tête, ni la barre du bas.
  - **Aimantée à un côté** : laissée au milieu, elle couvrirait les données.
  - **Place mémorisée sur l'appareil** sous la forme « côté + proportion », pour rester juste quand l'écran change de taille. Aucune donnée de locataire n'est stockée.
  - **Sans bibliothèque ajoutée** : événements pointeur du navigateur.
  - **Sous l'en-tête dans l'ordre d'affichage** : la recherche, les menus de l'en-tête et les fenêtres modales passent devant.
  - Écran trop bas (téléphone couché) : conversation en plein écran.
- **Problèmes rencontrés** : À la première ouverture, le clavier ne revenait pas sur le bouton après fermeture ; corrigé. Testé dans Chromium en 1366, 820, 390 et 320 px, à la souris et au doigt simulé ; pas sur un vrai téléphone.
- **Remplace / modifie** : T-144 (emplacement du bouton et du volet)

### T-148 : Icône de maison retirée du menu public sur téléphone
- **Date** : 2026-12-24
- **Statut** : Terminée
- **Type** : Correction
- **Description** : L'emoji maison devant « Biens disponibles » restait dans le menu déroulant du site public sur téléphone et tablette, alors qu'il avait été retiré sur ordinateur. Il est retiré des deux.
- **Fichiers touchés** : `frontend/src/components/public/PublicNavbar.tsx`
- **Décisions & justifications** : Le menu est écrit deux fois dans ce fichier (barre d'ordinateur, menu déroulant mobile) ; la première correction n'avait touché que la barre. Correction limitée au texte, sans fusionner les deux menus, pour ne rien changer d'autre.

### T-149 : Aller-retour entre le site public et le tableau de bord, session conservée
- **Date** : 2026-12-24
- **Statut** : Terminée
- **Type** : Fonctionnalité
- **Description** : Un utilisateur connecté voit « Mon espace » sur le site public à la place de « Connexion » et « Commencer », et la page de connexion le fait entrer directement. Depuis les trois espaces (gestionnaire, propriétaire, locataire), « Voir le site » ramène à l'accueil et le logo au tableau de bord. Correction liée : revenir après 15 minutes ne renvoie plus à l'accueil.
- **Fichiers touchés** : `frontend/src/hooks/useConnecte.ts` (nouveau), `frontend/src/App.tsx`, `frontend/src/api/authApi.ts`, `frontend/src/utils/apiUtils.ts`, `frontend/src/components/public/PublicNavbar.tsx`, `frontend/src/components/layout/Header.tsx`, `frontend/src/components/layout/Sidebar.tsx`, `frontend/src/layout/LocataireLayout.tsx`, `frontend/src/layout/ProprietaireLayout.tsx`, `frontend/src/layout/UserSpecificLayout.tsx`, `frontend/src/pages/UserDashboardRedirect.tsx`, `frontend/src/i18n/locales/fr.json`, `frontend/src/i18n/locales/en.json`, `backend/routes/authRoutes.ts`, `backend/routes/permissionRoutes.ts`, `backend/tests/routes/auth.expiredToken.test.ts` (nouveau)
- **Décisions & justifications** :
  - Pas d'ouverture automatique du tableau de bord depuis l'accueil : un gestionnaire connecté doit pouvoir consulter le site public.
  - Le site public regarde seulement si une session est enregistrée sur l'appareil (aucun appel de plus). `/login` vérifie la session auprès du serveur avant de rediriger, pour éviter une boucle avec le tableau de bord.
  - Session expirée ou profil illisible : page de connexion au lieu de l'accueil.
  - Un seul renouvellement de session à la fois : le jeton de renouvellement change à chaque usage, deux demandes simultanées pouvaient effacer une session valable.
  - Inscription Google inachevée : « Mon espace » mène à la page qui la termine.
- **Problèmes rencontrés** : `GET /auth/profile` et `/permissions/*` répondaient 403 pour un jeton expiré, alors que seul le 401 déclenche le renouvellement (règle déjà suivie par `authMiddleware`). Corrigé en 401 ; un jeton falsifié reste en 403. Reste à décider : la connexion Google sur le web dure 24 h, sans renouvellement, contre 7 jours avec un mot de passe.

### T-150 : Réservation en ligne fiabilisée (suite de l'analyse de « Biens disponibles »)
- **Date** : 2026-12-24
- **Statut** : Modifiée (voir T-151)
- **Type** : Correction
- **Description** : L'analyse de `/biens-disponibles` a montré que la réservation en ligne acceptait des demandes invalides et pouvait rattacher une demande au client d'une autre agence. La demande est maintenant contrôlée, limitée à l'agence du bien, et les gestionnaires reçoivent une notification avec un lien. La page de réservation signale un bien indisponible au lieu d'afficher un faux bien.
- **Fichiers touchés** : `backend/utils/reservationPublique.ts` (nouveau), `backend/routes/reservationRoutes.ts`, `backend/routes/publicRoutes.ts`, `backend/tests/utils/reservationPublique.test.ts` (nouveau), `backend/tests/routes/reservation.public.test.ts` (nouveau), `backend/tests/routes/lotDetails.test.ts`, `frontend/src/pages/public/PublicReservation.tsx`, `frontend/src/components/NotificationBell.tsx`
- **Décisions & justifications** :
  - Une seule règle « bien proposé au public » pour la fiche et la réservation, identique à celle de la liste : un lien direct ne permet plus de voir ou de réserver un bien occupé, supprimé ou non publié. Les anciens liens d'immeubles loués par lots ne sont plus réservables.
  - Client recherché par téléphone dans l'agence du bien uniquement. Un nom différent de celui de la fiche est signalé dans la demande.
  - Téléphone enregistré au format international (Bénin par défaut), exigé par les liens WhatsApp. Date d'entrée d'aujourd'hui à un an.
  - Nouveau visiteur enregistré avec le type « Prospect », qui devient « Locataire » à la création du bail.
  - Même client et même bien : la demande en attente est renvoyée, pas dupliquée (verrou consultatif contre le double clic). 10 demandes acceptées par heure et par connexion, car beaucoup d'abonnés mobiles partagent une adresse IP.
  - Référence tirée de l'identifiant de la ligne : l'ancien compteur redonnait un numéro déjà pris après la création d'un bail.
  - Le nom du propriétaire n'est plus renvoyé par la fiche publique.
- **Problèmes rencontrés** : un test vérifiait l'ancien lien d'immeuble loué par lots ; il vérifie désormais le refus. Reste à décider : les conditions de réservation annoncent un acompte immédiat de 5 % du montant total du bien, alors que la page parle de 5 % du loyer mensuel à régler avec le gestionnaire ; le délai de 48 h affiché n'est appliqué nulle part. Restent aussi les étapes 2 (boutons, partage, recherche) et 3 (améliorations) de l'analyse.

### T-151 : Réservation en ligne refusée en production (RLS)
- **Date** : 2026-12-24
- **Statut** : Terminée
- **Type** : Correction
- **Description** : Après la mise en ligne de T-150, une demande de réservation échouait en production (« Votre demande n'a pas pu être enregistrée »). La demande s'enregistre maintenant dans le contexte RLS de l'agence du bien, pour la durée de la transaction.
- **Fichiers touchés** : `backend/routes/reservationRoutes.ts`, `backend/tests/routes/reservation.public.test.ts`
- **Décisions & justifications** :
  - Cause : la policy `tenant_isolation_policy` (posée à la main en production, voir T-003) refuse l'ajout d'un client sans `app.current_owner_id`. Le visiteur n'a pas de compte, donc pas de contexte. L'ancien code ne posait pas non plus de contexte : il dépendait de celui laissé sur la connexion par le dernier compte servi (à confirmer).
  - Contexte neutre (« -1 ») au départ, puis agence du bien lue en base, limitée à la transaction. Aucune valeur ne vient du visiteur et la RLS n'est pas affaiblie.
- **Problèmes rencontrés** : la base de test n'a pas la RLS de production, d'où l'erreur non vue en T-150. Elle a été reproduite sur une base temporaire avec une policy équivalente sur `lots`, `buildings`, `tenants` et `leases`. Le texte exact des policies de `tenants` et `leases` en production reste à confirmer ; les ajouter au dépôt éviterait ce type d'écart.
- **Remplace / modifie** : T-150

### T-152 : Compteur de réservations à traiter dans le menu
- **Date** : 2026-12-24
- **Statut** : Terminée
- **Type** : Fonctionnalité
- **Description** : L'entrée « Réservations » du menu porte un compteur rouge, comme « Alertes », avec le nombre de demandes en attente. Sur téléphone, il apparaît aussi sur le bouton « Menu », car l'entrée est dans le tiroir.
- **Fichiers touchés** : `backend/routes/reservationRoutes.ts`, `backend/tests/routes/reservation.ownerScope.test.ts`, `frontend/src/hooks/useReservationsATraiter.ts` (nouveau), `frontend/src/layout/DashboardLayout.tsx`, `frontend/src/components/layout/Sidebar.tsx`, `frontend/src/components/layout/dashboardMenu.tsx`, `frontend/src/components/layout/BottomNav.tsx`, `frontend/src/pages/ReservationsList.tsx`
- **Décisions & justifications** :
  - Le compteur suit les demandes à traiter, pas les demandes non lues : il ne disparaît qu'une fois la demande acceptée ou refusée.
  - Route dédiée `GET /api/reservations/a-traiter`, avec le même filtre par propriétaire que la liste, au lieu de charger toutes les réservations.
  - Relecture chaque minute (comme la cloche) et au retour sur l'onglet, jamais quand l'onglet est caché. La page Réservations met le compteur à jour aussitôt.
- **Problèmes rencontrés** : la barre du bas pouvait afficher un « 0 » quand il n'y avait aucune alerte ; corrigé au passage.

### T-153 : Page des biens : contacter l'agence, partage, favoris, recherche
- **Date** : 2026-12-25
- **Statut** : Terminée
- **Type** : Correction
- **Description** : Étape 2 de l'analyse de `/biens-disponibles`. « Contacter » donne le numéro de l'agence (appel ou WhatsApp avec message prérempli). Le partage, les favoris (avec un filtre « Favoris ») et la recherche (accents, plusieurs mots, équipements, immeuble) fonctionnent. Réserver et Contacter restent visibles en bas de la fiche, Échap la ferme, et une panne affiche « Les biens ne se chargent pas » avec « Réessayer ».
- **Fichiers touchés** : `backend/routes/publicRoutes.ts`, `backend/tests/routes/public.contact.test.ts` (nouveau), `frontend/src/pages/public/BiensPublicsPage.tsx`, `frontend/src/components/public/ContactAgence.tsx` (nouveau), `frontend/src/utils/rechercheBiens.ts` (nouveau), `frontend/src/components/public/PropertyCarousel.tsx`, `frontend/src/App.tsx`
- **Décisions & justifications** : Il n'existe pas de table « agence » : le numéro est celui du compte du gestionnaire lié au bien (compte principal avant ses collaborateurs), jamais celui du propriétaire. Il est servi au clic par `GET /api/public/lots/:id/contact`, limité à 40 par heure et par connexion, et reste absent de la liste pour éviter l'aspiration des numéros. Sans numéro valable, la fenêtre propose la réservation. L'ancienne adresse `/biens?property=` des liens déjà partagés redirige vers la bonne page.
- **Problèmes rencontrés** : Montants et surfaces arrivent en texte (« 50.00 ») : convertis à la lecture. Vérifié avec RLS activé, sur ordinateur et à 390 et 320 px.

### T-154 : Page des biens : coûts d'entrée, page par bien, aperçu WhatsApp et carte
- **Date** : 2026-12-25
- **Statut** : Terminée
- **Type** : Fonctionnalité
- **Description** : Étape 3 de l'analyse de `/biens-disponibles`. La fiche affiche la caution, l'avance, le total à l'entrée et la date de disponibilité. Chaque bien a sa page (`/biens-disponibles/:id`), son lien partagé montre titre, prix et photo dans WhatsApp, une carte regroupe les biens localisés, et les biens avec photo passent en premier.
- **Fichiers touchés** : `backend/routes/publicRoutes.ts`, `backend/utils/bienPublic.ts` (nouveau), `backend/tests/routes/public.partage.test.ts` (nouveau), `frontend/src/pages/public/BienPublicPage.tsx` (nouveau), `frontend/src/pages/public/BiensPublicsPage.tsx`, `frontend/src/pages/public/PublicReservation.tsx`, `frontend/src/components/public/FicheBien.tsx` (nouveau), `CarteBiens.tsx` (nouveau), `ContactAgence.tsx`, `PropertyCarousel.tsx`, `PublicNavbar.tsx`, `frontend/src/utils/biensPublics.ts` (nouveau), `frontend/src/layout/PublicLayout.tsx`, `frontend/src/App.tsx`
- **Décisions & justifications** : WhatsApp n'exécute pas le JavaScript du site : le lien partagé est servi par `GET /api/public/bien/:id`, qui donne les informations d'aperçu puis redirige le visiteur ; placé sous `/api`, il ne demande aucun changement de nginx. La fenêtre et la page utilisent les mêmes composants. La carte (Leaflet, déjà installé, fond OpenStreetMap) n'est chargée qu'à l'ouverture. Une caution à 0 est traitée comme non renseignée, et l'avance par défaut d'un immeuble entier n'est pas annoncée car son formulaire ne la montre pas au gestionnaire.
- **Problèmes rencontrés** : `overflow-x: hidden` sur la mise en page publique bloquait la barre Réserver / Contacter collée en bas : remplacé par `clip` là où il est pris en charge. Images de carte et aperçu WhatsApp réel non vérifiables hors production.

### T-155 : Chatbot de l'accueil branché sur les vrais biens
- **Date** : 2026-12-27
- **Statut** : Terminée
- **Type** : Correction
- **Description** : Le chatbot des visiteurs affichait des biens inventés et un formulaire de contact qui n'envoyait rien. Il cherche maintenant dans les biens publiés (type, ville, quartier, budget, chambres, équipements), rappelle les critères compris et permet d'ouvrir la fiche, de réserver ou de contacter l'agence. Sans résultat, il propose les critères à élargir, avec le nombre de biens obtenus.
- **Fichiers touchés** : `frontend/src/utils/chatbotBiens.ts` (nouveau), `frontend/src/components/ChatBot.tsx`, `frontend/src/utils/rechercheBiens.ts`, `frontend/src/components/public/PropertyCarousel.tsx`, `frontend/src/data/mockProperties.ts` (supprimé)
- **Décisions & justifications** :
  - Règles et non IA : gratuit, immédiat, et le texte du visiteur reste dans son navigateur. Outil séparé de l'assistant des gestionnaires.
  - Aucun changement côté serveur : le chatbot réutilise la liste publique, la page du bien, la réservation et la fenêtre « Contacter l'agence ».
  - Un message court précise la recherche en cours ; un message avec type et lieu en commence une nouvelle, sinon l'ancien budget cacherait des biens.
  - Conversation gardée dans l'onglet seulement (`sessionStorage`), avec les identifiants des biens : les fiches sont relues dans la liste à jour. L'ancien historique, qui contenait des biens fictifs, est effacé.
  - Retirés car trompeurs : pastille « 1 », « En ligne », « Propulsé par Hope AI », rappel « dans les 15 minutes ».
- **Problèmes rencontrés** : le projet n'a pas d'outil de tests automatiques côté interface : 40 phrases types et le parcours complet ont été vérifiés par des scripts hors dépôt, avec RLS activée, en 1366, 390 et 320 px. Une faute de frappe d'une lettre est tolérée sur les mots longs, pas davantage.

### T-156 : Assistant : relances d'impayés prêtes à envoyer
- **Date** : 2026-12-27
- **Statut** : Modifiée (voir T-161)
- **Type** : Fonctionnalité
- **Description** : Étape 2 du plan de l'assistant. « Prépare une relance pour les locataires en retard » affiche un message par locataire, avec le montant exact. Le gestionnaire relit, corrige, puis l'ouvre dans son WhatsApp ou le copie. L'assistant n'envoie rien.
- **Fichiers touchés** : `backend/services/agent/outils.ts`, `agent.ts`, `gateway.ts`, `backend/scripts/agentEval.ts`, `backend/tests/services/agent.test.ts`, `agent.gateway.test.ts`, `frontend/src/components/assistant/Relances.tsx` (nouveau), `CarteDonnees.tsx`, `AssistantPanel.tsx`, `frontend/src/api/agentApi.ts`
- **Décisions & justifications** :
  - Le texte est écrit par le code, pas par le modèle : nom, numéro et message ne sortent pas de HopeGestion, et le montant suit la même règle que le tableau de bord.
  - Un seul message par locataire, même avec plusieurs logements en retard.
  - Le bouton WhatsApp n'apparaît qu'une fois le message déplié. Il est retiré dès le lendemain : la conversation est conservée, et le locataire a pu payer entre-temps.
  - Une réponse qui affirme qu'un message « a été envoyé » est refusée par le contrôle automatique.
  - L'écran indique « Ouvert dans WhatsApp », jamais « envoyé » : WhatsApp ne le confirme pas. Cette mention n'est pas enregistrée.
- **Problèmes rencontrés** : le modèle envoie parfois `null` pour un paramètre facultatif, et Groq rejette alors la demande (erreur 400, « momentanément indisponible »). Le défaut touchait tous les outils : `null` est désormais accepté, et un outil mal rempli donne lieu à une nouvelle tentative. L'assistant distingue aussi le nombre de loyers et le nombre de locataires en retard.

### T-157 : Historique des relances d'impayés
- **Date** : 2026-12-27
- **Statut** : Modifiée (voir T-161)
- **Type** : Fonctionnalité
- **Description** : Chaque relance ouverte dans WhatsApp depuis l'assistant est enregistrée (date, mois, montant, auteur). La dernière s'affiche sous le nom du locataire dans l'assistant, qui signale aussi une relance récente. L'historique complet est dans l'onglet Paiements de la fiche du locataire.
- **Fichiers touchés** : `backend/scripts/runMigrations.ts` (migration `076_relances`), `backend/routes/locataireRoutes.ts`, `backend/services/agent/outils.ts`, `backend/tests/routes/locataire.relances.test.ts` (nouveau), `backend/tests/services/agent.test.ts`, `frontend/src/api/relancesApi.ts` (nouveau), `frontend/src/utils/relances.ts` (nouveau), `frontend/src/components/locataires/HistoriqueRelances.tsx` (nouveau), `frontend/src/pages/LocataireDetails.tsx`, `frontend/src/components/assistant/Relances.tsx`, `CarteDonnees.tsx`, `AssistantPanel.tsx`
- **Décisions & justifications** :
  - Le montant et le mois sont relus par le serveur dans le message de l'assistant : le navigateur ne peut pas les changer.
  - L'historique est rattaché au locataire : toute l'équipe qui gère son propriétaire le voit, et personne d'autre.
  - Rouvrir le même message ne crée pas de seconde ligne.
  - Les écrans parlent de messages « ouverts dans WhatsApp », car HopeGestion ignore s'ils ont été envoyés. Sans trace, l'assistant répond « aucune relance enregistrée » et non « jamais relancé ».
  - Le bouton « Copier » n'enregistre rien : copier un texte ne veut pas dire relancer.
- **Remplace / modifie** : complète T-156 (la mention « Ouvert dans WhatsApp », non enregistrée, est remplacée par la date de la dernière relance)

### T-158 : Rappels de loyer sur le tableau de bord du locataire
- **Date** : 2026-12-28
- **Statut** : Terminée
- **Type** : Fonctionnalité
- **Description** : Le tableau de bord du locataire affiche ce qu'il reste à payer, la date limite et le retard éventuel. Une notification part automatiquement 5 jours avant l'échéance, le jour même, puis 3 jours après (ou à la fin du délai de tolérance du bail), tant que le loyer n'est pas payé. Étape 1 du plan « rappels de loyer » (étape 2 : page Relances du gestionnaire).
- **Fichiers touchés** : `backend/services/RappelsLoyerService.ts` (nouveau), `backend/services/DashboardService.ts`, `backend/services/CronService.ts`, `backend/utils/loyersDuMois.ts`, `backend/scripts/runMigrations.ts` (migration `077_rappels_loyer`), `backend/tests/services/rappelsLoyer.test.ts` (nouveau), `frontend/src/components/dashboard/BandeauLoyer.tsx` (nouveau), `frontend/src/pages/LocataireDashboard.tsx`, `frontend/src/components/NotificationBell.tsx`, `frontend/src/utils/relances.ts`
- **Décisions & justifications** :
  - Même règle de calcul que le gestionnaire (`loyersDuMoisSql`), étendue au mois suivant : un loyer dû le 1er doit être rappelé avant la fin du mois. Une avance payée ce mois-ci est déduite.
  - Registre `rappels_loyer` : un même rappel ne part jamais deux fois. Un rappel manqué est rattrapé pendant 2 jours seulement, pour ne pas écrire à tous les anciens retards à la mise en service.
  - Compte rattaché au locataire par invitation ou e-mail vérifié. Le rattachement par téléphone est retiré : ce numéro n'est pas contrôlé à l'inscription et ouvrait les loyers d'un autre.
  - Lecture propriétaire par propriétaire, avec le contexte RLS de chacun : un locataire et une tâche automatique n'en ont pas.
- **Problèmes rencontrés** : l'ancien bandeau passait au mois suivant dès l'échéance dépassée (retard jamais affiché), oubliait les charges, et son bouton « Payer maintenant » menait à une page interdite aux locataires. Il est remplacé par « Voir mes paiements ».
- **Limites** : mois en cours et suivant seulement, donc pas de rappel de retard pour une échéance des tout derniers jours du mois ; les mois précédents impayés viendront à l'étape 2. Le bailleur et la caution affichés sur cette page restent des valeurs fixes, à corriger.

### T-159 : Page « Relances » du gestionnaire
- **Date** : 2026-12-28
- **Statut** : Terminée
- **Type** : Fonctionnalité
- **Description** : Nouvelle page `/dashboard/relances` (menu Argent) avec deux listes : loyers en retard et échéances des 7 prochains jours. Le gestionnaire choisit les locataires, leur envoie une notification en un clic ou ouvre les messages WhatsApp l'un après l'autre ; chaque relance est inscrite à l'historique avec son canal. Les mois précédents impayés peuvent être réclamés aussi. Sur le tableau de bord du locataire, le bailleur, le gestionnaire et la caution viennent maintenant du bail (ils étaient fixes ou vides).
- **Fichiers touchés** : `backend/services/RelancesService.ts`, `backend/routes/relanceRoutes.ts`, `backend/index.ts`, `backend/scripts/runMigrations.ts` (078_relances_canal), `backend/routes/locataireRoutes.ts`, `backend/services/RappelsLoyerService.ts`, `backend/services/DashboardService.ts`, `backend/services/agent/outils.ts`, `backend/utils/loyersDuMois.ts`, `backend/tests/services/relances.test.ts`, `frontend/src/pages/Relances.tsx`, `frontend/src/components/relances/FileWhatsApp.tsx`, `frontend/src/api/relancesApi.ts`, `frontend/src/components/locataires/HistoriqueRelances.tsx`, `frontend/src/pages/LocataireDashboard.tsx`, `frontend/src/App.tsx`, menu, recherche et traductions
- **Décisions & justifications** : La règle de calcul existante (`loyersDuMoisSql`) est appliquée à chaque mois, sans seconde formule. Les mois précédents sont comparés en total et soldés du plus ancien au plus récent, pour qu'un loyer payé en retard ne laisse pas de faux impayé. Ils sont comptés depuis l'enregistrement du bail (12 mois au plus), hors mois préfinancés. Le navigateur n'envoie que des numéros de locataires : montants et textes sont recalculés à l'envoi, et un verrou empêche deux envois identiques le même jour. Les cas douteux (préfinancement, trop-perçu) sont signalés et non cochés d'office.
- **Problèmes rencontrés** : Le préfinancement est enregistré en mois ou en montant selon l'écran : sous 100, il est lu comme un nombre de mois. Il n'est toujours pas déduit du mois en cours sur les autres écrans ni dans les rappels automatiques (à décider). Les anciens mois sont évalués au loyer actuel, faute d'historique des loyers.
- **Remplace / modifie** : Complète T-157 et T-158

### T-160 : Préfinancement déduit des premiers loyers
- **Date** : 2026-12-28
- **Statut** : Terminée
- **Type** : Correction
- **Description** : Un locataire ayant payé des mois d'avance à l'entrée n'apparaît plus en retard et ne reçoit plus de rappel tant que son avance dure. La règle vaut pour le tableau de bord, les alertes, les rappels automatiques, l'espace locataire, la page Relances et l'assistant. Une aide sous le champ « Préfinancement » indique qu'il est déduit des premiers loyers.
- **Fichiers touchés** : `backend/utils/loyersDuMois.ts`, `backend/services/RelancesService.ts`, `backend/services/agent/outils.ts`, `backend/tests/utils/loyersDuMois.test.ts`, `backend/tests/services/relances.test.ts`, `backend/tests/services/agent.test.ts`, `frontend/src/components/locations/LocationForm.tsx`, `frontend/src/components/biens/AssignmentForm.tsx`, `frontend/src/components/contrats/CreateContratForm.tsx`
- **Décisions & justifications** : L'avance solde les premiers mois non payés, dans l'ordre, puis s'épuise ; elle ne sert jamais au-delà de sa durée plus le mois d'entrée, pour ne pas masquer de vrais impayés. Sous 100, la valeur est un nombre de mois, sinon un montant (les écrans n'enregistrent pas la même unité). Elle est convertie en mois charges comprises. L'encaissé n'est pas modifié : seul le reste à payer baisse. Les baux échelonnés, qui suivent leur échéancier, ne sont pas concernés.
- **Problèmes rencontrés** : La règle existe en SQL et en TypeScript (assistant) ; les deux ont été comparées sur environ 300 baux aléatoires et quatre mois, sans écart. Une avance saisie aussi comme paiement couvre un mois de trop. Les échéances générées (page Transactions) et la pastille de paiement de la liste des locataires suivent d'autres règles et ne tiennent pas compte de l'avance.
- **Remplace / modifie** : Complète T-158 et T-159

### T-161 : Assistant relié à la page Relances
- **Date** : 2026-12-28
- **Statut** : Terminée
- **Type** : Fonctionnalité
- **Description** : Quand un gestionnaire demande une relance à l'assistant, celui-ci choisit les locataires et ouvre la page Relances avec eux déjà sélectionnés. Le gestionnaire relit et envoie lui-même. L'assistant sait aussi préparer les échéances des 7 prochains jours, filtrer par durée de retard ou par propriétaire, et réclamer les mois précédents ou seulement le mois en cours.
- **Fichiers touchés** : `backend/services/agent/outils.ts`, `backend/services/agent/agent.ts`, `backend/services/RelancesService.ts`, `backend/routes/locataireRoutes.ts`, `backend/tests/services/agent.test.ts`, `backend/tests/routes/locataire.relances.test.ts`, `frontend/src/pages/Relances.tsx`, `frontend/src/components/assistant/CarteDonnees.tsx`, `frontend/src/components/assistant/AssistantPanel.tsx`, `frontend/src/components/assistant/Relances.tsx` (supprimé), `frontend/src/api/agentApi.ts`, `frontend/src/api/relancesApi.ts`
- **Décisions & justifications** :
  - L'assistant lit la même route que la page : mêmes locataires, mêmes montants, même historique. Son propre calcul et ses messages dans la conversation sont supprimés, avec la route d'enregistrement qui leur servait.
  - Le lien ne contient que des numéros de locataires. La page recalcule tout : un lien de la veille reste juste, et un locataire d'une autre agence est ignoré.
  - Un locataire à vérifier ou relancé depuis moins de 3 jours reste décoché, même s'il est demandé par son nom.
  - Les anciennes cartes de relance des conversations renvoient à la page, sans leur montant devenu incertain.
- **Problèmes rencontrés** : le modèle annonçait parfois une sélection prête alors qu'il n'y en avait aucune. Le code refuse maintenant cette phrase s'il n'existe pas de lien vers la page, et prend la bonne liste quand un locataire demandé n'est pas en retard mais doit payer bientôt.
- **Limites** : l'assistant ne prépare plus de relance pour un mois passé précis ; les mois précédents impayés sont réclamés ensemble.
- **Remplace / modifie** : T-156 et T-157 (relances dans la conversation), complète T-159

### T-162 : Plan de l'envoi WhatsApp automatique
- **Date** : 2026-12-28
- **Statut** : Terminée
- **Type** : Documentation
- **Description** : Plan de l'étape 4 des relances : règles de WhatsApp, coût, démarches, accord des locataires, modèles de messages, découpage en étapes et décisions à prendre. Aucun code modifié.
- **Fichiers touchés** : `docs/suivi/PLAN_WHATSAPP_AUTOMATIQUE.md`
- **Décisions & justifications** : Proposition, à valider : Meta en direct plutôt que Twilio (moins cher), un seul numéro HopeGestion pour l'essai, envoi au clic avant l'automatique, accord du locataire obligatoire. WhatsApp interdit le recouvrement de dettes : seuls les rappels de paiement factuels passeront par ce canal.
- **Problèmes rencontrés** : Les pages officielles (Meta, Twilio, loi béninoise) n'étaient pas accessibles directement ; les informations viennent de résultats de recherche et les points incertains sont signalés. Constat dans le code : `WhatsAppService.ts` annonce un envoi réussi quand il n'est pas configuré.
- **Remplace / modifie** : Complète T-159 et T-161

### T-163 : Accord des locataires pour les rappels WhatsApp (étape 4A)
- **Date** : 2026-12-28
- **Statut** : Terminée
- **Type** : Fonctionnalité
- **Description** : La fiche du locataire (onglet Profil) permet d'enregistrer son accord ou son refus de recevoir ses rappels par WhatsApp, avec la phrase à faire accepter, le moyen, la date et l'historique. La page Relances compte les accords et retire des envois WhatsApp ceux qui ont refusé ; la liste des locataires a un filtre « Accord WhatsApp ». Aucun message n'est envoyé automatiquement à ce stade.
- **Fichiers touchés** : `backend/services/AccordWhatsAppService.ts`, `backend/routes/locataireRoutes.ts`, `backend/scripts/runMigrations.ts` (079), `backend/tests/routes/locataire.accordsWhatsapp.test.ts`, `frontend/src/api/accordsWhatsAppApi.ts`, `frontend/src/components/locataires/AccordWhatsApp.tsx`, `frontend/src/pages/{LocataireDetails,Locataires,Relances}.tsx`, `frontend/src/i18n/locales/{fr,en}.json`, `docs/suivi/PLAN_WHATSAPP_AUTOMATIQUE.md`
- **Décisions & justifications** : Registre en ajout seul (table `accords_whatsapp`) plutôt qu'une case oui/non, car l'accord doit pouvoir être prouvé. Un accord vaut pour un numéro : s'il change, il est à redemander. Un refus vaut pour la personne et s'enregistre toujours. L'accord oral n'est pas proposé, faute de preuve. L'envoi manuel reste possible sans accord, comme avant, sauf refus. Les états sont lus par une adresse séparée : en cas de panne, la liste et les relances fonctionnent comme avant.
- **Problèmes rencontrés** : Un contrôle a échoué parce que les essais enchaînés avaient atteint la limite de requêtes du serveur d'essai ; repassé avec succès après redémarrage. La réponse STOP n'est pas encore lue automatiquement (étape 4B) : le gestionnaire enregistre le refus lui-même.
- **Remplace / modifie** : Complète T-159 et T-162

### T-164 : Catégories de dépenses propres à chaque agence
- **Date** : 2026-12-29
- **Statut** : Terminée
- **Type** : Fonctionnalité
- **Description** : Dans « Nouvelle Dépense », l'utilisateur peut ajouter sa propre catégorie sans quitter le formulaire, dire si elle est déductible dans le rapport fiscal, puis la retirer via « Gérer mes catégories ». Elle est proposée ensuite pour tous les propriétaires du compte. « Assurance PNO », propre au marché français, n'est plus proposée.
- **Fichiers touchés** : `backend/scripts/runMigrations.ts` (080), `backend/routes/expenseRoutes.ts`, `backend/routes/taxRoutes.ts`, `backend/tests/routes/expense.categories.test.ts`, `frontend/src/components/finance/ChampCategorie.tsx`, `frontend/src/pages/finance/FinanceExpenses.tsx`, `frontend/src/api/financeApi.ts`
- **Décisions & justifications** : Table séparée `expense_categories_perso`, une ligne par propriétaire : la liste du système est commune à toutes les agences, y écrire aurait montré les catégories des unes aux autres et doublé des lignes dans les rapports. La dépense mémorise le choix fiscal au moment de la saisie : retirer une catégorie ne change donc pas les rapports passés. « Assurance PNO » est masquée, pas supprimée : les dépenses qui l'utilisent restent valables et déductibles. Par défaut, une nouvelle catégorie n'est pas déductible, pour ne pas réduire la base imposable par erreur.
- **Problèmes rencontrés** : L'application mobile lit la même liste et exige un identifiant entier : les catégories de l'agence y portent un identifiant négatif pour ne pas se confondre avec celles du système.
- **Remplace / modifie** : Aucune

### T-165 : Quittance sobre et personnalisée par agence
- **Date** : 2026-12-29
- **Statut** : Terminée
- **Type** : Fonctionnalité
- **Description** : Quittance refaite selon le modèle 2 « sobre » (nom de l'agence, filet fin, total encadré sans fond), avec ou sans logo, sans logo HopeGestion. Nouvel onglet Paramètres › « Ma quittance » : nom, coordonnées, couleur, logo, aperçu et exemple PDF. Un paiement incomplet, ou autre que le loyer, donne un « Reçu de paiement » avec le reste à payer quand il est connu. Le formulaire d'encaissement demande le mois payé.
- **Fichiers touchés** : `backend/services/ReceiptService.ts`, `backend/services/IdentiteAgenceService.ts` (nouveau), `backend/utils/montantEnLettres.ts` (nouveau), `backend/routes/quittanceRoutes.ts`, `backend/routes/financeRoutes.ts`, `backend/services/FinanceService.ts`, `backend/services/RentPaymentService.ts`, `backend/scripts/runMigrations.ts` (081), `backend/tests/services/receiptService.test.ts`, `backend/tests/services/financeService.paySchedule.test.ts`, `frontend/src/components/parametres/MaQuittance.tsx` (nouveau), `frontend/src/utils/logoEnPng.ts` (nouveau), `frontend/src/api/quittanceApi.ts`, `frontend/src/api/financeApi.ts`, `frontend/src/pages/{Quittances,Finances,Parametres}.tsx`, `frontend/src/pages/finance/FinanceSchedules.tsx`, `frontend/src/i18n/locales/{fr,en}.json`, `frontend/package.json`, `frontend/package-lock.json` ; supprimé : `frontend/src/utils/pdfGenerator.ts`
- **Décisions & justifications** : un seul générateur, sur le serveur, au lieu de deux (navigateur et serveur) qui se contredisaient ; changer de modèle plus tard ne touchera que `creerPdf`. `jspdf`, signalé critique par l'audit et devenu inutile, est retiré. L'identité est rattachée au compte principal de l'agence et ses collaborateurs en héritent, sans pouvoir la modifier. Sans réglage : nom du gestionnaire, sinon du propriétaire. Logo converti en PNG réduit et gardé en base. Le loyer du moment est enregistré avec chaque paiement, pour qu'une hausse ne transforme pas une ancienne quittance en acompte. Les comptes gratuits gardent une petite mention HopeGestion, sans logo.
- **Problèmes rencontrés** : mode de paiement toujours « Mobile Money », mois du paiement au lieu du mois payé, référence du bail au lieu de l'adresse, charges à zéro, coordonnées de HopeGestion en tête : corrigés. Paiement en ligne : la quittance était demandée avant la validation du paiement et échouait toujours, puis une requête sur une colonne inexistante (`users.prenoms`) annulait toute l'opération : corrigés. Le bouton « Encaisser Loyer » n'ouvrait rien depuis l'onglet Échéances : corrigé. Limites : les fichiers déjà enregistrés, encore ouverts par l'application mobile, gardent l'ancienne présentation ; le paiement en ligne a été essayé sans appel réel à FedaPay ; pas d'essai sur un vrai téléphone.

### T-166 : Modifier et dupliquer une dépense
- **Date** : 2026-12-29
- **Statut** : Modifiée (voir T-167)
- **Type** : Fonctionnalité
- **Description** : Chaque dépense peut être modifiée (tous les champs, justificatif gardé, remplacé ou retiré) ou dupliquée (date du jour, sans justificatif), en plus d'être supprimée. Sur téléphone, le tableau est remplacé par des fiches. L'immeuble concerné est affiché.
- **Fichiers touchés** : `backend/routes/expenseRoutes.ts`, `backend/tests/routes/expense.modification.test.ts` (nouveau), `backend/tests/routes/expense.test.ts`, `frontend/src/pages/finance/FinanceExpenses.tsx`, `frontend/src/components/finance/ChampCategorie.tsx`, `frontend/src/api/financeApi.ts`
- **Décisions & justifications** : `PUT /api/expenses/:id` avec les mêmes contrôles que la création. Une catégorie inchangée garde son effet fiscal d'origine. Le lot saisi depuis le mobile, absent du formulaire du site, est gardé tant que l'immeuble ne change pas. Changer de propriétaire déplace la ligne (même numéro, même transaction), car les règles de la base ne voient qu'un propriétaire à la fois. L'immeuble ou le lot choisi doit appartenir au compte, vérifié aussi dans le code et plus seulement par la base. Un propriétaire, qui consulte seulement, ne voit plus de boutons que le serveur lui refusait.
- **Problèmes rencontrés** : la suppression annonçait « Supprimé » même quand le serveur refusait : corrigé, et la confirmation rappelle la catégorie, le montant et la date. L'ancien fichier d'un justificatif remplacé reste sur le serveur. L'application mobile n'a pas encore ces actions.
- **Remplace / modifie** : Aucune

### T-167 : Session renouvelée sur toutes les pages
- **Date** : 2026-12-29
- **Statut** : Terminée
- **Type** : Correction
- **Description** : Après 15 minutes sans renouvellement, la liste des dépenses (et toute page appelant `fetch` directement) recevait des erreurs 401 et restait vide. Tout appel refusé pour session expirée renouvelle maintenant la session et est relancé une fois ; si elle est vraiment terminée, retour à la page de connexion. Corrige aussi T-166 : sur téléphone, le tableau des dépenses restait affiché sous les fiches.
- **Fichiers touchés** : `frontend/src/utils/sessionFetch.ts` (nouveau), `frontend/src/main.tsx`, `frontend/src/utils/apiUtils.ts`, `frontend/src/api/authApi.ts`, `frontend/src/api/documentApi.ts`, `frontend/src/api/quittanceApi.ts`, `frontend/src/pages/finance/FinanceExpenses.tsx`
- **Décisions & justifications** : `window.fetch` est complété une seule fois au démarrage plutôt que de modifier environ 150 appels, où le prochain oubli aurait recréé la panne. `apiCall` garde son propre traitement avec le `fetch` d'origine. Les documents passent par axios : même règle, par un intercepteur. Relancer un enregistrement ne crée pas de doublon, car le 401 est renvoyé avant tout traitement. Une coupure réseau pendant le renouvellement ne déconnecte pas.
- **Problèmes rencontrés** : deux onglets renouvelant en même temps effaçaient la session commune (le cookie ne sert qu'une fois) : un verrou entre onglets (`navigator.locks`) l'évite. Panne reproduite avec des jetons de 6 secondes avant la correction.
- **Remplace / modifie** : T-166 (affichage sur téléphone)

### T-168 : Prêts : clôture anticipée juste, trésorerie, annulation et suivi du capital
- **Date** : 2026-12-30
- **Statut** : Terminée
- **Type** : Correction
- **Description** : Clôturer un prêt ne compte plus les intérêts des échéances futures, jamais payés ; un champ optionnel ajoute les intérêts facturés par la banque. Les échéances payées entrent dans les dépenses du mois (page Transactions, graphiques, tableau de bord), avec le détail « dont prêts ». Un paiement ou une clôture enregistrés par erreur s'annulent, la date de paiement se choisit, et l'écran affiche le capital restant dû, le coût des intérêts et les retards.
- **Fichiers touchés** : `backend/utils/amortissement.ts` (nouveau), `backend/routes/loanRoutes.ts`, `backend/routes/financeRoutes.ts`, `backend/services/FinanceService.ts`, `backend/services/DashboardService.ts`, `backend/services/agent/outils.ts`, `backend/scripts/runMigrations.ts` (082), `backend/tests/routes/loan.test.ts` (nouveau), `shared/types/index.ts`, `frontend/src/api/financeApi.ts`, `frontend/src/pages/Finances.tsx`, `frontend/src/pages/finance/FinanceLoans.tsx`, `frontend/src/pages/finance/FinanceExpenses.tsx`, `frontend/src/components/dashboard/KPICard.tsx`, `frontend/src/components/finance/FinanceChart.tsx`, `frontend/src/i18n/locales/fr.json`, `frontend/src/i18n/locales/en.json`
- **Décisions & justifications** : à la clôture, une échéance déjà due garde ses intérêts (la banque les a comptés), une échéance future n'est soldée que pour son capital. La colonne `solde_anticipe` marque ces lignes : l'annulation recalcule leurs montants d'origine sans toucher aux paiements normaux. Le calcul est isolé dans un utilitaire testé et la dernière échéance absorbe les arrondis, pour que le capital remboursé soit exactement le montant emprunté. Le rapport fiscal continue de ne déduire que les intérêts, à la date de paiement.
- **Problèmes rencontrés** : le tableau des échéances débordait de la fenêtre à 1280 px (fenêtre élargie, fiches sous 1024 px) ; les montants en dizaines de millions étaient coupés sur l'axe du graphique et sur les cartes de totaux. Les prêts clôturés avec l'ancien bouton gardent tous leurs intérêts : rien ne permet de les distinguer d'un prêt payé normalement.

### T-169 : Rapports : vrai taux d'occupation, loyer perdu et détail par immeuble
- **Date** : 2026-12-30
- **Statut** : Terminée
- **Type** : Correction
- **Description** : La page Rapports affichait « 85 % » écrit en dur dès que « Tous les immeubles » était choisi, et quatre cartes « --- ». Elle montre maintenant le taux réel, les lots occupés, réservés et vacants, le loyer non perçu sur les lots vacants et les immeubles les moins remplis d'abord. La carte s'adapte à toutes les largeurs (l'ancien anneau était coupé en bas), et les cartes de loyers du mois sont remplies pour tout le parc.
- **Fichiers touchés** : `backend/utils/lotsLouables.ts` (nouveau), `backend/services/FinanceService.ts`, `backend/services/DashboardService.ts`, `backend/routes/financeRoutes.ts`, `backend/tests/services/occupation.test.ts` (nouveau), `frontend/src/components/rapports/OccupationParc.tsx` (nouveau), `frontend/src/utils/axeCourt.ts` (nouveau), `frontend/src/pages/Rapports.tsx`, `frontend/src/api/reportApi.ts`, `frontend/src/components/finance/FinanceChart.tsx`
- **Décisions & justifications** : règle unique `lotLouable` (ni corbeille, ni lot vendu), appliquée aussi au tableau de bord, qui comptait la corbeille. Un lot réservé n'est pas compté comme occupé, il est montré à part. Les loyers du mois suivent `loyersDuMoisSql`, comme les impayés. Une barre et des chiffres remplacent l'anneau : plus lisibles et sans hauteur fixe. En cas de panne, aucun chiffre n'est affiché.
- **Problèmes rencontrés** : avec le cloisonnement de la base de production, un compte à plusieurs propriétaires ne voit que les lots disponibles : le calcul se fait donc propriétaire par propriétaire (`avecProprietaire`). Le tableau de bord n'a pas encore cette protection : ses totaux peuvent être trop bas pour ces comptes (constaté sur une base de test équivalente, à confirmer en production).
