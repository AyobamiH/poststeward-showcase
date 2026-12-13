import test from "node:test";
import assert from "node:assert/strict";
import {manifestResponse} from "../src/manifest.js";
import {requireRenewalMargin} from "../scripts/distribution-reconcile.mjs";
const day=86400000, now=Date.now();
function manifest(channel,age,changes={}) {
  const issued=now-age*day;
  return JSON.stringify({schema_version:1,product:"poststeward",channel,revision:"1".repeat(40),
    runtime_tree_sha256:"2".repeat(64),generated_at:new Date(issued).toISOString(),
    expires_at:new Date(issued+30*day).toISOString(),...changes},null,2)+"\n";
}
function get(channel,base,current,method="GET",host="poststeward.com"){
  return manifestResponse(new Request("https://"+host+"/releases/"+channel+".json?ignored=1",{method}),
    {ASSETS:{fetch:()=>new Response(base)}},async (url,options)=>{
      assert.equal(options.redirect,"manual");
      assert.equal(url.endsWith("/releases/"+channel+".json"),true);
      assert.equal(url.startsWith("https://app."),channel==="stable");
      return new Response(current);
    });
}
for(const channel of ["beta","stable"])test(channel+" serves only the refreshed dates on both domains",async()=>{
  for(const host of ["www.poststeward.com","poststeward.com"]){
    const live=manifest(channel,1);
    const r=await get(channel,manifest(channel,56),live,"GET",host);
    assert.equal(await r.text(),live);
    assert.equal(r.headers.get("cache-control"),"no-store");
    assert.equal((await get(channel,manifest(channel,56),live,"HEAD",host)).body,null);
  }
});
test("different app revision never changes the public approval",async()=>{
  const next=manifest("beta",1,{revision:"3".repeat(40)});
  const base=manifest("beta",27);
  assert.equal(await (await get("beta",base,next)).text(),base);
  assert.equal((await get("beta",manifest("beta",31),next)).status,503);
});
test("drift, rollback, expired or malformed metadata and attempts to write fail closed",async()=>{
  const base=manifest("stable",26);
  for(const bad of [manifest("stable",27),manifest("stable",-1),manifest("stable",1,{runtime_tree_sha256:"4".repeat(64)}),
    manifest("stable",1,{archive:"elsewhere"}),manifest("beta",1),manifest("stable",1,{expires_at:"2099-01-01"}),
    "{}","x".repeat(20000),base+base]){
    assert.equal((await get("stable",base,bad)).status,503);
  }
  assert.equal((await get("stable",base,base,"POST")).status,405);
  assert.equal((await get("stable",manifest("stable",60),manifest("stable",31))).status,503);
});
test("independent alarm has two days of retry tolerance",()=>{
  requireRenewalMargin({earliestExpiry:now+6*day},now);
  assert.throws(()=>requireRenewalMargin({earliestExpiry:now+5*day},now));
  assert.throws(()=>requireRenewalMargin({},now));
});
