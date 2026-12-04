// The board's socket. Only the current socket is heard: anything a replaced or dropped
// socket delivers afterwards is ignored. `open()` returns a new WebSocket-like object.
const OPEN = 1;

export function createLink({ open, onMessage, onClose }) {
  let current = null;
  const link = {
    connect() {
      const socket = open();
      current = socket;
      socket.addEventListener('message', (event) => {
        if (socket === current) onMessage(event);
      });
      socket.addEventListener('close', () => {
        if (socket !== current) return;
        current = null;
        onClose();
      });
    },
    send(msg) {
      if (current?.readyState === OPEN) current.send(JSON.stringify(msg));
    },
    // Detaches at once, then closes; reconnection is scheduled as for any close.
    drop() {
      const socket = current;
      if (!socket) return;
      current = null;
      socket.close();
      onClose();
    },
  };
  return link;
}
