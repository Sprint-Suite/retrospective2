'use strict';

const NONE = new Map();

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

  socketCount(boardId, participantId) {
    return this.people(boardId).get(participantId)?.size ?? 0;
  }

  isOnline(boardId, participantId) {
    return this.people(boardId).has(participantId);
  }

  onlineCount(boardId) {
    return this.people(boardId).size;
  }

  boardSockets(boardId) {
    return [...this.people(boardId).values()].flatMap((set) => [...set]);
  }
}

module.exports = { Presence };
