/**
 * server/index.js
 * ---------------
 * Express + Socket.IO signaling server for WebRTC dual-stream video app.
 * Serves static client and host pages, and relays WebRTC signaling messages
 * (offer, answer, ICE candidates) between the client and host peers.
 */

const express = require("express");
const http = require("http");
const { Server } = require("socket.io");
const path = require("path");

const app = express();
const server = http.createServer(app);
const io = new Server(server, { cors: { origin: "*" } });

const PORT = process.env.PORT || 3000;

// ── Static file routes ───────────────────────────────────────────────────────
app.use("/client", express.static(path.join(__dirname, "../client")));
app.use("/host", express.static(path.join(__dirname, "../host")));

// Root redirect → client page
app.get("/", (req, res) => res.redirect("/client/index.html"));

// ── Socket.IO signaling ──────────────────────────────────────────────────────
/**
 * Signaling flow:
 *  1. Host connects → joins "host" room, signals readiness
 *  2. Client connects → joins "client" room, requests stream
 *  3. Client sends "offer"  → forwarded to host
 *  4. Host  sends "answer" → forwarded to client
 *  5. Either side sends "ice-candidate" → forwarded to the other
 */
io.on("connection", (socket) => {
  console.log(`[+] Socket connected: ${socket.id}`);

  // Client announces itself
  socket.on("join-as-client", () => {
    socket.join("client");
    console.log(`    → Joined as CLIENT (${socket.id})`);
    // Tell any waiting host a client is ready
    io.to("host").emit("client-ready");
  });

  // Host announces itself
  socket.on("join-as-host", () => {
    socket.join("host");
    console.log(`    → Joined as HOST (${socket.id})`);
    // Tell client host is ready so it can start the offer
    io.to("client").emit("host-ready");
  });

  // Client → Host: WebRTC offer (SDP)
  socket.on("offer", (sdp) => {
    console.log("    → Forwarding OFFER to host");
    io.to("host").emit("offer", sdp);
  });

  // Host → Client: WebRTC answer (SDP)
  socket.on("answer", (sdp) => {
    console.log("    → Forwarding ANSWER to client");
    io.to("client").emit("answer", sdp);
  });

  // ICE candidates forwarded bidirectionally
  socket.on("ice-candidate", (candidate, targetRoom) => {
    const target = targetRoom === "host" ? "host" : "client";
    io.to(target).emit("ice-candidate", candidate);
  });

  socket.on("disconnect", () => {
    console.log(`[-] Socket disconnected: ${socket.id}`);
    // Notify both sides
    io.to("host").emit("peer-disconnected");
    io.to("client").emit("peer-disconnected");
  });
});

server.listen(PORT, () => {
  console.log(`\n🚀 Server running at http://localhost:${PORT}`);
  console.log(`   Client  →  http://localhost:${PORT}/client/index.html`);
  console.log(`   Host    →  http://localhost:${PORT}/host/index.html\n`);
});
