# SONDEEEL — boutique en ligne

Site + serveur : catalogue, stock, commandes, paiements (Wave, Orange Money, carte, livraison) et une page **admin** pour tout gérer sans toucher au code.

## 1. Lancer en local
```bash
npm install
cp .env.example .env      # puis remplis .env (au minimum ADMIN_PASSWORD)
npm start                 # → http://localhost:3000   (admin : http://localhost:3000/admin)
```
Il faut Node.js 20.6 ou plus.

## 2. L'admin (/admin) — identifiant `admin`, mot de passe = `ADMIN_PASSWORD`
Quatre onglets :

- **Accueil** : argent encaissé, argent à encaisser, paiements à vérifier, commandes à préparer, alertes de stock bas.
- **Commandes** : recherche (nom, téléphone, référence), filtres par étape, bouton **« ✓ Paiement reçu »** (Wave / Orange Money), bouton d'étape suivante (préparation → expédiée → livrée), message **WhatsApp** pré-écrit selon l'étape, bouton Appeler, note interne, export **Excel (CSV)**, annulation avec remise automatique en stock.
- **Produits** : ajouter / modifier / masquer / supprimer, **photo envoyée directement depuis le téléphone ou l'ordinateur**, catégorie libre (les boutons de filtre du site se créent tout seuls), tailles et stock, ordre d'affichage (↑ ↓), modification rapide du stock.
- **Réglages** : modes de paiement, frais de livraison, livraison offerte à partir d'un montant, nom et texte de la collection, numéro WhatsApp, date du prochain drop.

## 3. Les modes de paiement
Tu actives ceux que tu veux dans **Admin > Réglages** (au moins un doit rester actif) :

| Mode | Comment ça marche |
|---|---|
| **Wave / Orange Money (envoi direct)** | Le client commande, puis voit ton numéro et le montant, et t'envoie l'argent. Tu vérifies sur ton téléphone et tu cliques **« Paiement reçu »** dans Commandes. Aucun compte à ouvrir. Le stock est réservé ; si le paiement n'arrive pas dans le délai réglé (48 h par défaut) la commande est annulée et le stock remis. |
| **À la livraison (Dakar)** | La commande est enregistrée. Elle passe en « payée » automatiquement quand tu la marques **Livrée**. |
| **En ligne automatique (PayDunya)** | Wave / Orange Money / carte avec confirmation automatique. Nécessite un compte PayDunya Business et les 3 clés dans `.env` (voir ci-dessous). |

### Brancher PayDunya (facultatif)
1. Crée un compte **PayDunya Business** : https://paydunya.com
2. Crée une application d'intégration : tu reçois 3 clés (Master Key, Private Key, Token) en mode **test** puis **live**.
3. Mets-les dans `.env` (`PAYDUNYA_MASTER_KEY`, `PAYDUNYA_PRIVATE_KEY`, `PAYDUNYA_TOKEN`), avec `PAYDUNYA_MODE=sandbox` pour tester.
4. Dans ton espace PayDunya, vérifie que **Wave** et **Orange Money** sont activés.
5. Pour passer en vrai : clés **live** + `PAYDUNYA_MODE=live`, puis coche le mode dans Admin > Réglages.

`BASE_URL` doit être l'adresse **publique** du site (PayDunya appelle `BASE_URL/api/paydunya/ipn`). En local, utilise un tunnel (`cloudflared tunnel --url http://localhost:3000` ou `ngrok http 3000`).

## 4. Sécurité (déjà en place)
- **Prix** toujours lus dans la base, jamais envoyés par le navigateur.
- **Stock** réservé dès la commande, remis automatiquement si elle est annulée.
- Paiement PayDunya revérifié auprès de PayDunya avant de marquer « Payée ».
- Admin protégé par mot de passe, avec blocage après 10 essais ratés (15 min).
- Choisis un `ADMIN_PASSWORD` long, et mets le site en HTTPS (automatique chez la plupart des hébergeurs).

## 5. Mettre en ligne
Un petit serveur Node suffit (Railway, Render, VPS…). Tes données vivent dans le dossier **`data/`** (`shop.db` = commandes, stock, produits, réglages ; `uploads/` = photos ajoutées depuis l'admin) : choisis un hébergement avec **disque persistant** monté sur `data/`, et sauvegarde ce dossier régulièrement.

## 6. Changer les couleurs
Les couleurs sont au début de `public/css/style.css` (bloc `:root`) et dans le bloc **THEME** tout en bas. Crème `#f2e9d8`, bordeaux profond `#4a0f1b` (en-tête et pied de page), bordeaux `#6b1626` / `#7a1e2e`. L'admin a ses propres couleurs en haut de `admin.html`.

## Remarque sur `data/products.json`
Ce fichier ne sert qu'au **tout premier lancement** (catalogue de départ). Ensuite, les produits se gèrent uniquement dans l'admin : modifier le fichier n'a plus d'effet.

## Structure
```
server.js          API : produits, commandes, paiements, admin
admin.html         page admin (protégée)
data/              products.json (départ) · shop.db et uploads/ (créés au lancement)
public/            le site (index.html, merci.html, css/, js/, images/)
```
