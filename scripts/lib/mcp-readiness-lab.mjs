import { createHmac, randomBytes } from 'node:crypto';
import { writeFile, rm } from 'node:fs/promises';
import { setTimeout } from 'node:timers/promises';
import pg from 'pg';
import { createLabDocker } from './mcp-lab-docker.mjs';

export const labOwner = 'codex-mcp2-m05c';
export const labStatePath = '.git/agent-sessions/m05c-lab.json';
export async function provisionReadinessLab({ owner = labOwner, statePath = labStatePath, phase = 'm05c' } = {}) {
  const engine = createLabDocker({ owner }), created = [], bridges = [], prefix = `runly-${phase}-${process.pid}`;
  const labels = { 'runly.project':'mcp-readiness', 'runly.session':owner, 'runly.purpose':'real-storage-queue-certification', 'runly.commit':process.env.RUNLY_LAB_COMMIT,
    'runly.expires':new Date(Date.now()+4*3600000).toISOString() };
  if (!labels['runly.commit']) throw new Error('Set the exact lab commit');
  async function cleanup() {
    const errors = [];
    for(const bridge of bridges)try{await bridge.close();}catch(e){errors.push(e);}
    for (const r of [...created].reverse()) try { await engine.remove(r.id, r.type); } catch (e) { errors.push(e); }
    if (errors.length) throw new AggregateError(errors, 'Lab cleanup incomplete; keep private resource register');
    await rm(statePath, { force: true });
  }
  async function create(name, config) {
    const c = await engine.request('POST', `/containers/create?name=${name}`, { ...config, Labels:labels });
    if (c.status !== 201) throw new Error(`Lab container creation failed (${c.status})`);
    const id = c.json().Id; created.push({ id, type:'containers' });
    if ((await engine.request('POST', `/containers/${id}/start`)).status !== 204) throw new Error('Lab container start failed');
    return id;
  }
  try {
    for (const image of ['postgres:18-alpine','supabase/storage-api:v1.74.0']) if ((await engine.request('GET', `/images/${image}/json`)).status !== 200) throw new Error('Required cached lab image missing');
    const network = await engine.request('POST','/networks/create',{Name:prefix,Labels:labels});
    if (network.status !== 201) throw new Error('Lab network creation failed');
    created.push({id:network.json().Id,type:'networks'});
    const base = { NetworkMode:prefix, LogConfig:{Type:'json-file',Config:{'max-size':'10m','max-file':'3'}}, PidsLimit:128 };
    const dbId = await create(`${prefix}-db`,{Image:'postgres:18-alpine',Env:['POSTGRES_HOST_AUTH_METHOD=trust','POSTGRES_DB=runly_mcp_test'],ExposedPorts:{'5432/tcp':{}},
      HostConfig:{...base,Memory:805306368,NanoCpus:1000000000,Tmpfs:{'/var/lib/postgresql':'rw,size=1073741824'},PortBindings:{'5432/tcp':[{HostIp:'127.0.0.1',HostPort:''}]}}});
    const dbInfo = (await engine.request('GET',`/containers/${dbId}/json`)).json();
    const dbBridge=await engine.bridge(dbInfo.NetworkSettings.Networks[prefix].IPAddress,5432);bridges.push(dbBridge);
    const databaseUrl = `postgresql://postgres@127.0.0.1:${dbBridge.port}/runly_mcp_test`;
    for (let i=0;;i++) {
      const client = new pg.Client({connectionString:databaseUrl,connectionTimeoutMillis:2000});
      try { await client.connect(); await client.query('CREATE ROLE anon; CREATE ROLE authenticated; CREATE ROLE service_role BYPASSRLS;'); break; }
      catch(e) { if(i>=20)throw e; await setTimeout(500); } finally { await client.end(); }
    }
    const secret = randomBytes(32).toString('hex');
    const token = role => { const h=Buffer.from(JSON.stringify({alg:'HS256',typ:'JWT'})).toString('base64url'), p=Buffer.from(JSON.stringify({role,iss:'supabase',iat:Math.floor(Date.now()/1000),exp:Math.floor(Date.now()/1000)+14400})).toString('base64url');return `${h}.${p}.${createHmac('sha256',secret).update(`${h}.${p}`).digest('base64url')}`; };
    const serviceKey = token('service_role'), anonKey = token('anon');
    // Storage's file backend requires extended attributes; Desktop tmpfs does
    // not provide them. Use one labelled, disposable ext4-backed volume.
    const volume=await engine.request('POST','/volumes/create',{Name:`${prefix}-storage`,Labels:labels});
    if(volume.status!==201)throw new Error('Storage volume creation failed');
    created.push({id:volume.json().Name,type:'volumes'});
    const storageId = await create(`${prefix}-storage`,{Image:'supabase/storage-api:v1.74.0',Env:[`DATABASE_URL=postgresql://postgres@${prefix}-db:5432/runly_mcp_test`,
      `AUTH_JWT_SECRET=${secret}`,`ANON_KEY=${anonKey}`,`SERVICE_KEY=${serviceKey}`,'DB_INSTALL_ROLES=true','STORAGE_BACKEND=file','FILE_STORAGE_BACKEND_PATH=/var/lib/storage',
      'GLOBAL_S3_BUCKET=synthetic','TENANT_ID=m05c-test','REGION=test','ENABLE_IMAGE_TRANSFORMATION=false','FILE_SIZE_LIMIT=12582912','DATABASE_MAX_CONNECTIONS=8'],ExposedPorts:{'5000/tcp':{}},
      HostConfig:{...base,Memory:536870912,NanoCpus:1000000000,Mounts:[{Type:'volume',Source:`${prefix}-storage`,Target:'/var/lib/storage'}],Tmpfs:{'/tmp':'rw,size=67108864,mode=1777'},PortBindings:{'5000/tcp':[{HostIp:'127.0.0.1',HostPort:''}]}}});
    const storageInfo=(await engine.request('GET',`/containers/${storageId}/json`)).json();
    const storageBridge=await engine.bridge(storageInfo.NetworkSettings.Networks[prefix].IPAddress,5000);bridges.push(storageBridge);
    const storageUrl=`http://127.0.0.1:${storageBridge.port}`;
    const state={prefix,databaseUrl,storageUrl,serviceKey,anonKey,created,labels};
    await writeFile(statePath,JSON.stringify(state));
    for(let i=0;i<50;i++){
      try{if((await fetch(`${storageUrl}/status`,{signal:AbortSignal.timeout(1500)})).ok)return{...state,engine,cleanup};}catch{}
      await setTimeout(500);
    }
    throw new Error('Storage health timeout; inspect only the owned container logs');
  } catch(error) { await cleanup(); throw error; }
}
