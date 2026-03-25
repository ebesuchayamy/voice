const socket = io();

const roomInput = document.getElementById('roomId');
const joinBtn = document.getElementById('joinBtn');

const muteBtn = document.getElementById('muteBtn');
const screenBtn = document.getElementById('screenBtn');
const leaveBtn = document.getElementById('leaveBtn');
const statusEl = document.getElementById('status');
const remoteAudio = document.getElementById('remoteAudio');
const remoteVideo = document.getElementById('remoteVideo');

let roomId = '';
let localStream;
let screenStream;
let peerConnection;
let isMuted = false;

const rtcConfig = {
  iceServers: [
    { urls: 'stun:stun.l.google.com:19302' },
    { urls: 'stun:stun1.l.google.com:19302' }
  ]
};

function setStatus(text) {
  statusEl.textContent = `Статус: ${text}`;
}

function setConnectedUi(connected) {
  joinBtn.disabled = connected;
  roomInput.disabled = connected;
  muteBtn.disabled = !connected;
  screenBtn.disabled = !connected;
  leaveBtn.disabled = !connected;
}


async function ensureLocalStream() {
  if (localStream) {
    return;
  }
  localStream = await navigator.mediaDevices.getUserMedia({ audio: true, video: false });
}

async function startScreenShare() {
  if (screenStream) {
    return;
  }
  try {
    screenStream = await navigator.mediaDevices.getDisplayMedia({ video: true, audio: false });
    // Заменяем видеотрек в peerConnection
    if (peerConnection && screenStream.getVideoTracks().length > 0) {
      const videoTrack = screenStream.getVideoTracks()[0];
      const sender = peerConnection.getSenders().find(s => s.track && s.track.kind === 'video');
      if (sender) {
        sender.replaceTrack(videoTrack);
      } else {
        peerConnection.addTrack(videoTrack, screenStream);
      }
    }
    // Показываем локальный экран (опционально)
    remoteVideo.srcObject = screenStream;
    remoteVideo.style.display = '';
    // Когда пользователь завершает показ экрана
    screenStream.getVideoTracks()[0].addEventListener('ended', () => {
      stopScreenShare();
    });
    setStatus('вы транслируете экран');
  } catch (e) {
    setStatus('не удалось начать трансляцию экрана');
  }
}

function stopScreenShare() {
  if (screenStream) {
    screenStream.getTracks().forEach(track => track.stop());
    screenStream = null;
    // Возвращаем аудиопоток (или можно добавить камеру)
    if (peerConnection && localStream && localStream.getAudioTracks().length > 0) {
      const sender = peerConnection.getSenders().find(s => s.track && s.track.kind === 'video');
      if (sender) {
        sender.replaceTrack(null);
      }
    }
    remoteVideo.srcObject = null;
    remoteVideo.style.display = 'none';
    setStatus('экран больше не транслируется');
  }
}

function cleanupPeerConnection() {
  if (!peerConnection) {
    return;
  }
  peerConnection.onicecandidate = null;
  peerConnection.ontrack = null;
  peerConnection.close();
  peerConnection = null;
  stopScreenShare();
}

async function createPeerConnection() {
  cleanupPeerConnection();

  peerConnection = new RTCPeerConnection(rtcConfig);

  // Добавляем аудиотреки
  if (localStream) {
    localStream.getTracks().forEach((track) => {
      peerConnection.addTrack(track, localStream);
    });
  }
  // Если уже есть активный стрим экрана — добавляем его
  if (screenStream && screenStream.getVideoTracks().length > 0) {
    peerConnection.addTrack(screenStream.getVideoTracks()[0], screenStream);
  }

  peerConnection.ontrack = (event) => {
    const [stream] = event.streams;
    // Если есть видеотрек — показываем видео, иначе только аудио
    if (stream.getVideoTracks().length > 0) {
      remoteVideo.srcObject = stream;
      remoteVideo.style.display = '';
      remoteAudio.srcObject = null;
    } else {
      remoteAudio.srcObject = stream;
      remoteVideo.srcObject = null;
      remoteVideo.style.display = 'none';
    }
  };

  peerConnection.onicecandidate = (event) => {
    if (event.candidate) {
      socket.emit('ice-candidate', { roomId, candidate: event.candidate });
    }
  };
}
// Кнопка "Показать экран"
screenBtn.addEventListener('click', async () => {
  if (!screenStream) {
    await startScreenShare();
    screenBtn.textContent = 'Остановить показ экрана';
  } else {
    stopScreenShare();
    screenBtn.textContent = 'Показать экран';
  }
});

joinBtn.addEventListener('click', async () => {
  const inputRoom = roomInput.value.trim();
  if (!inputRoom) {
    setStatus('введите ID комнаты');
    return;
  }

  try {
    roomId = inputRoom;
    await ensureLocalStream();
    socket.emit('join-room', roomId);
    setConnectedUi(true);
    setStatus('ожидание второго участника');
  } catch (error) {
    console.error(error);
    setStatus('не удалось получить доступ к микрофону');
  }
});

muteBtn.addEventListener('click', () => {
  if (!localStream) {
    return;
  }

  isMuted = !isMuted;
  localStream.getAudioTracks().forEach((track) => {
    track.enabled = !isMuted;
  });

  muteBtn.textContent = isMuted ? 'Включить микрофон' : 'Выключить микрофон';
});

leaveBtn.addEventListener('click', () => {
  socket.emit('leave-room');
  cleanupPeerConnection();
  remoteAudio.srcObject = null;
  remoteVideo.srcObject = null;
  remoteVideo.style.display = 'none';
  roomId = '';
  setConnectedUi(false);
  setStatus('вы вышли из комнаты');
  screenBtn.textContent = 'Показать экран';
});

socket.on('ready', async ({ initiatorId }) => {
  try {
    await createPeerConnection();
    setStatus('установка соединения');

    if (socket.id === initiatorId) {
      const offer = await peerConnection.createOffer();
      await peerConnection.setLocalDescription(offer);
      socket.emit('offer', { roomId, offer });
    }
  } catch (error) {
    console.error(error);
    setStatus('ошибка при создании соединения');
  }
});

socket.on('offer', async ({ offer }) => {
  try {
    if (!peerConnection) {
      await createPeerConnection();
    }

    await peerConnection.setRemoteDescription(new RTCSessionDescription(offer));
    const answer = await peerConnection.createAnswer();
    await peerConnection.setLocalDescription(answer);

    socket.emit('answer', { roomId, answer });
    setStatus('подключено');
  } catch (error) {
    console.error(error);
    setStatus('ошибка обработки offer');
  }
});

socket.on('answer', async ({ answer }) => {
  try {
    await peerConnection.setRemoteDescription(new RTCSessionDescription(answer));
    setStatus('подключено');
  } catch (error) {
    console.error(error);
    setStatus('ошибка обработки answer');
  }
});

socket.on('ice-candidate', async ({ candidate }) => {
  try {
    if (!peerConnection) {
      return;
    }

    await peerConnection.addIceCandidate(new RTCIceCandidate(candidate));
  } catch (error) {
    console.error(error);
  }
});

socket.on('peer-left', () => {
  cleanupPeerConnection();
  remoteAudio.srcObject = null;
  remoteVideo.srcObject = null;
  remoteVideo.style.display = 'none';
  setStatus('собеседник отключился');
  screenBtn.textContent = 'Показать экран';
});

socket.on('room-full', () => {
  roomId = '';
  setConnectedUi(false);
  setStatus('комната уже занята (максимум 2 человека)');
});

socket.on('error-message', (message) => {
  roomId = '';
  setConnectedUi(false);
  setStatus(message);
});
