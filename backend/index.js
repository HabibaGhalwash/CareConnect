require("dotenv").config();
if (
  process.env.NODE_ENV === "production" &&
  (!process.env.FRONTEND_URL?.startsWith("https://") ||
    !process.env.SUPABASE_URL?.startsWith("https://") ||
    !process.env.SUPABASE_SECRET_KEY)
)
  throw Error(
    "Production requires HTTPS frontend and private storage configuration",
  );
const express = require("express");
const cors = require("cors");
const { rateLimit } = require("express-rate-limit");
const { Server } = require("socket.io");
const { MulterError } = require("multer");
const pool = require("./config/postgres");
const auth = require("./auth");
const files = require("./files");
const { policy, validate } = require("./policy");
const origin = process.env.FRONTEND_URL;
if (!origin || new URL(origin).origin !== origin || !process.env.DATABASE_URL)
  throw Error("Configure FRONTEND_URL and DATABASE_URL");
const app = express();
const server = require("node:http").createServer(app);
const wrap = (fn) => (req, res, next) =>
  Promise.resolve(fn(req, res, next)).catch(next);
app.disable("x-powered-by");
app.enable("case sensitive routing");
app.set("query parser", "simple");
app.set("json replacer", (key, value) =>
  key.toLowerCase() === "password" ? undefined : value,
);
if (process.env.RENDER === "true") app.set("trust proxy", 1);
app.use((req, res, next) => {
  res.set("Cache-Control", "no-store");
  if (req.headers.origin && req.headers.origin !== origin)
    return res.sendStatus(403);
  next();
});
app.use(cors({ origin, methods: ["GET", "POST", "PUT", "PATCH", "DELETE"] }));
const limit = (n) =>
  rateLimit({
    windowMs: 60000,
    limit: n,
    standardHeaders: "draft-7",
    legacyHeaders: false,
  });
app.use(limit(300));
app.use("/auth", limit(12));
app.use(["/upload-audio", "/upload-attachment"], limit(12));
const registrations = limit(10);
app.use((req, res, next) =>
  req.method === "POST" &&
  /^\/modules\/(parent|therapist|shadow_teacher)\//.test(req.path)
    ? registrations(req, res, next)
    : next(),
);
app.use(validate, express.json({ limit: "64kb" }));
app.get("/", (req, res) => res.send("Server is running successfully"));
app.get("/health/db", async (req, res) => {
  try {
    await pool.query("SELECT 1");
    res.json({ status: "ok", database: "postgresql" });
  } catch {
    res.status(503).json({ status: "error" });
  }
});
app.post("/auth/login", wrap(auth.login));
app.post("/auth/application", auth.application);
app.use(
  wrap(async (req, res, next) => {
    const header = req.get("Authorization");
    if (header) {
      req.user = await auth.authenticate(
        header.startsWith("Bearer ") ? header.slice(7) : "",
      );
      if (!req.user) return res.sendStatus(401);
    }
    next();
  }),
);
app.get("/:folder(images|uploads)/:name", wrap(files.file));
app.post(
  ["/upload-audio", "/upload-attachment"],
  wrap(async (req, res) => {
    if (req.user?.role !== "parent")
      return res.sendStatus(req.user ? 403 : 401);
    const field = req.path === "/upload-audio" ? "audio" : "attachment";
    await files.parse(req, res, field);
    if (!req.file) return res.sendStatus(400);
    res.json({ url: await files.save(req, field, "uploads") });
  }),
);
app.use("/modules", wrap(policy));
for (const table of Object.keys(require("./config/schema-map.json"))) {
  const name = table === "communication_tool" ? "communicationtool" : table;
  app.use(
    "/modules/" + name,
    require("./modules/" + name + "/" + name + ".service"),
  );
}
app.use((err, req, res, next) => {
  if (res.headersSent) return next(err);
  const status =
    err instanceof MulterError
      ? err.code === "LIMIT_FILE_SIZE"
        ? 413
        : 400
      : err.status === 400
        ? 400
        : err.status === 413
          ? 413
          : 500;
  res.status(status).json({
    Status: "Error",
    Message: status === 500 ? "Request failed" : "Invalid input",
  });
});
const io = new Server(server, {
  cors: { origin },
  allowRequest: (req, cb) => cb(null, req.headers.origin === origin),
  maxHttpBufferSize: 16384,
});
io.use(async (socket, next) => {
  try {
    const user = await auth.authenticate(socket.handshake.auth.token);
    if (user?.role === "parent") {
      socket.data.user = user;
      return next();
    }
  } catch {}
  next(Error("Unauthorized"));
});
io.on("connection", (socket) => {
  const user = socket.data.user;
  const expiry = setTimeout(
    () => socket.disconnect(true),
    Math.max(0, user.exp * 1000 - Date.now()),
  );
  socket.on("disconnect", () => clearTimeout(expiry));
  let last = 0;
  socket.on("sendMessage", async (msg) => {
    if (Date.now() - last < 500 || !Number.isSafeInteger(msg?.id)) return;
    last = Date.now();
    try {
      const {
        rows: [row],
      } = await pool.query(
        'SELECT c."Content",p."Full_Name" FROM community c JOIN parent p ON p."P_ID"=c."P_ID" WHERE c."C_ID"=$1 AND c."P_ID"=$2',
        [msg.id, user.id],
      );
      if (!row || row.Content.startsWith("ADMIN_WARNING:")) return;
      const audio = row.Content.startsWith("AUDIO:");
      io.emit("receiveMessage", {
        id: msg.id,
        senderId: user.id,
        senderName: row.Full_Name,
        type: audio ? "audio" : "text",
        text: row.Content,
        audioUrl: audio ? row.Content.slice(6) : null,
      });
    } catch {
      socket.disconnect(true);
    }
  });
});
const PORT = process.env.PORT || 8080;
if (require.main === module) server.listen(PORT, "0.0.0.0");
module.exports = { server, io };
