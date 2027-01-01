"use strict";

const socket = io();
const $ = id => document.getElementById(id);
const incidents = new Map();

function setConnection(online) {
  $("connectionDot").classList.toggle("online", online);
  $("connectionText").textContent = online ? "SERVER CONNECTED" : "SERVER DISCONNECTED";
}
socket.on("connect", () => setConnection(true));
socket.on("disconnect", () => setConnection(false));

function statusLabel(status) {
  return ({
    PENDING: "AWAITING USER RESPONSE",
    USER_CONFIRMED_SAFE: "USER CONFIRMED SAFE",
    ESCALATED_SIMULATED: "SIMULATED REPORT ESCALATED"
  })[status] || status;
}

function render() {
  const items = [...incidents.values()].sort((a,b) => new Date(b.createdAt) - new Date(a.createdAt));
  $("totalCount").textContent = items.length;
  $("pendingCount").textContent = items.filter(x => x.status === "PENDING").length;
  $("escalatedCount").textContent = items.filter(x => x.status === "ESCALATED_SIMULATED").length;
  $("safeCount").textContent = items.filter(x => x.status === "USER_CONFIRMED_SAFE").length;

  const list = $("incidentList");
  const maps = $("mapList");
  list.replaceChildren();
  maps.replaceChildren();

  if (!items.length) {
    const empty = document.createElement("p");
    empty.className = "muted";
    empty.textContent = "No reports received yet.";
    list.append(empty);
    const emptyMap = document.createElement("p");
    emptyMap.className = "muted";
    emptyMap.textContent = "No locations received yet.";
    maps.append(emptyMap);
    return;
  }

  for (const item of items) {
    const row = document.createElement("div");
    row.className = "event";
    const left = document.createElement("span");
    left.textContent = `${item.source} · ${statusLabel(item.status)} · ${item.id.slice(0,8)}`;
    const right = document.createElement("small");
    right.textContent = new Date(item.createdAt).toLocaleString();
    row.append(left, right);
    list.append(row);

    if (item.latitude !== null && item.longitude !== null) {
      const mapRow = document.createElement("div");
      mapRow.className = "event";
      const description = document.createElement("span");
      description.textContent = `${item.latitude.toFixed(5)}, ${item.longitude.toFixed(5)} · ${item.source}`;
      const link = document.createElement("a");
      link.className = "text-link";
      link.textContent = "OPEN MAP ↗";
      link.target = "_blank";
      link.rel = "noopener noreferrer";
      link.href = `https://www.google.com/maps?q=${item.latitude},${item.longitude}`;
      mapRow.append(description, link);
      maps.append(mapRow);
    }
  }
}

socket.on("incidents:snapshot", items => {
  incidents.clear();
  for (const item of items) incidents.set(item.id, item);
  render();
});

socket.on("incident:update", item => {
  incidents.set(item.id, item);
  render();
});

$("refreshBtn").addEventListener("click", async () => {
  const response = await fetch("/api/incidents");
  const data = await response.json();
  incidents.clear();
  for (const item of data.incidents) incidents.set(item.id, item);
  render();
});
