import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";

const read = (path) => readFile(new URL("../public/" + path, import.meta.url), "utf8");
const setup = "https://app.poststeward.com/chatgpt-setup";

test("the public site and machine guides lead to hosted ChatGPT consent", async () => {
  for (const path of ["index.html", "onboarding/index.html", "agent-guide/index.html", "agent-guide.md", "agents.txt", "llms.txt"]) {
    const page = await read(path);
    assert.ok(page.includes(path.endsWith(".html") ? 'href="' + setup + '"' : setup), path);
    assert.match(page, /OAuth/, path);
  }
});

test("the external producer journey separates approval, supply and delivery", async () => {
  const html = await read("agent-guide/index.html");
  assert.match(html, /id="external-producer"/);
  for (const path of ["index.html", "onboarding/index.html"]) {
    assert.match(await read(path), /href="\/agent-guide\/#external-producer"/);
  }
  for (const path of ["agent-guide/index.html", "agent-guide.md", "agents.txt", "llms.txt"]) {
    const page = await read(path);
    assert.match(page, /autonomy_list[\s\S]*autonomy_request[\s\S]*preparation_export[\s\S]*autonomy_submit[\s\S]*published_verified/, path);
    assert.match(page, /does not wake a closed chat/, path);
    assert.doesNotMatch(page, /Free: publishing|launch amount is intentionally unconfigured|current \d+-operation catalogue/, path);
  }
});

test("machine discovery separates the sample, paid plans and producer authority", async () => {
  for (const path of ["product.json", "help.json"]) {
    const { plans, preparation, liveDiscovery } = JSON.parse(await read(path));
    assert.equal(plans.currency, "gbp", path);
    assert.equal(plans.free.amount, 0);
    assert.deepEqual(plans.free.features, ["sample_preview"]);
    for (const [key, name, amount] of [["professional", "Professional", 1200], ["advanced", "Autonomous", 2900]]) {
      assert.equal(plans[key].name, name);
      assert.equal(plans[key].interval, "month");
      assert.equal(plans[key].amount, amount);
      assert.equal(plans[key].priceStatus, "configured");
    }
    assert.equal(liveDiscovery, "https://app.poststeward.com/help.json");
    assert.equal(preparation.reviewed.ownerReviewRequired, true);
    assert.equal(preparation.reviewed.automaticPublication, false);
    assert.equal(preparation.autonomous.standingAuthorityRequired, true);
    assert.equal(preparation.autonomous.externalProducer.requiresAgentTrigger, true);
    assert.equal(preparation.autonomous.externalProducer.requiresWorkspaceModel, false);
  }
});

test("commercial monitoring and scheduling examples respect service constraints", async () => {
  const { limits } = JSON.parse(await read("help.json"));
  assert.equal(limits.sourceMonitoringMinutes, 240);
  assert.equal(limits.enabledSourceProfiles, 2);
  for (const path of ["agent-guide.md", "agent-guide/index.html"]) {
    assert.match(await read(path), /at least four hours apart/);
  }
  for (const path of ["index.html", "agent-guide/index.html"]) {
    assert.match(await read(path), /FUTURE_UTC_TIMESTAMP/);
    assert.doesNotMatch(await read(path), /"at":\s*"\d{4}-\d{2}-\d{2}T/);
  }
});
