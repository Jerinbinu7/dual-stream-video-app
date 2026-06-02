# Dual-Stream Live Video Application

A real-time, peer-to-peer video streaming app that simultaneously captures a user's **webcam** (with a live timestamp overlay baked in) and **screen share**, transmitting both feeds to a separate Host Dashboard — all via WebRTC.

---

## ✨ Features

- 🎥 **Dual-stream broadcasting** — Webcam + Screen Share sent simultaneously over WebRTC
- 🕐 **Timestamp overlay** — Live `HH:MM:SS` clock rendered directly into the video canvas before transmission (the host sees it baked into the feed)
- ⚡ **Sub-200ms latency** — Pure WebRTC peer-to-peer, no relay server for media
- 🌑 **Premium dark UI** — Animated grid, glassmorphism, glowing status indicators
- 🔄 **Auto-handshake** — Client and host automatically negotiate connection via signaling server

---

## 🗂 Project Structure

```
dual-stream-video-app/
├── server/
│   └── index.js          # Express + Socket.IO signaling server
├── client/
│   ├── index.html        # Client broadcaster interface
│   ├── client.js         # WebRTC + Canvas timestamp logic
│   └── style.css         # Shared dark UI stylesheet
├── host/
│   ├── index.html        # Host dashboard
│   ├── host.js           # WebRTC receiver logic
│   └── style.css         # Shared dark UI stylesheet
├── package.json
├── README.md
└── METHODOLOGY.md
```

---

## 🚀 Setup & Run (Local)

### Prerequisites
- **Node.js** v18 or later — [Download](https://nodejs.org/)
- A modern browser (Chrome recommended for WebRTC + `getDisplayMedia` support)

### 1. Clone / extract the project

```bash
git clone <your-repo-url>
cd dual-stream-video-app
```

### 2. Install dependencies

```bash
npm install
```

### 3. Start the server

```bash
npm start
```

You should see:

```
🚀 Server running at http://localhost:3000
   Client  →  http://localhost:3000/client/index.html
   Host    →  http://localhost:3000/host/index.html
```

### 4. Open the two pages

| Window | URL |
|--------|-----|
| **Host Dashboard** | `http://localhost:3000/host/index.html` |
| **Client Interface** | `http://localhost:3000/client/index.html` |

> **Tip:** Open Host first so it's ready and waiting.

### 5. Start streaming

1. On the **Client** page, click **Start Streaming**.
2. Allow webcam + microphone access when prompted.
3. Choose the screen / window to share.
4. Both video feeds will appear on the **Host Dashboard** within seconds.

---

## 🔧 Configuration

| Variable | Default | Description |
|----------|---------|-------------|
| `PORT`   | `3000`  | Server port (set via env: `PORT=4000 npm start`) |

---

## 🌐 STUN Servers

The app uses Google's public STUN servers (`stun.l.google.com:19302`) for ICE negotiation. No TURN server is configured — both windows must be on the **same machine or local network** for local testing.

For production deployment across different networks, add a TURN server to the `ICE_SERVERS` config in both `client.js` and `host.js`.

---

## 📦 Dependencies

| Package | Version | Purpose |
|---------|---------|---------|
| `express` | ^4.18.2 | HTTP server + static file serving |
| `socket.io` | ^4.7.2 | WebSocket signaling channel |

No build step required — the frontend is plain HTML/CSS/JS.
