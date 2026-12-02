'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');
const http = require('node:http');
const express = require('express');
const { staticAssets } = require('../utils/staticAssets');
const pagesRoutes = require('../routes/pages');

// Regression: browsers kept executing stale cached ES modules after an app
// update. Every app asset must be revalidated (no-cache) yet stay cheap (ETag/304).
let httpServer;
let baseURL;

test.before(async () => {
  const app = express();
  app.use(staticAssets(path.join(__dirname, '..', 'public')));
  app.use(pagesRoutes);
  httpServer = app.listen(0, '127.0.0.1');
  await new Promise(resolve => httpServer.once('listening', resolve));
  baseURL = `http://127.0.0.1:${httpServer.address().port}`;
});

test.after(async () => {
  httpServer.closeAllConnections && httpServer.closeAllConnections();
  await new Promise(resolve => httpServer.close(resolve));
});

// node:http, not fetch(): undici rewrites conditional requests.
function conditionalGet(url, etag) {
  return new Promise((resolve, reject) => {
    http.get(baseURL + url, { headers: { 'if-none-match': etag } }, res => { res.resume(); res.on('end', () => resolve(res)); }).on('error', reject);
  });
}

for (const url of ['/', '/index.html', '/app.mjs', '/modules/core.mjs', '/styles.css', '/catalog.json', '/vendor/chart.mjs', '/some/spa/route']) {
  test(`${url} is no-cache with an ETag and answers conditional requests with 304`, async () => {
    const first = await fetch(baseURL + url);
    assert.equal(first.status, 200);
    assert.equal(first.headers.get('cache-control'), 'no-cache');
    const etag = first.headers.get('etag');
    assert.ok(etag, 'ETag header present');
    await first.arrayBuffer();
    const second = await conditionalGet(url, etag);
    assert.equal(second.statusCode, 304);
    assert.equal(second.headers['cache-control'], 'no-cache');
  });
}
