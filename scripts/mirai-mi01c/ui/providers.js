export const useAuth=()=>({session:{access_token:'synthetic',user:{id:'fixture-user'}}});
export const useActiveCompany=()=>({activeCompanyId:'fixture-company'});
const get=async(path,options={})=>{const response=await fetch(`/fixture-api${path}`,{...options,headers:{'Content-Type':'application/json',Authorization:'Bearer synthetic'}});const body=await response.json();if(!response.ok)throw new Error(body.error);return body;};
export const runly={home:{resultSet:(id,conversationId,options)=>get(`/home/result-sets/${id}?${new URLSearchParams({conversationId,...options})}`),
  resultSets:conversationId=>get(`/home/result-sets?${new URLSearchParams({conversationId})}`),
  resultSetAction:(id,action,body)=>get(`/home/result-sets/${id}/${action}`,{method:'POST',body:JSON.stringify(body)})}};
