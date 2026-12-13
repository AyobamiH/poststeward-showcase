// Only timestamps may advance. Static bytes remain the protected approval
// boundary even when the application rolls out a different revision.
const lifetime = 30 * 86400000;
const sources = {
  stable: "https://app.poststeward.com",
  beta: "https://poststeward-staging.woeinvests.workers.dev",
};
async function read(response) {
  if (response.status !== 200 || response.redirected || !response.body)
    throw Error("channel unavailable");
  const reader = response.body.getReader();
  const decoder = new TextDecoder("utf-8", {fatal:true});
  let text = "", total = 0;
  try {
    while (true) {
      const {done,value} = await reader.read();
      if (done) return text + decoder.decode();
      if ((total += value.length) > 16384) throw Error("oversized manifest");
      text += decoder.decode(value, {stream:true});
    }
  } finally { await reader.cancel().catch(()=>{}); }
}
function validate(raw,channel,now) {
  const data = JSON.parse(raw);
  const issued = Date.parse(data.generated_at);
  if (data.product !== "poststeward" || data.schema_version !== 1 ||
      data.channel !== channel || !/^[a-f0-9]{40}$/.test(data.revision) ||
      !/^[a-f0-9]{64}$/.test(data.runtime_tree_sha256) ||
      !Number.isSafeInteger(issued) || issued > now ||
      data.generated_at !== new Date(issued).toISOString() ||
      data.expires_at !== new Date(issued+lifetime).toISOString() ||
      raw !== JSON.stringify(data,null,2)+"\n")
    throw Error("invalid channel metadata");
  return data;
}
export async function manifestResponse(request, env, send=fetch) {
  const url = new URL(request.url);
  const channel = /^\/releases\/(stable|beta)\.json$/.exec(url.pathname)?.[1];
  if (!channel) return null;
  const headers = {"Cache-Control":"no-store","Content-Type":"application/json",
    "Strict-Transport-Security":"max-age=31536000; includeSubDomains",
    "X-Content-Type-Options":"nosniff","Cross-Origin-Resource-Policy":"same-origin"};
  if (!["GET","HEAD"].includes(request.method)) return new Response(null,{status:405,headers});
  try {
    const path = url.pathname;
    const stored = await read(await env.ASSETS.fetch(new Request(url.origin+path)));
    const approved = validate(stored,channel,Date.now());
    const live = await read(await send(sources[channel]+path,{
      redirect:"manual", signal:AbortSignal.timeout(8000), headers:{"Cache-Control":"no-cache"}
    }));
    const current = validate(live,channel,Date.now());
    let bytes = stored;
    if (current.revision === approved.revision) {
      if (current.generated_at < approved.generated_at ||
          JSON.stringify({...approved,generated_at:current.generated_at,expires_at:current.expires_at},null,2)+"\n" !== live)
        throw Error("unreviewed distribution change");
      bytes = live;
    }
    // A different revision can only enter through a protected site deployment.
    if (Date.parse(JSON.parse(bytes).expires_at) <= Date.now()) throw Error("expired channel");
    return new Response(request.method==="HEAD"?null:bytes,{headers});
  } catch {
    return new Response(null,{status:503,headers});
  }
}
