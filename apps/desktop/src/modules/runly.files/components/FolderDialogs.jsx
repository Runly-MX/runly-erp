import { useMemo, useState } from "react";
import {
  Button,
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  Input,
  PublicLinksPanel,
  SelectField,
  cn,
} from "@runly/ui";
import { ChevronRight, Download, Eye, Folder, FolderPen, FolderPlus, FolderSymlink, FolderTree, ImageUp, Share2, Upload, Users } from "lucide-react";
import { runly } from "../../../lib/runly";
import { ROOT_FOLDER, childrenOf, descendantIds, folderPath, publicFolderPath } from "../lib/folders";
import { FolderMembersPanel } from "./FolderMembersPanel";

const SCOPES = [
  { value: "PRIVATE", label: "Privada: tú y las personas que elijas" },
  { value: "COMPANY", label: "Toda la empresa" },
];
// Upload links: anyone sends files into the folder without seeing it (spec 2026-12-23-files-folder-upload-links-design).
const UPLOAD_TEXTS = {
  usesLabel: "Máximo de archivos",
  usedLabel: "Archivos subidos",
  usesHint: "Si lo dejas vacío acepta hasta 200 archivos (máximo 1000).",
  expiryHint: "Si no eliges fecha, el enlace funciona 7 días (máximo 30).",
};
const LINK_MODES = [
  { value: "view", label: "Ver", short: "Ver los archivos", icon: Eye, description: "Sin descargar", hint: "Ven los archivos de la carpeta y sus subcarpetas, pero no los descargan." },
  { value: "download", label: "Descargar", short: "Ver y descargar", icon: Download, description: "Uno por uno o en ZIP", hint: "Ven los archivos y pueden descargarlos uno por uno o todos en un ZIP." },
  { value: "upload", label: "Subir archivos", short: "Subir archivos", icon: Upload, description: "Fotos, videos, PDF y más", hint: "Pueden subir cualquier archivo: fotos, videos, PDF, Excel, Word y más. No ven lo que ya contiene la carpeta.", ...UPLOAD_TEXTS },
  { value: "upload_images", label: "Solo fotos", short: "Subir solo fotos y videos", icon: ImageUp, description: "Fotos y videos, nada más", hint: "Solo aceptan fotos y videos; cualquier otro archivo se rechaza. No ven lo que ya contiene la carpeta.", ...UPLOAD_TEXTS },
];

// Create / rename. `folder` is the folder being renamed (null = create).
export function FolderNameDialog({ open, folder, parentShared, pending, onSubmit, onOpenChange }) {
  const [name, setName] = useState(folder?.name ?? "");
  const [scope, setScope] = useState(folder?.scope ?? "PRIVATE");
  const trimmed = name.trim();
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent size="md">
        <form
          className="grid gap-4"
          onSubmit={(event) => {
            event.preventDefault();
            if (trimmed) onSubmit({ name: trimmed, scope });
          }}
        >
          <DialogHeader icon={folder ? FolderPen : FolderPlus}>
            <DialogTitle>{folder ? "Renombrar carpeta" : "Nueva carpeta"}</DialogTitle>
            <DialogDescription>
              {folder ? "Cambia el nombre de la carpeta." : "Organiza tus archivos en carpetas y subcarpetas."}
            </DialogDescription>
          </DialogHeader>
          <Input autoFocus value={name} maxLength={120} placeholder="Nombre de la carpeta" aria-label="Nombre de la carpeta" onChange={(event) => setName(event.target.value)} />
          {!folder && (
            <SelectField
              id="folder-scope"
              label="Quién la ve"
              value={parentShared ? "COMPANY" : scope}
              options={SCOPES}
              disabled={parentShared}
              onChange={setScope}
            />
          )}
          {!folder && parentShared && <p className="-mt-2 text-xs text-[hsl(var(--muted-foreground))]">Está dentro de una carpeta compartida con la empresa.</p>}
          <DialogFooter>
            <Button type="button" variant="outline" onClick={() => onOpenChange(false)}>
              Cancelar
            </Button>
            <Button type="submit" disabled={!trimmed || pending}>
              {folder ? "Guardar" : "Crear"}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}

function PickerNode({ folders, parentId, depth, selected, blocked, onPick }) {
  return childrenOf(folders, parentId).map((f) => {
    const disabled = blocked.has(f.id);
    return (
      <div key={f.id}>
        <button
          type="button"
          disabled={disabled}
          onClick={() => onPick(f.id)}
          style={{ paddingLeft: 8 + depth * 16 }}
          className={cn(
            "flex w-full items-center gap-2 rounded-md py-1.5 pr-2 text-left text-sm transition-colors disabled:opacity-40",
            selected === f.id ? "bg-[hsl(var(--muted))] font-medium" : "hover:bg-[hsl(var(--muted))]/60",
          )}
        >
          {depth > 0 && <ChevronRight className="h-3 w-3 shrink-0 text-[hsl(var(--muted-foreground))]" />}
          {f.scope === "COMPANY" ? <Users className="h-4 w-4 shrink-0" /> : <Folder className="h-4 w-4 shrink-0" />}
          <span className="truncate">{f.name}</span>
        </button>
        <PickerNode folders={folders} parentId={f.id} depth={depth + 1} selected={selected} blocked={blocked} onPick={onPick} />
      </div>
    );
  });
}

// Destination picker for moving files or a folder. `moving` (a folder id)
// blocks that folder and everything inside it.
export function FolderPickerDialog({ open, title, description, folders, moving = null, current = null, pending, onSubmit, onOpenChange }) {
  const [selected, setSelected] = useState(current ?? ROOT_FOLDER);
  const blocked = useMemo(() => (moving ? descendantIds(folders, moving) : new Set()), [folders, moving]);
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent size="md">
        <DialogHeader icon={FolderSymlink}>
          <DialogTitle>{title}</DialogTitle>
          {description && <DialogDescription>{description}</DialogDescription>}
        </DialogHeader>
        <div className="max-h-72 overflow-y-auto rounded-md border border-[hsl(var(--border))] p-1">
          <button
            type="button"
            onClick={() => setSelected(ROOT_FOLDER)}
            className={cn(
              "flex w-full items-center gap-2 rounded-md px-2 py-1.5 text-left text-sm transition-colors",
              selected === ROOT_FOLDER ? "bg-[hsl(var(--muted))] font-medium" : "hover:bg-[hsl(var(--muted))]/60",
            )}
          >
            <FolderTree className="h-4 w-4 shrink-0" />
            Mis carpetas (raíz)
          </button>
          <PickerNode folders={folders} parentId={null} depth={1} selected={selected} blocked={blocked} onPick={setSelected} />
        </div>
        <DialogFooter>
          <Button variant="outline" onClick={() => onOpenChange(false)}>
            Cancelar
          </Button>
          <Button disabled={pending || blocked.has(selected)} onClick={() => onSubmit(selected === ROOT_FOLDER ? null : selected)}>
            Mover aquí
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

// Who sees the folder + its public links (anyone with a link browses the
// folder, its subfolders and their files without logging in).
export function FolderShareDialog({ folder, token, pending, onChangeScope, onOpenChange }) {
  const linksApi = useMemo(() => {
    const unwrap = (response) => response?.data ?? response;
    const withPath = (link) => ({ ...link, path: publicFolderPath(link.token) });
    return {
      list: async () => (unwrap(await runly.files.folders.listLinks(folder.id, token)) ?? []).map(withPath),
      create: async ({ mode, label, expiresAt, maxUses }) => withPath(unwrap(await runly.files.folders.createLink(folder.id, { mode, label, expiresAt, maxUses }, token))),
      revoke: (linkId) => runly.files.folders.revokeLink(folder.id, linkId, token),
    };
  }, [folder.id, token]);
  return (
    <Dialog open onOpenChange={onOpenChange}>
      <DialogContent size="lg" scrollable className="max-h-[85dvh]">
        <DialogHeader icon={Share2}>
          <DialogTitle>Compartir «{folder.name}»</DialogTitle>
          <DialogDescription>Define quién ve la carpeta dentro de Runly y crea enlaces para personas externas.</DialogDescription>
        </DialogHeader>
        <div className="grid min-h-0 flex-1 gap-5 overflow-y-auto">
          <div className="grid gap-1.5">
            <SelectField id="folder-share-scope" label="Quién la ve en Runly" value={folder.scope} options={SCOPES} disabled={pending} onChange={onChangeScope} />
            <p className="text-xs text-[hsl(var(--muted-foreground))]">
              Al compartirla con la empresa, también se comparten las subcarpetas. Los archivos que muevas a una carpeta compartida pasan a ser visibles para la empresa.
            </p>
          </div>
          {folder.scope !== "COMPANY" && (
            <div className="border-t pt-4">
              <FolderMembersPanel folder={folder} token={token} />
            </div>
          )}
          <div className="border-t pt-4">
            <PublicLinksPanel title="Enlaces públicos" api={linksApi} modes={LINK_MODES} />
            <p className="mt-2 text-xs text-[hsl(var(--muted-foreground))]">
              Comparte la carpeta con personas sin cuenta en Runly: para que vean o descarguen sus archivos, o para que te suban archivos a ella sin ver lo que contiene.
            </p>
          </div>
        </div>
      </DialogContent>
    </Dialog>
  );
}

function PropRow({ label, value }) {
  return (
    <div className="flex items-start justify-between gap-3 border-b border-[hsl(var(--border))]/60 py-1.5">
      <span className="text-xs text-[hsl(var(--muted-foreground))]">{label}</span>
      <span className="break-all text-right text-sm">{value || "—"}</span>
    </div>
  );
}

// "Propiedades" of a folder: where it lives, what it holds and who sees it.
export function FolderPropertiesDialog({ folder, folders, onOpenChange }) {
  const path = ["Mis carpetas", ...folderPath(folders, folder.id).map((f) => f.name)].join(" / ");
  const subfolders = childrenOf(folders, folder.id).length;
  const date = (v) => (v ? new Date(v).toLocaleString("es-MX") : null);
  return (
    <Dialog open onOpenChange={onOpenChange}>
      <DialogContent size="md">
        <DialogHeader icon={Folder}>
          <DialogTitle>Propiedades</DialogTitle>
          <DialogDescription>{folder.name}</DialogDescription>
        </DialogHeader>
        <div>
          <PropRow label="Nombre" value={folder.name} />
          <PropRow label="Ubicación" value={path} />
          <PropRow label="Contiene" value={`${folder.fileCount ?? 0} archivos, ${subfolders} subcarpetas`} />
          <PropRow label="Quién la ve" value={folder.scope === "COMPANY" ? "Toda la empresa" : folder.memberCount ? `Privada, compartida con ${folder.memberCount} personas` : "Privada"} />
          <PropRow label="Creada" value={date(folder.createdAt)} />
          <PropRow label="Modificada" value={date(folder.updatedAt)} />
        </div>
        <DialogFooter>
          <Button type="button" onClick={() => onOpenChange(false)}>Cerrar</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
