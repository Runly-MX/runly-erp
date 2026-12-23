import { useMemo, useState } from "react";
import { useInfiniteQuery, useQuery, useQueryClient } from "@tanstack/react-query";
import { Badge, Button, ConfirmDialog, DataTable, formatBytes } from "@runly/ui";
import { File, Folder, RotateCcw, Trash2 } from "lucide-react";
import { toast } from "sonner";
import { runly } from "../../../lib/runly";
import { filesError } from "../lib/files-error";
import { FilesLoadMore } from "./FilesLoadMore";

const PAGE = 100;
const DAYS = 30;
const dateLabel = (value) => (value ? new Date(value).toLocaleDateString("es-MX", { day: "2-digit", month: "short", year: "numeric" }) : "");
const daysLeft = (value) => Math.max(0, DAYS - Math.floor((Date.now() - new Date(value).getTime()) / 86_400_000));

// Papelera of runly.files (spec 2026-12-23-files-trash-design): what each person deleted (all of it for admins),
// restorable for 30 days. Files that went with a folder are not listed alone: they follow their folder.
export function FilesTrashView({ token, userId, companyId, canDelete }) {
  const queryClient = useQueryClient();
  const [confirm, setConfirm] = useState(null);
  const [busy, setBusy] = useState(false);
  const foldersQuery = useQuery({
    queryKey: ["files-trash", "folders", userId, companyId],
    queryFn: () => runly.files.trash.folders(token),
    enabled: Boolean(token),
  });
  const filesQuery = useInfiniteQuery({
    queryKey: ["files-trash", "files", userId, companyId],
    queryFn: ({ pageParam }) => runly.files.list({ workspace: "trash", signedUrls: "0", sortBy: "updatedAt", sortDir: "desc", page: pageParam, pageSize: PAGE }, token),
    initialPageParam: 1,
    getNextPageParam: (last) => (last?.pagination && last.pagination.page < last.pagination.totalPages ? last.pagination.page + 1 : undefined),
    enabled: Boolean(token),
  });
  const totalFiles = filesQuery.data?.pages?.[0]?.pagination?.total ?? 0;
  const rows = useMemo(() => [
    ...(foldersQuery.data?.data ?? []).map((f) => ({ id: f.id, type: "folder", name: f.name, deletedAt: f.trashedAt, detail: `${f.fileCount} ${f.fileCount === 1 ? "archivo" : "archivos"}` })),
    ...(filesQuery.data?.pages ?? []).flatMap((p) => p?.data ?? []).map((f) => ({ id: f.id, type: "file", name: f.originalName, deletedAt: f.updatedAt, detail: formatBytes(f.sizeBytes ?? 0) })),
  ], [foldersQuery.data, filesQuery.data]);

  const refresh = () => Promise.all(["files-trash", "files-folders", "files-list"].map((key) => queryClient.invalidateQueries({ queryKey: [key] })));
  const items = (list) => ({ fileIds: list.filter((r) => r.type === "file").map((r) => r.id), folderIds: list.filter((r) => r.type === "folder").map((r) => r.id) });
  const report = (result, done) => {
    const failed = result?.data?.failed?.length ?? 0;
    const kept = result?.data?.kept ?? 0;
    if (failed) toast.error(`${failed} ${failed === 1 ? "elemento no se pudo procesar" : "elementos no se pudieron procesar"}: ${result.data.failed[0].error}`);
    else if (kept) toast.warning(`${done}. ${kept} documento(s) de Office conservan su historial de versiones y siguen en la papelera.`);
    else toast.success(done);
  };

  async function restore(row) {
    try {
      report(await runly.files.trash.restore(items([row]), token), row.type === "folder" ? "Carpeta restaurada" : "Archivo restaurado");
    } catch (error) {
      toast.error(filesError(error, "No se pudo restaurar."));
    }
    await refresh();
  }

  async function runConfirm() {
    setBusy(true);
    try {
      const result = confirm.type === "empty" ? await runly.files.trash.empty(token) : await runly.files.trash.purge(items([confirm.row]), token);
      report(result, confirm.type === "empty" ? "Papelera vaciada" : "Eliminado definitivamente");
      setConfirm(null);
    } catch (error) {
      toast.error(filesError(error, "No se pudo eliminar definitivamente."));
    } finally {
      setBusy(false);
      await refresh();
    }
  }

  const columns = [
    {
      id: "name", header: "Nombre", accessorKey: "name",
      cell: ({ row }) => {
        const Icon = row.original.type === "folder" ? Folder : File;
        return <span className="flex min-w-0 items-center gap-2"><Icon className="h-4 w-4 shrink-0 text-[hsl(var(--muted-foreground))]" /><span className="truncate">{row.original.name}</span></span>;
      },
    },
    { id: "detail", header: "Contenido", accessorKey: "detail" },
    { id: "deletedAt", header: "Eliminado", accessorFn: (r) => dateLabel(r.deletedAt) },
    { id: "left", header: "Se borra en", accessorFn: (r) => daysLeft(r.deletedAt), cell: ({ row }) => <Badge variant="outline">{daysLeft(row.original.deletedAt)} días</Badge> },
    {
      id: "actions", header: "", enableSorting: false,
      cell: ({ row }) => canDelete ? (
        <div className="flex justify-end gap-1.5">
          <Button type="button" variant="outline" size="sm" onClick={() => restore(row.original)}>
            <RotateCcw className="h-4 w-4" />
            Restaurar
          </Button>
          <Button type="button" variant="ghost" size="sm" className="text-[hsl(var(--destructive))]" onClick={() => setConfirm({ type: "purge", row: row.original })}>
            <Trash2 className="h-4 w-4" />
            <span className="max-sm:sr-only">Eliminar definitivamente</span>
          </Button>
        </div>
      ) : null,
    },
  ];

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <p className="text-sm text-[hsl(var(--muted-foreground))]">
          Lo que eliminas se guarda aquí {DAYS} días; después se borra definitivamente. Al restaurar una carpeta vuelve con todo su contenido.
        </p>
        {canDelete && rows.length > 0 && (
          <Button type="button" variant="outline" size="sm" className="text-[hsl(var(--destructive))]" onClick={() => setConfirm({ type: "empty" })}>
            <Trash2 className="h-4 w-4" />
            Vaciar papelera
          </Button>
        )}
      </div>
      <DataTable
        columns={columns}
        data={rows}
        getRowId={(row) => `${row.type}:${row.id}`}
        isLoading={foldersQuery.isLoading || filesQuery.isLoading}
        isError={foldersQuery.isError || filesQuery.isError}
        onRetry={() => { foldersQuery.refetch(); filesQuery.refetch(); }}
        searchPlaceholder="Buscar en la papelera..."
        pageSize={50}
        emptyIcon={Trash2}
        emptyTitle="La papelera está vacía"
        emptyDescription="Los archivos y carpetas que elimines aparecerán aquí durante 30 días."
      />
      {filesQuery.hasNextPage && (
        <FilesLoadMore onLoadMore={() => filesQuery.fetchNextPage()} loading={filesQuery.isFetchingNextPage} />
      )}
      <ConfirmDialog
        open={Boolean(confirm)}
        onOpenChange={(open) => !open && !busy && setConfirm(null)}
        title={confirm?.type === "empty" ? "¿Vaciar la papelera?" : "¿Eliminar definitivamente?"}
        icon={Trash2}
        description={confirm?.type === "empty"
          ? "Se eliminan para siempre todos los archivos y carpetas de la papelera. Esta acción no se puede deshacer."
          : "Se elimina para siempre, junto con todo lo que contiene si es una carpeta. Esta acción no se puede deshacer."}
        detail={confirm?.type === "empty" ? `${(foldersQuery.data?.data ?? []).length} carpetas · ${totalFiles} archivos` : confirm?.row?.name}
        confirmLabel={confirm?.type === "empty" ? "Vaciar papelera" : "Eliminar definitivamente"}
        loading={busy}
        onConfirm={runConfirm}
      />
    </div>
  );
}
