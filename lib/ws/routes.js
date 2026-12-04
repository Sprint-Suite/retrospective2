'use strict';
const { refuse } = require('./broadcast');
const { itemRoutes } = require('./itemRoutes');
const { editRoutes } = require('./editRoutes');
const { tidyRoutes } = require('./tidyRoutes');

// Session routes by message type, each (ctx, conn, msg) with msg already schema-checked.
function createRoutes() {
  return { ...itemRoutes, ...editRoutes, ...tidyRoutes };
}

module.exports = { createRoutes, refuse };
