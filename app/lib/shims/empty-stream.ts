/**
 * Batch 8: browser stand-in for Node's `stream` (aliased in next.config.ts).
 *
 * JSZip only uses `stream` for Node stream output (`generateNodeStream`), which
 * Easel never calls; with this stub JSZip reports `support.nodestream = false`.
 * Without it the bundler's `stream` polyfill pulls in its `util` polyfill, whose
 * load-time `Function("return function*() {}")` probe is a `script-src eval`
 * violation under the production Content-Security-Policy.
 */
const stub = {};
export default stub;
