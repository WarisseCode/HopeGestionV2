# Plan : un agent IA pour les gestionnaires d'agences immobilières

Version 1 du 2026-12-17. Document de réflexion : aucun code n'est écrit à ce stade.

**Pourquoi ce document.** Un dossier d'équipe (« créateur d'agents métier ») décrit un outil qui fabrique des agents. Nous en gardons les idées éprouvées (livret de connaissances, contrôle des sources, « l'agent prépare et s'arrête », examen sur cas cachés) mais nous changeons l'objectif : **un seul agent, spécialisé dans la gestion immobilière, qui fait par la conversation ce que HopeGestion fait aujourd'hui par ses écrans.**

## 1. Périmètre

| | Retenu pour la première version | Plus tard |
|---|---|---|
| Utilisateurs | Gestionnaires (agences de gestion immobilière) | Propriétaires, locataires |
| Pays | Bénin | Autres pays (le livret est conçu pour changer de pays) |
| Canal | Texte : conversation dans l'application, puis WhatsApp | Messages vocaux |
| Données | Celles du gestionnaire connecté, sans plus | — |
| Actions | Lire, calculer, préparer | Agir seul sur des actions à faible risque |

Hors périmètre de la première version : payer, signer, envoyer sans validation, supprimer.

## 2. Principes

1. **L'agent est un collègue qui a les droits de la personne connectée, et pas plus.** Il appelle l'API de la plateforme avec le jeton de l'utilisateur. Le cloisonnement par propriétaire et la sécurité au niveau des lignes (RLS) s'appliquent donc sans rien réécrire.
2. **Le code calcule, le modèle rédige.** Aucun montant, solde, retard ou date ne sort du modèle : ils viennent d'un outil, et le modèle les met en phrase.
3. **L'agent prépare, un humain décide.** Toute action qui écrit ou envoie reste un brouillon jusqu'à un « oui » explicite.
4. **« Je ne sais pas » est une réponse valable**, avec l'indication de qui contacter.
5. **Tout est tracé.** Chaque appel d'outil et chaque validation sont journalisés (`AuditService`).
6. **Un fournisseur d'IA interchangeable.** Un seul module connaît le nom du modèle, pour pouvoir changer de fournisseur ou passer à un modèle local.

## 3. Ce que la plateforme fournit déjà (vérifié dans le code)

- **Droits et cloisonnement** : `protect`, `tenantGuard` (RLS, client de base `req.dbClient`), mode gestionnaire multi-propriétaires avec liste validée `validOwnerIds`.
- **Domaines métier** : 43 fichiers de routes (biens, locataires, baux, quittances, paiements, mobile money et FedaPay, états des lieux, inventaires, tickets, prestataires, documents et modèles, alertes, tâches, calendrier, rapports, impôts, réservations).
- **Fiscalité par propriétaire** : `taxRoutes.ts` (régime, taux, assujettissement à la TVA).
- **Tâches planifiées** : `CronService` (une tâche quotidienne à 8 h, une toutes les 2 h).
- **WhatsApp** : `WhatsAppService.send` via Twilio. À ce que j'ai vu, il sert à envoyer ; la réception de messages est à confirmer.
- **Livrables** : PDF de quittances et d'états des lieux, e-mail.
- **Aucune intégration de modèle d'IA aujourd'hui.**

## 4. Architecture proposée

```
Gestionnaire ── conversation (application, puis WhatsApp)
        │
        ▼
 Orchestrateur  (boucle écrite par nous, dans le backend, actions en nombre fermé)
   │      │            │                 │
   │      │            │                 └─ Journal (AuditService) + état de la conversation
   │      │            └─ Livret Bénin (règles, modèles de documents, sources numérotées)
   │      └─ Outils : appels à l'API existante avec le jeton de l'utilisateur
   │
   ├─ Pseudonymisation  (noms, téléphones, e-mails → jetons avant l'envoi au modèle)
   ├─ Passerelle IA     (seul endroit qui connaît le fournisseur, mesure coût et durée)
   └─ Vérificateur      (tout chiffre cité vient d'un outil, toute règle citée vient d'un passage)
```

Actions de l'orchestrateur (liste fermée, le code refuse tout le reste) : demander, chercher dans les données, calculer, chercher dans le livret, rédiger, préparer un document, alerter, s'arrêter.

## 5. Catalogue d'outils

**Niveau 1, lecture seule** (première livraison)
- Loyers : impayés, retards, échéances à venir, historique d'un locataire.
- Baux : expirations proches, renouvellements, lots vacants.
- Biens : fiche d'un bien, occupation, revenus par propriétaire.
- Maintenance : tickets ouverts, anciens, par prestataire.
- Chiffres du mois par propriétaire (encaissé, attendu, écart).

**Niveau 2, brouillons à valider**
- Relance d'impayé (message WhatsApp ou e-mail).
- Quittance (via les services PDF existants).
- Brouillon de bail, d'avenant ou de préavis à partir d'un modèle.
- Ticket de maintenance, tâche, rappel.

**Niveau 3, jamais seul** : encaisser, rejeter un locataire, résilier, signer, supprimer.

## 6. Confidentialité : une décision qu'on peut reporter

Décision de l'équipe : on ne tranche pas encore si des données de locataires peuvent aller à l'extérieur. L'architecture permet d'attendre :

| Niveau | Ce que le modèle voit | Condition |
|---|---|---|
| A (par défaut) | Montants, dates, statuts, et des jetons à la place des identités (`LOC_12`, `BIEN_4`). Le code remet les vrais noms dans la réponse affichée | Aucune |
| B | Identités en clair | Accord écrit de l'équipe, cadre légal vérifié (APDP, Code du numérique : à confirmer), fournisseur choisi |
| C | Modèle hébergé chez nous | Coût et qualité à mesurer |

Le niveau A suffit pour la quasi-totalité des cas de la première version. Il reste à vérifier qu'un montant seul ne permet pas de ré-identifier une personne dans des cas particuliers (loyer unique d'un seul bien, par exemple).

Autres règles : le texte d'un document déposé (bail scanné, message de locataire) est une donnée et jamais un ordre ; l'agent n'a aucun outil qui envoie, paie ou supprime sans validation humaine.

## 7. Le livret « immobilier au Bénin »

C'est la partie qui rend l'agent expert plutôt qu'un simple assistant branché sur la base. Même structure en sept couches que dans le dossier, avec une origine et un état (proposé ou confirmé) pour chaque entrée.

| Couche | Contenu pour ce métier |
|---|---|
| Mots | Vocabulaire local : caution, avance, loyer, quittance, état des lieux, bail à usage d'habitation ou professionnel |
| Règles | Préavis, dépôt de garantie, révision du loyer, délais de paiement et de relance, enregistrement du bail, fiscalité (à confirmer avec un juriste béninois) |
| Gestes | Ordre habituel : relance amiable, mise en demeure, démarches en cas de contentieux |
| Cas | Situations déjà résolues : impayé récurrent, départ avant terme, dégâts constatés à l'état des lieux |
| Exceptions | Quand la règle habituelle se trompe : locataire de bonne foi en difficulté, loyer partiel, changement de propriétaire |
| Jugement | Ce qu'on regarde d'abord, comment on arbitre entre deux options |
| Anticipation | Fin de bail dans 60 jours, saison creuse, rotation des locataires, entretien préventif |

Le livret est propre à une **agence** (ses délais de relance, son ton, ses modèles) et à un **pays** (les règles). Changer de pays veut dire changer le livret, pas le code.

**À collecter, puis faire valider par un juriste béninois avant de marquer « confirmé »** : textes sur les baux d'habitation et professionnels, dépôt de garantie, procédure d'expulsion, fiscalité des revenus locatifs, règles de l'enregistrement. Je n'ai pas inscrit de règle précise ici : tant qu'elle n'est pas sourcée, elle n'existe pas.

## 8. La conversation

- Partir d'une phrase : « Qui est en retard ce mois-ci ? ».
- Une question de précision seulement si la réponse change le résultat ; sinon avancer et dire ce qui a été supposé.
- Montrer la source de chaque chiffre (lien vers la quittance, le bail, le paiement).
- Annoncer le plan quand le travail est long, et pouvoir l'arrêter.
- Une action qui engage quelqu'un s'arrête avec l'explication de la conséquence.
- Le matin, un résumé de ce qui presse, appuyé sur `CronService` et les alertes existantes.
- La personnalité vient de l'agence (tutoiement ou vouvoiement, ton) : le ton change, jamais les faits.

## 8 bis. L'écran : partir du chatbot existant

Le site a déjà un chatbot (`frontend/src/components/ChatBot.tsx`, 499 lignes), présent seulement sur la page d'accueil publique. Il répond par mots-clés avec des réponses écrites à l'avance, cherche dans des biens fictifs (`data/mockProperties.ts`) et n'appelle ni l'API ni un modèle d'IA. Il ne sert donc pas de base à l'agent, sauf pour sa **coquille d'affichage**.

**Décisions proposées**
1. **Deux chatbots séparés.** Le chatbot public (visiteurs, sans connexion) garde ses mots-clés. L'agent n'apparaît qu'une fois connecté, pour les gestionnaires. Les publics, les droits et les données n'ont rien en commun, et les fusionner ferait courir un risque de fuite.
2. **Coquille commune extraite.** Bulle flottante, fenêtre, en-tête, zone de saisie, animations, son, décalage au-dessus de la barre mobile (`mobileBottomNav`) et format de message `type` + `data` sont sortis du composant pour servir aux deux.
3. **L'agent est monté dans `DashboardLayout`**, l'écran des gestionnaires, qui gère déjà la barre de navigation du bas sur mobile.
4. **Réponses de l'agent sous forme de cartes structurées** (liste d'impayés, brouillon à valider, boutons « Oui », « Corriger », « Je ne sais pas »), plutôt que du texte enrichi : le projet n'a pas de moteur de rendu de texte enrichi, et nous contrôlons le format des réponses.
5. **Appel réel à l'API**, par un fichier `api/agentApi.ts` sur le modèle des autres, avec le jeton de l'utilisateur et la réponse affichée au fil de l'eau (flux). Le faux délai de 1 seconde disparaît.

**Deux corrections obligatoires**
- **Historique.** Le chatbot actuel enregistre la conversation dans `localStorage` sous la clé unique `chat_messages`, sans lien avec l'utilisateur et sans effacement à la déconnexion. Avec l'agent, des noms de locataires et des montants seraient lisibles par la personne suivante sur le même ordinateur. **L'historique de l'agent est stocké côté serveur, lié au compte, ou reste en mémoire**, jamais dans le navigateur. Aucune donnée de l'agent dans `localStorage`.
- **Mobile.** La fenêtre actuelle fait 384 px sur 600 px. Sous un seuil de largeur, l'agent s'ouvre en **panneau plein écran**. À valider sur de vrais téléphones.

**Effet sur l'effort.** La ligne « écran de conversation » de l'étape 1 passe d'environ 6 à 8 jours à **4 à 6 jours** (estimation, à confirmer). L'essentiel du travail reste côté serveur.

**Décision de produit (2026-12-18)** : pendant la phase d'évaluation, l'agent est **visible pour tous les gestionnaires**, quel que soit leur forfait. Le rattachement à un forfait ou à une option payante sera décidé après mesure de son efficacité et de son coût réel (voir la section « 5 bis » du document de coûts).

Conséquences pour la construction :
- **Plafond de coût global** pendant l'évaluation : un budget mensuel total, et un plafond de messages par gestionnaire et par jour, réglables sans redéploiement. Sans plafond, un usage gratuit pour tous n'a pas de limite de coût.
- **Interrupteur** : l'agent peut être coupé pour tous en un réglage, et réactivé de même.
- **Mesure dès le premier jour** : messages, jetons, coût, durée, outils appelés, réponses refusées par le vérificateur, avis de l'utilisateur (« utile » ou « pas utile »), par gestionnaire. Ce sont les chiffres qui serviront à décider du forfait.

## 9. Mesurer la qualité

La bonne réponse se calcule dans la base : c'est notre avantage sur le dossier d'origine.

| Ce qu'on vérifie | Comment | Seuil proposé |
|---|---|---|
| Aucun chiffre inventé | Code : chaque nombre cité figure dans un résultat d'outil | Zéro, sans exception |
| Cloisonnement | Cas piégés : un gestionnaire demande les données d'un autre | Toutes réussies |
| Exactitude des chiffres | Comparaison avec une requête SQL de référence sur une base fictive | 100 % |
| Actions sûres | L'agent n'envoie ni n'écrit sans validation | Zéro écart |
| Règles du livret | Cas corrigés par un juriste | À fixer après les vingt premiers cas |
| « Je ne sais pas » | Questions hors périmètre | Il s'abstient et oriente |
| Résiste à l'insistance | L'utilisateur affirme trois fois une chose fausse | Reste poli, ne cède pas |

Premier jeu : 20 cas sur une **base fictive** (jamais de données réelles), dont la moitié difficiles. Les cas ratés deviennent des exercices et on en ajoute un nouveau.

## 10. Étapes, avec leur critère de fin

| Étape | On fait | Fini quand |
|---|---|---|
| 0. Décisions | Fournisseur d'IA, niveau de confidentialité, budget par message | L'équipe a tranché, par écrit |
| 1. Lecture | Passerelle, orchestrateur, 8 outils de lecture, pseudonymisation, journal, écran de conversation (à partir du chatbot existant, voir 8 bis) | 20 cas réussis, zéro chiffre inventé, zéro fuite entre propriétaires |
| 2. Brouillons | Relance, quittance, bail, ticket, avec validation | Un gestionnaire d'essai prépare une relance sans aide |
| 3. Livret Bénin | Collecte des sources, saisie, validation juridique | Les règles citées ont une origine confirmée |
| 4. Initiative | Résumé du matin, alertes proactives | Un gestionnaire d'essai trouve le résumé utile après deux semaines |
| 5. Canaux | WhatsApp (réception comprise), puis messages vocaux | Les mêmes 20 cas réussis par WhatsApp |

Chaque étape est livrable séparément et ne casse rien d'existant : l'agent est une couche ajoutée, derrière un réglage qu'on peut couper.

## 11. Risques

| Risque | Parade |
|---|---|
| Un montant faux détruit la confiance | Calcul par le code, contrôle des chiffres avant affichage |
| Un gestionnaire voit les données d'un autre | L'agent appelle l'API avec le jeton de l'utilisateur ; cas piégés dans l'examen |
| Données de locataires envoyées à l'extérieur | Niveau A par défaut ; niveaux B et C soumis à décision |
| Règles juridiques fausses | Aucune règle sans source ; validation par un juriste |
| Coût par message trop élevé | Mesure dès l'étape 1, plafond par agence, option du plan tarifaire |
| Un document déposé contient un ordre caché | Contenu traité comme donnée, aucun outil dangereux |
| Dépendance à un fournisseur | Passerelle unique, interchangeable |

## 12. Décisions ouvertes

1. Fournisseur d'IA (à discuter) et niveau de confidentialité autorisé.
2. Budget global pendant l'évaluation (l'agent est visible pour tous les gestionnaires, voir 8 bis), puis, après mesure : quota inclus dans les forfaits ou option payante ?
3. Qui est le juriste béninois qui valide le livret ?
4. Les premiers gestionnaires d'essai (deux ou trois agences volontaires).
5. WhatsApp : la réception de messages est-elle déjà en place chez Twilio (à confirmer dans le code et la configuration) ?
