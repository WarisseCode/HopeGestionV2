# Assistant IA des gestionnaires : mise en service et changement de modèle

Étape 1 du plan (`PLAN_AGENT_IA_GESTIONNAIRE.md`) : l'assistant consulte, il ne modifie rien.

## Activer (modèle gratuit Mistral)

1. Créer un compte sur https://console.mistral.ai, choisir l'offre gratuite et créer une clé.
2. Dans la console : Admin Console → Privacy, désactiver l'utilisation des données pour l'entraînement.
3. Sur le VPS, ajouter la clé dans `backend/.env` : `AGENT_API_KEY=…`, puis `pm2 restart hopegestion-backend --update-env`.
4. Panel admin → Configuration → « Assistant IA des gestionnaires » : activer.

Sans clé ou interrupteur éteint, l'assistant est invisible. Il s'éteint au même endroit, sans mise en ligne.

## Changer de modèle

- Fournisseur au format « chat/completions » : changer `AGENT_BASE_URL`, `AGENT_MODEL` et `AGENT_API_KEY`.
- Claude : écrire une seconde implémentation de `AppelModele` (`backend/services/agent/gateway.ts`) avec le SDK officiel. Outils, contrôles, quotas et écran ne changent pas.

## Comparer deux modèles

`backend/scripts/agentEval.ts` pose 20 questions sur une base fictive et compare aux réponses calculées en SQL.
La base doit s'appeler `…_agent_eval` ; le script refuse toutes les autres.

## Garanties et limites

- Droits et cloisonnement : l'assistant appelle l'API avec le jeton du gestionnaire. Il voit ce que voit le gestionnaire.
- Noms de personnes et d'immeubles remplacés par des codes ; téléphones et emails retirés.
  Limite : un nom mal écrit, ou absent du portefeuille, tapé dans une question est envoyé tel quel.
- Tout chiffre absent des données bloque la réponse. Limite : un vrai montant attribué à la mauvaise
  personne n'est pas détecté ; la carte affichée sous la réponse, calculée par le code, fait foi.
- Un loyer est « en retard » dès le lendemain de l'échéance ; la page Alertes attend 5 jours de plus.
- Les montants dus incluent les charges et les baux signés en ligne, contrairement au tableau de bord.
