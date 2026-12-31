# app_lecture

Application Android personnelle pour gérer mes livres. Faite avec React Native, Expo (SDK 58) et TypeScript.

## Ce qu'elle fait

- Scanner le code-barres d'un livre l'ajoute à la bibliothèque (titre, auteur, année, couverture).
- Photographier la couverture : l'app lit le titre et l'auteur, puis propose jusqu'à 5 livres. Je choisis le bon. Si le titre est mal lu, elle cherche aussi avec l'auteur et le sous-titre.
- Si ça ne marche pas : taper l'ISBN, chercher par titre, ou ajouter le livre à la main.
- Après l'ajout, et sur la fiche de chaque livre : 5 livres du même style, 10 si j'en demande plus. Si le style est inconnu, je le choisis dans une liste.
- Voir un livre et le retirer.

La bibliothèque est enregistrée sur le téléphone. Il faut internet pour chercher un livre et afficher les couvertures. Le texte des photos est lu sur le téléphone (ML Kit de Google, gratuit) : la photo n'est envoyée nulle part.

Catalogues utilisés, gratuits et sans clé : Open Library, BnF (livres français), Google Books en secours.

Livres du même style : recommandations des lecteurs d'[AniList](https://anilist.co) pour les light novels et mangas, sujets d'Open Library pour les autres. AniList est gratuit pour un usage non commercial.

## Lancer l'app pendant le développement

1. Installer [Node.js](https://nodejs.org) (version LTS) sur l'ordinateur.
2. Installer **Expo Go** sur le téléphone depuis le Play Store.
3. Dans le dossier du projet :

   ```
   npm install
   npm start
   ```

4. Ouvrir Expo Go et scanner le QR code affiché. Le téléphone et l'ordinateur doivent être sur le même Wi-Fi. Sinon : `npx expo start --tunnel`.

Expo Go ne contient pas la lecture de photo (`modules/lecture-texte`) : le bouton « Photographier la couverture » n'y apparaît pas. Pour l'essayer, il faut l'APK.

## Vérifier le code

Les tests demandent Node 22.13 ou plus récent.

```
npm test
npm run typecheck
```

## Fabriquer un APK

Avec un compte Expo gratuit : `npx eas-cli build -p android --profile preview`.
