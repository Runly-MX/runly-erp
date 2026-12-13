import {createAiAdminDomain} from '../../../packages/sdk/src/domains/ai-admin.js';
export const useAuth=()=>({session:window.fixtureSession});
export const useActiveCompany=()=>({activeCompanyId:window.fixtureCompany});
const request=async(path,options={})=>{const r=await fetch(`/fixture-api${path}`,{...options,headers:{'Content-Type':'application/json',...options.headers,'x-company-id':window.fixtureCompany}});const b=await r.json();if(!r.ok)throw new Error(b.error);return b;};
export const runly={aiAdmin:createAiAdminDomain({request,withAuthHeaders:token=>({Authorization:`Bearer ${token}`})}),platform:{getOwner:token=>request('/platform/owner',{headers:{Authorization:`Bearer ${token}`}})}};
