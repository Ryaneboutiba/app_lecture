# app_lecture

Application Android personnelle pour gérer mes livres. Faite avec React Native, Expo (SDK 58) et TypeScript.

## Ce qu'elle fait

- Scanner le code-barres d'un livre l'ajoute à la bibliothèque (titre, auteur, année, couverture).
- Si le scan ne marche pas : taper l'ISBN, ou ajouter le livre à la main.
- Voir un livre et le retirer.

La bibliothèque est enregistrée sur le téléphone. Il faut internet pour chercher un livre et afficher les couvertures.

Catalogues utilisés, gratuits et sans clé : Open Library, BnF (livres français), Google Books en secours.

## Lancer l'app pendant le développement

1. Installer [Node.js](https://nodejs.org) (version LTS) sur l'ordinateur.
2. Installer **Expo Go** sur le téléphone depuis le Play Store.
3. Dans le dossier du projet :

   ```
   npm install
   npm start
   ```

4. Ouvrir Expo Go et scanner le QR code affiché. Le téléphone et l'ordinateur doivent être sur le même Wi-Fi. Sinon : `npx expo start --tunnel`.

## Vérifier le code

Les tests demandent Node 22.13 ou plus récent.

```
npm test
npm run typecheck
```

## Fabriquer un APK

Avec un compte Expo gratuit : `npx eas-cli build -p android --profile preview`.
