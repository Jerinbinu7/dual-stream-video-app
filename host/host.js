/**
 * host/host.js
 * ------------
 * WebRTC host (receiver) logic.
 *
 * Flow:
 *  1. Connect to signaling server → announce as host
 *  2. Receive SDP offer from client → create RTCPeerConnection → send answer
 *  3. ontrack events: assign first video track to webcam player,
 *                     second video track to screen player
 */

"use strict";

const ICE_SERVERS = {
  iceServers: [
    { urls: "stun:stun.l.google.com:19302" },
    { urls: "stun:stun1.l.google.com:19302" },
  ],
};

// ── DOM refs ──────────────────────────────────────────────────────────────────
const statusDot      = document.getElementById("status-dot");
const statusText     = document.getElementById("status-text");
const waitingOverlay = document.getElementById("waiting-overlay");
const dashboard      = document.getElementById("dashboard");
const hostWebcam     = document.getElementById("host-webcam");
const hostScreen     = document.getElementById("host-screen");
const tracksReceived = document.getElementById("tracks-received");
const iceStateEl     = document.getElementById("ice-state");
const connStateEl    = document.getElementById("conn-state");

// ── State ─────────────────────────────────────────────────────────────────────
let pc           = null;
let trackCount   = 0;     // counts video tracks received (expect 2)

// ── Helpers ───────────────────────────────────────────────────────────────────
function setStatus(text, state = "idle") {
  statusText.textContent = text;
  statusDot.className    = "status-dot " + state;
}

// ── Main ──────────────────────────────────────────────────────────────────────
const socket = io();
socket.emit("join-as-host");
setStatus("Connected to signaling server", "connecting");

// ── Handle incoming offer ─────────────────────────────────────────────────────
socket.on("offer", async (sdp) => {
  setStatus("Client offer received — connecting…", "connecting");

  pc = new RTCPeerConnection(ICE_SERVERS);

  // ── ICE candidates ────────────────────────────────────────────────────────
  pc.onicecandidate = ({ candidate }) => {
    if (candidate) socket.emit("ice-candidate", candidate, "client");
  };

  pc.oniceconnectionstatechange = () => {
    const s = pc.iceConnectionState;
    iceStateEl.textContent = s.toUpperCase();
    if (s === "connected" || s === "completed") {
      setStatus("Live — receiving streams", "live");
    } else if (s === "failed" || s === "disconnected") {
      setStatus("Connection lost", "error");
    }
  };

  pc.onconnectionstatechange = () => {
    connStateEl.textContent = pc.connectionState.toUpperCase();
  };

  // ── Track handler: map incoming tracks → video elements ──────────────────
  /**
   * The client adds tracks in order:
   *   1. Canvas (webcam + timestamp) video track
   *   2. Screen share video track
   *   3. (optional) Audio track
   *
   * We assign the first video track to hostWebcam and the second to hostScreen.
   */
  pc.ontrack = ({ track, streams }) => {
    if (track.kind !== "video") return;

    trackCount++;
    tracksReceived.textContent = `${trackCount} / 2`;

    const mediaStream = streams[0] || new MediaStream([track]);

    if (trackCount === 1) {
      // First video track = webcam with timestamp
      hostWebcam.srcObject = mediaStream;
      hostWebcam.play().catch(() => {});
    } else if (trackCount === 2) {
      // Second video track = screen share
      hostScreen.srcObject = mediaStream;
      hostScreen.play().catch(() => {});

      // Both streams arrived — show dashboard
      waitingOverlay.classList.add("hidden");
      dashboard.classList.remove("hidden");
    }
  };

  // ── SDP handshake ─────────────────────────────────────────────────────────
  await pc.setRemoteDescription(new RTCSessionDescription(sdp));
  const answer = await pc.createAnswer();
  await pc.setLocalDescription(answer);
  socket.emit("answer", pc.localDescription);
});

// ── ICE candidates from client ────────────────────────────────────────────────
socket.on("ice-candidate", async (candidate) => {
  if (!pc) return;
  try { await pc.addIceCandidate(new RTCIceCandidate(candidate)); } catch (_) {}
});

socket.on("peer-disconnected", () => {
  setStatus("Client disconnected", "error");
});

// Tell client the host is ready in case client connected first
socket.on("client-ready", () => {
  setStatus("Client connected — awaiting offer…", "connecting");
});
