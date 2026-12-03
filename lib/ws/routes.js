'use strict';
const { refuse } = require('./broadcast');
const { itemRoutes } = require('./itemRoutes');
const { editRoutes } = require('./editRoutes');

// Session routes by message type, each (ctx, conn, msg) with msg already schema-checked.
function createRoutes() {
  return { ...itemRoutes, ...editRoutes };
}

module.exports = { createRoutes, refuse };
