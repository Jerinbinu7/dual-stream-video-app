/**
 * client/client.js
 * ----------------
 * WebRTC client logic.
 *
 * Flow:
 *  1. getUserMedia (webcam) → draw onto <canvas> with live HH:MM:SS overlay
 *  2. getDisplayMedia (screen share)
 *  3. canvas.captureStream() + screen MediaStream → addTrack to RTCPeerConnection
 *  4. Create offer → send to host via Socket.IO
 *  5. Receive answer + ICE candidates → complete handshake
 */

"use strict";

// ── STUN servers (Google public) for ICE negotiation ─────────────────────────
const ICE_SERVERS = {
  iceServers: [
    { urls: "stun:stun.l.google.com:19302" },
    { urls: "stun:stun1.l.google.com:19302" },
  ],
};

// ── DOM refs ──────────────────────────────────────────────────────────────────
const startBtn         = document.getElementById("start-btn");
const stopBtn          = document.getElementById("stop-btn");
const introCard        = document.getElementById("intro-card");
const previewSection   = document.getElementById("preview-section");
const rawWebcam        = document.getElementById("raw-webcam");
const canvas           = document.getElementById("timestamp-canvas");
const screenPreview    = document.getElementById("screen-preview");
const statusDot        = document.getElementById("status-dot");
const statusText       = document.getElementById("status-text");
const camTrackStatus   = document.getElementById("cam-track-status");
const screenTrackStatus= document.getElementById("screen-track-status");
const iceStateEl       = document.getElementById("ice-state");

// ── State ─────────────────────────────────────────────────────────────────────
let socket         = null;
let pc             = null;          // RTCPeerConnection
let webcamStream   = null;
let screenStream   = null;
let canvasStream   = null;
let animFrameId    = null;
let hostReady      = false;
let offerPending   = false;

const ctx = canvas.getContext("2d");

// ── Helpers ───────────────────────────────────────────────────────────────────
function setStatus(text, state = "idle") {
  statusText.textContent = text;
  statusDot.className = "status-dot " + state; // idle | connecting | live | error
}

function pad2(n) { return String(n).padStart(2, "0"); }

function currentTimeString() {
  const d = new Date();
  return `${pad2(d.getHours())}:${pad2(d.getMinutes())}:${pad2(d.getSeconds())}`;
}

// ── Canvas: draw webcam frame + timestamp overlay ─────────────────────────────
function drawFrame() {
  if (!rawWebcam.srcObject) return;

  // Fit canvas to video dimensions
  if (canvas.width !== rawWebcam.videoWidth || canvas.height !== rawWebcam.videoHeight) {
    canvas.width  = rawWebcam.videoWidth  || 640;
    canvas.height = rawWebcam.videoHeight || 480;
  }

  // Draw the raw webcam frame
  ctx.drawImage(rawWebcam, 0, 0, canvas.width, canvas.height);

  // ── Timestamp overlay ────────────────────────────────────────────────────
  const timeStr  = currentTimeString();
  const fontSize = Math.max(20, Math.round(canvas.width * 0.045));
  const pad      = Math.round(canvas.width * 0.018);

  ctx.font = `600 ${fontSize}px 'JetBrains Mono', monospace`;
  const metrics = ctx.measureText(timeStr);
  const boxW = metrics.width + pad * 2;
  const boxH = fontSize + pad * 1.4;
  const x = canvas.width  - boxW - pad;
  const y = canvas.height - boxH - pad;

  // Semi-transparent pill background
  ctx.fillStyle = "rgba(10, 10, 20, 0.72)";
  roundRect(ctx, x - 2, y - 2, boxW + 4, boxH + 4, 8);
  ctx.fill();

  // Glowing text
  ctx.shadowColor  = "#6366f1";
  ctx.shadowBlur   = 10;
  ctx.fillStyle    = "#e0e7ff";
  ctx.fillText(timeStr, x + pad, y + fontSize + pad * 0.35);
  ctx.shadowBlur   = 0;

  animFrameId = requestAnimationFrame(drawFrame);
}

/** Helper: draw rounded rectangle path */
function roundRect(ctx, x, y, w, h, r) {
  ctx.beginPath();
  ctx.moveTo(x + r, y);
  ctx.lineTo(x + w - r, y);
  ctx.quadraticCurveTo(x + w, y, x + w, y + r);
  ctx.lineTo(x + w, y + h - r);
  ctx.quadraticCurveTo(x + w, y + h, x + w - r, y + h);
  ctx.lineTo(x + r, y + h);
  ctx.quadraticCurveTo(x, y + h, x, y + h - r);
  ctx.lineTo(x, y + r);
  ctx.quadraticCurveTo(x, y, x + r, y);
  ctx.closePath();
}

// ── WebRTC Setup ──────────────────────────────────────────────────────────────
function createPeerConnection() {
  pc = new RTCPeerConnection(ICE_SERVERS);

  pc.onicecandidate = ({ candidate }) => {
    if (candidate) {
      socket.emit("ice-candidate", candidate, "host");
    }
  };

  pc.oniceconnectionstatechange = () => {
    const s = pc.iceConnectionState;
    iceStateEl.textContent = s.toUpperCase();
    if (s === "connected" || s === "completed") {
      setStatus("Streaming live", "live");
    } else if (s === "failed" || s === "disconnected") {
      setStatus("Connection lost", "error");
    }
  };

  return pc;
}

async function startStreaming() {
  setStatus("Requesting permissions…", "connecting");
  startBtn.disabled = true;

  try {
    // ── 1. Webcam ────────────────────────────────────────────────────────────
    webcamStream = await navigator.mediaDevices.getUserMedia({
      video: { width: { ideal: 1280 }, height: { ideal: 720 }, frameRate: { ideal: 30 } },
      audio: true,
    });
    rawWebcam.srcObject = webcamStream;
    await rawWebcam.play();

    // ── 2. Wait for video metadata so canvas has correct dimensions ──────────
    await new Promise((resolve) => {
      if (rawWebcam.readyState >= 2) return resolve();
      rawWebcam.addEventListener("loadeddata", resolve, { once: true });
    });

    // ── 3. Start canvas render loop ──────────────────────────────────────────
    canvas.width  = rawWebcam.videoWidth  || 640;
    canvas.height = rawWebcam.videoHeight || 480;
    drawFrame();
    canvasStream = canvas.captureStream(30); // 30 fps captured from canvas

    // ── 4. Screen share ──────────────────────────────────────────────────────
    setStatus("Select screen to share…", "connecting");
    screenStream = await navigator.mediaDevices.getDisplayMedia({
      video: { frameRate: { ideal: 30 } },
      audio: false,
    });
    screenPreview.srcObject = screenStream;

    // ── 5. Show preview UI ───────────────────────────────────────────────────
    introCard.classList.add("hidden");
    previewSection.classList.remove("hidden");
    setStatus("Connecting to host…", "connecting");
    camTrackStatus.textContent    = "✓ Active";
    screenTrackStatus.textContent = "✓ Active";

    // ── 6. Connect to signaling server ───────────────────────────────────────
    socket = io();
    socket.emit("join-as-client");

    socket.on("host-ready", async () => {
      hostReady = true;
      await sendOffer();
    });

    socket.on("answer", async (sdp) => {
      await pc.setRemoteDescription(new RTCSessionDescription(sdp));
      setStatus("Peer connected — streaming", "live");
    });

    socket.on("ice-candidate", async (candidate) => {
      try { await pc.addIceCandidate(new RTCIceCandidate(candidate)); } catch (_) {}
    });

    socket.on("peer-disconnected", () => {
      setStatus("Host disconnected", "error");
    });

    // ── 7. Build peer connection + add tracks ────────────────────────────────
    createPeerConnection();

    // Track 1: canvas stream (webcam + timestamp) — video only
    canvasStream.getVideoTracks().forEach((track) => {
      pc.addTrack(track, canvasStream);
    });

    // Track 2: screen share video
    screenStream.getVideoTracks().forEach((track) => {
      pc.addTrack(track, screenStream);
    });

    // Also send webcam audio if present
    webcamStream.getAudioTracks().forEach((track) => {
      pc.addTrack(track, webcamStream);
    });

    // If host was already waiting before client connected, send offer now
    if (hostReady) await sendOffer();
    else offerPending = true;

    // Handle screen share stop (user hits OS stop button)
    screenStream.getVideoTracks()[0].addEventListener("ended", stopStreaming);

  } catch (err) {
    console.error("Error starting stream:", err);
    setStatus("Error: " + err.message, "error");
    startBtn.disabled = false;
  }
}

async function sendOffer() {
  if (!pc) return;
  const offer = await pc.createOffer();
  await pc.setLocalDescription(offer);
  socket.emit("offer", pc.localDescription);
}

function stopStreaming() {
  cancelAnimationFrame(animFrameId);
  webcamStream?.getTracks().forEach((t) => t.stop());
  screenStream?.getTracks().forEach((t) => t.stop());
  canvasStream?.getTracks().forEach((t) => t.stop());
  pc?.close();
  socket?.disconnect();

  webcamStream = screenStream = canvasStream = pc = socket = null;
  hostReady    = offerPending = false;

  rawWebcam.srcObject    = null;
  screenPreview.srcObject = null;

  previewSection.classList.add("hidden");
  introCard.classList.remove("hidden");
  startBtn.disabled = false;
  setStatus("Idle", "idle");
  camTrackStatus.textContent     = "—";
  screenTrackStatus.textContent  = "—";
  iceStateEl.textContent         = "—";
}

// ── Event listeners ───────────────────────────────────────────────────────────
startBtn.addEventListener("click", startStreaming);
stopBtn.addEventListener("click", stopStreaming);
