'use strict';
const { refuse } = require('./broadcast');
const { itemRoutes } = require('./itemRoutes');
const { actionRoutes } = require('./actionRoutes');
const { editRoutes } = require('./editRoutes');
const { tidyRoutes } = require('./tidyRoutes');
const { timerRoutes } = require('./timerRoutes');

// Session routes by message type, each (ctx, conn, msg) with msg already schema-checked.
function createRoutes() {
  return { ...itemRoutes, ...actionRoutes, ...editRoutes, ...tidyRoutes, ...timerRoutes };
}

module.exports = { createRoutes, refuse };
