const multer = require("multer");
const { randomUUID } = require("node:crypto");
const pool = require("./config/postgres");
const bucket = require("./config/storage").storage.from("careconnect-uploads");
const formats = {
  "image/jpeg": ["jpg", "ffd8ff"],
  "image/png": ["png", "89504e470d0a1a0a"],
  "image/gif": ["gif", "47494638"],
  "image/webp": ["webp", "52494646"],
  "application/pdf": ["pdf", "255044462d"],
  "audio/webm": ["webm", "1a45dfa3"],
  "audio/mp4": ["m4a", "66747970", 4],
  "audio/x-m4a": ["m4a", "66747970", 4],
  "audio/mpeg": ["mp3", "494433"],
  "audio/ogg": ["ogg", "4f676753"],
};
function parse(req, res, field) {
  const upload = multer({
    storage: multer.memoryStorage(),
    limits: {
      files: 1,
      fileSize: 5 * 1024 * 1024,
      fields: 24,
      fieldSize: 8192,
      parts: 26,
    },
  });
  return new Promise((resolve, reject) =>
    upload.single(field)(req, res, (e) => (e ? reject(e) : resolve())),
  );
}
async function save(req, field, folder) {
  const f = req.file;
  if (!f) return;
  const [ext, magic, offset = 0] = formats[f.mimetype] || [];
  const image = f.mimetype.startsWith("image/");
  if (
    !magic ||
    !(field === "audio"
      ? f.mimetype.startsWith("audio/")
      : image || (["CV", "attachment"].includes(field) && ext === "pdf")) ||
    !f.buffer
      .subarray(offset, offset + magic.length / 2)
      .equals(Buffer.from(magic, "hex")) ||
    (ext === "webp" && f.buffer.toString("ascii", 8, 12) !== "WEBP")
  )
    throw new multer.MulterError("LIMIT_UNEXPECTED_FILE");
  const chat = ["attachment", "audio"].includes(field);
  f.filename =
    (chat ? "chat-" + req.user.id + "-" : "") + randomUUID() + "." + ext;
  const key = folder + "/" + f.filename;
  const { error } = await bucket.upload(key, f.buffer, {
    contentType: f.mimetype,
    upsert: false,
  });
  if (error) throw error;
  return "/" + key;
}
async function file(req, res) {
  const { folder, name } = req.params;
  if (!/^[^/\\\x00-\x1f]{1,240}$/.test(name) || name.startsWith("."))
    return res.sendStatus(400);
  const key = folder + "/" + name;
  const user = req.user;
  const admin = user?.role === "admin";
  let image = false,
    allowed = false;
  if (folder === "images") {
    for (const [table, column] of [
      ["school", "Image"],
      ["communication_tool", "Icon_Image"],
      ["market_place", "Image"],
    ]) {
      const { rows } = await pool.query(
        `SELECT * FROM ${table} WHERE "${column}"=$1`,
        [name],
      );
      if (
        rows.some(
          (r) =>
            table !== "market_place" ||
            admin ||
            r.Status === "Active" ||
            (user?.role === "parent" && r.P_ID === user.id),
        )
      ) {
        image = true;
        break;
      }
    }
  } else {
    for (const [role, pk] of [
      ["therapist", "T_ID"],
      ["shadow_teacher", "ST_ID"],
    ]) {
      const { rows } = await pool.query(
        `SELECT "${pk}", "CV","Status","Imagepath" FROM ${role} WHERE "CV"=$1 OR "Imagepath"=$1`,
        ["/" + key],
      );
      for (const row of rows) {
        const own = admin || (user?.role === role && user.id === row[pk]);
        if (row.CV === "/" + key) allowed ||= own;
        else if (own || row.Status === "Accepted") image = true;
      }
    }
    if (
      /^chat-\d+-[a-f0-9-]{36}\.(jpg|png|gif|webp|pdf)$/.test(name) &&
      ["admin", "parent"].includes(user?.role)
    ) {
      const { rows } = await pool.query(
        'SELECT 1 FROM community WHERE "Content"=$1 LIMIT 1',
        ["FILE:/" + key],
      );
      allowed = rows.length > 0;
    }
    if (
      !allowed &&
      !image &&
      ["admin", "parent"].includes(user?.role) &&
      /\.(webm|m4a|ogg|mp3)$/i.test(name)
    ) {
      const { rows } = await pool.query(
        `SELECT "Content" FROM community WHERE "Content" LIKE 'AUDIO:%'`,
      );
      allowed = rows.some((r) => {
        try {
          return (
            new URL(r.Content.slice(6), "https://demo.invalid").pathname ===
            "/" + key
          );
        } catch {
          return false;
        }
      });
    }
  }
  if (!image && !allowed) return res.sendStatus(user ? 403 : 401);
  const { data, error } = await bucket.createSignedUrl(key, 60);
  if (error) return res.sendStatus(404);
  if (image && !req.get("X-File-Link")) return res.redirect(data.signedUrl);
  res.json({ url: data.signedUrl });
}
module.exports = { file, parse, save };
