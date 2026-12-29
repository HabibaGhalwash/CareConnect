const { test } = require("node:test");
const assert = require("node:assert/strict");
const { once } = require("node:events");
const { io: connect } = require("socket.io-client");
const { newDb } = require("pg-mem");
const origin = "https://care.demo.invalid";
Object.assign(process.env, {
  NODE_ENV: "test",
  FRONTEND_URL: origin,
  JWT_SECRET: require("node:crypto").randomBytes(40).toString("hex"),
  DATABASE_URL: "postgres://invalid.invalid/demo",
});
const db = newDb();
const pool = new (db.adapters.createPg().Pool)();
const objects = new Map();
const bucket = {
  async upload(path, buffer) {
    assert(!objects.has(path));
    objects.set(path, buffer);
    return {};
  },
  async createSignedUrl(path, ttl) {
    assert.equal(ttl, 60);
    return {
      data: { signedUrl: "https://storage.invalid/" + path + "?signed" },
    };
  },
};
for (const [path, exports] of [
  ["./config/postgres", pool],
  [
    "./config/storage",
    {
      storage: {
        from(name) {
          assert.equal(name, "careconnect-uploads");
          return bucket;
        },
      },
    },
  ],
]) {
  const id = require.resolve(path);
  require.cache[id] = { id, loaded: true, exports };
}
const { server, io } = require("./index");
const migrate = require("./migrate-passwords");
const schema = require("./config/schema-map.json");
for (const [name, { columns, pk }] of Object.entries(schema)) {
  const definitions = columns.map(
    (k) =>
      '"' +
      k +
      '" ' +
      (k === pk
        ? "serial primary key"
        : k.endsWith("_ID")
          ? "integer"
          : "text"),
  );
  db.public.none("CREATE TABLE " + name + " (" + definitions.join(",") + ")");
}
const Password = "synthetic-test-only";
async function request(
  path,
  token,
  body,
  method = body ? "POST" : "GET",
  headers = {},
) {
  if (token) headers.Authorization = "Bearer " + token;
  if (body && !(body instanceof FormData)) {
    headers["Content-Type"] = "application/json";
    body = JSON.stringify(body);
  }
  const result = await fetch(base + path, {
    method,
    headers,
    body,
    redirect: "manual",
  });
  const raw = await result.text();
  assert.ok(
    !raw.includes(Password) &&
      !raw.includes("cc1:") &&
      !raw.includes('"Password":'),
  );
  return {
    status: result.status,
    data: raw.startsWith("{") || raw.startsWith("[") ? JSON.parse(raw) : raw,
  };
}
let base;
test("CareConnect HTTP and Socket.IO with isolated PostgreSQL and storage doubles", async (t) => {
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  base = "http://127.0.0.1:" + server.address().port;
  t.after(() => {
    io.close();
    server.closeAllConnections();
  });
  for (const [role, name] of [
    ["admin", "admin"],
    ["therapist", "therapist"],
    ["shadow_teacher", "teacher"],
    ["parent", "first"],
    ["parent", "second"],
  ]) {
    await pool.query(
      `INSERT INTO ${role} ("Email","Password") VALUES ($1,$2)`,
      [name + "@demo.invalid", Password],
    );
  }
  db.public.none(
    `UPDATE therapist SET "Status"='Accepted'; UPDATE shadow_teacher SET "Status"='Pending'; UPDATE parent SET "Full_Name"='Demo'; INSERT INTO child ("P_ID") VALUES (1),(2); UPDATE therapist SET "CV"='/uploads/private.pdf'`,
  );
  assert.equal(await migrate(pool, false), 5);
  assert.equal(await migrate(pool, true), 5);
  assert.equal(await migrate(pool, true), 0);
  const login = async (name) =>
    (
      await request("/auth/login", null, {
        Email: name + "@demo.invalid",
        Password,
      })
    ).data;
  const { token: a } = await login("first"),
    { token: b } = await login("second"),
    { token: admin } = await login("admin"),
    { token: provider } = await login("therapist");
  assert.ok(a && b && admin && provider);
  assert.equal((await login("teacher")).Status, "Pending");
  assert.equal(
    (
      await request("/auth/login", null, {
        Email: "first@demo.invalid",
        Password: "wrong",
      })
    ).status,
    401,
  );
  await t.test("authorization, validation and identity", async () => {
    for (const path of [
      "/modules/admin/Admin",
      "/modules/parent/parent",
      "/modules/booking/all-bookings",
      "/modules/child/child",
      "/modules/therapist/pending-applications",
    ])
      assert.equal((await request(path)).status, 401);
    assert.equal((await request("/modules/admin/Admin", admin)).status, 200);
    assert.equal((await request("/modules/admin/Admin", a)).status, 403);
    assert.equal((await request("/modules/parent/parent?id=2", a)).status, 403);
    assert.equal(
      (await request("/modules/child/child/by-parent?P_ID=1", a)).data.length,
      1,
    );
    assert.equal(
      (await request("/modules/child/child?id=2", a, null, "DELETE")).status,
      403,
    );
    assert.equal(
      (await request("/modules/parent/parent", a + "x")).status,
      401,
    );
    assert.equal(
      (
        await request(
          "/modules/parent/search?keyword=Password&keyvalue=x",
          admin,
        )
      ).status,
      400,
    );
    assert.equal(
      (
        await request(
          "/modules/parent/search?keyword=P_ID&keyvalue=1&sort=DESC%3B",
          a,
        )
      ).status,
      400,
    );
    assert.equal(
      (await request("/modules/child/child?id=1&id=2", a)).status,
      400,
    );
    assert.equal(
      (await request("/", null, null, "GET", { Origin: "https://bad.invalid" }))
        .status,
      403,
    );
    const signup = await request("/modules/parent/parent", null, {
      Full_Name: "Signup",
      Password,
      Location: "Demo",
      Phone: "000",
      Email: "new@demo.invalid",
    });
    assert.ok(signup.data.token);
    assert.ok((await login("new")).token);
  });
  await t.test("booking ownership and demo flags", async () => {
    const body = {
      P_ID: 1,
      Child_ID: 1,
      T_ID: 1,
      Session_type: "demo",
      Duration: 1,
      Start_time: "12:00",
      End_time: "13:00",
      Date: "2027-01-02",
      Service_type: "demo",
      Booking_status: "Confirmed",
      Session_price: 0,
      Comission_amount: 0,
      Provider_income: 0,
      Visa: 1,
      Instapay: 0,
    };
    const path = "/modules/booking/booking";
    assert.equal((await request(path, b, body)).status, 403);
    assert.equal(
      (await request(path, a, { ...body, Child_ID: 2 })).status,
      403,
    );
    assert.equal(
      (await request(path, a, { ...body, Visa: "invalid" })).status,
      400,
    );
    assert.equal((await request(path, a, body)).data.B_ID, 1);
    assert.equal((await request(path + "?id=1", b)).status, 403);
    assert.equal(
      (await request("/modules/booking/therapist-sessions?T_ID=1", provider))
        .data.length,
      1,
    );
    assert.equal(
      (await request(path + "-note?id=1", provider, { Notes: "demo" }, "PUT"))
        .status,
      200,
    );
    assert.equal(
      (
        await request(
          path + "-status?id=1",
          b,
          { Booking_status: "Cancelled" },
          "PATCH",
        )
      ).status,
      403,
    );
    assert.equal(
      (
        await request(
          path + "-status?id=1",
          a,
          { Booking_status: "Cancelled" },
          "PATCH",
        )
      ).status,
      200,
    );
  });
  await t.test("private files and upload limits", async () => {
    const upload = (bytes) => {
      const form = new FormData();
      form.append(
        "audio",
        new Blob([bytes], { type: "audio/webm" }),
        "demo.webm",
      );
      return form;
    };
    assert.equal(
      (await request("/upload-audio", null, upload("bad"))).status,
      401,
    );
    assert.equal(
      (await request("/upload-audio", a, upload("bad"))).status,
      400,
    );
    assert.equal(
      (await request("/upload-audio", a, upload(Buffer.alloc(5242881)))).status,
      413,
    );
    const {
      data: { url },
    } = await request(
      "/upload-audio",
      a,
      upload(Buffer.from("1a45dfa300", "hex")),
    );
    assert.ok(objects.has(url.slice(1)));
    const attachment = new FormData();
    attachment.append(
      "attachment",
      new Blob(["%PDF-1.5 fake"], { type: "application/pdf" }),
      "demo.pdf",
    );
    const path = (await request("/upload-attachment", a, attachment)).data.url;
    assert.equal((await request(path, b)).status, 403);
    assert.equal(
      (
        await request("/modules/community/community", b, {
          P_ID: 2,
          Content: "FILE:" + path,
        })
      ).status,
      403,
    );
    await request("/modules/community/community", a, {
      P_ID: 1,
      Content: "FILE:" + path,
    });
    assert.ok((await request(path, b)).data.url);
    assert.equal((await request(url, a)).status, 403);
    await request("/modules/community/community", a, {
      Content: "AUDIO:" + url,
      P_ID: 1,
    });
    assert.ok((await request(url, b)).data.url);
    assert.equal((await request("/uploads/private.pdf", a)).status, 403);
    assert.ok((await request("/uploads/private.pdf", admin)).data.url);
    // Original demo records sometimes share a CV filename.
    db.public.none(`UPDATE shadow_teacher SET "CV"='/uploads/private.pdf'`);
    assert.ok((await request("/uploads/private.pdf", provider)).data.url);
    assert.equal((await request("/uploads/unknown.pdf", admin)).status, 403);
  });
  await t.test(
    "provider applications cannot self-approve, reuse paths or upload without a ticket",
    async () => {
      const role = "therapist",
        Email = "applicant@demo.invalid";
      const path = "/modules/therapist/therapist";
      const application = () => {
        const form = new FormData();
        for (const [key, value] of Object.entries({
          Fullname: "Demo",
          Email,
          Password,
          Status: "Accepted",
          Experience: "3",
          Specialization: "Test",
        }))
          form.append(key, value);
        form.append(
          "CV",
          new Blob(["%PDF-1.4 demo"], { type: "application/pdf" }),
          "demo.pdf",
        );
        return form;
      };
      assert.equal((await request(path, null, application())).status, 401);
      const {
        data: { ticket },
      } = await request("/auth/application", null, { Email, role });
      const result = await request(path, null, application(), "POST", {
        "X-Application": ticket,
      });
      assert.equal(result.data.ApplicationStatus, "Pending");
      const cv = (
        await pool.query('SELECT "CV" FROM therapist WHERE "Email"=$1', [Email])
      ).rows[0].CV;
      assert.ok(objects.has(cv.slice(1)));
      assert.equal((await request(cv, a)).status, 403);
      assert.equal((await request(path)).data.length, 1);
      assert.equal((await request(path)).data[0].CV, undefined);
    },
  );
  await t.test("marketplace image ownership and moderation", async () => {
    const form = new FormData();
    for (const [key, value] of Object.entries({
      Item_Name: "Demo",
      Description: "Demo",
      M_ID: 123,
      Conditions: "Good",
      Phone: "000",
      Status: "Active",
      P_ID: 1,
    }))
      form.append(key, value);
    form.append(
      "image",
      new Blob([Buffer.from("89504e470d0a1a0a00", "hex")], {
        type: "image/png",
      }),
      "demo.png",
    );
    const item = await request("/modules/market_place/market_place", a, form);
    assert.equal(item.status, 201);
    const path = "/images/" + item.data.Image;
    assert.equal((await request(path, b)).status, 403);
    assert.equal((await request(path, a)).status, 302);
    assert.equal((await request(path, admin)).status, 302);
  });
  await t.test(
    "socket rejects missing credentials and wrong origins, uses saved sender",
    async (t) => {
      const socket = (token, Origin = origin) =>
        connect(base, {
          auth: { token },
          extraHeaders: { Origin },
          transports: ["websocket"],
          reconnection: false,
          forceNew: true,
        });
      for (const args of [[], [a, "https://evil.invalid"]]) {
        const s = socket(...args);
        t.after(() => s.close());
        await once(s, "connect_error", { signal: AbortSignal.timeout(2500) });
        s.close();
      }
      const s = socket(a);
      t.after(() => s.close());
      s.on("connect_error", (e) => console.error(e.message));
      await once(s, "connect", { signal: AbortSignal.timeout(2500) });
      const msg = await request("/modules/community/community", a, {
        Content: "Hello",
        P_ID: 1,
      });
      const received = once(s, "receiveMessage", {
        signal: AbortSignal.timeout(2000),
      });
      s.emit("sendMessage", { id: msg.data.C_ID, senderId: 2, text: "fake" });
      const [event] = await received;
      assert.equal(event.senderId, 1);
      assert.equal(event.text, "Hello");
      s.close();
    },
  );
  await t.test(
    "shadow teacher approval, session isolation and revocation",
    async () => {
      const approve = "/modules/shadow_teacher/approve/1";
      assert.equal((await request(approve, a, {}, "PUT")).status, 403);
      assert.equal((await request(approve, admin, {}, "PUT")).status, 200);
      const { token } = await login("teacher");
      assert.ok(token);
      const sessions = "/modules/booking/shadow-teacher-sessions?ST_ID=";
      assert.equal((await request(sessions + 1, token)).status, 200);
      assert.equal((await request(sessions + 2, token)).status, 403);
      assert.equal((await request(sessions + 1, provider)).status, 403);
      assert.equal(
        (
          await request(
            "/modules/booking/booking-note?id=1",
            token,
            { Notes: "test" },
            "PUT",
          )
        ).status,
        403,
      );
      await request("/modules/shadow_teacher/reject/1", admin, {}, "PUT");
      assert.equal((await request(sessions + 1, token)).status, 401);
    },
  );
  await t.test("subscription CRUD and parent enrollment", async () => {
    const path = "/modules/subscription/subscription";
    const body = { SID: 55, Offer_Details: "Demo", Price: 10 };
    assert.equal((await request(path, a, body)).status, 403);
    assert.equal((await request(path, admin, body)).data.Status, "OK");
    const url = path + "?id=55";
    assert.equal(
      (await request(url, admin, { ...body, Offer_Details: "New" }, "PUT")).data
        .Status,
      "OK",
    );
    assert.equal((await request(url, a)).data[0].Offer_Details, "New");
    const parent = "/modules/parent/parent?id=1";
    const data = {
      Full_Name: "Demo",
      Email: "first@demo.invalid",
      Location: "Test",
      Phone: "000",
      SID: 55,
    };
    assert.equal((await request(parent, a, data, "PUT")).status, 200);
    assert.equal(Number((await request(parent, a)).data[0].SID), 55);
    assert.ok((await login("first")).token);
    assert.equal((await request(url, admin, null, "DELETE")).status, 200);
  });
  await t.test("community ownership and CRUD", async () => {
    const path = "/modules/community/community";
    const body = { P_ID: 1, Content: "Hello" };
    assert.equal((await request(path, b, body)).status, 403);
    const url = path + "?id=" + (await request(path, a, body)).data.C_ID;
    assert.equal((await request(url, b, null, "DELETE")).status, 403);
    assert.equal(
      (await request(url, a, { ...body, Content: "Edited" }, "PUT")).status,
      200,
    );
    assert.equal((await request(url, b)).data[0].Content, "Edited");
    assert.equal((await request(url, a, null, "DELETE")).status, 200);
  });
  await t.test("communication card CRUD with image", async () => {
    const path = "/modules/communicationtool/communication_tool";
    const form = new FormData();
    form.append("CT_ID", "35");
    form.append("Phrase", "Hello");
    form.append("Button_Label", "Greeting");
    form.append(
      "image",
      new Blob([Buffer.from("89504e470d0a1a0a00", "hex")], {
        type: "image/png",
      }),
      "demo.png",
    );
    assert.equal((await request(path, a, form)).status, 403);
    const card = await request(path, admin, form);
    assert.equal(card.status, 201);
    const url = path + "?id=35";
    assert.equal(
      (
        await request(
          url,
          admin,
          { Phrase: "Hi", Button_Label: "Greeting" },
          "PUT",
        )
      ).status,
      200,
    );
    assert.equal((await request(url, a)).data[0].Phrase, "Hi");
    assert.equal(
      (await request("/images/" + card.data.Icon_Image)).status,
      302,
    );
    assert.equal((await request(url, admin, null, "DELETE")).status, 200);
    assert.equal(
      (await request("/images/" + card.data.Icon_Image, a)).status,
      403,
    );
  });
  await t.test("marketplace edit, moderation and delete", async () => {
    const url = "/modules/market_place/market_place?id=123";
    const data = {
      P_ID: 1,
      Item_Name: "Updated",
      Description: "Demo",
      Years: "1",
      Conditions: "Good",
      Phone: "000",
      Status: "Active",
    };
    assert.equal((await request(url, b, data, "PUT")).status, 403);
    assert.equal((await request(url, a, data, "PUT")).status, 200);
    assert.equal((await request(url, a)).data[0].Status, "Pending");
    assert.equal((await request(url, admin, data, "PUT")).status, 200);
    assert.equal((await request(url, b)).data[0].Item_Name, "Updated");
    assert.equal((await request(url, b, null, "DELETE")).status, 403);
    assert.equal((await request(url, a, null, "DELETE")).status, 200);
  });
  await t.test("parent child CRUD and cross-account denials", async () => {
    const path = "/modules/child/child";
    const body = {
      Full_Name: "Example",
      DOB: "2017-01-01",
      Gender: "F",
      P_ID: 1,
    };
    assert.equal((await request(path, b, body)).status, 403);
    const created = await request(path, a, body);
    assert.ok(created.data.Child_ID);
    const url = path + "?id=" + created.data.Child_ID;
    assert.equal((await request(url, b, body, "PUT")).status, 403);
    assert.equal(
      (await request(url, a, { ...body, Full_Name: "Edited" }, "PUT")).status,
      200,
    );
    assert.equal((await request(url, a)).data[0].Name, "Edited");
    assert.equal((await request(url, a, null, "DELETE")).status, 200);
    assert.equal((await request(url, a)).status, 403);
  });
  await t.test("rate limiting", async () => {
    let result;
    for (let i = 0; i < 13; i++)
      result = await request("/auth/login", null, {});
    assert.equal(result.status, 429);
  });
});
