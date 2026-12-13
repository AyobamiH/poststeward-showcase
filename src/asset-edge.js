import { manifestResponse } from "./manifest.js";
export default {
  /** @param {Request} request @param {Env} env */
  async fetch(request, env) {
    const url = new URL(request.url);
    if (url.protocol === "http:") {
      url.protocol = "https:";
      if (!["poststeward.com", "www.poststeward.com"].includes(url.hostname)) url.host = "poststeward.com";
      return new Response(null, {status:301,headers:{Location:url.href,"Strict-Transport-Security":"max-age=31536000; includeSubDomains","X-Content-Type-Options":"nosniff"}});
    }
    return (await manifestResponse(request, env)) ?? env.ASSETS.fetch(request);
  },
};
