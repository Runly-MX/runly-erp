# OCR corpus standard (seed 20261126, 160 files, synthetic=True)

| Modo | Archivos | Errores | CER | WER | Ids exactos | Recall busqueda | Precision busqueda | s medio | s p95 | RSS max MiB | 2das pasadas |
|---|---|---|---|---|---|---|---|---|---|---|---|
| fast | 144 | 8 | 0.149 | 0.196 | 0.798 | 0.738 | 0.797 | 0.45 | 1.17 | 126 | 0 |
| balanced | 144 | 8 | 0.072 | 0.099 | 0.887 | 0.831 | 0.811 | 0.87 | 2.25 | 137 | 24 |
| accurate | 144 | 8 | 0.069 | 0.091 | 0.917 | 0.863 | 0.807 | 1.06 | 2.35 | 137 | 40 |

## Por tipo

| Grupo | Modo | Archivos | Errores | CER | Ids exactos | s medio | 2das pasadas |
|---|---|---|---|---|---|---|---|
| device-label | fast | 32 | 0 | 0.175 | 0.594 | 0.44 | 0 |
| device-label | balanced | 32 | 0 | 0.116 | 0.688 | 0.82 | 6 |
| device-label | accurate | 32 | 0 | 0.104 | 0.844 | 1.24 | 11 |
| glare-shadow | fast | 8 | 0 | 0.839 | 0.125 | 0.33 | 0 |
| glare-shadow | balanced | 8 | 0 | 0.727 | 0.125 | 1.18 | 14 |
| glare-shadow | accurate | 8 | 0 | 0.724 | 0.125 | 1.52 | 18 |
| heic-photo | fast | 0 | 8 | - | 0.000 | - | 0 |
| heic-photo | balanced | 0 | 8 | - | 0.000 | - | 0 |
| heic-photo | accurate | 0 | 8 | - | 0.000 | - | 0 |
| invoice | fast | 8 | 0 | 0.131 | 0.812 | 0.39 | 0 |
| invoice | balanced | 8 | 0 | 0.002 | 0.938 | 0.62 | 0 |
| invoice | accurate | 8 | 0 | 0.000 | 1.000 | 0.85 | 2 |
| office | fast | 32 | 0 | 0.000 | 1.000 | 0.00 | 0 |
| office | balanced | 32 | 0 | 0.000 | 1.000 | 0.00 | 0 |
| office | accurate | 32 | 0 | 0.000 | 1.000 | 0.00 | 0 |
| pdf-digital | fast | 8 | 0 | 0.000 | 1.000 | 0.02 | 0 |
| pdf-digital | balanced | 8 | 0 | 0.000 | 1.000 | 0.02 | 0 |
| pdf-digital | accurate | 8 | 0 | 0.000 | 1.000 | 0.02 | 0 |
| pdf-hybrid | fast | 8 | 0 | 0.001 | 1.000 | 1.12 | 0 |
| pdf-hybrid | balanced | 8 | 0 | 0.001 | 1.000 | 2.12 | 0 |
| pdf-hybrid | accurate | 8 | 0 | 0.000 | 1.000 | 2.32 | 1 |
| pdf-rotated | fast | 16 | 0 | 0.455 | 0.500 | 1.17 | 0 |
| pdf-rotated | balanced | 16 | 0 | 0.000 | 1.000 | 2.25 | 0 |
| pdf-rotated | accurate | 16 | 0 | 0.002 | 1.000 | 2.42 | 2 |
| pdf-scanned | fast | 8 | 0 | 0.089 | 1.000 | 1.18 | 0 |
| pdf-scanned | balanced | 8 | 0 | 0.089 | 1.000 | 2.21 | 0 |
| pdf-scanned | accurate | 8 | 0 | 0.089 | 1.000 | 2.31 | 0 |
| perspective-label | fast | 8 | 0 | 0.019 | 0.625 | 0.27 | 0 |
| perspective-label | balanced | 8 | 0 | 0.005 | 0.875 | 0.69 | 2 |
| perspective-label | accurate | 8 | 0 | 0.003 | 0.875 | 0.88 | 4 |
| screenshot | fast | 8 | 0 | 0.000 | 1.000 | 0.38 | 0 |
| screenshot | balanced | 8 | 0 | 0.000 | 1.000 | 0.63 | 0 |
| screenshot | accurate | 8 | 0 | 0.000 | 1.000 | 0.73 | 0 |
| small-label | fast | 8 | 0 | 0.000 | 1.000 | 0.26 | 0 |
| small-label | balanced | 8 | 0 | 0.000 | 1.000 | 0.45 | 2 |
| small-label | accurate | 8 | 0 | 0.003 | 0.875 | 0.56 | 2 |

## Por dificultad

| Grupo | Modo | Archivos | Errores | CER | Ids exactos | s medio | 2das pasadas |
|---|---|---|---|---|---|---|---|
| clean | fast | 66 | 4 | 0.000 | 0.988 | 0.25 | 0 |
| clean | balanced | 66 | 4 | 0.000 | 0.988 | 0.43 | 0 |
| clean | accurate | 66 | 4 | 0.000 | 0.988 | 0.49 | 2 |
| hard | fast | 45 | 0 | 0.276 | 0.533 | 0.36 | 0 |
| hard | balanced | 45 | 0 | 0.212 | 0.644 | 0.83 | 24 |
| hard | accurate | 45 | 0 | 0.203 | 0.733 | 1.20 | 33 |
| moderate | fast | 33 | 4 | 0.275 | 0.692 | 0.97 | 0 |
| moderate | balanced | 33 | 4 | 0.023 | 0.949 | 1.81 | 0 |
| moderate | accurate | 33 | 4 | 0.023 | 0.974 | 1.98 | 5 |
