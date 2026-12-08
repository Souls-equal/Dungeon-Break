# Proposition : Boss d'End-Game — Suggestion Joueur

> **Source :** suggestion d'un des joueurs les plus avancés du jeu (end-game).  
> **Statut :** proposition communautaire — non implémenté, à discuter / équilibrer.  
> **Objectif :** donner un vrai palier après le contenu actuel (Hell / Endless) avec des combats lisibles, punissants mais justes, et des récompenses qui valent le farm.

Ce document reformule et développe la proposition originale (en anglais) en français, en gardant tous les chiffres et idées du joueur et en ajoutant le contexte design / équilibrage qui manquait.

---

## 1. Contexte — où on en est

Aujourd'hui, un joueur end-game tourne autour de :

- **4 500 HP** (vie de base + blessings / armures)
- **1 300 de dégâts par hit** sans optimisation full dégâts — **~2 000** atteignable en build dégâts
- En face, les mobs/donjons montent en HP/dégâts de façon linéaire (+2 % par salle en Endless), mais il n'y a pas de **rencontre marquante** : pas de mécanique à apprendre, pas de loot exclusif qui fait rêver.

La proposition part de ce constat :

> Il faut des boss avec **50 000 à 200 000 HP** (et un boss final à **400 000 HP**), qui tapent entre **100 et 300 de dégâts par coup**, et qui **dropent des armes exclusives meilleures que la Nova Blade**.  
> La qualité du drop dépendrait des **dégâts totaux que tu as infligés au boss** — récompenser la participation, pas le last-hit.

C'est une bonne base : un combat de 40 à 90 secondes à 1,5k DPS moyen donne 60k–135k de dégâts, donc la fourchette 50–200k force à bien jouer / être stuff, sans être un sac à PV interminable. Le boss à 400k est volontairement un mur.

### Principes retenus pour l'intégration

- **Arène dédiée** : un chunk template `kind: "boss"` plat (20×20, 4 piliers pour se cacher), réutilise `src/dungeon/events.js` + `src/dungeon/loader.js` (`stampRoomInfo`).
- **Pas de one-shot gratuit** : tous les dégâts en % de HP max sont télégraphiés (particules + son 1 s avant), évitables par déplacement / saut.
- **Scalabilité** : HP boss × `1 + 0.15 × (joueurs-1)` et dégâts inchangés en coop, pour garder la tension sans punir le groupe.
- **Anti-frustration** : gel / pull / anneau n'affectent jamais à travers les murs de l'arène, et ne peuvent pas enchaîner deux contrôles sans 3 s de répit.
- **Récompense** : coffre de boss (pas un mob loot normal) → tirage dans une table exclusive, pondéré par `damageDealt / bossMaxHP`.

---

## 2. Système de récompense — « mieux que Nova Blade »

> Proposition originale : *drops exclusive weapons that are better than nova blade, based on how much dmg you dealt to the boss.*

### Idée développée

Chaque boss possède sa propre table de 3 armes (épée / arc / bâton par ex.), toutes **au-dessus de la Nova Blade (68 dmg)** :

- **Seuil D (50 % des HP du boss infligés)** : 1 roll dans la table boss, stat de base ~72–75 dmg.
- **Seuil C (75 %)** : +1 roll, chance de variante avec passif (ex: +10 % vitesse d'attaque).
- **Seuil B (100 % si tu as solo ou été top DPS du groupe)** : garantie d'une arme « propre » + 1 fragment légendaire.

Le % est calculé côté serveur (`damageDealt` tracké dans `src/dungeon/service.js` via `onPlayerDamagingMob`), donc pas d'exploit au vol de kill. En équipe, chacun a son propre compteur — tout le monde peut toucher le seuil si le groupe DPS bien.

Cela garde la Nova Blade pertinente pour le mid-game, et fait des armes de boss un vrai trophée end-game sans rendre le farm obligatoire en une seule soirée.

---

## 3. Boss des Glaces — le chasseur

> *Ice boss: Ice Dash, Dashes 20 blocks to the closest/most dangerous player (most dmg dealt so far) Iceball: fires iceball that freezes player in place for 5 seconds Ice Smash: Jumps up and smashes into the nearest player*

### Fantasy
Un golem de glace qui punit l'immobilité. Il ne court pas, il **traverse** l'arène.

### Stats proposées (base solo)
- **HP : 120 000** (dans la fourchette 50–200k)
- **Dégâts de contact : 180** (~4 % des 4 500 HP → 25 coups pour mourir sans soin)
- **Vitesse : 1.0** (joueur = 1.0, donc rattrapable si on sprint)

### Kit détaillé

**1. Ice Dash — toutes les 12 s**
> Fonce sur 20 blocs vers le joueur le plus menaçant (celui qui a infligé le plus de dégâts depuis le début du combat, pas le plus proche).

- Télégraphie : traînée de givre au sol 0,8 s + son `ice_crack`, puis dash à ~8 blocs/s.
- Touché : 220 dégâts + ralentissement 30 % pendant 2 s (pas un gel complet, pour laisser une porte de sortie).
- Raté : le boss reste 1,5 s immobile, fenêtre de DPS.
- *Pourquoi c'est intéressant :* ça force le top DPS à kiter, et donne de la respiration aux autres.

**2. Iceball — toutes les 8 s**
> Tire une boule de glace en ligne droite (vitesse ~10 blocs/s, hitbox 1 bloc) qui gèle le joueur touché sur place pendant 5 s.

- Télégraphie : le boss lève les bras 1 s → projectile lumineux.
- Gel : le joueur ne peut plus bouger mais **peut toujours attaquer / boire / bloquer**. Il subit -15 % de dégâts pendant le gel (compensation).
- Counter : se cacher derrière un pilier casse la boule. Un coéquipier peut frapper la prison de glace (15 HP) pour libérer plus vite.
- Anti-abus : immunité au gel 6 s après en être sorti.

**3. Ice Smash — toutes les 18 s, si un joueur est à < 6 blocs**
> Saute (0,6 s en l'air, ombre au sol) et s'écrase sur le joueur le plus proche. AoE 4 blocs, 250 dégâts au centre, 120 en bordure.

- Télégraphie : ombre qui grandit + cercle de particules blanches qui se resserre.
- Counter : sprinter hors du cercle ou sauter sur un pilier (le smash ne monte pas).
- En cas d'esquive, le sol reste gelé 4 s : +20 % de vitesse pour le boss dessus, -10 % pour les joueurs — incite à changer de zone.

**Rythme du combat :** Dash → 4 s → Iceball → 4 s → Smash → boucle. Lisible en 2 cycles, maîtrisable en 4.

---

## 4. Boss de la Forêt — le parasite

> *Forest boss: Tree growth: random tree grows in arena Vines: steals 25 hp from a random player, adds 10k back to boss health or smthing Natural Growth: increases its speed by 10% permanently, heals 10% health back*

### Fantasy
Un tronc ancien qui ne te tue pas d'un coup, mais qui **te vole et se soigne** si tu le laisses faire. Combat d'attrition.

### Stats proposées (base solo)
- **HP : 100 000**
- **Dégâts : 120** (plus faible, mais vol de vie constant)
- **Vitesse de base : 0.85** (lent, mais va accélérer)

### Kit détaillé

**1. Tree Growth — toutes les 15 s**
> Fait pousser un arbre aléatoire dans l'arène (1 parmi 8 positions).

- Effet : bloque la ligne de vue, peut coincer, mais offre aussi un abri contre les Vines.
- Limite : max 4 arbres simultanés, les plus vieux disparaissent après 30 s (pas d'arène bouchée).
- Tech : `api.setBlock(x,y,z, "Oak Log")` + `Leaves`, retirés via `scheduleTimeout` — déjà utilisé pour `geoMines`.

**2. Vines — toutes les 10 s**
> Lance des lianes sur un joueur au hasard : **vole 25 HP** instantanément et **rend 10 000 HP au boss**.

- Télégraphie : lianes vertes qui rampent 1 s avant d'arriver, bruit de feuillage.
- Counter : frapper les lianes (20 HP) avant qu'elles touchent, ou s'éloigner de > 10 blocs (elles ont une portée).
- Équilibrage : 25 HP = 0,5 % des 4 500 HP du joueur, mais 10k = 10 % du boss — si tu ignores la mécanique, le combat s'éternise. Si tu la joues, c'est gérable.
- En coop : 1 seul joueur visé à la fois, pas d'AoE.

**3. Natural Growth — toutes les 30 s (ou à 75 % / 50 % / 25 % HP)**
> **+10 % de vitesse permanente** (stackable) et **soin de 10 % des HP max** (soit 10k).

- Télégraphie : le boss s'enracine 2 s (particules vertes ascendantes), invulnérable mais immobile — fenêtre pour placer des dégâts avant le soin.
- Stack : 0,85 → 0,93 → 1,02 → 1,12 → devient plus rapide que le joueur à la fin, il faut le burst avant.
- Limite : max 4 stacks (+46 % vitesse), après ça ne donne plus que le soin.

**Rythme du combat :** lent au début, de plus en plus oppressant. Le message est clair : *ne traîne pas, coupe les lianes, profite de l'enracinement*.

---

## 5. Boss du Vide — le mur final

> *Void boss: Most dangerous boss, needs to be OP lol 400k health, 300 dmg drops OP weapon that gives a 1.5X multi to health and dmg, also beating it unlocks auto-roll blessings Void dash: dashes towards a random player, dealing 10% of their max health if hit Black Hole: pulls all players within a 10 block radius towards it, closer player is the more dmg it does and the more speed u need to escape Death ring: ring spreads out on floor, need to jump over it, deals 20% of max health.*

### Fantasy
Le boss final. Pas « difficile mais juste », **OP assumé**. Il est fait pour être perdu les premières fois, puis appris.

### Stats proposées (base solo, inchangées du joueur)
- **HP : 400 000** (2× à 8× les autres boss — un vrai DPS check)
- **Dégâts de contact : 300** (~6,5 % des 4 500 HP)
- **Vitesse : 1.1**

### Récompenses uniques
1. **Arme du Vide** : ~78–82 dmg de base, passif **×1,5 aux HP max et aux dégâts** quand équipée (soit ~6 750 HP et ~3 000 DPS potentiel en build opti). C'est énorme — voulu comme trophée, pas comme arme de tous les jours. Équilibrage possible : malus -20 % vitesse ou durabilité limitée.
2. **Déverrouille l'auto-roll des blessings** : option QoL très demandée — une fois le Vide tombé, un toggle en boutique permet de **relancer automatiquement une bénédiction** jusqu'à obtenir une rareté choisie (moyennant gold). Pas de P2W, juste du confort end-game.

### Kit détaillé

**1. Void Dash — toutes les 10 s**
> Fonce vers un joueur au hasard, inflige **10 % des HP max** si touché.

- Avec 4 500 HP → 450 dégâts. C'est beaucoup, mais télégraphié 1 s (trou noir qui se forme devant le boss).
- Counter : dash latéral, pilier, ou saut par-dessus (hitbox au sol).
- Après le dash, le boss est étourdi 1 s.

**2. Black Hole — toutes les 25 s**
> Aspire tous les joueurs dans un rayon de 10 blocs vers lui. Plus tu es proche, plus ça tire fort et plus ça fait mal.

- Phase 1 (3 s) : pull doux, 20 dégâts/tick si à < 3 blocs, 5 dégâts/tick à 8–10 blocs.
- Phase 2 (1 s) : implosion — 400 dégâts si tu es encore à < 2 blocs.
- Counter : courir à l'opposé (sprint + saut), ou se placer derrière un pilier (coupe le pull). En équipe, les joueurs peuvent se **tirer mutuellement** hors du trou (mécanique coop implicite).
- Télégraphie : ciel qui s'assombrit + particules violettes qui convergent.

**3. Death Ring — toutes les 20 s**
> Un anneau au sol s'étend depuis le boss (rayon 0 → 12 blocs en 2,5 s). Il faut **sauter par-dessus** quand il arrive, sinon **20 % des HP max** (900 dégâts à 4 500 HP).

- Hauteur de l'anneau : 1 bloc — un saut normal suffit, pas besoin de double-saut.
- Télégraphie : cercle lumineux au sol qui grandit + son grave qui monte.
- En coop : l'anneau passe à travers les piliers, mais les joueurs peuvent s'aligner pour sauter ensemble (moment coop visuel).
- Anti-spam : immunité 4 s après avoir été touché.

**Phases :**
- **100–60 % HP** : Dash + Ring seulement.
- **60–30 % HP** : ajoute Black Hole.
- **30–0 % HP** : les trois en boucle accélérée (cooldowns -20 %), le sol pulse en violet — le jeu dit clairement *c'est la fin, tout ou rien*.

---

## 6. Notes d'équilibrage et d'implémentation

### Pourquoi ces chiffres tiennent

Avec 1 300 DPS (joueur moyen end-game) :
- Boss 100k → ~77 s de DPS pur → ~100–110 s avec esquives → durée idéale.
- Boss 400k → ~308 s de DPS pur → ~6–7 min en pratique → combat d'endurance, justifie la récompense ×1,5.

Avec 2 000 DPS (build opti) : 50 s et 200 s respectivement — le skill et le stuff sont récompensés, mais le Void reste un mur.

### Ce qu'il faudrait coder (pistes)

- Réutiliser `src/dungeon/events.js` : `onBossEnter` (spawn 1 mob sur-statté + barre de vie en `middleText`), `onBossTick` (patterns), `onBossDeath` (coffre + `rewardBoss`).
- Templates : `[-44,1,0]` à `[-50,1,0]` tagués `{kind:"boss", eventId:"ice"|"forest"|"void"}`.
- Tracking dégâts : `Map<playerId, damageDealt>` remis à zéro à `enterBoss`, lu à `onBossDeath` pour le seuil.
- Armes : nouvelles entrées dans `src/weapons/config.js` + `src/crafting/itemStats.js`, **non craftables** (drop only).
- Auto-roll : flag `dungeonBreak.voidCleared.v1` en DB, check dans `src/blessing/service.js` pour afficher le toggle.

### Risques et garde-fous

- **Frustration gel 5 s** : déjà adouci (attaque possible + destruction par allié + immunité).
- **Arme ×1,5 trop forte** : la proposer comme arme à 2 mains (pas de bouclier) ou avec coût en gold par coup, à tester en bêta fermée avec les testeurs end-game.
- **Performance** : 1 boss = 1 mob custom, pas de horde → cap mobs actuel (64) largement OK.

---

## 7. Conclusion — ce que dit cette proposition

Ce n'est pas « 3 boss de plus ». C'est une **philosophie** :

> Un boss doit être **appris**, pas juste encaissé. Chaque mécanique a un télégraphe, un counter, et une punition proportionnée.

Le joueur qui a écrit ça l'a compris : il ne demande pas plus de HP, il demande **plus de sens** — un endroit où ses 2 000 DPS servent à quelque chose, et où mourir donne envie de revenir.

Si on livre ces 3 boss, on livre en même temps la preuve que Dungeon Break peut avoir un vrai end-game.

---

*Document généré à partir de la proposition originale du 2026-12-08, reformulée et étendue. À discuter en revue design avant tout développement.*
