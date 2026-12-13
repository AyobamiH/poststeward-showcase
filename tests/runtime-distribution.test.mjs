import assert from "node:assert/strict";
import { test } from "node:test";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { syncRuntimeRelease, verifyPreparedDistribution } from "../scripts/sync-runtime-release.mjs";

const revision = "a".repeat(40);
const tree = "b".repeat(64);
const expiry = new Date(Date.now()+86400000).toISOString();
const reviewed = {expected:revision, expectedBeta:revision, expectedTree:tree, expectedBetaTree:tree};
const pins = {stable:revision,beta:revision,stableTree:tree,betaTree:tree};
const origins = ["https://poststeward.com","https://www.poststeward.com"];
const installer = '#!/usr/bin/env bash\n# https://app.poststeward.com runtime_tree_sha256\n';
function fixture(overrides = {}) {
  return async url => {
    const value = String(url);
    const isPublic = origins.some(origin => value.startsWith(origin+"/"));
    if (value.includes("/contents/")) return Response.json({type:"file",encoding:"base64",content:Buffer.from(installer).toString("base64")});
    if (value.endsWith("/install.sh")) return new Response((isPublic && overrides.publicInstaller) || overrides.installer || installer);
    if (value.endsWith("/health")) return Response.json({status:"ok",release:overrides.healthRevision || revision});
    const channel = value.includes("beta.json") ? "beta" : "stable";
    return Response.json({schema_version:1,product:"poststeward",channel,revision,runtime_tree_sha256:tree,
      expires_at:expiry,archive:`https://github.com/AyobamiH/poststeward/archive/${revision}.tar.gz`,...overrides.manifest,...(channel==="stable"?overrides.stableManifest:overrides.betaManifest),...(isPublic?overrides.publicManifest:undefined)});
  };
}
test("distribution copies the exact live/source installer and both channel identities",async()=>{
  const root=await mkdtemp(join(tmpdir(),"poststeward-dist-"));
  try{
    const result=await syncRuntimeRelease({send:fixture(),output:pathToFileURL(root+"/"),...reviewed});
    assert.equal(result.revision,revision);
    assert.equal(await readFile(join(root,"install.sh"),"utf8"),installer);
    assert.equal(JSON.parse(await readFile(join(root,"releases/beta.json"),"utf8")).channel,"beta");
  }finally{await rm(root,{recursive:true,force:true});}
});
test("distribution rejects release drift, expiry, foreign archives and changed deployed installer",async()=>{
  for(const overrides of [{healthRevision:"c".repeat(40)},{manifest:{expires_at:"2000-01-01T00:00:00Z"}},
    {manifest:{archive:"https://example.com/runtime.tar.gz"}},{installer:"#!/bin/sh\necho changed\n"}]){
    const root=await mkdtemp(join(tmpdir(),"poststeward-dist-"));
    try{
      await assert.rejects(syncRuntimeRelease({send:fixture(overrides),output:pathToFileURL(root+"/"),...reviewed}));
      await assert.rejects(readFile(join(root,"install.sh")));
    }finally{await rm(root,{recursive:true,force:true});}
  }
});

test("distribution refuses a changed beta after the independently checked candidate",async()=>{
  const root=await mkdtemp(join(tmpdir(),"poststeward-dist-"));
  try{await assert.rejects(syncRuntimeRelease({send:fixture(),output:pathToFileURL(root+"/"),...reviewed,expectedBeta:"c".repeat(40)}),/Staged beta changed/);}
  finally{await rm(root,{recursive:true,force:true});}
});

test("reviewed admission refuses syntactically valid wrong digests and incomplete pins before writing",async()=>{
  for(const overrides of [{stableManifest:{runtime_tree_sha256:"c".repeat(64)}},{betaManifest:{runtime_tree_sha256:"c".repeat(64)}},{manifest:{runtime_tree_sha256:"c".repeat(64)}}]){
    const root=await mkdtemp(join(tmpdir(),"poststeward-dist-"));
    try{
      const output=pathToFileURL(root+"/");
      await assert.rejects(syncRuntimeRelease({send:fixture(overrides),output,...reviewed}));
      await assert.rejects(readFile(join(root,"install.sh")));
    }finally{await rm(root,{recursive:true,force:true});}
  }
  await assert.rejects(syncRuntimeRelease({send:async()=>{throw Error("must not fetch")},expected:revision,expectedBeta:revision,expectedTree:tree,expectedBetaTree:""}),/both exact revisions and runtime digests/);
});
test("site pushes retain only identical public channel and installer bytes",async()=>{
  const root=await mkdtemp(join(tmpdir(),"poststeward-dist-"));
  try{
    const output=pathToFileURL(root+"/");
    const result=await syncRuntimeRelease({send:fixture(),output,mode:"preserve",expected:"",expectedBeta:"",expectedTree:"",expectedBetaTree:""});
    await verifyPreparedDistribution({send:fixture(),output,mode:"preserve",expectedHashes:result});
    await assert.rejects(verifyPreparedDistribution({send:fixture({publicManifest:{runtime_tree_sha256:"c".repeat(64)}}),output,mode:"preserve",expectedHashes:result}),/differs from/);
    await assert.rejects(syncRuntimeRelease({send:fixture({publicInstaller:"changed"}),output,mode:"preserve",expected:"",expectedBeta:"",expectedTree:"",expectedBetaTree:""}),/differs from/);
  }finally{await rm(root,{recursive:true,force:true});}
});
test("admission and confirmation bind exact prepared bytes and both public hosts",async()=>{
  const root=await mkdtemp(join(tmpdir(),"poststeward-dist-"));
  try{
    const output=pathToFileURL(root+"/");
    const result=await syncRuntimeRelease({send:fixture(),output,...reviewed});
    const args={send:fixture(),output,mode:"reviewed",pins,expectedHashes:result,origins};
    await verifyPreparedDistribution(args);
    await verifyPreparedDistribution({...args,confirm:true});
    for (const confirm of [false,true]) {
      for (const change of [{healthRevision:"c".repeat(40)}, {installer:"replacement"},
          {betaManifest:{generated_at:"changed"}}, {stableManifest:{generated_at:"changed"}}]) {
        await assert.rejects(verifyPreparedDistribution({...args,confirm,send:fixture(change)}));
      }
    }
    const wrongWWW=async url=>String(url)==="https://www.poststeward.com/install.sh"?new Response("changed"):fixture()(url);
    await assert.rejects(verifyPreparedDistribution({...args,send:wrongWWW,confirm:true}),/www.poststeward.com/);
    await writeFile(join(root,"install.sh"),installer+"# tampered");
    await assert.rejects(verifyPreparedDistribution(args),/bytes changed/);
  }finally{await rm(root,{recursive:true,force:true});}
});
