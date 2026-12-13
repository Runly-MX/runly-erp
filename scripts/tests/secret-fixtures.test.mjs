import test from 'node:test';
import assert from 'node:assert/strict';
import { randomBytes, createHash } from 'node:crypto';
import { mkdtempSync, writeFileSync, mkdirSync, readFileSync, realpathSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, basename, sep } from 'node:path';
import { spawnSync } from 'node:child_process';
import { reviewedSecretConfig } from '../lib/secret-fixtures.mjs';

const binary=process.env.GITLEAKS_BIN;
test('Gitleaks keeps new, changed and copied secrets blocked around an exact reviewed fixture',{skip:!binary},()=>{
  const root=mkdtempSync(join(tmpdir(),'runly-secret-gate-'));
  try{
    const source=join(root,'source');mkdirSync(source);
    const literal='const API_KEY = "'+randomBytes(24).toString('hex')+'";';
    const entry={file:'fixture.test.js',lineSha256:createHash('sha256').update(literal).digest('hex'),rule:'generic-api-key',reason:'Ephemeral synthetic test credential, never an external account'};
    const scan=(files,reviewed=[entry])=>{for(const name of ['fixture.test.js','copy.js','report.json','api-source.js']){try{rmSync(join(source,name));}catch(error){if(error.code!=='ENOENT')throw error;}}for(const [name,value]of Object.entries(files))writeFileSync(join(source,name),value);
      const config=join(root,'rules.toml');writeFileSync(config,reviewedSecretConfig({baseConfig:readFileSync('.gitleaks.toml','utf8'),entries:reviewed,readFile:file=>readFileSync(join(source,file),'utf8')}));
      const r=spawnSync(binary,['dir',source,'--redact=100','--no-banner','--config',config],{encoding:'utf8',windowsHide:true,timeout:10000});if(r.error)throw r.error;assert.ok([0,1].includes(r.status),r.stderr);return r.status;};
    assert.equal(scan({'fixture.test.js':literal}),0);
    assert.equal(scan({'fixture.test.js':'// synthetic fixture\r\n'+literal+'\r\n'}),0);
    assert.equal(scan({'fixture.test.js':literal+' // changed'}),1);
    assert.equal(scan({'fixture.test.js':literal+'\nconst SECRET = "'+randomBytes(24).toString('hex')+'";'}),1);
    assert.equal(scan({'fixture.test.js':literal,'copy.js':literal}),1);
    const payload={v:'runly.offline-grant/v1',deviceKey:randomBytes(32).toString('base64url')};
    const grantLine='"token": "'+Buffer.from(JSON.stringify(payload)).toString('base64url')+'.'+randomBytes(64).toString('base64url')+'",';
    const grantEntry={...entry,lineSha256:createHash('sha256').update(grantLine).digest('hex'),projection:{kind:'offline-grant-device-binding',version:'runly.offline-grant/v1'}};
    assert.equal(scan({'fixture.test.js':grantLine},[]),1);
    assert.equal(scan({'fixture.test.js':grantLine},[grantEntry]),0);
    assert.equal(scan({'fixture.test.js':grantLine+' // changed'},[grantEntry]),1);
    assert.equal(scan({'fixture.test.js':grantLine,'copy.js':literal},[grantEntry]),1);
    const proofSource='// synthetic source',digest=createHash('sha256').update(proofSource).digest('hex');
    const proof={...entry,file:'report.json',lineSha256:'0'.repeat(64),sourceHashFor:'api-source.js'};
    const report='"api-source.js": "'+digest+'"';
    assert.equal(scan({'api-source.js':proofSource,'report.json':report},[]),1);
    assert.equal(scan({'api-source.js':proofSource,'report.json':report},[proof]),0);
    assert.equal(scan({'api-source.js':proofSource,'report.json':'"api-source.js": "'+randomBytes(32).toString('hex')+'"'},[proof]),1);
  }finally{const absolute=realpathSync(root);assert.ok(absolute.startsWith(realpathSync(tmpdir())+sep)&&basename(absolute).startsWith('runly-secret-gate-'));rmSync(absolute,{recursive:true});}
});
