# 🎅 Traîneau Étoilé

Petit jeu de Noël pour smartphone, à un doigt, en parties de 60 secondes. Installable comme une application (PWA), 100 % hors-ligne après la première visite, gratuit (GitHub Pages).
HTML5 Canvas + JavaScript vanilla. Aucune dépendance, aucun CDN, aucune publicité, aucun compte, aucune donnée envoyée.

| Fichier | Rôle |
|---|---|
| `index.html` | Page, styles et menus |
| `game.js` | Jeu complet (logique, rendu, sons, interface), commenté en français |
| `sw.js` | Service worker (cache hors-ligne) |
| `manifest.json` | Métadonnées d'installation |
| `icons/` | Icônes 192, 512, maskable 512, Apple |
| `tests/logic.test.js` | Tests de la logique pure : `node tests/logic.test.js` |

---

## 1. Les 3 concepts et le choix

1. **Attraper** : le Père Noël glisse son traîneau de gauche à droite pour attraper les boules de Noël qui tombent et éviter le charbon.
2. **Lâcher** : le traîneau survole un village ; on tape au bon moment pour lâcher un cadeau dans la cheminée.
3. **Guider** : on trace du doigt le chemin lumineux d'un petit renne à travers un ciel d'étoiles filantes.

**Choix : « Attraper »**

| Critère | Attraper | Lâcher | Guider |
|---|---|---|---|
| Compréhensible en 3 s | ✅ on voit tout de suite | ✅ | ⚠️ le tracé demande une explication |
| Rejouabilité | ✅ combos, bonus, scores continus | ✅ | ⚠️ moins de marge de progression |
| Facilité d'implémentation | ✅ collisions simples | ✅ | ❌ tracé et chemins plus complexes |
| Un doigt, sans masquer l'écran | ✅ glisser en relatif | ✅ | ❌ le doigt cache le chemin |

Aucun personnage connu n'est copié : le Père Noël et les rennes sont des figures traditionnelles dessinées en code, et les rennes n'ont volontairement pas de nez rouge.

## 2. Principes psychologiques appliqués

| # | Principe | Dans le jeu | Source |
|---|---|---|---|
| 1 | **Compétence** | Le score dépend uniquement du déplacement du joueur. Les apparitions sont aléatoires mais jamais « à chance » : chaque objet est atteignable. Historique des 7 dernières parties, écart au record, sapin décoré d'une boule par prise. | Ryan & Deci (2000) |
| 2 | **Flow** | 0 obstacle et 0 vie perdue pendant 10 s (testé), zone de capture élargie au début, puis rampe douce. Niveau adaptatif léger (×0,85 à ×1,2) selon le taux de boules attrapées. Coup de pouce discret si 3 objets ratés d'affilée. Retour sonore (gamme pentatonique qui monte avec le combo) et visuel immédiat. | Csikszentmihalyi (flow) : je n'ai pas vérifié de référence précise ici, voir « Limites » |
| 3 | **Autonomie** | Choix du mode (Zen sans stress / Défi 3 vies), de l'apparence, du son, des vibrations. Aucun choix forcé. | Ryan & Deci (2000) |
| 4 | **Relation** | Code et lien de défi sans serveur (`?d=CODE`), partage via le menu Android. « Fantôme » : le HUD compare ton score en direct à celui de ta meilleure partie au même instant. | Ryan & Deci (2000) ; Przybylski, Rigby & Ryan (2010) |
| 5 | **Quasi-réussite** | L'écran de fin dit « Plus que N points pour battre ton record » et ce qui a coûté des points (objets tombés, charbons). **Garde-fou éthique** : l'effet de quasi-réussite est surtout étudié dans les jeux de hasard (Reid, 1986). Ici, le résultat est 100 % issu de l'habileté et on montre des chiffres exacts, jamais un faux « presque gagné ». | Reid (1986) |
| 6 | **Objectifs en cours** | 3 défis du jour (facile/moyen/difficile) avec barres de progression, déblocages cosmétiques gagnés uniquement en jouant, prochain déblocage toujours visible. | Kivetz, Urminsky & Zheng (2006) (effet de gradient d'objectif) |
| 7 | **Surprises légères** | Étoiles filantes : aimant, points ×2, grande hotte ou pluie d'or. Pure surprise en partie, sans achat ni tirage payant. | — |
| 8 | **Sans friction** | « Rejouer » = 1 tap, sans écran intermédiaire (mesuré : ~50 ms en test). | — |
| 9 | **Habitude** | Série de jours avec jour de grâce : un jour manqué ne casse pas la série, la grâce se regagne tous les 7 jours. Après une vraie coupure la série repart à 1 sans message culpabilisant, le record de série est conservé. | — |

**Sources vérifiées**
- Ryan, R. M., & Deci, E. L. (2000). *Self-determination theory and the facilitation of intrinsic motivation, social development, and well-being.* American Psychologist, 55(1), 68-78. https://pubmed.ncbi.nlm.nih.gov/11392867/
- Przybylski, A. K., Rigby, C. S., & Ryan, R. M. (2010). *A motivational model of video game engagement.* Review of General Psychology, 14(2), 154-166. https://doi.org/10.1037/a0019440
- Kivetz, R., Urminsky, O., & Zheng, Y. (2006). *The goal-gradient hypothesis resurrected.* Journal of Marketing Research, 43(1), 39-58. https://business.columbia.edu/faculty/research/goal-gradient-hypothesis-resurrected-purchase-acceleration-illusionary-goal
- Reid, R. L. (1986). *The psychology of the near miss.* Journal of Gambling Behavior, 2(1), 32-39. https://link.springer.com/article/10.1007/BF01019932

## 3. Limites éthiques (respectées)

- Zéro publicité, zéro achat, zéro loot box, zéro pari.
- Aucune fausse urgence, aucune notification (le jeu n'en envoie aucune), aucune pénalité d'absence.
- Rappel « 🍵 Pause ? » après ~20 min de session (5 min d'inactivité = nouvelle session) : bandeau non bloquant sur l'écran de fin, ignorable en 1 tap, ou en rejouant.
- Quitter à tout moment : bouton Pause → « Quitter la partie » garde score et progrès. Passer en arrière-plan met le jeu en pause automatiquement.
- Données : tout est dans `localStorage` du navigateur (clé `traineau-etoile-v1`). Rien n'est envoyé. « Tout effacer » dans les Réglages.
- Le code de défi contient une somme de contrôle contre les fautes de frappe, **pas** contre la triche (tout est local, un joueur motivé peut forger un code).

---

## 4. Publier sur GitHub Pages (pas à pas)

Prérequis : un compte GitHub gratuit. GitHub Pages est disponible pour les dépôts **publics** avec l'offre gratuite ([docs GitHub](https://docs.github.com/en/pages/quickstart)).

1. Sur github.com : **+** (en haut à droite) → **New repository**. Nom : `traineau-etoile` (par exemple). Visibilité : **Public**. Ne coche pas « Add a README » (le tien est déjà dans le dossier). **Create repository**.
2. Sur ton ordinateur, dans le dossier du jeu :
   ```bash
   git init
   git add .
   git commit -m "Traîneau Étoilé v1"
   git branch -M main
   git remote add origin https://github.com/TON-PSEUDO/traineau-etoile.git
   git push -u origin main
   ```
   (Sans ligne de commande : sur la page du dépôt, **uploading an existing file**, glisse tous les fichiers **et le dossier `icons`**, puis **Commit changes**.)
3. Dans le dépôt : **Settings** → **Pages** (section « Code and automation »). Sous **Build and deployment** → **Source** : **Deploy from a branch**. Sous **Branch** : choisis **main** et le dossier **/ (root)**, puis **Save**.
4. Attends 1 à 2 minutes (durée exacte : je ne sais pas, elle varie). Recharge la page Settings → Pages : l'adresse apparaît en haut :
   **`https://TON-PSEUDO.github.io/traineau-etoile/`**
5. Ouvre cette adresse sur ton téléphone. Elle est en HTTPS, ce qui est requis pour l'installation.

**Mettre à jour le jeu plus tard** : modifie les fichiers, change `CACHE = 'traineau-etoile-v1'` en `v2` dans `sw.js`, puis `git add . && git commit -m "v2" && git push`. Les joueurs reçoivent la nouvelle version au rechargement suivant (ou celui d'après : le cache s'actualise en arrière-plan).

## 5. Installer sur Android

1. Ouvre l'adresse du jeu dans **Chrome**.
2. Joue une partie (Chrome attend un minimum d'interaction : au moins un tap et environ 30 secondes sur la page avant de proposer l'installation, d'après [web.dev](https://web.dev/articles/install-criteria)).
3. Menu Chrome **⋮** → **Installer l'application** (ou **Ajouter à l'écran d'accueil** selon la version de Chrome ; le libellé exact sur ton téléphone : je ne sais pas). Valide.
4. L'icône 🎅 apparaît sur l'écran d'accueil ; le jeu s'ouvre en plein écran, sans barre d'adresse.
5. Pour vérifier le hors-ligne : passe en mode avion et relance l'icône.

Critères d'installabilité de Chrome (manifest avec `name`, icônes 192 et 512, `start_url`, `display`) : respectés. Source : [web.dev](https://web.dev/articles/install-criteria).

## 6. Checklist de test sur téléphone

**Rapidité**
- [ ] Première ouverture : menu visible en moins de 2 s (4G)
- [ ] Réouverture depuis l'icône : instantanée
- [ ] Pas de saccade pendant une partie complète (surtout après 40 s, quand ça va vite)
- [ ] Le téléphone ne chauffe pas après 5 parties

**Tactile**
- [ ] Glisser n'importe où sur l'écran déplace le traîneau, sans décalage perceptible
- [ ] Le doigt ne cache pas le traîneau
- [ ] Aucun zoom, défilement ni rafraîchissement par tirage vers le bas pendant la partie
- [ ] Boutons faciles à toucher (Pause, Rejouer, modes)
- [ ] Rotation de l'écran : le jeu reste jouable

**Gameplay**
- [ ] 10 premières secondes : impossible d'échouer, pas de charbon
- [ ] Les 4 bonus se déclenchent (jouer plusieurs parties)
- [ ] Mode Défi : 3 cœurs, fin de partie à 0
- [ ] Pause / Reprendre / Quitter : le score est gardé
- [ ] Appel entrant ou changement d'application : pause automatique
- [ ] Rejouer : redémarrage immédiat en 1 tap

**Sons et vibrations**
- [ ] Les sons démarrent après le premier tap (règle de Chrome pour l'audio)
- [ ] Réglages → Sons / Vibrations coupent bien chacun
- [ ] Le son se coupe quand l'application passe en arrière-plan

**Hors-ligne et installation**
- [ ] Après une visite en ligne : mode avion, relancer, le jeu fonctionne
- [ ] Le score est conservé après fermeture/réouverture
- [ ] Installation réussie, icône correcte (pas rognée), plein écran
- [ ] Lien de défi `…/?d=CODE` : le défi apparaît dans le menu, y compris hors-ligne
- [ ] « Partager » ouvre le menu de partage Android

**Série et défis**
- [ ] Jouer deux jours consécutifs : la série passe à 2
- [ ] Sauter un jour : la série continue (jour de grâce), le 🛡️ disparaît du bandeau
- [ ] Les défis changent le lendemain

## 7. Réglages à mesurer ensuite (sans collecte de données)

Principe : tout reste **sur l'appareil**. Réglages → **Copier mes statistiques** produit un petit texte JSON (jours joués depuis l'installation, nombre de parties, durée moyenne, J1/J7, série max, niveau adaptatif). Rien n'est envoyé : c'est **le joueur** qui choisit de te le transmettre (message, e-mail), si tu lui demandes.

| Indicateur | Comment le lire localement | Valeur cible / action |
|---|---|---|
| **Durée moyenne de partie** | `dureeMoyenneSec` (secondes jouées ÷ parties comptées ≥ 15 s) | 60 s en Zen. Si bien en dessous en Défi : trop dur, baisser `speedMul` ou `coal` dans `Logic.difficulty` |
| **Parties par jour** | `parties` ÷ nombre de jours dans `joursJoues_depuisInstall` | Un nombre très élevé d'un coup → penser au rappel « Pause ? » |
| **Retour J1** | `J1: true` si le joueur a joué le lendemain de l'installation | À comparer entre testeurs |
| **Retour J7** | `J7: true` si le joueur a joué exactement 7 jours après | idem |
| **Équilibre du niveau** | `niveauAdaptatif` (0,85 à 1,2) | Collé à 1,2 chez la plupart → rampe trop facile ; collé à 0,85 → trop dure |
| **Défis du jour** | Observer si les 3 sont réussis en 1-2 parties | Ajuster les cibles dans `CH_POOL` |

**Limite à connaître** : sans serveur, on ne peut pas calculer un vrai « taux de rétention » sur tous les joueurs. Ce qu'on obtient, c'est la liste des jours joués de chaque testeur, que tu agrèges toi-même s'ils t'envoient leur texte. Il suffit d'une dizaine de proches pour avoir une tendance, pas une statistique fiable.

## 8. Ce qui a été testé et ce qui ne l'a pas été

**Testé automatiquement** (Chrome de bureau, émulation mobile 360×740 tactile, service worker réel)
- Tests unitaires de la logique : code de défi, série et jour de grâce, difficulté, défis déterministes, fantôme.
- Chargement : ~270 ms en local ; aucune erreur console.
- Hors-ligne : rechargement avec réseau coupé OK, y compris avec `?d=CODE`.
- Pause fige bien le temps ; « Quitter » conserve le score ; rejouer en ~50 ms.
- 10 premières secondes sans bouger : 0 charbon, 0 vie perdue.
- Rappel « Pause ? » après 21 min simulées, ignorable en 1 tap.
- Parties jouées par un bot en modes Zen et Défi : écran de fin, défis, déblocage, historique.
- Fluidité : 60 fps mesurés en Chrome de bureau sans GPU, même à vitesse de jeu ×3.

**Non testé (à faire sur ton téléphone, voir la checklist)**
- Fluidité réelle sur un Android milieu de gamme : **je ne sais pas**.
- Toucher réel avec un vrai doigt, ressenti du glisser, confort de la zone de capture.
- Son sur matériel réel, vibration, partage Android, installation Chrome.
- L'équilibrage du score pour un humain : seuils des défis calibrés avec un bot, à ajuster après quelques parties.
- Comportement si le navigateur tue l'application en arrière-plan (la partie en cours peut alors ne pas être comptée).
- Safari / iOS : non visé.

## 9. Pour modifier

- Vitesse, fréquence, charbon : `Logic.difficulty` dans `game.js`.
- Durée de partie : `GAME_SECONDS`.
- Défis du jour : `CH_POOL`. Apparences et conditions : `SKINS`.
- Mode debug (desktop) : ajouter `?debug` à l'adresse expose `window.__noel` pour les tests.
