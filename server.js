const express = require("express");
const http = require("http");
const { Server } = require("socket.io");
const QRCode = require("qrcode");

const app = express();
const server = http.createServer(app);
const io = new Server(server, { cors: { origin: "*" } });
app.use(express.static("public"));
app.get("/qr", async (req, res) => {
  try {
    const target = String(req.query.text || "");
    if (!target || target.length > 2000) return res.status(400).send("Invalid QR target");
    const png = await QRCode.toBuffer(target, { type: "png", width: 320, margin: 2, errorCorrectionLevel: "M" });
    res.type("png").set("Cache-Control", "no-store").send(png);
  } catch (error) {
    res.status(500).send("Could not generate QR code");
  }
});

const MAX_PLAYERS = 30;
const players = new Map();
let game = { status: "lobby", winner: null, startedAt: null };

function snapshot() {
  return { game, players: [...players.values()].map(p => ({
    id: p.id, name: p.name, progress: p.progress, level: p.level, color: p.color
  })) };
}
function broadcast() { io.emit("state", snapshot()); }

io.on("connection", socket => {
  socket.emit("state", snapshot());

  socket.on("join", rawName => {
    if (players.size >= MAX_PLAYERS) {
      socket.emit("join-error", "Комната заполнена (максимум 30 участников).");
      return;
    }
    const name = String(rawName || "Гонщик").trim().slice(0, 18) || "Гонщик";
    const palette = ["#00e5ff", "#ff2bd6", "#b6ff00", "#ff9f1c", "#8b5cf6", "#00ffa3"];
    players.set(socket.id, {
      id: socket.id, name, progress: 0, level: 0,
      color: palette[players.size % palette.length]
    });
    socket.data.joined = true;
    socket.emit("joined", { id: socket.id });
    broadcast();
  });

  socket.on("noise", value => {
    if (!socket.data.joined || game.status !== "racing") return;
    const p = players.get(socket.id);
    if (!p) return;
    const level = Math.max(0, Math.min(1, Number(value) || 0));
    p.level = level;
    // Ignore quiet room noise; reward sustained loud sound, not a single spike.
    if (level > 0.13) p.progress = Math.min(100, p.progress + Math.min(3.2, (level - 0.10) * 13));
    if (p.progress >= 100 && !game.winner) {
      game.winner = p.id;
      game.status = "finished";
    }
    broadcast();
  });

  socket.on("start", () => {
    game = { status: "racing", winner: null, startedAt: Date.now() };
    for (const p of players.values()) { p.progress = 0; p.level = 0; }
    broadcast();
  });
  socket.on("reset", () => {
    game = { status: "lobby", winner: null, startedAt: null };
    for (const p of players.values()) { p.progress = 0; p.level = 0; }
    broadcast();
  });
  socket.on("disconnect", () => {
    if (players.delete(socket.id)) broadcast();
  });
});

const port = process.env.PORT || 3000;
server.listen(port, () => console.log(`Neon Scream Race running on ${port}`));
