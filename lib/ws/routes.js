'use strict';
const { send } = require('./broadcast');

// Session routes by message type, each (ctx, conn, msg) with msg already schema-checked.
function createRoutes() {
  return {};
}

// A non-fatal refusal, sent to the requesting socket only.
function refuse(conn, code, { ref, itemId, current } = {}) {
  const message = { type: 'refused', code };
  if (ref !== undefined) message.ref = ref;
  if (itemId !== undefined) message.itemId = itemId;
  if (current !== undefined) message.current = current;
  send(conn.ws, message);
}

module.exports = { createRoutes, refuse };
