// One live connection to Sign-Speak's real-time IRIS 5 recognition (WebRTC).
// The page tells Sign-Speak when signing starts and stops, so it only reads (and only bills) those moments.

export class LiveCall {
  // onReady()  recognition can start          onWaiting(position)  queued for a free spot
  // onCaption(segments, finished)  words so far: [{ text, status }]
  // onProblem(message)  a problem with one utterance         onEnded(message)  the connection is gone
  constructor(handlers) {
    Object.assign(this, handlers);
    this.ready = false;
    this.closed = false;
  }

  async open(videoTrack) {
    const res = await fetch("/api/realtime/session", { method: "POST" });
    const session = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(session.error || "Could not connect to Sign-Speak.");
    if (this.closed) return;

    const pc = new RTCPeerConnection({ iceServers: session.iceServers });
    this.pc = pc;
    this.events = pc.createDataChannel("sign-speak-events");
    this.events.onmessage = (e) => this._handle(JSON.parse(e.data));
    this.events.onclose = () => this._end("The connection to Sign-Speak closed.");
    pc.onconnectionstatechange = () => {
      console.info("Sign-Speak live connection:", pc.connectionState);
      if (pc.connectionState === "failed") this._end("The video connection failed. A firewall or VPN may be blocking it.");
    };
    // The service expects an audio line before video. No microphone is ever used.
    pc.addTransceiver("audio", { direction: "sendonly" });
    pc.addTrack(videoTrack, new MediaStream([videoTrack]));

    await pc.setLocalDescription(await pc.createOffer());
    await waitForIce(pc);
    if (this.closed) return;
    const call = await fetch(`${session.apiBase}/realtime/calls`, {
      method: "POST",
      headers: { Authorization: `Bearer ${session.clientSecret}`, "Content-Type": "application/sdp" },
      body: pc.localDescription.sdp,
    });
    if (call.status !== 201) {
      const err = await call.json().catch(() => ({}));
      throw new Error((err.error && err.error.message) || `Sign-Speak could not connect (${call.status}).`);
    }
    const location = call.headers.get("Location"); // may be hidden by CORS; then the connection is just closed
    this.callId = location ? location.split("/").pop() : null;
    const answer = await call.text();
    if (this.closed) return this._hangUp();
    await pc.setRemoteDescription({ type: "answer", sdp: answer });
  }

  startReading() { this._send("slr.start"); }
  stopReading() { this._send("slr.stop"); }

  _send(type) {
    if (this.events && this.events.readyState === "open") this.events.send(JSON.stringify({ type, event_id: `evt_${crypto.randomUUID()}` }));
  }

  _handle(ev) {
    switch (ev.type) {
      case "session.created":
        if (ev.session && ev.session.status === "waiting") break;
        this._ready();
        break;
      case "session.admitted":
        this._ready();
        break;
      case "session.waiting":
        this.ready = false;
        this.onWaiting(ev.queue_position);
        break;
      case "slr.transcript.delta":
        // Continuous mode resends the whole list each time: replace, don't append.
        this.onCaption(ev.segments || [{ text: ev.text, status: "tentative" }], false);
        break;
      case "slr.transcript.done":
        this.onCaption([{ text: ev.text || (ev.segments || []).map((s) => s.text).join(" "), status: "final" }], true);
        break;
      case "session.ended":
        console.info("Sign-Speak live session ended:", ev);
        this.callId = null; // already hung up on their side
        this._end(ENDED[ev.reason] || `Sign-Speak ended the connection (${ev.reason || "no reason given"}).`);
        break;
      case "error": {
        console.warn("Sign-Speak live error", ev);
        const e = ev.error || ev;
        const msg = ERRORS[e.code] || `Sign-Speak: ${e.message || e.code || "unknown problem"}`;
        if (ev.fatal || e.fatal) this._end(msg);
        else this.onProblem(msg);
        break;
      }
    }
  }

  _ready() {
    if (this.ready) return;
    this.ready = true;
    this.onReady();
  }

  _end(message) {
    if (this.closed) return;
    this.close();
    this.onEnded(message);
  }

  close() {
    if (this.closed) return;
    this.closed = true;
    this.ready = false;
    this._hangUp();
    if (this.pc) this.pc.close();
  }

  _hangUp() {
    if (!this.callId) return;
    fetch("/api/realtime/hangup", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ callId: this.callId }),
      keepalive: true, // still sent when the page is closing
    }).catch(() => {});
    this.callId = null;
  }
}

const ERRORS = {
  insufficient_credits: "Your Sign-Speak account is out of credits.",
  quota_exceeded: "Your Sign-Speak live quota is used up for now.",
};
const ENDED = {
  hung_up: "Sign-Speak hung up.",
  expired: "The Sign-Speak connection timed out.",
  waiting_timeout: "Sign-Speak is too busy right now.",
  quota_exceeded: ERRORS.quota_exceeded,
  worker_error: "Sign-Speak had a problem on its side.",
};

// Wait (briefly) for ICE gathering so the offer carries its candidates and no trickling is needed.
function waitForIce(pc, timeout = 2500) {
  if (pc.iceGatheringState === "complete") return Promise.resolve();
  return new Promise((resolve) => {
    const done = () => { pc.removeEventListener("icegatheringstatechange", check); resolve(); };
    const check = () => { if (pc.iceGatheringState === "complete") done(); };
    pc.addEventListener("icegatheringstatechange", check);
    setTimeout(done, timeout);
  });
}
