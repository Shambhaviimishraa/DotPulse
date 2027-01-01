require("dotenv").config();

const express = require("express");
const http = require("http");
const path = require("path");
const { Server } = require("socket.io");
const nodemailer = require("nodemailer");
const crypto = require("crypto");

const app = express();
const server = http.createServer(app);
const io = new Server(server);

const PORT = Number(process.env.PORT) || 3000;
const COUNTDOWN_MS = 5 * 60 * 1000;
const incidents = new Map();
const timers = new Map();

app.use(express.json({ limit: "30kb" }));
app.use(express.static(path.join(__dirname, "public")));

app.get("/api/health", (_req, res) => {
  res.json({ ok: true, app: "DOT PULSE", countdownSeconds: 300 });
});

function safeText(value, max = 100) {
  return typeof value === "string" ? value.trim().slice(0, max) : "";
}

function publicIncident(item) {
  return {
    id: item.id,
    status: item.status,
    source: item.source,
    createdAt: item.createdAt,
    escalatedAt: item.escalatedAt || null,
    latitude: item.latitude,
    longitude: item.longitude,
    accuracy: item.accuracy,
    note: item.note
  };
}

function emitIncident(item) {
  io.emit("incident:update", publicIncident(item));
}

let transporter = null;

if (process.env.SMTP_HOST && process.env.SMTP_USER &&
    process.env.SMTP_PASS && process.env.TEST_ALERT_EMAIL) {
  transporter = nodemailer.createTransport({
    host: process.env.SMTP_HOST,
    port: Number(process.env.SMTP_PORT) || 587,
    secure: String(process.env.SMTP_SECURE).toLowerCase() === "true",
    auth: {
      user: process.env.SMTP_USER,
      pass: process.env.SMTP_PASS
    }
  });
}

async function sendTestEmail(item) {
  if (!transporter || !process.env.TEST_ALERT_EMAIL) {
    console.log("[EMAIL NOT CONFIGURED] Would notify test inbox:", item.id);
    return { sent: false, reason: "Email is not configured" };
  }

  const location = item.latitude !== null && item.longitude !== null
    ? `https://www.google.com/maps?q=${item.latitude},${item.longitude}`
    : "Location was not available.";

  const text = [
    "DOT PULSE - PROTOTYPE INCIDENT NOTIFICATION",
    "",
    "This is a test notification from the hackathon prototype.",
    "It is NOT a verified accident report and has NOT been sent to police.",
    "",
    `Incident ID: ${item.id}`,
    `Status: ${item.status}`,
    `Detection source: ${item.source}`,
    `Created: ${item.createdAt}`,
    `Location: ${location}`,
    "",
    "Please treat this as a software test only."
  ].join("\n");

  try {
    await transporter.sendMail({
      from: process.env.EMAIL_FROM || process.env.SMTP_USER,
      to: process.env.TEST_ALERT_EMAIL,
      subject: `[DOT PULSE TEST] ${item.status} - ${item.id}`,
      text
    });
    return { sent: true };
  } catch (error) {
    console.error("Email delivery failed:", error.message);
    return { sent: false, reason: "Email delivery failed; see server terminal" };
  }
}

async function escalateIncident(item, reason) {
  if (!item || item.status !== "PENDING") return;

  clearTimeout(timers.get(item.id));
  timers.delete(item.id);

  item.status = "ESCALATED_SIMULATED";
  item.escalatedAt = new Date().toISOString();
  item.note = reason;

  emitIncident(item);

  const emailResult = await sendTestEmail(item);
  io.emit("email:result", {
    incidentId: item.id,
    sent: emailResult.sent,
    reason: emailResult.reason || null
  });
}

app.post("/api/incidents", (req, res) => {
  const source = safeText(req.body.source, 40).toUpperCase();
  const allowedSources = ["MOTION", "SOUND", "MOTION+SOUND", "DEMO"];

  if (!allowedSources.includes(source)) {
    return res.status(400).json({ error: "Invalid detection source." });
  }

  const latitude = Number.isFinite(req.body.latitude) ? req.body.latitude : null;
  const longitude = Number.isFinite(req.body.longitude) ? req.body.longitude : null;
  const accuracy = Number.isFinite(req.body.accuracy) ? req.body.accuracy : null;

  if (latitude !== null && (latitude < -90 || latitude > 90)) {
    return res.status(400).json({ error: "Invalid latitude." });
  }
  if (longitude !== null && (longitude < -180 || longitude > 180)) {
    return res.status(400).json({ error: "Invalid longitude." });
  }

  const item = {
    id: crypto.randomUUID(),
    status: "PENDING",
    source,
    createdAt: new Date().toISOString(),
    escalatedAt: null,
    latitude,
    longitude,
    accuracy,
    note: "Waiting for user safety confirmation."
  };

  incidents.set(item.id, item);

  const timer = setTimeout(() => {
    escalateIncident(item, "No response within five minutes.");
  }, COUNTDOWN_MS);

  timers.set(item.id, timer);
  emitIncident(item);

  res.status(201).json({
    incident: publicIncident(item),
    countdownSeconds: 300
  });
});

app.post("/api/incidents/:id/safe", (req, res) => {
  const item = incidents.get(req.params.id);

  if (!item) return res.status(404).json({ error: "Incident not found." });
  if (item.status !== "PENDING") {
    return res.status(409).json({ error: "This incident is no longer pending." });
  }

  clearTimeout(timers.get(item.id));
  timers.delete(item.id);

  item.status = "USER_CONFIRMED_SAFE";
  item.note = "User confirmed they are safe.";
  emitIncident(item);

  res.json({ incident: publicIncident(item) });
});

app.post("/api/incidents/:id/help", async (req, res) => {
  const item = incidents.get(req.params.id);

  if (!item) return res.status(404).json({ error: "Incident not found." });
  if (item.status !== "PENDING") {
    return res.status(409).json({ error: "This incident is no longer pending." });
  }

  await escalateIncident(item, "User selected NEED HELP.");
  res.json({ incident: publicIncident(item) });
});

app.get("/api/incidents", (_req, res) => {
  const all = [...incidents.values()]
    .sort((a, b) => new Date(b.createdAt) - new Date(a.createdAt))
    .map(publicIncident);
  res.json({ incidents: all });
});

io.on("connection", socket => {
  socket.emit("incidents:snapshot", [...incidents.values()].map(publicIncident));
});

app.get("/control-room", (_req, res) => {
  res.sendFile(path.join(__dirname, "public", "control-room.html"));
});

server.listen(PORT, () => {
  console.log(`DOT PULSE running at http://localhost:${PORT}`);
  console.log(`Control room: http://localhost:${PORT}/control-room`);
  console.log("Five-minute escalation timer is enabled.");
});
