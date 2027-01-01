import { useMemo, useState } from "react";
import { useNavigate, useParams } from "react-router-dom";
import {
  RunlyDetail,
  ConfirmDialog,
  RecordHeader,
  NotFoundState,
} from "@runly/ui";
import { ArrowLeft, Pencil, Trash2 } from "lucide-react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";
import { useAuth } from "../../../auth/AuthProvider";
import { useActiveCompany } from "../../../company/ActiveCompanyProvider";
import { getApiUrl } from "../../../lib/runtimeConfig.js";
import { runly } from "../../../lib/runly";
import { IDENTITY_USER_DETAIL } from "../blueprints/identity-user-detail.blueprint.js";
import { componentRegistry } from "../../../lib/moduleComponentRegistry.js";
import { RecordScreenSplit } from "../../../components/RecordScreenSplit.jsx";
import { IDENTITY_USER_TABLE } from "../blueprints/identity-user-table.blueprint.js";

const API_BASE = getApiUrl();

// Mirrors apps/api/src/index.js's PROTECTED_IDENTITY_ROLE_KEYS /
// hasProtectedIdentityAdminRole (checked 2026-09-16): any ENABLED membership
// with one of these role keys makes the user undeletable from the UI. Keep
// this set and the enabled-membership check in sync with the API.
const PROTECTED_ROLE_KEYS = new Set(["runly.admin", "system.admin"]);

function isProtectedAdminUser(user) {
  const memberships = Array.isArray(user?.memberships) ? user.memberships : [];
  return memberships.some((membership) => {
    if (!membership?.enabled) return false;
    const roleKey = String(membership?.roleKey ?? "").trim().toLowerCase();
    return PROTECTED_ROLE_KEYS.has(roleKey);
  });
}

export default function UserDetailScreen() {
  // ModuleOutlet resolves "runly.identity:/identity/users/:id" to this file
  // via a flat key lookup (see apps/desktop/src/app/module-screen-resolver.js)
  // rather than a nested <Route path=":id">, so react-router never populates
  // a named "id" param — only the catch-all "*" wildcard is available. Every
  // other directly-registered detail screen in this app (AccountScreen.jsx,
  // ReportDetailScreen.jsx, InventoryItemDetail.jsx, ...) parses the id out
  // of that wildcard the same way.
  const { "*": wildcard } = useParams();
  const userId = useMemo(() => {
    const segs = String(wildcard ?? "").replace(/^\/+/, "").split("/").filter(Boolean);
    return segs[2] ?? null;
  }, [wildcard]);
  return (
    <RecordScreenSplit blueprint={IDENTITY_USER_TABLE} storageKey="identity-users" listPath="/app/m/runly.identity/identity/users" activeId={userId}>
      {(showListAction) => <UserRecord key={userId} userId={userId} showListAction={showListAction} />}
    </RecordScreenSplit>
  );
}

function UserRecord({ userId, showListAction }) {
  const { session, userProfile } = useAuth();
  const token = session?.access_token;
  const navigate = useNavigate();
  const { activeCompanyId } = useActiveCompany();
  const queryClient = useQueryClient();
  const [deleteOpen, setDeleteOpen] = useState(false);

  const permissions = userProfile?.permissions ?? [];
  const hasPermission = (k) => Boolean(userProfile?.isAdmin || permissions.includes(k));
  const canUpdate = hasPermission("identity.users.update");
  const canDelete = hasPermission("identity.users.delete");
  const isSelf = userId === userProfile?.id;

  const userQuery = useQuery({
    queryKey: ["identity-user", userId],
    queryFn: () => runly.identity.getUser(userId, token),
    enabled: Boolean(token && userId),
  });
  const user = userQuery.data?.data ?? null;

  const deleteMutation = useMutation({
    mutationFn: () => runly.identity.deleteUser(userId, token),
    onSuccess: async () => {
      await queryClient.invalidateQueries({ queryKey: ["identity-users"] });
      toast.success("Usuario eliminado");
      navigate("/app/m/runly.identity/identity/users");
    },
    onError: (err) => {
      try {
        toast.error(JSON.parse(err?.message || "{}").error || "No se pudo eliminar el usuario");
      } catch {
        toast.error("No se pudo eliminar el usuario");
      }
    },
  });

  if (!userQuery.isLoading && !user) {
    return (
      <NotFoundState title="Este usuario no existe" description="Puede que se haya eliminado o que ya no sea parte de la empresa." back={{ label: "Ver usuarios", onClick: () => navigate("/app/m/runly.identity/identity/users") }} home={{ label: "Ir al inicio", onClick: () => navigate("/app/home") }} />
    );
  }

  const listPath = "/app/m/runly.identity/identity/users";
  const userLabel = user?.displayName || user?.email || "Usuario";

  return (
    <div className="px-4 pb-6 md:px-6 space-y-6 min-h-dvh">
      <RecordHeader
        bleed
        titleOnScroll
        crumbs={[
          { label: "Usuarios", onClick: () => navigate(listPath) },
          { label: userQuery.isLoading ? "Cargando..." : userLabel },
        ]}
        title={userQuery.isLoading ? "Usuario" : userLabel}
        share={{ title: userQuery.isLoading ? "Usuario" : userLabel }}
        actions={[
          showListAction,
          { key: "back", label: "Volver a usuarios", icon: <ArrowLeft className="h-4 w-4" />, placement: "collapse", onClick: () => navigate(listPath) },
          {
            key: "delete",
            label: "Eliminar usuario",
            icon: <Trash2 className="h-4 w-4" />,
            placement: "menu",
            destructive: true,
            hidden: !canDelete || isSelf || !user,
            onClick: () => setDeleteOpen(true),
          },
          {
            key: "edit",
            label: "Editar",
            icon: <Pencil className="h-4 w-4" />,
            variant: "default",
            hidden: !canUpdate,
            onClick: () => navigate(`${listPath}/${userId}/edit`),
          },
        ]}
      />
      <RunlyDetail
        blueprint={IDENTITY_USER_DETAIL}
        data={user}
        loading={userQuery.isLoading}
        onFill={canUpdate ? () => navigate(`${listPath}/${userId}/edit`) : undefined}
        token={token}
        companyId={activeCompanyId}
        apiBaseUrl={API_BASE}
        componentRegistry={componentRegistry}
        heroActions={false}
      />

      <ConfirmDialog
        open={deleteOpen}
        onOpenChange={setDeleteOpen}
        title="¿Eliminar usuario?"
        description="Esta acción es irreversible. Se eliminará la cuenta del usuario y no podrá recuperarse."
        detail={user?.displayName || user?.email}
        confirmLabel="Eliminar"
        onConfirm={() => {
          if (isProtectedAdminUser(user)) {
            toast.error("No puedes eliminar usuarios Runly Admin/System Admin");
            setDeleteOpen(false);
            return;
          }
          deleteMutation.mutate();
        }}
        loading={deleteMutation.isPending}
      />
    </div>
  );
}
