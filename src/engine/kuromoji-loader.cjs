// kuromoji unpacks its files in JavaScript. The browser's own gunzip is several times faster.
const DictionaryLoader = require('kuromoji/src/loader/DictionaryLoader');

function Loader(path) { DictionaryLoader.call(this, path); }
Loader.prototype = Object.create(DictionaryLoader.prototype);
Loader.prototype.loadArrayBuffer = function (url, done) {
  fetch(url)
    .then((response) => {
      if (!response.ok) throw new Error(`Could not read ${url}`);
      return new Response(response.body.pipeThrough(new DecompressionStream('gzip'))).arrayBuffer();
    })
    .then((buffer) => done(null, buffer), (error) => done(error, null));
};
module.exports = Loader;
