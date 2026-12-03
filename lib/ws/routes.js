'use strict';
const { refuse } = require('./broadcast');
const { itemRoutes } = require('./itemRoutes');

// Session routes by message type, each (ctx, conn, msg) with msg already schema-checked.
function createRoutes() {
  return { ...itemRoutes };
}

module.exports = { createRoutes, refuse };
