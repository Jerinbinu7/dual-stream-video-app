# Methodology & Challenges

**Project:** Dual-Stream Live Video Application  
**Author:** Jerin Binu  
**Role Applied:** Full Stack Web Developer Intern

---

## 1. Architecture Choice

### 1.1 Streaming Protocol — WebRTC

I chose **WebRTC (Web Real-Time Communication)** as the streaming backbone for the following reasons:

| Consideration | WebRTC | HLS/DASH | RTMP |
|---|---|---|---|
| Latency | < 200ms | 3–30 seconds | ~1–3 seconds |
| Browser-native | ✅ No plugins | ✅ (HLS only) | ❌ requires Flash/plugin |
| P2P capable | ✅ Yes | ❌ Always server-relay | ❌ Always server-relay |
| Multi-stream | ✅ Multiple tracks per connection | ❌ Separate streams | ❌ Separate streams |
| Complexity | Medium | Low-Medium | High (server-side encoding) |

For a **live, real-time** dashboard where the host must see the client stream with minimal delay, WebRTC is the only practical browser-native choice. When both windows run on the same machine (as in this assignment), WebRTC's ICE layer routes traffic directly through the loopback interface — achieving near-zero latency.

### 1.2 Signaling Server — Node.js + Socket.IO

WebRTC is a peer-to-peer protocol, but peers need a **signaling channel** to exchange connection metadata (SDP offers/answers and ICE candidates) before the direct channel is established. I used:

- **Node.js + Express** to serve static HTML/JS/CSS files — no build pipeline needed
- **Socket.IO** for the signaling channel because:
  - It provides a persistent WebSocket connection with automatic reconnection
  - Its room-based event system (`io.to("host").emit(...)`) cleanly separates client and host messaging
  - It gracefully degrades to long-polling when WebSockets are unavailable

The signaling server is **media-free** — it only forwards tiny SDP/ICE JSON blobs. All actual video data flows directly peer-to-peer.

### 1.3 Timestamp Overlay — HTML Canvas API

The key requirement was that the host **sees** the timestamp baked into the feed, not as a CSS overlay on their own page. I solved this using the **Canvas API**:

```
Raw Webcam MediaStream
        │
        ▼
  <video> element (hidden)
        │
        ▼ (every requestAnimationFrame)
  Canvas: drawImage(video) + fillText(HH:MM:SS)
        │
        ▼
  canvas.captureStream(30fps)  ← this is what WebRTC transmits
        │
        ▼
  RTCPeerConnection track
        │
        ▼
  Host's <video> element (timestamp visible)
```

This approach is fundamentally different from a CSS `z-index` overlay. The clock digits are pixel-painted into every frame before the frame is ever encoded and transmitted — making them an inseparable part of the video signal.

### 1.4 Backend Architecture Summary

```
┌─────────────────────────────────────────────────────────┐
│                  Node.js Signaling Server                 │
│  Express (static files) + Socket.IO (signaling events)   │
│                                                           │
│  Events: join-as-client │ join-as-host │ offer │ answer  │
│          ice-candidate  │ client-ready │ host-ready       │
└──────────────┬──────────────────────────┬────────────────┘
               │ WebSocket (SDP / ICE)    │ WebSocket (SDP / ICE)
               ▼                          ▼
┌──────────────────────┐    ┌──────────────────────────────┐
│   CLIENT BROWSER     │    │       HOST BROWSER            │
│                      │◄───┤  RTCPeerConnection (receive)  │
│  getUserMedia        │    │                               │
│  getDisplayMedia     │    │  <video> Webcam+Timestamp     │
│  Canvas + timestamp  │───►│  <video> Screen Share         │
│  RTCPeerConnection   │    │                               │
│  (send 2 tracks)     │    └──────────────────────────────┘
└──────────────────────┘
       ▲
  Direct P2P video data
  (bypasses server entirely)
```

---

## 2. Challenges Faced & Solutions

### Challenge 1: Baking the Timestamp Into the Transmitted Feed

**Problem:** Simply overlaying a `<div>` with the current time on the client page would only be a visual CSS trick — the host would never see it, as WebRTC transmits the raw `MediaStream`, not the browser's rendered DOM.

**Solution:** I redirected the entire webcam pipeline through an HTML `<canvas>`. Each animation frame, the raw video frame is drawn onto the canvas, then `fillText()` paints the timestamp on top. `canvas.captureStream(30)` returns a live `MediaStream` from the canvas surface — this stream (not the original webcam stream) is added to the `RTCPeerConnection`. The result: every encoded frame contains the clock digits as actual pixels, permanently visible on the host end.

**Engineering detail:** The clock text is rendered with a semi-transparent rounded background pill and a subtle `shadowBlur` glow (in CSS indigo color) to match the app's design language while remaining legible on any background.

---

### Challenge 2: Correct Track Ordering at the Host

**Problem:** WebRTC's `ontrack` event fires once per track. With two video tracks (canvas-webcam and screen), the host needs to reliably know which track is which to assign them to the correct `<video>` element. `RTCRtpReceiver.track.label` is empty in most browsers for incoming tracks.

**Solution:** I enforced a deterministic track insertion order on the client side:
1. Canvas stream video track is `addTrack()`-ed first
2. Screen share video track is `addTrack()`-ed second

The host counts incoming video tracks (`trackCount++`) and assigns `trackCount === 1` to the webcam player and `trackCount === 2` to the screen player. Since SDP track ordering is preserved by browsers during offer/answer negotiation, this is reliable.

---

### Challenge 3: Race Condition Between Client and Host Connection

**Problem:** Either the client or the host might connect to the signaling server before the other. If the client sends an offer before the host has joined its Socket.IO room, the offer arrives in an empty room and is lost.

**Solution:** I implemented a simple readiness handshake in the signaling server:
- Host emits `join-as-host` → server emits `host-ready` to the client room
- Client emits `join-as-client` → server emits `client-ready` to the host room

The client's `sendOffer()` function is called only when `host-ready` is received. If the host joins after the client, it triggers `client-ready` which lets the client know to proceed. A `hostReady` flag prevents double-offer scenarios.

---

### Challenge 4: Canvas Dimensions Before Video Loads

**Problem:** When `canvas.captureStream()` is called immediately after `getUserMedia`, the video's natural dimensions (`videoWidth`, `videoHeight`) are still `0` because the browser hasn't decoded the first frame yet. Capturing a `0×0` canvas results in a black stream.

**Solution:** After setting `rawWebcam.srcObject`, I wait for the `loadeddata` event (or check `readyState >= 2`) before reading `videoWidth`/`videoHeight` and starting the canvas draw loop. This ensures the canvas is sized correctly from the first frame.

---

### Challenge 5: Screen Share Stop Button (OS Level)

**Problem:** When the user clicks the browser's built-in "Stop sharing" button in the OS permission bar, the screen track silently ends — but the WebRTC connection and UI remain in a "streaming" state.

**Solution:** I attached an `ended` event listener directly to the screen video track:
```js
screenStream.getVideoTracks()[0].addEventListener("ended", stopStreaming);
```
This triggers the full cleanup function (`stopStreaming()`), closing the peer connection, canceling the canvas animation frame, and resetting the UI gracefully.

---

## 3. Tech Stack Summary

| Layer | Technology | Why |
|---|---|---|
| Frontend | Vanilla HTML/CSS/JS | Zero build overhead; WebRTC APIs are native browser |
| Styling | Custom CSS with CSS variables | Full control, no framework bloat |
| Fonts | Google Fonts (Inter, JetBrains Mono) | Professional typography |
| Signaling | Node.js + Express + Socket.IO | Lightweight, persistent WebSocket with rooms |
| Streaming | WebRTC (RTCPeerConnection) | Lowest latency, P2P, multi-track support |
| Timestamp | HTML Canvas API (`captureStream`) | Only way to bake overlays into the transmitted feed |
| ICE | Google STUN servers | Free, reliable, sufficient for local/LAN |
