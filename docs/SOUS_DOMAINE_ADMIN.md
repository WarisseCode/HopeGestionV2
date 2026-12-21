# Sous-domaine du panel d'administration

Le panel est servi sur `https://admin.hopegestion.com` ; sur `hopegestion.com`, `/admin` n'existe plus.

## Ce que ça change
- L'API d'administration (`/api/admin`) et la page d'invitation de l'équipe ne répondent que sur le sous-domaine (ailleurs : « introuvable »).
- Les comptes `admin` et `direction` ne peuvent se connecter que sur le sous-domaine ; les autres comptes ne peuvent pas s'y connecter. Aucune session d'équipe n'existe donc sur le site public.
- Sur le sous-domaine : pas de connexion Google ni d'inscription, pages publiques redirigées vers le panel, `noindex`.
- Les liens d'invitation de l'équipe pointent vers le sous-domaine.
- **Tant que les deux variables ci-dessous sont absentes, rien ne change** (mode actuel) : on peut déployer le code avant de tout configurer.

## Étapes (à faire sur votre côté ; je ne touche jamais au serveur)
1. **DNS** : chez le registrar, ajouter un enregistrement `A` : nom `admin` → `82.29.177.34`. Attendre la propagation (`dig +short admin.hopegestion.com`).
2. **Certificat** (VPS) : étendre le certificat existant :
   `certbot certonly --webroot -w /var/www/certbot --expand -d hopegestion.com -d www.hopegestion.com -d admin.hopegestion.com`
   (si certbot crée un autre dossier que `live/hopegestion.com`, adapter les deux lignes `ssl_certificate*` du fichier nginx).
3. **nginx** (VPS) : copier `nginx/hopegestion-admin.conf` vers `/etc/nginx/sites-available/hopegestion-admin`, `ln -s` vers `sites-enabled`, puis `nginx -t && systemctl reload nginx`.
4. **Variables** (VPS) :
   - `backend/.env` : `ADMIN_HOST=admin.hopegestion.com`
   - `frontend/.env` : `VITE_ADMIN_URL=https://admin.hopegestion.com`
5. **Déployer** (le workflow reconstruit le frontend, et `pm2 restart hopegestion-backend --update-env` pour relire le `.env`).
6. **Vérifier** : `https://admin.hopegestion.com` → page de connexion ; `https://hopegestion.com/admin` → « Page introuvable » ; se connecter en admin puis en direction sur le sous-domaine.

## Bon à savoir
- Les sessions d'équipe ouvertes sur `hopegestion.com` seront fermées : se reconnecter sur le sous-domaine.
- Retour arrière : retirer les deux variables, redéployer.
- Le correctif `nginx -t` (droits sur le certificat Let's Encrypt) reste à traiter à part.
