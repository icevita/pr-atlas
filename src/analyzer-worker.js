'use strict';
/* Runs the diff analysis off the panel's main thread: on PRs with thousands of files it takes long enough to freeze the UI. */
importScripts('analyzer.js');
onmessage = ({ data: { id, diff } }) => {
  try {
    const model = Analyzer.analyze({ diff });
    postMessage({ id, model, digest: Analyzer.digest(model) });
  } catch (e) { postMessage({ id, error: e.message || String(e) }); }
};
