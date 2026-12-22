# Atelier Pictural

[![CI](https://github.com/achillenr/atelier-peinture/actions/workflows/ci.yml/badge.svg)](https://github.com/achillenr/atelier-peinture/actions/workflows/ci.yml)
[![Demo](https://img.shields.io/badge/Demo-GitHub_Pages-brightgreen.svg)](https://achillenr.github.io/atelier-peinture/)
[![License: MIT](https://img.shields.io/badge/License-MIT-blue.svg)](LICENSE)

> **Démo en ligne :** https://achillenr.github.io/atelier-peinture/

Moteur de peinture et de dessin procédural côté client écrit en TypeScript et React 19. L'application analyse une image source, planifie une séquence déterministe de coups de pinceau guidés par le champ tangent des contours (*Edge Tangent Flow*) et simule le dépôt de pigments sur une surface texturée dans un Web Worker dédié.

## Fonctionnalités

- **Analyse d'image et guidage** : calcul du champ d'orientation ETF (`etf.ts`), cartes de saillance et de protection des contours (`guidanceMaps.ts`), classification automatique de la source (`sourceClassifier.ts`) et mesure d'erreur perceptuelle en espace CIELAB ($\Delta E$).
- **Planificateur multi-passes déterministe** : génération reproductible à graine fixe (`rng.ts`) orchestrant des passes successives (ébauche tonale, modelé protégé, structures, détails fins, accents).
- **10 médiums physiques simulés** : aérographe (`airbrush`), fusain (`charcoal`), plume/encre G-Pen (`inkPen`), marqueur (`marker`), pinceau huile (`oilBrush`), couteau à peindre (`paletteKnife`), pastel sec (`pastel`), crayon (`pencil`), brosse de précision (`precisionBrush`) et aquarelle (`watercolor`).
- **Presets artistiques** : styles photoréaliste, pastel doux, aquarelle, manga noir et blanc (trames *screentone* + G-Pen) et manga couleur, tous paramétrables en direct via l'inspecteur.
- **Rendu non bloquant & exports** : exécution complète dans un Web Worker (`paintWorker.ts`), zoom/pan fluide centré sur le curseur, export PNG, **export vectoriel SVG** (courbes quadratiques `Q` et pointillés) et **enregistrement vidéo timelapse**.

## Architecture

```text
atelier-peinture/
├── index.html
├── src/
│   ├── core/
│   │   ├── analysis/        # ETF, cartes de guidage, classification de source
│   │   ├── color/           # Conversions sRGB / CIELAB et calcul ΔE
│   │   ├── export/          # Exporteur SVG vectoriel
│   │   ├── math/            # PRNG déterministe
│   │   ├── planner/         # Planificateur de traits multi-passes
│   │   ├── presets/         # Recettes de styles et validation
│   │   ├── samples/         # Images de démonstration intégrées
│   │   ├── substrate/       # Simulation du grain papier et surface picturale
│   │   ├── tools/           # Implémentation des 10 médiums physiques
│   │   └── __tests__/       # Suite de 23 tests Vitest (couleur, analyse, outils, pipeline)
│   ├── ui/                  # Interface React 19 (viewport, panneaux, timelapse)
│   └── worker/              # Web Worker de rendu et protocole de messages
├── package.json
├── vite.config.ts
├── vitest.config.ts
└── Makefile
```

## Prérequis

- Node.js 20+ et npm

## Commandes

| Action | Via `Makefile` | Commande directe |
| :--- | :--- | :--- |
| Afficher l'aide | `make help` | — |
| Installer les dépendances | `make install` | `npm ci` |
| Lancer en développement | `make dev` | `npm run dev` |
| Build de production | `make build` | `npm run build` |
| Prévisualiser le build | `make preview` | `npm run preview` |
| Exécuter les 23 tests Vitest | `make test` | `npm test` |
| Vérification TypeScript | `make typecheck` | `npm run typecheck` |
| Nettoyer `dist/` | `make clean` | — |

## Licence

Distribué sous licence [MIT](LICENSE).
