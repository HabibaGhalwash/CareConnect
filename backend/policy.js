const pool = require("./config/postgres");
const schema = require("./config/schema-map.json");
const auth = require("./auth");
const files = require("./files");
const validId = (v) =>
  /^[1-9]\d{0,9}$/.test(String(v)) && Number(v) <= 2147483647;
const same = (a, b) => validId(a) && Number(a) === Number(b);
const one = async (sql, ...params) => (await pool.query(sql, params)).rows[0];
function validate(req, res, next) {
  const parts = req.path.split("/").slice(1);
  const q = req.query;
  const [, mod, action] = parts;
  const table = mod === "communicationtool" ? "communication_tool" : mod;
  const bad = () => res.sendStatus(400);
  if (
    req.path.includes("%") ||
    req.path.includes("//") ||
    req.path.includes("\\")
  ) {
    if (!/^\/(images|uploads)\//.test(req.path)) return bad();
  }
  if (
    parts[0] === "modules" &&
    (!Object.hasOwn(schema, table) ||
      !action ||
      (parts.length > 3 &&
        !(
          parts.length === 4 &&
          ((mod === "child" &&
            action === "child" &&
            parts[3] === "by-parent") ||
            (mod === "special_need_type" &&
              action === mod &&
              parts[3] === "search"))
        ) &&
        !(
          ["approve", "reject"].includes(action) &&
          parts.length === 4 &&
          validId(parts[3])
        )))
  )
    return bad();
  if (action?.toLowerCase() === "search" && action !== "search") return bad();
  const search = parts[0] === "modules" && action === "search";
  const keys =
    parts[0] !== "modules"
      ? []
      : search
        ? ["keyword", "keyvalue", "sort"]
        : action === "special_need_type" && parts[3] === "search"
          ? ["value"]
          : action === "by-child"
            ? ["Child_ID"]
            : action === "therapist-sessions"
              ? ["T_ID"]
              : action === "shadow-teacher-sessions"
                ? ["ST_ID"]
                : mod === "child" && parts[3] === "by-parent"
                  ? ["P_ID"]
                  : mod === "therapy_session"
                    ? ["id", "T_ID", "B_ID", "P_ID"]
                    : ["id"];
  for (const [k, v] of Object.entries(q)) {
    if (
      !keys.includes(k) ||
      typeof v !== "string" ||
      !v ||
      v.length > 200 ||
      /[\x00-\x1f]/.test(v)
    )
      return bad();
    if (
      !["keyword", "keyvalue", "value", "sort"].includes(k) &&
      !validId(v) &&
      !(
        k === "id" &&
        ((req.method === "GET" && v === "%") ||
          (action === "therapy-session-note" && v === "0"))
      )
    )
      return bad();
  }
  if (search) {
    if (
      (q.keyword?.endsWith("_ID") || q.keyword === "SID") &&
      !validId(q.keyvalue)
    )
      return bad();
    if (
      !schema[table].columns.includes(q.keyword) ||
      ["Password", "CV"].includes(q.keyword) ||
      !q.keyvalue ||
      !["ASC", "DESC"].includes((q.sort || "ASC").toUpperCase())
    )
      return bad();
    q.sort = (q.sort || "ASC").toUpperCase();
  }
  next();
}
function scope(res, filter) {
  const send = res.json.bind(res);
  res.json = (data) => send(Array.isArray(data) ? data.flatMap(filter) : data);
}
async function policy(req, res, next) {
  const [, mod, action, sub] = req.path.split("/");
  const user = req.user || {};
  const { role, id } = user;
  const admin = role === "admin",
    parent = role === "parent",
    provider = auth.providers.includes(mod);
  const q = req.query,
    method = req.method,
    post = method === "POST",
    put = method === "PUT";
  const deny = () => res.sendStatus(role ? 403 : 401);
  const bad = () => res.sendStatus(400);
  const ownParent = (v) => parent && same(v, id);
  const ownChild = async (child) =>
    parent &&
    validId(child) &&
    (await one(
      'SELECT 1 FROM child WHERE "Child_ID"=$1 AND "P_ID"=$2',
      child,
      id,
    ));
  const pk = auth.roles.includes(role) ? schema[role].pk : null;
  const ownBooking = async (bid) =>
    pk &&
    validId(bid) &&
    (await one(
      `SELECT * FROM booking WHERE "B_ID"=$1 AND "${pk}"=$2`,
      bid,
      id,
    ));
  const catalog = [
    "school",
    "communicationtool",
    "subscription",
    "special_need_type",
  ].includes(mod);
  if (method === "GET" || method === "HEAD") {
    if (admin) return next();
    if (
      catalog &&
      action === (mod === "communicationtool" ? "communication_tool" : mod)
    )
      return next();
    if (provider && action === mod) {
      scope(res, (r) => {
        if (role === mod && same(r[schema[mod].pk], id)) return [r];
        const { Email, CV, P_ID, Child_ID, ...profile } = r;
        return r.Status === "Accepted" ? [profile] : [];
      });
      return next();
    }
    if (mod === "market_place" && action === mod) {
      scope(res, (r) =>
        r.Status === "Active" || ownParent(r.P_ID) ? [r] : [],
      );
      return next();
    }
    if (!role) return deny();
    if (mod === "community" && parent) {
      scope(res, (r) =>
        !r.Content?.startsWith("ADMIN_WARNING:") || ownParent(r.P_ID)
          ? [r]
          : [],
      );
      return next();
    }
    if (mod === "parent" && parent) {
      if (action === "parent" && !q.id) {
        scope(res, (r) => [{ P_ID: r.P_ID, Full_Name: r.Full_Name }]);
        return next();
      }
      if (
        (action === "parent" && ownParent(q.id)) ||
        (action === "search" && q.keyword === "P_ID" && ownParent(q.keyvalue))
      )
        return next();
    }
    if (mod === "child" && parent) {
      if (
        (sub === "by-parent" && ownParent(q.P_ID)) ||
        (action === "search" &&
          q.keyword === "P_ID" &&
          ownParent(q.keyvalue)) ||
        (action === "child" && !sub && (await ownChild(q.id)))
      )
        return next();
    }
    if (mod === "child_sn" && (await ownChild(q.id))) return next();
    if (mod === "booking") {
      if (
        (action === "by-child" && (await ownChild(q.Child_ID))) ||
        (action === "therapist-sessions" &&
          role === "therapist" &&
          same(q.T_ID, id)) ||
        (action === "shadow-teacher-sessions" &&
          role === "shadow_teacher" &&
          same(q.ST_ID, id)) ||
        (action === "booking" && (await ownBooking(q.id)))
      )
        return next();
    }
    if (
      mod === "therapy_session" &&
      action === mod &&
      role === "therapist" &&
      same(q.T_ID, id)
    )
      return next();
    return deny();
  }
  const signup = post && action === mod && (provider || mod === "parent");
  const ticket =
    signup && provider && !admin
      ? auth.verify(req.get("X-Application"), "application")
      : null;
  if (signup && provider && !admin && ticket?.role !== mod) return deny();
  if (!signup && !role) return deny();
  if (!admin && !signup) {
    if (mod === "parent" || provider) {
      if (!put || action !== mod || role !== mod || !same(q.id, id))
        return deny();
    } else if (
      ["market_place", "child", "child_sn", "community"].includes(mod)
    ) {
      if (!parent || action !== mod) return deny();
    } else if (!["booking", "therapy_session"].includes(mod)) return deny();
  }
  const field = provider && post ? "CV" : "image";
  if (req.is("multipart/form-data")) {
    if (
      ![
        provider,
        mod === "market_place",
        mod === "school",
        mod === "communicationtool",
      ].some(Boolean) ||
      !(post || put)
    )
      return bad();
    await files.parse(req, res, field);
  }
  const b = req.body;
  if (!b || typeof b !== "object" || Array.isArray(b)) return bad();
  for (const [k, v] of Object.entries(b)) {
    if (
      /^(cardNumber|cvv|paymentData|iban|cardholderName)$/i.test(k) ||
      (v !== null &&
        typeof v === "object" &&
        !(
          mod === "child_sn" &&
          k === "specialNeeds" &&
          Array.isArray(v) &&
          v.length <= 100 &&
          v.every(validId)
        ))
    )
      return bad();
  }
  if (mod === "booking") {
    if (
      ["Visa", "Instapay"].some(
        (k) => b[k] != null && ![0, 1, true, false].includes(b[k]),
      )
    )
      return bad();
    if (
      b.Booking_status &&
      !["Confirmed", "Completed", "Pending", "Cancelled"].includes(
        b.Booking_status,
      )
    )
      return bad();
  }
  if (!admin) {
    if (signup) {
      if (ticket && ticket.Email !== b.Email) return deny();
      if (provider) {
        b.Status = "Pending";
        delete b.T_ID;
        delete b.ST_ID;
        delete b.Child_ID;
        delete b.P_ID;
      }
      delete b.B_ID;
      delete b.SID;
      delete b.CT_ID;
    } else if (provider) {
      delete b.Status;
      delete b.P_ID;
      delete b.Child_ID;
    } else if (mod === "parent") {
      delete b.B_ID;
      delete b.CT_ID;
    } else if (mod === "child") {
      if (post) {
        if (!ownParent(b.P_ID)) return deny();
        delete b.B_ID;
      } else if (!(await ownChild(q.id))) return deny();
    } else if (mod === "child_sn") {
      if (!(await ownChild(method === "DELETE" ? q.id : b.Child_ID)))
        return deny();
    } else if (mod === "community") {
      if (
        !post &&
        !(await one(
          'SELECT 1 FROM community WHERE "C_ID"=$1 AND "P_ID"=$2 AND "Content" NOT LIKE \'ADMIN_WARNING:%\'',
          q.id,
          id,
        ))
      )
        return deny();
      if (
        (post || put) &&
        (!ownParent(b.P_ID) ||
          typeof b.Content !== "string" ||
          b.Content.startsWith("ADMIN_WARNING:") ||
          (/^(AUDIO|FILE):/.test(b.Content) &&
            !new RegExp(
              "^(AUDIO|FILE):/uploads/chat-" +
                id +
                "-[a-f0-9-]{36}[.](jpg|png|gif|webp|pdf|m4a|webm|ogg|mp3)$",
            ).test(b.Content)))
      )
        return deny();
    } else if (mod === "market_place") {
      if (put && b.Status === "Taken" && !req.file) {
        const result = await pool.query(
          `UPDATE market_place SET "Status"='Taken' WHERE "M_ID"=$1 AND "Status"='Active'`,
          [q.id],
        );
        return result.rowCount
          ? res.json({ Status: "OK", Message: "Item taken" })
          : deny();
      }
      if (
        !post &&
        !(await one(
          'SELECT 1 FROM market_place WHERE "M_ID"=$1 AND "P_ID"=$2',
          q.id,
          id,
        ))
      )
        return deny();
      if (post || put) {
        if (!ownParent(b.P_ID)) return deny();
        b.Status = "Pending";
      }
    } else if (mod === "booking") {
      if (post && action === "booking") {
        if (!ownParent(b.P_ID) || !(await ownChild(b.Child_ID))) return deny();
        if (Boolean(b.T_ID) === Boolean(b.ST_ID)) return bad();
        const type = b.T_ID ? "therapist" : "shadow_teacher";
        if (
          !validId(b.T_ID || b.ST_ID) ||
          !(await one(
            `SELECT 1 FROM ${type} WHERE "${schema[type].pk}"=$1 AND "Status"='Accepted'`,
            b.T_ID || b.ST_ID,
          ))
        )
          return deny();
        if (!["Confirmed", "Pending"].includes(b.Booking_status)) return bad();
      } else if (
        !(await ownBooking(q.id)) ||
        !(
          (action === "booking-status" &&
            method === "PATCH" &&
            ["Cancelled", "Completed"].includes(b.Booking_status)) ||
          (action === "booking-note" && put && !parent)
        )
      )
        return deny();
    } else if (mod === "therapy_session") {
      if (
        role !== "therapist" ||
        !put ||
        action !== "therapy-session-note" ||
        !same(b.T_ID, id)
      )
        return deny();
      if (validId(q.id)) {
        const booking = await ownBooking(q.id);
        if (!booking) return deny();
        b.P_ID = booking.P_ID;
      } else if (
        q.id !== "0" ||
        (b.P_ID &&
          !(await one(
            'SELECT 1 FROM booking WHERE "P_ID"=$1 AND "T_ID"=$2',
            b.P_ID,
            id,
          )))
      )
        return deny();
    }
  }
  if (
    auth.roles.includes(mod) &&
    (post || put) &&
    action.toLowerCase() === mod
  ) {
    if ((post || b.Email !== undefined) && !auth.emailOk(b.Email)) return bad();
    if (b.Password !== undefined || post || mod === "admin") {
      if (
        typeof b.Password !== "string" ||
        !b.Password.trim() ||
        b.Password.length > 1024
      )
        return bad();
      b.Password = await auth.hash(b.Password);
    }
  }
  if (req.file) await files.save(req, field, provider ? "uploads" : "images");
  next();
}
module.exports = { policy, validate };
