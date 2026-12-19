// "Sign to Bruno": streams the webcam to Sign-Speak's real-time IRIS 5 recognition over WebRTC.
// Continuous mode shows words as they lock in, and sign activity detection starts and stops
// recognition on its own, so the signer never has to touch a button between questions.

export class SignIn {
  constructor({ onStatus, onCaption, onFinal, onActivity, onEnded }) {
    Object.assign(this, { onStatus, onCaption, onFinal, onActivity, onEnded });
    this.pc = null;
    this.callUrl = null;
    this.secret = null;
    this.stream = null;
  }

  get active() { return Boolean(this.pc); }

  async start(previewEl) {
    this.onStatus("Turning on the camera…");
    this.stream = await navigator.mediaDevices.getUserMedia({ video: { width: 640, height: 480, frameRate: 30 }, audio: false });
    previewEl.srcObject = this.stream;
    await previewEl.play().catch(() => {});

    this.onStatus("Connecting to Sign-Speak…");
    const res = await fetch("/api/realtime/session", { method: "POST" });
    const session = await res.json();
    if (!res.ok) throw new Error(session.error || "Could not start live signing.");
    this.secret = session.clientSecret;

    const pc = new RTCPeerConnection({ iceServers: session.iceServers });
    this.pc = pc;
    const events = pc.createDataChannel("sign-speak-events");
    this.events = events;
    events.onmessage = (e) => this._handle(JSON.parse(e.data));
    pc.onconnectionstatechange = () => {
      if (["failed", "closed"].includes(pc.connectionState)) this.stop("connection " + pc.connectionState);
    };

    // The service expects an audio line before video. We send no microphone, only the camera.
    pc.addTransceiver("audio", { direction: "sendonly" });
    for (const t of this.stream.getVideoTracks()) pc.addTrack(t, this.stream);

    await pc.setLocalDescription(await pc.createOffer());
    await waitForIce(pc);
    const call = await fetch(`${session.apiBase}/realtime/calls`, {
      method: "POST",
      headers: { Authorization: `Bearer ${this.secret}`, "Content-Type": "application/sdp" },
      body: pc.localDescription.sdp,
    });
    if (call.status !== 201) {
      const err = await call.json().catch(() => ({}));
      throw new Error((err.error && err.error.message) || `Live signing could not connect (${call.status}).`);
    }
    const location = call.headers.get("Location"); // may be hidden by CORS; then we just close the connection
    this.callUrl = location ? new URL(location, session.apiBase).toString() : null;
    await pc.setRemoteDescription({ type: "answer", sdp: await call.text() });
    this.onStatus("Connected. Sign a city!");
  }

  _handle(ev) {
    switch (ev.type) {
      case "session.waiting":
        this.onStatus(`Waiting for a free spot${ev.queue_position ? ` (#${ev.queue_position})` : ""}…`);
        break;
      case "session.admitted":
      case "session.created":
        this.onStatus("Watching for signing… Sign a city!");
        break;
      case "sign_activity_detection.activity":
        this.onActivity(ev.state);
        this.onStatus(ev.state === "signing" ? "Reading your signs…" : "Watching for signing… Sign a city!");
        break;
      case "slr.transcript.delta":
        // Continuous mode resends the whole list each time: replace, don't append.
        this.onCaption(ev.segments ? ev.segments.map((s) => ({ text: s.text, status: s.status })) : [{ text: ev.text, status: "tentative" }]);
        break;
      case "slr.transcript.done":
        this.onCaption((ev.segments || [{ text: ev.text }]).map((s) => ({ text: s.text, status: "final" })));
        this.onFinal(ev.text || (ev.segments || []).map((s) => s.text).join(" "));
        break;
      case "session.ended":
        this.stop(ev.reason);
        break;
      case "error":
        console.warn("Sign-Speak live error", ev);
        if (ev.fatal || (ev.error && ev.error.fatal)) this.stop("error");
        break;
    }
  }

  async stop(reason = "stopped") {
    const pc = this.pc;
    this.pc = null;
    if (this.callUrl) {
      fetch(this.callUrl, { method: "DELETE", headers: { Authorization: `Bearer ${this.secret}` } }).catch(() => {});
      this.callUrl = null;
    }
    if (pc) pc.close();
    if (this.stream) this.stream.getTracks().forEach((t) => t.stop());
    this.stream = null;
    if (pc) this.onEnded(reason);
  }
}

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
