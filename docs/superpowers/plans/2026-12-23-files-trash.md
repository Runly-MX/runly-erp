# Plan: runly.files Papelera

Spec: `docs/superpowers/specs/2026-12-23-files-trash-design.md`.

1. Migration `20270311000000_files_trash`: `file_folder.trashed_at/trashed_by_id`, `file_asset.trash_folder_id`,
   `invalidate_file` keeps content on disable. Prisma schema fields.
2. API files-service: `delete` trashes active files; `list` hides trashed by default and supports `workspace=trash`;
   internal `purgeFiles`.
3. API folders service: trash/restore/purge folder subtree; tree and folder lookups skip trashed subtrees;
   `listTrash`.
4. Routes: `POST /files/trash`, `/restore`, `/purge`, `/empty`, `GET /files/folders/trash`.
5. Desactivados providers: files provider lists only individual trash, auto-purges at 30 days; folder provider.
6. UI: sidebar "Papelera", trash view, menu and selection-bar "Mover a la papelera", undo toast, folder dialog copy.
7. Tests for trash/restore/purge logic; build; lint.
