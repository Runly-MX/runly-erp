import {randomBytes} from 'node:crypto';
import assert from 'node:assert/strict';

export async function seed(s) {
  const password=`Synthetic-${randomBytes(16).toString('hex')}!`,users=[],companies=[];
  for(const name of ['A','B'])companies.push((await s.pool.query("INSERT INTO company(id,name,slug,updated_at) VALUES(uuidv7(),$1,$2,now()) RETURNING id,name",[`MirAI laboratorio ${name}`,`mirai-lab-${name.toLowerCase()}`])).rows[0]);
  const adminRole=(await s.pool.query("SELECT id FROM role WHERE key='runly.admin' AND company_id IS NULL LIMIT 1")).rows[0].id;
  const readRole=(await s.pool.query("INSERT INTO role(id,key,name,updated_at) VALUES(uuidv7(),'mi01e.reader','Lectura sintética',now()) RETURNING id")).rows[0].id;
  const noAiRole=(await s.pool.query("INSERT INTO role(id,key,name,updated_at) VALUES(uuidv7(),'mi01e.noai','Sin IA',now()) RETURNING id")).rows[0].id;
  for(const [role,ai] of [[readRole,true],[noAiRole,false]])await s.pool.query(`INSERT INTO role_permission(id,role_id,permission_id) SELECT uuidv7(),$1,id FROM permission WHERE key LIKE 'inventory.%' AND key NOT LIKE 'inventory.scope.%' OR key LIKE 'purchases.%' OR key IN ('chat.access',${ai?"'chat.mirai.use',":''}'core.access')`,[role]);
  for(const [label,index,role] of [['owner',0,adminRole],['admin-a',0,adminRole],['operator-a',0,readRole],['area-a',0,readRole],['no-ai',0,noAiRole],['operator-b',1,readRole],['admin-b',1,adminRole],['both',0,readRole]]){
    const email=`${label}@mirai.example.test`;
    const r=await fetch(`${s.supabaseUrl}/auth/v1/admin/users`,{method:'POST',headers:{Authorization:`Bearer ${s.env.SUPABASE_SERVICE_ROLE_KEY}`,'Content-Type':'application/json'},body:JSON.stringify({email,password,email_confirm:true})});
    assert.equal(r.status,200,`GoTrue create ${label}`);const auth=await r.json();
    const p=(await s.pool.query('INSERT INTO user_profile(id,auth_user_id,display_name,email,updated_at) VALUES(uuidv7(),$1,$2,$3,now()) RETURNING id',[auth.id,`MirAI ${label}`,email])).rows[0];
    await s.pool.query('INSERT INTO membership(id,company_id,user_id,role_id,updated_at) VALUES(uuidv7(),$1,$2,$3,now())',[companies[index].id,p.id,role]);
    if(label==='both')await s.pool.query('INSERT INTO membership(id,company_id,user_id,role_id,updated_at) VALUES(uuidv7(),$1,$2,$3,now())',[companies[1].id,p.id,role]);
    users.push({...p,authId:auth.id,email,password,label,companyId:companies[index].id});
  }
  await s.pool.query("INSERT INTO instance_config(key,value,updated_at) VALUES('initialized','true',now()),('platform_owner_profile_id',$1,now()) ON CONFLICT(key) DO UPDATE SET value=excluded.value",[users[0].id]);
  await s.pool.query("UPDATE runly_module SET enabled=true,status='INSTALLED' WHERE key IN ('runly.core','runly.inventory','runly.purchases','runly.chat')");
  await s.pool.query("UPDATE permission SET active=true WHERE module_key IN ('runly.core','runly.inventory','runly.purchases','runly.chat')");
  for(const company of companies){
    const area=(await s.pool.query("INSERT INTO inv_area(id,company_id,name,updated_at) VALUES(uuidv7(),$1,'Área de laboratorio',now()) RETURNING id",[company.id])).rows[0];
    const privateArea=(await s.pool.query("INSERT INTO inv_area(id,company_id,name,updated_at) VALUES(uuidv7(),$1,'Área restringida',now()) RETURNING id",[company.id])).rows[0];
    const category=(await s.pool.query("INSERT INTO inv_category(id,company_id,name,updated_at) VALUES(uuidv7(),$1,'Switch',now()) RETURNING id",[company.id])).rows[0];
    await s.pool.query("INSERT INTO inv_item(id,company_id,name,category_id,area_id,status,serial_number,updated_at) SELECT uuidv7(),$1,'Switch sintético '||n,$2,$3,'registered','MI01E-'||n,now() FROM generate_series(1,$4) n",[company.id,category.id,area.id,company===companies[0]?100:7]);
    if(company===companies[0]){
      await s.pool.query("UPDATE inv_item SET area_id=$2 WHERE company_id=$1 AND (substring(serial_number from '[0-9]+$'))::int%2=0",[company.id,privateArea.id]);
      await s.pool.query("INSERT INTO instance_config(key,value,updated_at) VALUES($1,'true',now()),($2,'false',now())",[`inventory.areas.enabled:${company.id}`,`inventory.areas.includeOwn:${company.id}`]);
      for(const user of users.filter(u=>u.companyId===company.id&&!u.label.includes('admin')&&u.label!=='owner')){
        for(const id of user.label==='area-a'?[area.id]:[area.id,privateArea.id])await s.pool.query("INSERT INTO inv_area_member(id,area_id,user_id,role) VALUES(uuidv7(),$1,$2,'viewer')",[id,user.id]);
      }
    }
    const purchase=(await s.pool.query("INSERT INTO purchase_case(id,company_id,number,sequence,title,updated_at) VALUES(uuidv7(),$1,'LAB-001',1,'Compra sintética',now()) RETURNING id",[company.id])).rows[0];
    await s.pool.query("INSERT INTO purchase_order(id,company_id,case_id,number,sequence,subtotal,total,issue_date,updated_at) VALUES(uuidv7(),$1,$2,'OC-LAB-001',1,$3,$3,DATE '2026-12-01',now())",[company.id,purchase.id,company===companies[0]?'1234.56':'77.99']);
    await s.pool.query("INSERT INTO purchase_invoice(id,company_id,case_id,number,sequence,subtotal,total,issue_date,updated_at) VALUES(uuidv7(),$1,$2,'FAC-LAB-001',1,$3,$3,DATE '2026-12-02',now())",[company.id,purchase.id,company===companies[0]?'987.65':'55.11']);
  }
  return {users,companies};
}
