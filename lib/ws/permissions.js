'use strict';

// Text, delete and restore belong to the author; a facilitator may do them on any item.
function canChangeText(session, item) {
  return item.author_id === session.participantId || session.isFacilitator;
}

module.exports = { canChangeText };
