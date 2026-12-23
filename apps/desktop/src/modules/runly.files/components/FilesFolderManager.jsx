import { useState } from "react";
import { ConfirmDialog } from "@runly/ui";
import { Loader2, Trash2 } from "lucide-react";
import { FolderExplorerBar } from "./FolderExplorerBar";
import { FolderNameDialog, FolderPickerDialog, FolderPropertiesDialog, FolderShareDialog } from "./FolderDialogs";
import { ROOT_FOLDER } from "../lib/folders";

// Folder browsing UI for "Mis carpetas" plus every folder/file-move dialog.
// `moveFileIds` is set by the screen when files are sent to a folder.
// `dialog` is owned by the screen so the sidebar tree's context menu can open
// the same dialogs ({ type: "create" | "rename" | "move" | "share" | "delete", folder, parentId }).
export function FilesFolderManager({
  api,
  token,
  folder,
  showBar,
  canCreate,
  canManage,
  dialog,
  setDialog,
  moveFileIds,
  moveFolderIds = [],
  onMoveItems,
  onMoveFilesClose,
  onOpen,
  onDropItems,
  hideSubfolders,
}) {
  const { folders } = api;
  const current = folder && folder !== ROOT_FOLDER ? folders.find((f) => f.id === folder) : null;
  const createParentId = dialog?.parentId !== undefined ? dialog.parentId : current?.id ?? null;
  const close = () => setDialog(null);
  const [removal, setRemoval] = useState({ busy: false, error: null });
  const deleteCount = dialog?.type === "delete" ? (folders.find((f) => f.id === dialog.folder?.id)?.fileCount ?? 0) : 0;

  return (
    <>
      {showBar && (
        <FolderExplorerBar
          folders={folders}
          folder={folder}
          canCreate={canCreate}
          canManage={canManage}
          onOpen={onOpen}
          onDropItems={onDropItems}
          hideSubfolders={hideSubfolders}
          onCreate={() => setDialog({ type: "create" })}
          onRename={(f) => setDialog({ type: "rename", folder: f })}
          onMove={(f) => setDialog({ type: "move", folder: f })}
          onShare={(f) => setDialog({ type: "share", folder: f })}
          onDelete={(f) => setDialog({ type: "delete", folder: f })}
        />
      )}

      {dialog?.type === "create" && (
        <FolderNameDialog
          open
          parentShared={folders.find((f) => f.id === createParentId)?.scope === "COMPANY"}
          onOpenChange={(open) => !open && close()}
          onSubmit={async ({ name, scope }) => {
            const created = await api.createFolder({ name, scope, parentId: createParentId });
            if (created) close();
          }}
        />
      )}
      {dialog?.type === "rename" && (
        <FolderNameDialog
          open
          folder={dialog.folder}
          onOpenChange={(open) => !open && close()}
          onSubmit={async ({ name }) => {
            if (await api.updateFolder(dialog.folder.id, { name })) close();
          }}
        />
      )}
      {dialog?.type === "move" && (
        <FolderPickerDialog
          open
          title={`Mover «${dialog.folder.name}»`}
          description="Elige la carpeta de destino."
          folders={folders}
          moving={dialog.folder.id}
          current={dialog.folder.parentId}
          onOpenChange={(open) => !open && close()}
          onSubmit={async (parentId) => {
            if (await api.updateFolder(dialog.folder.id, { parentId })) close();
          }}
        />
      )}
      {(moveFileIds?.length > 0 || moveFolderIds.length > 0) && (
        <FolderPickerDialog
          open
          title={moveFileIds?.length + moveFolderIds.length === 1 ? "Mover elemento" : `Mover ${(moveFileIds?.length ?? 0) + moveFolderIds.length} elementos`}
          description="Solo se pueden mover documentos de Archivos que hayas subido tú y carpetas que administres."
          folders={folders}
          current={current?.id ?? null}
          onOpenChange={(open) => !open && onMoveFilesClose(false)}
          onSubmit={async (folderId) => {
            await onMoveItems(folderId);
            onMoveFilesClose(true);
          }}
        />
      )}
      {dialog?.type === "properties" && (
        <FolderPropertiesDialog folder={folders.find((f) => f.id === dialog.folder.id) ?? dialog.folder} folders={folders} onOpenChange={(open) => !open && close()} />
      )}
      {dialog?.type === "share" && folders.some((f) => f.id === dialog.folder.id) && (
        <FolderShareDialog
          folder={folders.find((f) => f.id === dialog.folder.id)}
          token={token}
          onOpenChange={(open) => !open && close()}
          onChangeScope={(scope) => api.updateFolder(dialog.folder.id, { scope })}
        />
      )}
      <ConfirmDialog
        open={dialog?.type === "delete"}
        onOpenChange={(open) => {
          if (open || removal.busy) return;
          setRemoval({ busy: false, error: null });
          close();
        }}
        title="¿Mover la carpeta a la papelera?"
        icon={Trash2}
        description="La carpeta se va a la papelera con sus subcarpetas y archivos. Puedes restaurarla durante 30 días; después se elimina definitivamente. Sus enlaces públicos dejan de funcionar."
        detail={deleteCount ? `${dialog?.folder?.name} · ${deleteCount} ${deleteCount === 1 ? "archivo" : "archivos"}` : dialog?.folder?.name}
        confirmLabel={removal.error ? "Reintentar" : "Mover a la papelera"}
        loading={removal.busy}
        onConfirm={async () => {
          const target = dialog.folder;
          setRemoval({ busy: true, error: null });
          const result = await api.removeFolder(target.id);
          setRemoval({ busy: false, error: result?.error ?? null });
          if (result?.ok) {
            close();
            if (folder === target.id) onOpen(target.parentId ?? ROOT_FOLDER);
          }
        }}
      >
        {removal.busy ? (
          <p role="status" className="flex items-center gap-2 text-sm text-[hsl(var(--muted-foreground))]">
            <Loader2 className="h-4 w-4 shrink-0 animate-spin" />
            {deleteCount > 100
              ? `Moviendo ${deleteCount} archivos a la papelera. En carpetas grandes puede tardar unos segundos; no cierres esta ventana.`
              : "Moviendo a la papelera..."}
          </p>
        ) : removal.error ? (
          <p role="alert" className="text-sm text-[hsl(var(--destructive))]">{removal.error}</p>
        ) : null}
      </ConfirmDialog>
    </>
  );
}
