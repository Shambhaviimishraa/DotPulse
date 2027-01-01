"use strict";

const socket = io();
const $ = id => document.getElementById(id);
const COUNTDOWN_SECONDS = 300;
const MOTION_THRESHOLD = 22;       // experimental acceleration threshold, m/s²
const SOUND_THRESHOLD = 0.20;       // normalized microphone RMS, not dB
const ALERT_COOLDOWN_MS = 20000;

let monitoring = false;
let latestPosition = null;
let activeIncidentId = null;
let countdownInterval = null;
let countdownEndsAt = null;
let motionHandler = null;
let audioContext = null;
let analyser = null;
let microphoneStream = null;
let audioFrame = null;
let highMotionCount = 0;
let highSoundCount = 0;
let lastTriggerAt = 0;
let detectionSources = new Set();

function setNotice(message) { $("notice").textContent = message; }

function addEvent(message, time = new Date()) {
  const empty = $("userEvents").querySelector(".muted");
  if (empty) empty.remove();
  const row = document.createElement("div");
  row.className = "event";
  const label = document.createElement("span");
  label.textContent = message;
  const stamp = document.createElement("small");
  stamp.textContent = time.toLocaleTimeString();
  row.append(label, stamp);
  $("userEvents").prepend(row);
  while ($("userEvents").children.length > 12) $("userEvents").lastElementChild.remove();
}

function setConnection(online) {
  $("connectionDot").classList.toggle("online", online);
  $("connectionText").textContent = online ? "SERVER CONNECTED" : "SERVER DISCONNECTED";
}

socket.on("connect", () => setConnection(true));
socket.on("disconnect", () => setConnection(false));

socket.on("incident:update", item => {
  if (item.id === activeIncidentId && item.status !== "PENDING") {
    stopCountdown();
    $("verificationPanel").hidden = true;
    activeIncidentId = null;
    if (item.status === "USER_CONFIRMED_SAFE") {
      $("safetyStatus").textContent = "SAFE";
      $("safetyValue").textContent = "Confirmation recorded";
      setNotice("Your safety confirmation was received by the server.");
    } else {
      $("safetyStatus").textContent = "REPORT SENT";
      $("safetyValue").textContent = "Simulated escalation";
      setNotice("The test incident report was sent to the control-room dashboard.");
    }
  }
});

socket.on("email:result", result => {
  if (result.incidentId === activeIncidentId || result.incidentId) {
    setNotice(result.sent
      ? "Test email delivered to the configured test inbox."
      : "Dashboard report created. Email not sent: " + (result.reason || "not configured."));
  }
});

function startCountdown() {
  stopCountdown();
  countdownEndsAt = Date.now() + COUNTDOWN_SECONDS * 1000;
  updateCountdown();
  countdownInterval = setInterval(updateCountdown, 250);
}

function updateCountdown() {
  if (!countdownEndsAt) return;
  const remaining = Math.max(0, Math.ceil((countdownEndsAt - Date.now()) / 1000));
  const minutes = String(Math.floor(remaining / 60)).padStart(2, "0");
  const seconds = String(remaining % 60).padStart(2, "0");
  $("countdown").textContent = `${minutes}:${seconds}`;
  if (remaining === 0) {
    stopCountdown();
    $("verificationPanel").hidden = true;
    $("safetyStatus").textContent = "PROCESSING";
    $("safetyValue").textContent = "Waiting for server report";
    // Server owns the authoritative five-minute timer.
  }
}

function stopCountdown() {
  if (countdownInterval) clearInterval(countdownInterval);
  countdownInterval = null;
  countdownEndsAt = null;
}

async function requestLocation() {
  if (!navigator.geolocation) {
    $("gpsStatus").textContent = "Unavailable";
    $("gpsValue").textContent = "Browser does not support location";
    $("locationText").textContent = "Geolocation is not supported by this browser.";
    return null;
  }

  $("gpsStatus").textContent = "Loading";
  $("gpsValue").textContent = "Waiting for permission";

  return new Promise(resolve => {
    navigator.geolocation.getCurrentPosition(position => {
      latestPosition = {
        latitude: position.coords.latitude,
        longitude: position.coords.longitude,
        accuracy: position.coords.accuracy
      };
      $("gpsStatus").textContent = "Available";
      $("gpsValue").textContent = `Accuracy about ${Math.round(position.coords.accuracy)} m`;
      $("locationText").textContent =
        `Latitude ${latestPosition.latitude.toFixed(6)}, Longitude ${latestPosition.longitude.toFixed(6)} (accuracy about ${Math.round(latestPosition.accuracy)} m)`;
      $("mapLink").href = `https://www.google.com/maps?q=${latestPosition.latitude},${latestPosition.longitude}`;
      $("mapLink").hidden = false;
      resolve(latestPosition);
    }, error => {
      latestPosition = null;
      $("gpsStatus").textContent = "Unavailable";
      $("gpsValue").textContent = error.message || "Permission unavailable";
      $("locationText").textContent = "Location could not be obtained. The incident can still be reported without coordinates.";
      resolve(null);
    }, { enableHighAccuracy: true, timeout: 15000, maximumAge: 5000 });
  });
}

async function createIncident(source) {
  if (activeIncidentId) return;
  const now = Date.now();
  if (now - lastTriggerAt < ALERT_COOLDOWN_MS) return;
  lastTriggerAt = now;

  setNotice("Creating a possible-incident verification...");
  const response = await fetch("/api/incidents", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      source,
      latitude: latestPosition?.latitude ?? null,
      longitude: latestPosition?.longitude ?? null,
      accuracy: latestPosition?.accuracy ?? null
    })
  });

  const data = await response.json();
  if (!response.ok) {
    setNotice(data.error || "Could not create incident.");
    return;
  }

  activeIncidentId = data.incident.id;
  $("verificationReason").textContent =
    `Possible unusual ${source.toLowerCase()} activity detected. Are you safe?`;
  $("verificationPanel").hidden = false;
  $("safetyStatus").textContent = "VERIFY";
  $("safetyValue").textContent = "Please respond within five minutes";
  addEvent(`Possible incident detected: ${source}`);
  startCountdown();
  setNotice("Verification started. The server will escalate if there is no response in five minutes.");
}

function detectMotion(event) {
  const a = event.acceleration;
  if (!a || a.x === null || a.y === null || a.z === null) {
    $("motionValue").textContent = "Sensor data unavailable on this device";
    return;
  }
  const magnitude = Math.sqrt(a.x * a.x + a.y * a.y + a.z * a.z);
  $("motionValue").textContent = `${magnitude.toFixed(1)} m/s²`;
  $("motionStatus").textContent = magnitude >= MOTION_THRESHOLD ? "High reading" : "Active";
  highMotionCount = magnitude >= MOTION_THRESHOLD ? highMotionCount + 1 : 0;
  if (highMotionCount >= 2) {
    highMotionCount = 0;
    detectionSources.add("MOTION");
    createIncident([...detectionSources].join("+"));
    detectionSources.clear();
  }
}

async function startMicrophone() {
  if (!navigator.mediaDevices?.getUserMedia) {
    $("soundStatus").textContent = "Unavailable";
    $("soundValue").textContent = "Microphone API unavailable";
    return false;
  }

  try {
    microphoneStream = await navigator.mediaDevices.getUserMedia({ audio: true });
    const AudioContextClass = window.AudioContext || window.webkitAudioContext;
    if (!AudioContextClass) throw new Error("Web Audio API unavailable");
    audioContext = new AudioContextClass();
    const source = audioContext.createMediaStreamSource(microphoneStream);
    analyser = audioContext.createAnalyser();
    analyser.fftSize = 1024;
    source.connect(analyser);

    const samples = new Uint8Array(analyser.fftSize);
    $("soundStatus").textContent = "Active";
    $("soundValue").textContent = "Listening for unusually loud sound";

    const inspectSound = () => {
      if (!monitoring || !analyser) return;
      analyser.getByteTimeDomainData(samples);
      let sum = 0;
      for (const value of samples) {
        const normalized = (value - 128) / 128;
        sum += normalized * normalized;
      }
      const rms = Math.sqrt(sum / samples.length);
      $("soundValue").textContent = `Relative level: ${rms.toFixed(3)}`;
      highSoundCount = rms >= SOUND_THRESHOLD ? highSoundCount + 1 : 0;
      if (highSoundCount >= 3) {
        highSoundCount = 0;
        detectionSources.add("SOUND");
        createIncident([...detectionSources].join("+"));
        detectionSources.clear();
      }
      audioFrame = requestAnimationFrame(inspectSound);
    };
    inspectSound();
    return true;
  } catch (error) {
    console.warn("Microphone unavailable:", error);
    $("soundStatus").textContent = "Unavailable";
    $("soundValue").textContent = "Permission denied or microphone unavailable";
    return false;
  }
}

async function startMonitoring() {
  if (monitoring) return;
  if (!window.isSecureContext) {
    setNotice("Sensors require HTTPS or localhost. Open the app using Live Server on this computer.");
    return;
  }

  monitoring = true;
  $("startBtn").disabled = true;
  $("stopBtn").disabled = false;
  $("monitorBadge").textContent = "MONITORING ON";
  $("monitorBadge").classList.add("active");
  $("safetyStatus").textContent = "Monitoring";
  addEvent("Journey monitoring started");

  await requestLocation();

  if (typeof DeviceMotionEvent !== "undefined" &&
      typeof DeviceMotionEvent.requestPermission === "function") {
    try {
      const permission = await DeviceMotionEvent.requestPermission();
      if (permission !== "granted") throw new Error("Motion permission denied");
    } catch (error) {
      $("motionStatus").textContent = "Permission denied";
      $("motionValue").textContent = "Motion sensor unavailable";
    }
  }

  if (typeof DeviceMotionEvent !== "undefined") {
    motionHandler = detectMotion;
    window.addEventListener("devicemotion", motionHandler);
    $("motionStatus").textContent = "Waiting for readings";
  } else {
    $("motionStatus").textContent = "Unavailable";
    $("motionValue").textContent = "This device has no browser motion sensor";
  }

  await startMicrophone();
  setNotice("Monitoring is on. Keep this page open and the device secured.");
}

function stopMonitoring() {
  monitoring = false;
  if (motionHandler) window.removeEventListener("devicemotion", motionHandler);
  motionHandler = null;
  if (audioFrame) cancelAnimationFrame(audioFrame);
  audioFrame = null;
  if (microphoneStream) microphoneStream.getTracks().forEach(track => track.stop());
  microphoneStream = null;
  if (audioContext) audioContext.close().catch(() => {});
  audioContext = null;
  analyser = null;

  $("startBtn").disabled = false;
  $("stopBtn").disabled = true;
  $("monitorBadge").textContent = "MONITORING OFF";
  $("monitorBadge").classList.remove("active");
  $("motionStatus").textContent = "Stopped";
  $("soundStatus").textContent = "Stopped";
  addEvent("Journey monitoring stopped");
  setNotice("Monitoring stopped. Any already-created pending verification remains active until answered or expired.");
}

async function answerSafe() {
  if (!activeIncidentId) return;
  const id = activeIncidentId;
  const response = await fetch(`/api/incidents/${id}/safe`, { method: "POST" });
  const data = await response.json();
  if (!response.ok) {
    setNotice(data.error || "Could not record safety confirmation.");
    return;
  }
  stopCountdown();
  $("verificationPanel").hidden = true;
  activeIncidentId = null;
  $("safetyStatus").textContent = "SAFE";
  $("safetyValue").textContent = "You confirmed your safety";
  addEvent("User confirmed safe");
  setNotice("Safety confirmation recorded. No escalation was sent.");
}

async function requestHelp() {
  if (!activeIncidentId) return;
  const id = activeIncidentId;
  $("helpBtn").disabled = true;
  const response = await fetch(`/api/incidents/${id}/help`, { method: "POST" });
  const data = await response.json();
  $("helpBtn").disabled = false;
  if (!response.ok) {
    setNotice(data.error || "Could not create help report.");
    return;
  }
  stopCountdown();
  $("verificationPanel").hidden = true;
  activeIncidentId = null;
  $("safetyStatus").textContent = "REPORT SENT";
  $("safetyValue").textContent = "Simulated report created";
  addEvent("User requested help - simulated report");
  setNotice("The simulated report is now visible in the control room.");
}

$("startBtn").addEventListener("click", startMonitoring);
$("stopBtn").addEventListener("click", stopMonitoring);
$("locationBtn").addEventListener("click", requestLocation);
$("demoBtn").addEventListener("click", () => createIncident("DEMO"));
$("safeBtn").addEventListener("click", answerSafe);
$("helpBtn").addEventListener("click", requestHelp);

window.addEventListener("beforeunload", () => {
  if (monitoring) stopMonitoring();
});
