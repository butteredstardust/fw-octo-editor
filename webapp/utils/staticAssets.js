'use strict';
const express = require('express');

// Static serving for public/. Asset URLs are not content-hashed (plain ES
// modules, no bundler), so after an app update a browser applying heuristic
// caching can keep running old modules against the new API. `no-cache` makes
// the browser revalidate every request; ETag/Last-Modified (kept enabled)
// turn that into a cheap 304. Applied to everything, including vendor/, fonts
// and images: none are fingerprinted, a stale vendored file after a bump would
// be the same bug, and the server is loopback-only so revalidation is free.
function staticAssets(dir) {
  return express.static(dir, {
    etag: true,
    lastModified: true,
    setHeaders: res => res.setHeader('Cache-Control', 'no-cache')
  });
}

module.exports = { staticAssets };
