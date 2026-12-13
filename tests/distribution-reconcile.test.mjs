import assert from 'node:assert/strict';
import { test } from 'node:test';
import { readFile, mkdir, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { inspectDistribution, readDistributionSnapshot, verifyBetaInstall, reviewedDistribution } from '../scripts/distribution-reconcile.mjs';
const stable = '1'.repeat(40), beta = '2'.repeat(40);
const expiry = new Date(Date.now() + 86400000).toISOString();
const manifest = (channel, revision) => Buffer.from(JSON.stringify({ schema_version: 1, product: 'poststeward', channel, revision,
  runtime_tree_sha256: 'a'.repeat(64), expires_at: expiry,
  archive: `https://github.com/AyobamiH/poststeward/archive/${revision}.tar.gz` }));
function fixture({ drift = false, stableDrift = false, badInstaller = false, badHealth = false, expired = false } = {}) {
  return async url => {
    const value = String(url);
    const isStaging = value.includes('staging.');
    const isApp = value.includes('app.poststeward.com');
    const isWWW = value.includes('www.poststeward.com');
    let bytes;
    if (value.endsWith('/health')) bytes = Buffer.from(JSON.stringify({ status: 'ok', release: badHealth && isStaging ? stable : isStaging ? beta : stable }));
    else if (value.endsWith('/install.sh')) bytes = Buffer.from(badInstaller && isWWW ? '#!/bin/sh\nchanged' : '#!/usr/bin/env bash\ncanonical');
    else if (value.endsWith('/releases/stable.json')) bytes = manifest('stable', stableDrift && !isApp ? beta : stable);
    else if (value.endsWith('/releases/beta.json')) bytes = manifest('beta', isStaging || !drift ? beta : stable);
    else throw Error('unexpected URL');
    if (expired && isStaging && value.endsWith('/releases/beta.json')) {
      const data = JSON.parse(bytes.toString()); data.expires_at = '2000-01-01T00:00:00Z'; bytes = Buffer.from(JSON.stringify(data));
    }
    return new Response(bytes);
  };
}
test('no drift requires byte-identical public beta on both hosts', async () => {
  const value = await inspectDistribution({ send: fixture() });
  assert.equal(value.drift, false); assert.equal(value.stable, stable); assert.equal(value.beta, beta);
});
test('beta-only drift is detectable without advancing stable', async () => {
  const value = await inspectDistribution({ send: fixture({ drift: true }) });
  assert.equal(value.drift, true); assert.equal(value.stable, stable);
});
test('stable drift, installer drift, unhealthy staging and expired metadata fail closed', async () => {
  for (const options of [{ stableDrift: true }, { badInstaller: true }, { badHealth: true }, { expired: true }])
    await assert.rejects(inspectDistribution({ send: fixture(options) }));
});

test("reviewed identity is independent of agreement between the serving origins",async()=>{
  const tree='a'.repeat(64);
  assert.equal((await inspectDistribution({send:fixture()})).reviewed,false);
  assert.equal(reviewedDistribution({}),undefined);
  assert.throws(()=>reviewedDistribution({POSTSTEWARD_RELEASE_REVISION:stable}),/both exact revisions/);
  const reviewed={stable,beta,stableTree:tree,betaTree:tree};
  assert.equal((await inspectDistribution({send:fixture(),reviewed})).reviewed,true);
  await assert.rejects(inspectDistribution({send:fixture(),reviewed:{...reviewed,betaTree:'b'.repeat(64)}}),/independently reviewed/);
});
test("beta revision, digest and installer drift are rejected before execution",async()=>{
  const snapshot=await readDistributionSnapshot({send:fixture({drift:true})});
  const candidates=[manifest('beta','3'.repeat(40)),Buffer.from(JSON.stringify({...JSON.parse(snapshot.betaBytes),runtime_tree_sha256:'b'.repeat(64)}))];
  for(const bytes of candidates){
    let executions=0;
    await assert.rejects(verifyBetaInstall({snapshot,send:async url=>String(url).endsWith('/beta.json')?new Response(bytes):fixture()(url),execute:async()=>{executions++;}}),/changed after inspection/);
    assert.equal(executions,0);
  }
  let executions=0;
  await assert.rejects(verifyBetaInstall({snapshot,send:async url=>String(url).endsWith('/install.sh')?new Response("changed"):fixture()(url),execute:async()=>{executions++;}}),/changed after inspection/);
  assert.equal(executions,0);
});
test("isolated acceptance executes captured installer against exact revision and verifies receipt",async()=>{
  const snapshot=await readDistributionSnapshot({send:fixture({drift:true})});
  for(const badReceipt of [false,true]){
    let executions=0;
    const execute=async(command,args,env)=>{
      executions++;
      assert.equal(env.GITHUB_TOKEN,undefined);
      assert.equal(env.POSTSTEWARD_INSTALL_REPOSITORY,undefined);
      if(command==='bash'){
        assert.deepEqual(await readFile(args[0]),snapshot.installerBytes);
        assert.equal(args[args.indexOf('--version')+1],beta);
        assert.ok(args.includes('--no-onboard'));
        assert.ok(!args.includes('--beta'));
        const folder=join(env.XDG_STATE_HOME,'poststeward');
        await mkdir(folder,{recursive:true});
        await writeFile(join(folder,'install.json'),JSON.stringify({resolved_revision:beta,runtime_tree_sha256:badReceipt?'b'.repeat(64):snapshot.report.betaTree}));
        return {stdout:''};
      }
      return {stdout:args.includes('--version')?'poststeward fixture':'{"schema_version":1}'};
    };
    if(badReceipt){
      await assert.rejects(verifyBetaInstall({snapshot,send:fixture(),execute}),/receipt does not match/);
      assert.equal(executions,1);
    }else{
      assert.deepEqual(await verifyBetaInstall({snapshot,send:fixture(),execute}),{revision:beta,runtimeTree:snapshot.report.betaTree});
      assert.equal(executions,3);
    }
  }
});
