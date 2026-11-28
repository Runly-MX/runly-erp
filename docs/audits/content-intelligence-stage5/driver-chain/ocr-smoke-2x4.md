# OCR corpus smoke (seed 20261126, 19 files, synthetic=True)

| Modo | Archivos | Errores | CER | WER | Ids exactos | Recall busqueda | Precision busqueda | s medio | s p95 | RSS max MiB | 2das pasadas |
|---|---|---|---|---|---|---|---|---|---|---|---|
| fast | 17 | 1 | 0.109 | 0.118 | 0.900 | 0.842 | 0.727 | 0.45 | 1.17 | 125 | 0 |
| balanced | 17 | 1 | 0.041 | 0.050 | 0.950 | 0.895 | 0.739 | 0.87 | 2.25 | 137 | 2 |
| accurate | 17 | 1 | 0.042 | 0.059 | 0.950 | 0.895 | 0.739 | 1.03 | 2.35 | 137 | 5 |

## Por tipo

| Grupo | Modo | Archivos | Errores | CER | Ids exactos | s medio | 2das pasadas |
|---|---|---|---|---|---|---|---|
| device-label | fast | 3 | 0 | 0.000 | 1.000 | 0.49 | 0 |
| device-label | balanced | 3 | 0 | 0.000 | 1.000 | 0.86 | 0 |
| device-label | accurate | 3 | 0 | 0.000 | 1.000 | 1.47 | 3 |
| glare-shadow | fast | 1 | 0 | 1.000 | 0.000 | 0.32 | 0 |
| glare-shadow | balanced | 1 | 0 | 0.696 | 0.000 | 1.23 | 2 |
| glare-shadow | accurate | 1 | 0 | 0.717 | 0.000 | 1.44 | 2 |
| heic-photo | fast | 0 | 1 | - | 0.000 | - | 0 |
| heic-photo | balanced | 0 | 1 | - | 0.000 | - | 0 |
| heic-photo | accurate | 0 | 1 | - | 0.000 | - | 0 |
| invoice | fast | 1 | 0 | 0.000 | 1.000 | 0.28 | 0 |
| invoice | balanced | 1 | 0 | 0.000 | 1.000 | 0.48 | 0 |
| invoice | accurate | 1 | 0 | 0.000 | 1.000 | 0.56 | 0 |
| office | fast | 4 | 0 | 0.000 | 1.000 | 0.00 | 0 |
| office | balanced | 4 | 0 | 0.000 | 1.000 | 0.00 | 0 |
| office | accurate | 4 | 0 | 0.000 | 1.000 | 0.00 | 0 |
| pdf-digital | fast | 1 | 0 | 0.000 | 1.000 | 0.03 | 0 |
| pdf-digital | balanced | 1 | 0 | 0.000 | 1.000 | 0.02 | 0 |
| pdf-digital | accurate | 1 | 0 | 0.000 | 1.000 | 0.02 | 0 |
| pdf-hybrid | fast | 1 | 0 | 0.000 | 1.000 | 1.12 | 0 |
| pdf-hybrid | balanced | 1 | 0 | 0.000 | 1.000 | 2.13 | 0 |
| pdf-hybrid | accurate | 1 | 0 | 0.000 | 1.000 | 2.22 | 0 |
| pdf-rotated | fast | 2 | 0 | 0.424 | 0.500 | 1.19 | 0 |
| pdf-rotated | balanced | 2 | 0 | 0.000 | 1.000 | 2.25 | 0 |
| pdf-rotated | accurate | 2 | 0 | 0.000 | 1.000 | 2.35 | 0 |
| pdf-scanned | fast | 1 | 0 | 0.000 | 1.000 | 1.16 | 0 |
| pdf-scanned | balanced | 1 | 0 | 0.000 | 1.000 | 2.19 | 0 |
| pdf-scanned | accurate | 1 | 0 | 0.000 | 1.000 | 2.29 | 0 |
| perspective-label | fast | 1 | 0 | 0.000 | 1.000 | 0.28 | 0 |
| perspective-label | balanced | 1 | 0 | 0.000 | 1.000 | 0.62 | 0 |
| perspective-label | accurate | 1 | 0 | 0.000 | 1.000 | 0.73 | 0 |
| screenshot | fast | 1 | 0 | 0.000 | 1.000 | 0.39 | 0 |
| screenshot | balanced | 1 | 0 | 0.000 | 1.000 | 0.63 | 0 |
| screenshot | accurate | 1 | 0 | 0.000 | 1.000 | 0.73 | 0 |
| small-label | fast | 1 | 0 | 0.000 | 1.000 | 0.28 | 0 |
| small-label | balanced | 1 | 0 | 0.000 | 1.000 | 0.35 | 0 |
| small-label | accurate | 1 | 0 | 0.000 | 1.000 | 0.46 | 0 |

## Por dificultad

| Grupo | Modo | Archivos | Errores | CER | Ids exactos | s medio | 2das pasadas |
|---|---|---|---|---|---|---|---|
| clean | fast | 8 | 1 | 0.000 | 1.000 | 0.25 | 0 |
| clean | balanced | 8 | 1 | 0.000 | 1.000 | 0.44 | 0 |
| clean | accurate | 8 | 1 | 0.000 | 1.000 | 0.47 | 0 |
| hard | fast | 5 | 0 | 0.200 | 0.800 | 0.38 | 0 |
| hard | balanced | 5 | 0 | 0.139 | 0.800 | 0.82 | 2 |
| hard | accurate | 5 | 0 | 0.143 | 0.800 | 1.26 | 5 |
| moderate | fast | 4 | 0 | 0.212 | 0.800 | 0.96 | 0 |
| moderate | balanced | 4 | 0 | 0.000 | 1.000 | 1.79 | 0 |
| moderate | accurate | 4 | 0 | 0.000 | 1.000 | 1.89 | 0 |
