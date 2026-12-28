# Plan : envoi automatique des rappels de loyer par WhatsApp

Version 1 du 2026-12-28. Document de réflexion : aucun code n'est écrit à ce stade.

**Pourquoi ce document.** Aujourd'hui, le gestionnaire ouvre et envoie chaque message WhatsApp lui-même. Pour 50 locataires, c'est long. L'envoi automatique est possible, mais il dépend de Meta (la société propriétaire de WhatsApp), coûte de l'argent et engage la responsabilité de HopeGestion. Mieux vaut décider avant de coder.

**Fiabilité des informations.** Les pages de Meta, de Twilio et de la loi béninoise n'ont pas pu être ouvertes directement depuis l'environnement de travail : les informations viennent de résultats de recherche consultés le 2026-12-28. Les points marqués « (à confirmer) » sont à vérifier avant de s'engager.

## 1. Recommandation

1. Passer **directement par Meta** (« WhatsApp Cloud API »), sans Twilio.
2. Commencer avec **un seul numéro, celui de HopeGestion**, et 2 ou 3 agences volontaires. Chaque message nomme l'agence et donne son téléphone.
3. Envoyer d'abord **au clic du gestionnaire**, depuis la page Relances. L'automatique de 8 h vient ensuite, désactivé par défaut.
4. N'écrire qu'aux locataires qui **ont donné leur accord**.
5. Limiter WhatsApp automatique aux **rappels de paiement**. Les dossiers difficiles restent traités à la main.

## 2. La limite la plus importante : pas de recouvrement

La politique de WhatsApp interdit le recouvrement de dettes (« debt collection »), même avec une licence [1][2]. Les rappels de paiement figurent en revanche parmi les usages normaux des messages dits « utilitaires », et la bibliothèque de modèles de Meta contient des cas « paiement à venir » et « paiement en retard » [3][4].

La frontière exacte n'est pas écrite. Un abus peut faire bloquer le numéro, donc couper le service à **toutes** les agences. Règles retenues :

| Situation | Moyen |
|---|---|
| Échéance dans 5 jours, ou aujourd'hui | WhatsApp automatique |
| Retard récent, un seul message factuel par échéance | WhatsApp automatique |
| Retard long ou plusieurs mois | Notification et message écrit par le gestionnaire, comme aujourd'hui |
| Menace, pénalité, mise en demeure | Jamais par ce canal |

## 3. Coût

Tarif « utilitaire » de Meta pour la zone « Reste de l'Afrique », qui comprend le Bénin : **0,0040 $ par message** depuis le 1er octobre 2026 [5][6] (à confirmer sur la grille officielle de Meta). Twilio ajoute 0,005 $ par message [7].

Conversion indicative à 600 FCFA pour 1 $, avec 3 messages par locataire et par mois :

| Locataires | Messages par mois | Meta en direct | Avec Twilio |
|---|---|---|---|
| 1 | 3 | environ 7 FCFA | environ 16 FCFA |
| 50 | 150 | environ 360 FCFA | environ 810 FCFA |
| 1 000 | 3 000 | environ 7 200 FCFA | environ 16 200 FCFA |

- Le coût des messages est faible. Le vrai travail est dans les démarches et le suivi.
- Un message publicitaire coûte plus de cinq fois plus cher (0,0225 $) [5]. Un modèle mêlant rappel et promotion est classé en publicité [3] : nos messages n'en contiennent donc jamais.
- Les réponses envoyées aux locataires sont gratuites jusqu'à 1 000 par mois et par numéro, puis payantes [8][9].
- Moyen de paiement accepté depuis le Bénin et facturation en FCFA : non trouvés (à confirmer).

## 4. Un numéro pour tous, ou un par agence ?

| | Un numéro HopeGestion | Un numéro par agence |
|---|---|---|
| Démarches | Une seule fois | HopeGestion doit devenir « Tech Provider » (entreprise vérifiée, application contrôlée par Meta) [10], puis chaque agence raccorde son numéro |
| Qui paie Meta | HopeGestion | Chaque agence, avec son propre moyen de paiement [10] |
| Ce que voit le locataire | « HopeGestion », agence nommée dans le texte | Le nom de son agence |
| Risque | Un abus d'une agence touche toutes les autres | Chaque agence est isolée |
| Pour commencer | **Oui** | Quand plusieurs agences paient et le demandent |

À confirmer avec Meta : le droit d'envoyer, depuis un numéro HopeGestion, des messages pour le compte des agences.

## 5. Démarches (à faire par HopeGestion, hors du code)

1. Créer un compte Meta Business au nom de l'entreprise et le faire vérifier avec ses documents officiels (liste exacte à confirmer). Un compte neuf est limité à 250 destinataires par jour, puis passe à 2 000 selon le parcours prévu par Meta [11].
2. Réserver un numéro **jamais utilisé dans l'application WhatsApp**. C'est le cas le plus simple : raccorder un numéro déjà utilisé demande une procédure à part [10].
3. Ajouter un moyen de paiement et fixer un plafond de dépenses.
4. Faire valider les trois modèles de messages ci-dessous.
5. Faire relire le texte d'accord et la politique de confidentialité par l'avocat au Bénin.
6. Interroger l'APDP par écrit sur la déclaration et le transfert des données (partie 7).

La clé d'accès de Meta est placée sur le serveur par HopeGestion. Elle ne se transmet jamais par message.

## 6. Modèles de messages proposés

Le texte est fixe ; seules les parties entre accolades changent. Le gestionnaire ne peut donc plus corriger le message, sauf à l'envoyer lui-même comme aujourd'hui.

**Rappel avant l'échéance**
> Bonjour {nom}, votre loyer de {mois} pour {logement} est de {montant} FCFA, à régler au plus tard le {date}. Message de {agence}, téléphone {numéro}. Répondez STOP pour ne plus recevoir ces rappels.

**Le jour de l'échéance**
> Bonjour {nom}, votre loyer de {mois} pour {logement} est à régler aujourd'hui : {montant} FCFA. Si c'est déjà fait, ne tenez pas compte de ce message. Message de {agence}, téléphone {numéro}. Répondez STOP pour ne plus recevoir ces rappels.

**Paiement non reçu**
> Bonjour {nom}, nous n'avons pas encore enregistré le paiement complet de votre loyer de {mois} pour {logement}. Reste à payer : {montant} FCFA. Si vous avez déjà payé, envoyez la preuve à {agence}, téléphone {numéro}. Répondez STOP pour ne plus recevoir ces rappels.

## 7. Accord des locataires et loi béninoise

- **WhatsApp** demande que le locataire ait donné son numéro et accepté de recevoir des messages. L'accord doit nommer l'entreprise. Il peut être recueilli sur papier ou sur un site, et toute demande d'arrêt doit être respectée [1][12].
- **Au Bénin**, le Code du numérique (loi 2017-20, modifiée en 2020) interdit la prospection automatisée sans accord préalable. L'accord doit pouvoir être prouvé et retiré à tout moment (article 390) [13]. Un rappel de loyer n'est sans doute pas de la prospection, mais aucun texte trouvé ne le dit : nous demandons l'accord dans tous les cas.
- **Déclaration et transfert** : les traitements se déclarent à l'APDP (article 405), et un transfert vers un pays hors CEDEAO demande une autorisation (articles 391 et 407) [13][14]. Savoir si WhatsApp constitue un tel transfert n'est pas tranché [13]. À faire confirmer par l'avocat.

Phrase proposée pour le bail ou la fiche du locataire :
> J'accepte de recevoir par WhatsApp, au numéro indiqué, les rappels liés à mon loyer, envoyés par HopeGestion pour le compte de {agence}. Je peux arrêter à tout moment en répondant STOP ou en prévenant l'agence.

Les locataires déjà enregistrés n'ont **pas** donné cet accord : il faut le recueillir. La case n'est jamais cochée d'avance.

## 8. Ce qui existe déjà, et ce qui manque

**Réutilisable** : calcul des montants (`loyersDuMois.ts`, `RelancesService.ts`), page Relances, historique `relances` avec son canal, protection contre les doubles envois, registre des rappels de 8 h (`rappels_loyer`), liaison avec l'assistant.

**À corriger** : `WhatsAppService.ts` envoie par Twilio un texte libre, refusé hors d'une conversation ouverte par le locataire. Surtout, sans configuration, il **répond que le message est envoyé alors que rien ne part**. Le nouvel envoi devra dire la vérité : non configuré, refusé, envoyé, remis ou lu.

**À construire**

| Étape | Contenu | Terminé quand |
|---|---|---|
| 4A. Accord (fait, T-163) | Case d'accord sur la fiche du locataire (date, auteur, moyen), retrait possible, filtre sur la page Relances | On sait qui peut être contacté. Utile même sans Meta |
| 4B. Envoi au clic | Bouton « Envoyer par WhatsApp (n) », modèles validés, états réels reçus de Meta, STOP pris en compte, plafonds par agence et pour la plateforme | Un essai réel réussit sur nos propres numéros, puis avec 2 ou 3 agences |
| 4C. Automatique à 8 h | Même calendrier que les notifications, réglage par agence désactivé par défaut, arrêt d'urgence dans le panel admin | Un mois d'essai sans plainte ni blocage |
| 4D. Un numéro par agence | Raccordement par l'agence elle-même | Seulement si la demande existe |

**Règles de sécurité**
- L'adresse de réception des messages de Meta vérifie leur signature : personne ne peut simuler un STOP ou un « lu ».
- Le montant est recalculé juste avant l'envoi. Un loyer payé entre-temps n'est pas réclamé.
- L'assistant prépare la sélection et n'envoie jamais.
- Un locataire qui répond reçoit le téléphone de son agence. Sa réponse n'est pas lue par une IA.

## 9. Décisions attendues

| Question | Proposition |
|---|---|
| Meta en direct ou Twilio ? | Meta en direct : moins cher et sans intermédiaire |
| Un numéro ou un par agence ? | Un numéro HopeGestion pour l'essai |
| Qui paie ? | HopeGestion pendant l'essai, puis inclus dans l'abonnement avec un plafond |
| Quelles agences pour l'essai ? | 2 ou 3, à choisir |
| Commencer par quoi ? | L'étape 4A, pendant que les démarches Meta avancent |

## 10. Sources (consultées le 2026-12-28 par recherche)

1. Politique WhatsApp Business : https://whatsappbusiness.com/policy/
2. Infractions à la politique : https://developers.facebook.com/documentation/business-messaging/whatsapp/policy-enforcement-violations/
3. Catégories de modèles : https://developers.facebook.com/documentation/business-messaging/whatsapp/templates/template-categorization.md
4. Bibliothèque de modèles : https://developers.facebook.com/documentation/business-messaging/whatsapp/templates/template-library/
5. Tarifs « Reste de l'Afrique » (source tierce) : https://www.calypso.so/whatsapp-api-pricing/rest-of-africa
6. Zone du Bénin (source tierce) : https://fabulacrm.tech/tools/whatsapp-api-pricing-calculator
7. Tarifs Twilio : https://www.twilio.com/en-us/whatsapp/pricing
8. Changements d'octobre 2026, Meta : https://developers.facebook.com/documentation/business-messaging/whatsapp/pricing/non-template-messages
9. Changements d'octobre 2026, Twilio : https://help.twilio.com/articles/53100462475931
10. Raccordement des clients : https://developers.facebook.com/documentation/business-messaging/whatsapp/embedded-signup/onboarding-customers-as-a-tech-provider et https://developers.facebook.com/documentation/business-messaging/whatsapp/embedded-signup/onboarding-business-app-users/
11. Limites d'envoi : https://developers.facebook.com/documentation/business-messaging/whatsapp/messaging-limits
12. Recueil de l'accord : https://developers.facebook.com/documentation/business-messaging/whatsapp/getting-opt-in
13. Analyse du Code du numérique (blog commercial, à faire vérifier) : https://www.bovo-digital.tech/blog/code-du-numerique-benin-messages-whatsapp-prospection-2026
14. Transfert de données : https://360conseils.com/transfert-de-donnees-le-cadre-reglementaire-pose-par-le-code-du-numerique/ ; texte de loi : https://apiprod.apdp.bj/storage/c46ab3f55e93d40c8545b70add0ea8c7/CODE-DU-NUMERIQUE-DU-BENIN_2018-version-APDP.pdf
