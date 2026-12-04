import { useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { ChipTabs, ErrorState, PageHeader, Skeleton } from '@runly/ui';
import { Building2, Server } from 'lucide-react';
import { useAuth } from '../../../auth/AuthProvider';
import { useActiveCompany } from '../../../company/ActiveCompanyProvider';
import { runly } from '../../../lib/runly';
import { CoreSettingsTabs } from '../components/CoreSettingsTabs';
import { usePlatformOwner } from '../lib/usePlatformOwner';
import { OcrPolicyForm } from '../components/ocr/OcrPolicyForm';

const SCOPES = [
  { value: 'company', label: 'Esta empresa', icon: Building2, description: 'Cada empresa activa su propio OCR dentro de los límites de la instancia.' },
  { value: 'instance', label: 'Instancia', icon: Server, description: 'La instancia fija el máximo que cualquier empresa puede usar. Apagarla aquí desactiva el OCR en todas.' },
];

export default function OcrSettingsScreen() {
  const { session, userProfile } = useAuth();
  const { activeCompanyId } = useActiveCompany();
  const token = session?.access_token;
  const hasPermission = Boolean(userProfile?.isAdmin || userProfile?.permissions?.includes('core.manage'));
  const platformOwner = usePlatformOwner();
  // Instance limits belong to the platform owner on a multi-company instance.
  const canManageInstance = hasPermission && !platformOwner.isLoading && !platformOwner.readOnly;
  const [picked, setPicked] = useState('company');
  const scope = canManageInstance ? picked : 'company';

  const status = useQuery({
    queryKey: ['content-admin', scope, userProfile?.id, activeCompanyId],
    queryFn: () => runly.contentIntelligence.status(scope, token),
    enabled: Boolean(token) && hasPermission,
    refetchInterval: 15000,
  });
  const data = status.data?.data;

  return (
    <div className="flex flex-col min-h-full">
      <div className="flex-1 p-4 md:p-6 pb-24 space-y-6 max-w-3xl mx-auto w-full">
        <PageHeader eyebrow="Runly Core" title="Configuracion"
          description="Reconocimiento de texto en archivos para que las imágenes y los PDF escaneados se puedan buscar." />
        <CoreSettingsTabs />
        {!hasPermission ? (
          <ErrorState message="Necesitas permiso core.manage para configurar el procesamiento de archivos." />
        ) : <>
          {canManageInstance && (
            <ChipTabs ariaLabel="Alcance de la configuración" tabs={SCOPES} value={scope} onChange={setPicked} descriptionMode="banner" />
          )}
          {status.isError ? <ErrorState message={status.error.message} onRetry={() => status.refetch()} />
            : data ? <OcrPolicyForm key={`${scope}:${activeCompanyId}:${data.config.profile}`} status={data} scope={scope} token={token} />
              : <div className="space-y-4" role="status" aria-label="Consultando el servicio"><Skeleton className="h-40 w-full rounded-xl" /><Skeleton className="h-64 w-full rounded-xl" /></div>}
        </>}
      </div>
    </div>
  );
}
