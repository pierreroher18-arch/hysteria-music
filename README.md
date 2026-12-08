# Hysteria

Appli de suivi du groupe : accueil avec compte à rebours du prochain concert, recherche dans toute l'appli, répertoire (pochettes, tempo, tonalité, accordage, capo, niveau de chacun, accords et paroles affichés dans la fiche (avec transposition), liens vers accords, tablatures et paroles, grille du groupe), setlists de concert avec transitions, intermèdes et durée prévue, mode scène (défilement automatique, chrono, verrouillage) et version imprimable, click intégré, agenda des dispos (avec dispos récurrentes et ajout à l'agenda du téléphone), inventaire du matos et fiche technique imprimable, boîte à idées de morceaux avec votes, carnet de contacts, fil d'activité, bouton Annuler, thème sombre ou clair en verre liquide (la couleur du fond suit les pochettes). Lecteur audio (extrait de 30 s, versions du groupe, mémos vocaux) avec vitesse réglable sans changer la tona et boucle A-B, accordeur, décompte au click, tablatures, fiches par instrument (chant, guitare, basse, batterie), souvenirs des concerts avec photos, affiche qui colore la setlist et le mode scène, mode répète « tout sur l'écran » pour tablette, notifications et mode hors ligne. Tout est synchronisé entre Achille, Quentin, Matthieu et Pierre.

## Mise en ligne

Tous les fichiers sont à plat (aucun dossier) : Netlify les range lui-même au moment de la mise en ligne.

1. Sur github.com, crée un dépôt et clique sur « uploading an existing file ».
2. Glisse tous les fichiers de ce dossier, puis « Commit changes ».
3. Sur app.netlify.com : « Add new project », « Import an existing project », GitHub, choisis le dépôt, puis « Deploy » sans rien changer.
4. Envoie l'adresse en .netlify.app aux trois autres. Chacun choisit son prénom à la première ouverture.


## Modifier l'appli plus tard

Change les fichiers dans le dépôt GitHub : Netlify redéploie tout seul. Les données du groupe ne sont pas effacées par un redéploiement.

## Contenu

- `index.html`, `app.js`, `style.css` : l'appli
- `shared.mjs` : le répertoire de départ et la logique de modification des données
- `state.mjs` : la fonction qui lit et écrit les données partagées (Netlify Blobs)
- `search.mjs` : la recherche de morceaux et de pochettes (Deezer, iTunes en secours), sans clé à configurer
- `cover.mjs` : relais des pochettes, pour que la fiche d'un morceau prenne la couleur de sa pochette
- `chords.mjs` : la grille d'accords avec paroles, ou la tablature guitare, basse ou batterie, récupérée à la demande sur Ultimate Guitar (version la mieux notée), rien n'est stocké
- `lyrics.mjs` : les paroles seules (LRCLIB, base libre), utilisées quand aucune grille d'accords n'est trouvée
- `ics.mjs` : le fichier d'agenda (.ics) d'une répète ou d'un concert, avec un rappel la veille
- `media.mjs` : les fichiers du groupe (mémos vocaux, versions audio, photos et affiches), rangés dans Netlify Blobs, 18 Mo max par fichier
- `preview.mjs` : l'extrait de 30 secondes d'un morceau (Deezer, iTunes en secours)
- `push.mjs`, `remind.mjs`, `webpush.mjs` : les notifications (et le rappel la veille, envoyé vers 18 h)
- `sw.js`, `manifest.webmanifest`, `icon.svg`, `icon-192.png`, `icon-512.png`, `apple-touch-icon.png` : l'appli installable sur l'écran d'accueil, qui marche sans réseau

## Sauvegardes
Le serveur garde une copie des données par jour (prise avant la première modif de la journée), pendant 30 jours. On les retrouve dans le profil (bouton avec ton prénom), rubrique Sauvegarde, avec un bouton pour télécharger une copie complète en fichier.
