const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const ts = require('typescript');
function load(path, context = {}) {
  const source = fs.readFileSync(path, 'utf8').replace('import.meta.env.VITE_WS_URL', 'undefined');
  const exports = {};
  vm.runInNewContext(ts.transpile(source, { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 }), { exports, ...context });
  return exports;
}
const { extractRows } = load('src/utils/kotakResponse.ts');
assert.equal(extractRows({stat:'Not_Ok',errMsg:'No Data'}).length, 0);
assert.throws(() => extractRows({'Error Message':'Session expired'}), /Session expired/);
const sockets = [];
class Socket {
  static OPEN = 1; static CLOSING = 2;
  readyState = 0; sent = [];
  constructor() { sockets.push(this); }
  send(data) { this.sent.push(JSON.parse(data)); }
  close() { this.readyState = 3; this.onclose?.(); }
  open() { this.readyState = 1; this.onopen(); }
}
let retry;
const { liveSocket } = load('src/services/websocket.ts', { WebSocket: Socket, setTimeout: fn => (retry = fn), clearTimeout: () => { retry = undefined; } });
liveSocket.connect(); liveSocket.connect();
assert.equal(sockets.length, 1);
liveSocket.subscribe('instrument', [{instrument_token:'123',exchange_segment:'nse_cm'}]);
sockets[0].open(); assert.equal(sockets[0].sent.length, 1);
sockets[0].close(); retry(); sockets[1].open();
assert.equal(sockets[1].sent[0].scope, 'instrument');
liveSocket.unsubscribe('instrument');
sockets[1].close(); retry(); sockets[2].open();
assert.equal(sockets[2].sent.length, 0);
liveSocket.disconnect(); assert.equal(retry, undefined);
console.log('PASS: broker error handling, connection deduplication, subscription replay, unsubscribe, and intentional disconnect');

const { normalizePosition, markPosition } = load('src/utils/position.ts');
const long = normalizePosition({tok:'123',exSeg:'nse_cm',prod:'MIS',netQty:6,averagePrice:100,ltp:120,positionPnl:160});
assert.equal(markPosition(long, 125).pnl, 190); // preserves 40 realized P/L
assert.equal(markPosition({...long, quantity:-6}, 125).pnl, 130);
assert.equal(markPosition({...long, price_factor:10}, 125).pnl, 460);
assert.equal(markPosition({...long, quantity:0}, 125).pnl, 160);
for (const price of [0,-1,null,undefined,NaN,Infinity,'bad']) assert.equal(markPosition(long,price),long);
assert.equal(markPosition({...long,pnl:null},125).pnl,null);
assert.equal(markPosition({...long,ltp:null},125).pnl,null);
assert.equal(markPosition(markPosition(long,125),130).pnl,220);
assert.equal(normalizePosition({positionPnl:'bad',averagePrice:'bad'}).pnl,null);
const contract = normalizePosition({multiplier:10,genNum:2,genDen:5,prcNum:3,prcDen:2});
assert.equal(contract.price_factor,6);
console.log('PASS: live long/short P&L, partial exits, contract factors, missing prices and cost');
