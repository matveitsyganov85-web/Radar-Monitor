'use strict';
const crypto = require('node:crypto');

function allowedHost(host, port, remote) {
  return [`localhost:${port}`, `127.0.0.1:${port}`].includes(host)
    || (remote && /^[a-z0-9]+(?:-[a-z0-9]+)*\.trycloudflare\.com$/.test(host || ''));
}
function allowedOrigin(origin, host, port, remote) {
  return !origin || (allowedHost(host, port, remote)
    && origin === `${host.endsWith('.trycloudflare.com') ? 'https' : 'http'}://${host}`);
}
function authorized(header, password) {
  const expected = Buffer.from('Basic ' + Buffer.from(`radar:${password}`).toString('base64'));
  const actual = Buffer.from(header || '');
  return expected.length === actual.length && crypto.timingSafeEqual(expected, actual);
}
module.exports = { allowedHost, allowedOrigin, authorized };
