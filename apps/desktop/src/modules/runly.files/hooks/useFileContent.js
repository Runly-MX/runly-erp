import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useAuth } from '../../../auth/AuthProvider';
import { useActiveCompany } from '../../../company/ActiveCompanyProvider';
import { runly } from '../../../lib/runly';
import { fileContentKey, fileContentRefetchInterval, fileContentRetry, mergeFileContentUnit, retainLoadedContentWords } from './fileContentQuery';

export function useFileContent(file,enabled=true,unit=null,publication=null) {
  const {session,userProfile}=useAuth();
  const {activeCompanyId}=useActiveCompany();
  const client=useQueryClient();
  const baseKey=fileContentKey(userProfile?.id,activeCompanyId,file);
  return useQuery({queryKey:fileContentKey(userProfile?.id,activeCompanyId,file,unit,publication),
    queryFn:async({signal})=>{
      const incoming=await runly.contentIntelligence.result(file.id,session.access_token,unit,signal);
      if(signal.aborted)return incoming;
      const current=client.getQueryData(baseKey);
      if(unit==null)return retainLoadedContentWords(current,incoming);
      if(current?.data?.publishedAt===incoming.data?.publishedAt){
        client.setQueryData(baseKey,value=>mergeFileContentUnit(value,incoming,unit));
      }else if(current){
        void client.invalidateQueries({queryKey:baseKey,exact:true});
      }
      return incoming;
    },enabled:Boolean(enabled&&session?.access_token&&file?.id),
    staleTime:2000,gcTime:0,retry:fileContentRetry,refetchInterval:fileContentRefetchInterval});
}
