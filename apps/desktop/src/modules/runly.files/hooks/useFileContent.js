import { useQuery } from '@tanstack/react-query';
import { useAuth } from '../../../auth/AuthProvider';
import { useActiveCompany } from '../../../company/ActiveCompanyProvider';
import { runly } from '../../../lib/runly';
import { fileContentKey, fileContentRefetchInterval, fileContentRetry } from './fileContentQuery';

export function useFileContent(file,enabled=true,unit=null) {
  const {session,userProfile}=useAuth();
  const {activeCompanyId}=useActiveCompany();
  return useQuery({queryKey:fileContentKey(userProfile?.id,activeCompanyId,file,unit),
    queryFn:({signal})=>runly.contentIntelligence.result(file.id,session.access_token,unit,signal),enabled:Boolean(enabled&&session?.access_token&&file?.id),
    staleTime:2000,gcTime:0,retry:fileContentRetry,refetchInterval:fileContentRefetchInterval});
}
