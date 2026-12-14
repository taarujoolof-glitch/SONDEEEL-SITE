# SONDEEEL — boutique en ligne

Site + serveur : catalogue, stock, commandes, paiement Wave / Orange Money / carte (via PayDunya) et page admin.

## 1. Lancer en local
```bash
npm install
cp .env.example .env      # puis remplis .env (voir plus bas)
npm start                 # → http://localhost:3000   (admin : http://localhost:3000/admin)
```
Il faut Node.js 20.6 ou plus.

## 2. Brancher le paiement (PayDunya)
1. Crée un compte **PayDunya Business** : https://paydunya.com
2. Crée une application d'intégration : tu reçois 3 clés (Master Key, Private Key, Token) en mode **test** (sandbox) puis en mode **live**.
3. Mets-les dans `.env` (`PAYDUNYA_MASTER_KEY`, `PAYDUNYA_PRIVATE_KEY`, `PAYDUNYA_TOKEN`), avec `PAYDUNYA_MODE=sandbox` pour tester.
4. Dans ton espace PayDunya, vérifie que **Wave** et **Orange Money** sont activés pour ton compte.
5. Pour passer en vrai : clés **live** + `PAYDUNYA_MODE=live`.

### Important : `BASE_URL`
PayDunya prévient ton serveur d'un paiement en appelant `BASE_URL/api/paydunya/ipn`. En local, `localhost` n'est pas joignable depuis Internet :
- pour tester, expose ton serveur avec un tunnel (ex. `cloudflared tunnel --url http://localhost:3000` ou `ngrok http 3000`) et mets l'adresse obtenue dans `BASE_URL` ;
- même sans ça, la page « merci » revérifie le paiement auprès de PayDunya, mais ne compte pas dessus en production.

## 3. Ce que fait le serveur
- **Prix** : toujours lus dans la base, jamais envoyés par le navigateur (impossible de tricher sur le prix).
- **Stock** : réservé dès la commande. Paiement abandonné ou annulé → stock remis automatiquement (au bout de 30 min).
- **Paiement validé** : le serveur redemande l'état réel à PayDunya avant de marquer « Payée ».
- **Paiement à la livraison** : Dakar uniquement.

## 4. Gérer la boutique
- **/admin** (identifiant `admin`, mot de passe = `ADMIN_PASSWORD`) : commandes (statuts, contact WhatsApp du client) et stock par taille.
- **Ajouter / modifier un produit** : édite `data/products.json` (nom, prix, photo dans `public/images/`, tailles, stock de départ), puis redémarre le serveur. Le stock déjà en base n'est pas écrasé.
- **Frais de livraison** : `SHIP_DAKAR` / `SHIP_REGIONS` dans `.env`.

## 5. Mettre en ligne
Un petit serveur Node suffit (Railway, Render, VPS...). La base est un fichier (`data/shop.db`) : choisis un hébergement avec **disque persistant** et fais des sauvegardes de ce fichier. Mets HTTPS (automatique chez la plupart des hébergeurs) et un mot de passe admin solide.

## Structure
```
server.js          API : produits, commandes, paiement, admin
admin.html         page admin (protégée)
data/products.json catalogue    ·  data/shop.db  commandes + stock (créé au lancement)
public/            le site (index.html, merci.html, css/, js/, images/)
```

## 6. Catalogue : modèles, coloris et photos
- **Un coloris = une ligne** dans `data/products.json`. Les coloris d'un même modèle partagent le même `grp` (ex. `"grp": "ensemble"`) : le site les regroupe sur **une seule carte** avec des pastilles de couleur.
- Champs utiles : `id` (unique, ex. `ens-noir`), `n` (nom du modèle), `color` (nom du coloris), `hex` et `hex2` (couleur du vêtement et de la broderie, pour la pastille), `imgs` (liste des photos : face, dos, détails), `price`, `sizes`, `qty` (stock de départ par taille), `c` (catégorie : `ensembles`, `tshirts`, `pulls`, `casquettes`).
- **Photos** : dépose-les dans `public/images/` (800 px de large suffisent) et cite leur nom dans `imgs`. Quand un coloris a plusieurs photos, le client clique sur l'image ou sur les points pour les faire défiler.
- Après modification : redémarre le serveur (`Ctrl + C` puis `npm start`). Le stock déjà enregistré n'est pas écrasé, et les nouveaux coloris arrivent avec leur stock de départ.
- `public/js/catalogue.js` est un catalogue de secours généré automatiquement au démarrage : ne le modifie pas à la main.
