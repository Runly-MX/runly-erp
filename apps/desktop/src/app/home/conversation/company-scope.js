// Navigation hint only: the API independently verifies the conversation's owner/company.
// Persist the hint in the URL because the company gate may remount Home on a switch.
export function homeConversationForCompany(params, companyId) {
  const scope=params.get('homeCompany');
  return companyId&&(!scope||scope===companyId)?params.get('c'):null;
}

export function scopeHomeConversation(params, companyId) {
  const next=new URLSearchParams(params);
  if(!companyId)return next;
  if(!next.get('c')||next.get('homeCompany')&&next.get('homeCompany')!==companyId){
    next.delete('c');next.delete('homeCompany');
  }else next.set('homeCompany',companyId);
  return next;
}
