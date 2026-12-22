# Atelier Pictural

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
└── vitest.config.ts
```

## Prérequis

- Node.js 20+ et npm

## Installation et utilisation

```bash
npm install
npm run dev
```

Ouvrir ensuite l'URL affichée par Vite (par défaut `http://localhost:5173`).

### Build de production

```bash
npm run build
npm run preview
```

### Tests unitaires et pipeline

```bash
npm test
```

La suite Vitest (23 tests) valide les conversions CIELAB, l'analyse ETF/guidage, le comportement des outils physiques, le déterminisme par graine, la convergence perceptuelle $\Delta E$, les styles Manga et l'export SVG.

## Licence

Distribué sous licence [MIT](LICENSE).
