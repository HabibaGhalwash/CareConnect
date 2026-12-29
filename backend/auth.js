const bcrypt = require("bcryptjs");
const jwt = require("jsonwebtoken");
const crypto = require("node:crypto");
const pool = require("./config/postgres");
const schema = require("./config/schema-map.json");
const roles = ["admin", "shadow_teacher", "therapist", "parent"];
const providers = roles.slice(1, 3);
const secret = process.env.JWT_SECRET;
if (!secret || Buffer.byteLength(secret) < 32)
  throw Error("JWT_SECRET must contain at least 32 random bytes");
const digest = (value) =>
  crypto.createHash("sha256").update(value).digest("base64");
const hash = async (value) => "cc1:" + (await bcrypt.hash(digest(value), 12));
const hashed = (value) => /^cc1:\$2[aby]\$12\$[./A-Za-z0-9]{53}$/.test(value);
const matches = async (value, encoded) =>
  hashed(encoded) && bcrypt.compare(digest(value), encoded.slice(4));
const issue = (role, id) =>
  jwt.sign({ role, id }, secret, { expiresIn: "1h", audience: "careconnect" });
function verify(token, audience) {
  try {
    return jwt.verify(token, secret, { algorithms: ["HS256"], audience });
  } catch {
    return null;
  }
}
async function authenticate(token) {
  const user = verify(token, "careconnect");
  if (!roles.includes(user?.role)) return null;
  const { role, id } = user;
  const { rows } = await pool.query(
    `SELECT "${schema[role].pk}" FROM ${role} WHERE "${schema[role].pk}"=$1` +
      (providers.includes(role) ? ` AND "Status"='Accepted'` : ""),
    [id],
  );
  return rows.length ? user : null;
}
const emailOk = (v) =>
  typeof v === "string" && v.length <= 254 && /^[^\s@]+@[^\s@]+$/.test(v);
async function login(req, res) {
  const { Email, Password } = req.body;
  if (
    typeof Email !== "string" ||
    !Email.trim() ||
    Email.length > 254 ||
    typeof Password !== "string" ||
    !Password ||
    Password.length > 1024
  )
    return res.sendStatus(400);
  for (const role of roles) {
    const { rows } = await pool.query(
      `SELECT * FROM ${role} WHERE "Email"=$1`,
      [Email],
    );
    for (const row of rows) {
      if (!(await matches(Password, row.Password))) continue;
      if (providers.includes(role) && row.Status !== "Accepted")
        return res.json({
          Status: row.Status,
          AccountStatus: row.Status,
          Message: "Your application is " + row.Status,
        });
      const { Password: unused, CV, Status, ...account } = row;
      return res.json({
        ...account,
        AccountStatus: Status,
        Status: "OK",
        Message: "Logged In Successfully",
        role,
        token: issue(role, row[schema[role].pk]),
      });
    }
  }
  res
    .status(401)
    .json({ Status: "Error", Message: "Invalid email or password" });
}
function application(req, res) {
  const { role, Email } = req.body;
  if (!providers.includes(role) || !emailOk(Email)) return res.sendStatus(400);
  res.json({
    ticket: jwt.sign({ role, Email }, secret, {
      audience: "application",
      expiresIn: "3m",
    }),
  });
}
module.exports = {
  roles,
  providers,
  hash,
  hashed,
  matches,
  authenticate,
  issue,
  login,
  application,
  verify,
  emailOk,
};
