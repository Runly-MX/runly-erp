# runly.files: Papelera (trash)

Status: approved by the owner 2026-12-23 (decisions below). Plan: `docs/superpowers/plans/2026-12-23-files-trash.md`.

## Problem

Deleting a file in Files erased it immediately (Storage object and row). There was no way to recover a mistake and no
trash in the folder tree. Deleting a folder moved its files up instead of removing them. Disabled files (`enabled=false`)
were still listed next to active ones.

## Decisions (owner)

1. Deleting a folder sends the folder **and its contents** to the trash; restoring brings everything back where it was.
2. Items in the trash are purged automatically after **30 days**; they can also be purged or emptied by hand.
3. Each person sees what they deleted; company admins see and manage the whole company's trash.

## Design

- **Trashed file** = `enabled=false`, the platform's existing soft-delete state ("Desactivados"). `updatedAt` is the
  trash time. `DELETE /files/:id` trashes an active file and permanently deletes an already-trashed one.
- **Trashed folder** = `file_folder.trashed_at` set on the folder that was deleted (the trash root). Descendant folders
  stay untouched and are hidden because an ancestor is trashed. Active files of the whole subtree become
  `enabled=false` with `file_asset.trash_folder_id = <root>`, so restoring the folder restores exactly those files and
  not files that were trashed individually before.
- Restore of a file whose folder is gone or in the trash puts it at the root; restore of a folder whose parent is gone
  or in the trash puts it at the root.
- Purge = existing hard delete (Storage object removed, row deleted). Office/versioned files keep their history and stay
  disabled (existing rule).
- OCR results and display copies survive trash/restore: the `invalidate_file` trigger no longer drops the content job
  when a file is disabled. Search and all content routes already require `enabled`.
- Listing: `GET /files` hides trashed files by default (`enabled=all` or `false` to see them); `workspace=trash` lists
  individually trashed files (own ones, all for admins). `GET /files/folders/trash` lists trashed folders.
- Bulk: `POST /files/trash` (move to trash), `/files/trash/restore`, `/files/trash/purge`, `/files/trash/empty`.
- Retention: the files trash providers in Desactivados auto-purge after 30 days (grace starts at deploy for files that
  were already disabled). A company with retention 0 (never) is not purged.
- UI: "Papelera" in the Files sidebar with restore / delete permanently / empty; "Mover a la papelera" in item menus and
  in the selection bar; deleting a file shows an undo toast.

## Out of scope

Restoring revoked public links of a trashed folder; module screens that query attachments with raw SQL and ignore
`enabled` (unchanged from the existing "Deshabilitar" behavior).
