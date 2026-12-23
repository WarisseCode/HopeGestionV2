# Assistant IA des gestionnaires : mise en service et changement de modèle

Étape 1 du plan (`PLAN_AGENT_IA_GESTIONNAIRE.md`) : l'assistant consulte, il ne modifie rien.

## Activer (modèle gratuit, chez Groq)

L'offre gratuite de Mistral ne donne plus accès à l'API (erreur 402 constatée le 23/12/2026).

1. Créer un compte sur https://console.groq.com et créer une clé.
2. Sur le VPS, dans `backend/.env` :
   ```
   AGENT_API_KEY=…
   AGENT_BASE_URL=https://api.groq.com/openai/v1
   AGENT_MODEL=openai/gpt-oss-120b
   ```
   puis `pm2 restart hopegestion-backend --update-env`.
3. Panel admin → Plateforme → « Assistant IA des gestionnaires » : activer.

Limites gratuites relevées sur le compte : 100 appels par jour et 8 000 jetons par minute, pour toute
la plateforme, soit environ 45 questions par jour et 3 par minute. Suffisant pour un essai, pas pour les agences.

Sans clé ou interrupteur éteint, l'assistant est invisible. Il s'éteint au même endroit, sans mise en ligne.

## Changer de modèle

- Fournisseur au format « chat/completions » : changer `AGENT_BASE_URL`, `AGENT_MODEL` et `AGENT_API_KEY`.
- Claude : écrire une seconde implémentation de `AppelModele` (`backend/services/agent/gateway.ts`) avec le SDK officiel. Outils, contrôles, quotas et écran ne changent pas.

## Comparer deux modèles

`backend/scripts/agentEval.ts` pose 20 questions sur une base fictive et compare aux réponses calculées en SQL.
La base doit s'appeler `…_agent_eval` ; le script refuse toutes les autres.

Avec une offre gratuite, espacer les questions : `EVAL_PAUSE_MS=17000`.

| Date | Modèle | Justes | Refusées | Fausses | Jetons par question | Durée |
|---|---|---|---|---|---|---|
| 23/12/2026 | `openai/gpt-oss-120b` (Groq) | 19/20 | 1 | 0 | environ 2 400 | 1,6 s |

Après ajustement des consignes, les 6 questions reposées (2, 16 à 20) sont justes. La série complète n'a pas été rejouée.

## Garanties et limites

- Droits et cloisonnement : l'assistant appelle l'API avec le jeton du gestionnaire. Il voit ce que voit le gestionnaire.
- Noms de personnes et d'immeubles remplacés par des codes ; téléphones et emails retirés.
  Limite : un nom mal écrit, ou absent du portefeuille, tapé dans une question est envoyé tel quel.
- Tout chiffre absent des données bloque la réponse. Limite : un vrai montant attribué à la mauvaise
  personne n'est pas détecté ; la carte affichée sous la réponse, calculée par le code, fait foi.
- Un loyer est « en retard » dès le lendemain de l'échéance ; la page Alertes attend 5 jours de plus.
- Les montants dus incluent les charges et les baux signés en ligne, contrairement au tableau de bord.
