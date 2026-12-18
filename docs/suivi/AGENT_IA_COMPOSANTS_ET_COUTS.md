# Agent IA pour gestionnaires : composants, coûts, base du cahier des charges

Version 1 du 2026-12-17. Complète `PLAN_AGENT_IA_GESTIONNAIRE.md`. Document destiné à être discuté avec le CTO.

**À lire avant les chiffres.** Les prix des fournisseurs d'IA, de WhatsApp et de transcription changent souvent, et je n'ai pas pu les consulter en direct. Les montants ci-dessous sont donc :
- des **quantités** (jetons par message, jours de travail), que nous mesurerons à l'étape 1 ;
- des **fourchettes de prix unitaires** données comme ordres de grandeur, à remplacer par la grille du fournisseur retenu.

Chaque chiffre est une hypothèse écrite, pas une mesure.

## 1. Composants

### 1.1 Ce qui existe et se réutilise (vérifié dans le code)

| Composant | Rôle pour l'agent | Remarque |
|---|---|---|
| API Express 5 + TypeScript | Porte l'orchestrateur et les outils | Aucune nouvelle plateforme à installer |
| PostgreSQL 16, RLS, `tenantGuard` | Source unique des données ; cloisonnement par propriétaire | Les outils de l'agent passent par la même chaîne de sécurité que les écrans |
| Authentification par jeton, rôles | L'agent hérite des droits de l'utilisateur | Pas de compte « robot » avec des droits élargis |
| `AuditService` | Journal des actions de l'agent | À étendre : outil appelé, validation humaine |
| `CronService` (node-cron) | Résumé du matin, rappels | Déjà une tâche à 8 h |
| `WhatsAppService` (Twilio) | Envoi de messages | Réception à confirmer (voir 1.2) |
| Services PDF (pdfkit), `exceljs`, `nodemailer` | Livrables : quittances, états, e-mails | |
| Forfaits (`subscription_plans`, `subscriptionLimits`) | Place naturelle d'un quota « messages agent » par forfait | Les prix des forfaits sont en base : à relever pour comparer au coût |
| FedaPay, mobile money | Paiements, pas d'impact direct | L'agent ne paie jamais |
| Stockage objet (client S3), fichiers signés | Documents joints | |
| Application web React, application mobile Flutter | Écran de conversation | Même API pour les deux |

### 1.2 Ce qui est à construire

| # | Composant | Ce qu'il fait | Difficulté |
|---|---|---|---|
| 1 | **Passerelle IA** | Seul module qui connaît le fournisseur. Mesure jetons, durée, coût. Gère les erreurs et les relances | Faible |
| 2 | **Orchestrateur** | Boucle : comprendre, choisir un outil, exécuter, répondre. Liste d'actions fermée | Moyenne |
| 3 | **Registre d'outils** | Chaque outil = un appel à une route existante, avec ses paramètres validés | Moyenne (volume) |
| 4 | **Pseudonymisation** | Remplace noms, téléphones, e-mails par des jetons avant l'envoi ; les remet à l'affichage | Moyenne (cas limites) |
| 5 | **Vérificateur** | Refuse tout chiffre ou toute règle qui ne vient pas d'un outil ou d'un passage du livret | Moyenne |
| 6 | **Livret** | Règles du Bénin, modèles de documents, préférences d'agence, avec source et état | Faible en code, forte en contenu |
| 7 | **Stockage des conversations** | Tables conversations, messages, brouillons d'actions | Faible |
| 8 | **Usage et quotas** | Jetons et coût par agence, plafonds, coupure | Faible |
| 9 | **Écran de conversation** | Web responsive (puis mobile) avec réponses affichées au fil de l'eau. Part de la coquille du chatbot existant (voir `PLAN_AGENT_IA_GESTIONNAIRE.md`, section 8 bis) ; historique côté serveur | Moyenne à faible |
| 10 | **Réception WhatsApp** | Point d'entrée Twilio, reconnaissance de l'agence par son numéro | Moyenne |
| 11 | **Transcription vocale** | Message vocal vers texte (plus tard) | Faible (service externe) |
| 12 | **Banque de tests et évaluation** | 20 cas sur base fictive, rejouables à chaque changement | Moyenne |

### 1.3 Choix techniques à trancher avec le CTO

| Sujet | Proposition de départ | Alternative | Pourquoi |
|---|---|---|---|
| Appel au modèle | SDK officiel du fournisseur, derrière la passerelle | `axios` (déjà installé) | Le SDK gère appels d'outils et réponses structurées |
| Appels d'outils | Fonction native du modèle, avec paramètres validés côté serveur | Analyse de texte libre | Plus fiable ; le serveur refuse tout appel hors liste |
| Réponses au fil de l'eau | Flux SSE | Réponse complète en fin | Une réponse peut durer plusieurs secondes ; sans flux l'écran paraît figé |
| État de conversation | **PostgreSQL**, jamais en mémoire | Redis | Le cache actuel (`utils/cache.ts`) est en mémoire d'un seul processus : il serait perdu à chaque redémarrage et non partagé |
| Recherche dans le livret | Recherche plein texte de PostgreSQL (configuration française) | Base vectorielle | Quelques centaines de passages suffisent ; on ajoute une brique seulement si l'examen l'exige |
| Tâches longues | `node-cron` et processus actuel | File de tâches dédiée | Suffisant tant que le volume est faible |
| Délais nginx | Allonger la lecture pour la route de l'agent | — | Les délais par défaut peuvent couper une longue réponse |
| Secrets | Variables d'environnement sur le VPS, jamais dans le dépôt | Gestionnaire de secrets | Règle déjà en vigueur |
| Limite de débit | Quota propre à l'agent, en plus de `apiLimiter` | — | Le coût est proportionnel au nombre de messages |

## 2. Hypothèses de volume (à mesurer à l'étape 1)

**Un message d'utilisateur** déclenche en moyenne 2 appels au modèle (un pour choisir l'outil, un pour rédiger) :
- environ **12 000 jetons en entrée** au total : consignes et définitions d'outils (~4 000, réutilisables), historique (~1 000 à 4 000), résultats d'outils (~1 000 à 3 000) ;
- environ **800 jetons en sortie**.

**Usage mensuel par agence** (22 jours ouvrés, plus 1 résumé du matin par jour compté comme 3 messages) :

| Profil | Messages par jour | Messages par mois, résumé compris |
|---|---|---|
| Léger | 5 | 200 |
| Normal | 20 | 530 |
| Intensif | 60 | 1 410 |

## 3. Coût de l'IA, le poste variable principal

Coût d'un message = 12 000 × prix d'entrée + 800 × prix de sortie (prix par million de jetons).

Trois niveaux de modèle **illustratifs** (prix en USD par million de jetons : entrée / sortie), à remplacer par la grille réelle :

| Niveau | Entrée / sortie | Coût d'un message |
|---|---|---|
| Petit | 1 / 5 | 0,016 USD |
| Moyen | 3 / 15 | 0,048 USD |
| Grand | 15 / 75 | 0,24 USD |

Coût mensuel par agence, en USD (1 USD ≈ 600 FCFA, à vérifier) :

| Profil | Petit | Moyen | Grand |
|---|---|---|---|
| Léger (200 msg) | 3,2 | 9,6 | 48 |
| Normal (530 msg) | 8,5 | 25 (≈ 15 000 FCFA) | 127 |
| Intensif (1 410 msg) | 23 | 68 | 338 |

**Lecture.** Le choix du niveau de modèle pèse beaucoup plus que le volume. Un seul grand modèle pour tout rendrait l'agent cher.

**Leviers pour réduire :**
1. **Aiguillage** : un petit modèle pour les questions simples (impayés, échéances), un plus grand seulement pour les conseils et les rédactions délicates.
2. **Réutilisation des consignes** (cache de prompt chez les fournisseurs qui l'offrent) : les ~4 000 jetons de consignes sont répétés à chaque appel.
3. **Résultats d'outils courts** : renvoyer les 10 lignes utiles, pas 200.
4. **Plafond par forfait** : quota mensuel de messages, coupé à l'atteinte.
5. **Résumé du matin calculé par le code**, le modèle ne faisant que la mise en phrases.

## 4. Autres coûts récurrents

| Poste | Hypothèse | Ordre de grandeur (à vérifier) |
|---|---|---|
| **WhatsApp** (étape 5) | Les messages envoyés par l'agence hors fenêtre de 24 h passent par des modèles de messages facturés à l'unité ; les réponses à l'utilisateur dans la fenêtre de 24 h sont en principe moins chères. Le prix dépend du pays | Relever la grille Twilio et Meta pour le Bénin avant tout chiffrage |
| **Transcription vocale** (étape 5) | Prix à la minute audio | Souvent bien en dessous de 0,01 USD la minute pour les services courants, à confirmer |
| **Hébergement** | La documentation de déploiement décrit un VPS de 2 vCPU et 2 Go (**à confirmer** : ce n'est peut-être plus la machine réelle). L'agent attend surtout l'API du fournisseur, donc consomme peu de calcul | Probablement aucun surcoût au début ; à surveiller sur la mémoire et le nombre de connexions ouvertes |
| **Base de données** | Quelques tables de plus, texte seulement | Négligeable |
| **Supervision** | Journaux de jetons et de coûts, alerte de dépassement | Quelques jours de développement, pas de service payant obligatoire |

## 5. Coût de construction

Estimations en **jours de travail** d'un développeur full-stack expérimenté, **sans prendre en compte la relecture** : ce sont mes estimations, à contester par le CTO. Multiplier par le coût journalier de l'équipe.

| Étape (voir le plan) | Contenu | Jours |
|---|---|---|
| 0. Décisions et cahier des charges | Fournisseur, confidentialité, budget, spécifications | 3 à 5 |
| 1. Lecture seule | Passerelle, orchestrateur, 8 outils, pseudonymisation, vérificateur, journal et quotas, écran web (réutilise le chatbot : 4 à 6 jours au lieu de 6 à 8), banque de 20 cas, revue de sécurité | 33 à 53 |
| 2. Brouillons à valider | Relance, quittance, bail, ticket, circuit de validation | 15 à 25 |
| 3. Livret Bénin | Saisie, versions, état « proposé » ou « confirmé », import des sources | 8 à 12 |
| 4. Initiative | Résumé du matin, alertes | 5 à 8 |
| 5. Canaux | Réception WhatsApp ; puis voix | 8 à 12, puis 5 à 8 |
| Option : écran mobile Flutter | Conversation dans l'application mobile | 8 à 12 |
| **Total sans l'option mobile** | | **environ 78 à 128** |

**Hors développement :**
- **Juriste béninois** pour valider le livret : devis à demander (temps et honoraires).
- **Collecte des sources** juridiques et fiscales : plusieurs jours de recherche.
- **Agences d'essai** : temps d'accompagnement (2 à 3 agences).
- **Jetons de développement et de tests** : 20 cas × 5 échanges × 10 rejeux ≈ 1 000 messages par cycle complet, soit environ 16 USD avec un petit modèle, 48 USD avec un moyen, 240 USD avec un grand. Prévoir **100 à 500 USD** pour l'étape 1, selon le modèle.

## 5 bis. Coût de l'agent comparé aux forfaits actuels

**Source : valeurs d'origine des migrations (`backend/scripts/runMigrations.ts`), table `plans`, la seule utilisée par l'application.** Les prix réellement en vigueur sur le VPS ont pu être modifiés depuis l'administration : **à vérifier dans la base de production** avant toute décision. L'ancienne table `subscription_plans` (Pro à 15 000, Entreprise à 45 000) n'est plus lue par les routes.

| Forfait | Prix mensuel | Limites | Mention |
|---|---|---|---|
| Gratuit | 0 FCFA | 3 biens, 5 locataires | |
| Professionnel | 15 000 FCFA | 20 biens, 50 locataires | « Rapports avancés, support prioritaire » |
| Entreprise | 50 000 FCFA | Illimité | « Multi-agences, API, support dédié » |

Part du prix consommée par l'agent (1 USD ≈ 600 FCFA, usage « normal » de 530 messages par mois, sauf mention) :

| Niveau de modèle | Coût mensuel | Sur le forfait Pro (15 000) | Sur le forfait Entreprise (50 000) |
|---|---|---|---|
| Petit, normal | ≈ 5 100 FCFA | 34 % | 10 % |
| Moyen, normal | ≈ 15 000 FCFA | **100 %** | 30 % |
| Moyen, intensif (1 410 msg) | ≈ 40 600 FCFA | 270 % | 81 % |
| Grand, normal | ≈ 76 000 FCFA | 510 % | **152 %** |

**Conclusion pour la décision.**
- Un agent à usage libre ne peut pas être offert dans le forfait Pro : avec un modèle moyen, il absorberait tout le prix, et un usage intensif serait déficitaire. Avec un grand modèle, même le forfait Entreprise serait déficitaire.
- Deux options tiennent : **un quota de messages par forfait** (par exemple 100 messages par mois dans le Pro, soit environ 2 900 FCFA avec un modèle moyen ou 960 FCFA avec un petit ; plus dans l'Entreprise), ou **une option payante** vendue en plus du forfait, avec paliers de messages.
- Dans les deux cas, l'aiguillage vers un petit modèle pour les questions simples (levier 1 de la section 3) est ce qui rend le modèle économique viable.
- Le quota se range naturellement dans `plans` (nouvelle colonne) et se contrôle dans `subscriptionLimits.ts`, comme les limites de biens et de locataires.

## 6. Ce qui ne coûte rien de plus

Le cloisonnement par propriétaire, la RLS, l'audit, les PDF, les e-mails, les forfaits, les paiements : tout cela existe. L'agent s'y branche sans le réécrire. C'est l'essentiel de l'économie du projet.

## 7. Plan proposé pour le cahier des charges

1. Contexte et objectif (reprendre la section 1 du plan).
2. Utilisateurs et cas d'usage (gestionnaires d'agences au Bénin).
3. Périmètre : inclus, exclus, évolutions.
4. Exigences fonctionnelles : catalogue d'outils (niveaux 1, 2, 3).
5. Exigences de sécurité : droits hérités, cloisonnement, pseudonymisation, journal, brouillons.
6. Exigences de qualité : seuils du tableau « Mesurer la qualité » du plan.
7. Architecture et composants (section 1 ci-dessus).
8. Exigences non fonctionnelles : délais de réponse, disponibilité, coût maximal par message et par agence.
9. Données et conformité : niveaux A, B, C ; cadre légal (APDP, Code du numérique : à confirmer).
10. Plan de livraison : étapes 0 à 5, critères de fin.
11. Budget : sections 3 à 5.
12. Risques et décisions ouvertes.

## 8. Questions à poser au CTO

1. Quel fournisseur d'IA et quel niveau de modèle pour chaque type de question ?
2. Où est hébergé le modèle, et quelles garanties sur la conservation des données envoyées ?
3. Faut-il prévoir dès le départ la possibilité d'un modèle hébergé chez nous ?
4. La machine de production actuelle peut-elle tenir les connexions longues (flux) ? Quelle est sa taille réelle ?
5. Souhaite-t-il un état de conversation hors du processus Node (PostgreSQL, ou Redis) ?
6. Quel plafond de coût par agence et par mois, et l'agent est-il inclus dans les forfaits ou en option ?
7. Qui valide les règles juridiques et fiscales ?
8. Réception WhatsApp : le numéro et le modèle de messages sont-ils déjà configurés chez Twilio ?
9. Quel niveau de confidentialité accepte-t-on au départ (A seulement, ou B) ?
10. Quelle équipe, quel calendrier, et qui relit le code de l'agent ?
