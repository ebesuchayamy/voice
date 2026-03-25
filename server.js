const express = require('express');
const http = require('http');
const path = require('path');
const { Server } = require('socket.io');

const app = express();
const server = http.createServer(app);
const io = new Server(server);

const PORT = process.env.PORT || 3000;

app.use(express.static(path.join(__dirname, 'public')));

io.on('connection', (socket) => {
  socket.on('join-room', (roomId) => {
    if (!roomId || typeof roomId !== 'string') {
      socket.emit('error-message', 'Некорректный ID комнаты.');
      return;
    }

    const trimmedRoomId = roomId.trim();
    socket.join(trimmedRoomId);
    socket.data.roomId = trimmedRoomId;

    const clientsInRoom = io.sockets.adapter.rooms.get(trimmedRoomId) || new Set();

    if (clientsInRoom.size > 2) {
      socket.leave(trimmedRoomId);
      socket.data.roomId = null;
      socket.emit('room-full');
      return;
    }

    if (clientsInRoom.size === 2) {
      const [initiatorId] = clientsInRoom;
      io.to(trimmedRoomId).emit('ready', { initiatorId });
    }
  });

  socket.on('offer', ({ roomId, offer }) => {
    socket.to(roomId).emit('offer', { offer });
  });

  socket.on('answer', ({ roomId, answer }) => {
    socket.to(roomId).emit('answer', { answer });
  });

  socket.on('ice-candidate', ({ roomId, candidate }) => {
    socket.to(roomId).emit('ice-candidate', { candidate });
  });

  socket.on('leave-room', () => {
    const roomId = socket.data.roomId;
    if (!roomId) {
      return;
    }

    socket.leave(roomId);
    socket.to(roomId).emit('peer-left');
    socket.data.roomId = null;
  });

  socket.on('disconnect', () => {
    const roomId = socket.data.roomId;
    if (!roomId) {
      return;
    }

    socket.to(roomId).emit('peer-left');
  });
});

server.listen(PORT, () => {
  console.log(`Voice chat server is running on http://localhost:${PORT}`);
});
