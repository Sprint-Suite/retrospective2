'use strict';

const NONE = new Map();
const isOpen = (ws) => ws.readyState === ws.OPEN;

// Open sockets per participant per board, in memory. Roles live in the database.
class Presence {
  constructor() {
    this.boards = new Map();
  }

  add(boardId, participantId, ws) {
    if (!this.boards.has(boardId)) this.boards.set(boardId, new Map());
    const people = this.boards.get(boardId);
    if (!people.has(participantId)) people.set(participantId, new Set());
    people.get(participantId).add(ws);
  }

  remove(boardId, participantId, ws) {
    const people = this.boards.get(boardId);
    const sockets = people?.get(participantId);
    if (!sockets) return;
    sockets.delete(ws);
    if (sockets.size === 0) people.delete(participantId);
    if (people.size === 0) this.boards.delete(boardId);
  }

  people(boardId) {
    return this.boards.get(boardId) ?? NONE;
  }

  // Sockets that are closing but not yet removed do not count as presence.
  socketCount(boardId, participantId) {
    const sockets = this.people(boardId).get(participantId) ?? [];
    return [...sockets].filter(isOpen).length;
  }

  isOnline(boardId, participantId) {
    return this.socketCount(boardId, participantId) > 0;
  }

  onlineCount(boardId) {
    return [...this.people(boardId).keys()].filter((id) => this.isOnline(boardId, id)).length;
  }

  boardSockets(boardId) {
    return [...this.people(boardId).values()].flatMap((set) => [...set]);
  }
}

module.exports = { Presence };
