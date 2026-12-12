// The jsdom does not implement TextEncoder and TextDecoder, which lib/query-string.js needs.
const {TextDecoder, TextEncoder} = require('node:util');

Object.assign(globalThis, {TextDecoder, TextEncoder});
