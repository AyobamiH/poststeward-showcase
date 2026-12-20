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
