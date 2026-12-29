import assert from 'node:assert/strict';
import test from 'node:test';
import { readFileSync } from 'node:fs';
import { runInNewContext } from 'node:vm';

const source = readFileSync('public/journey.js', 'utf8');
const html = readFileSync('public/index.html', 'utf8');
const landing = 'https://poststeward.com/?utm_source=linkedin&utm_medium=organic_social&utm_campaign=ps_receipts_20261229#pricing';
const app = 'https://app.poststeward.com';
const tag = '?campaign=ps_receipts_20261229';
function links(entry) {
  const location = new URL(entry);
  const anchors = [...html.matchAll(/<a [^>]*href="([^"]+)"/g)].map(m => ({href:new URL(m[1],location).href}));
  anchors.push({href:app+'/app?runtime_pairing=ignore'}, {href:'https://outside.example/app'});
  const document = {querySelectorAll: selector => selector === 'a[href]' ? anchors : []};
  runInNewContext(source,{document, location, URL, URLSearchParams});
  return anchors.map(a=>a.href);
}
test('real LinkedIn URL carries the cohort to both plan links and Google entry only',()=>{
  const urls = links(landing.replace('#','&private=ignored#'));
  assert.equal(urls.filter(url=>url===app+'/app'+tag+'#advanced').length,2);
  assert.ok(urls.includes(app+'/auth/login'+tag));
  assert.ok(urls.includes(app+'/app'+tag));
  assert.ok(urls.includes(app+'/app?runtime_pairing=ignore'));
  assert.ok(urls.includes('https://outside.example/app'));
  assert.ok(!urls.some(url=>url.startsWith(app) && url.includes('private')));
});
test('untagged preview, unrelated traffic and ambiguous inputs receive no credit',()=>{
  for(const url of ['https://poststeward.com/',landing.replace('linkedin','other'),
      landing.replace('organic_social','other'),landing.replace('#','&utm_source=linkedin#'),
      landing.replace('20261229','20261228')]){
    assert.ok(!links(url).some(link=>link.includes(tag)));
  }
});
