// Explicit offline migration. Never runs on server startup.
const pool = require("./config/postgres");
const { roles, hash, hashed, matches } = require("./auth");
const schema = require("./config/schema-map.json");
async function migrate(db, apply, snapshot) {
  const client = await db.connect();
  let count = 0;
  try {
    await client.query("BEGIN");
    for (const role of roles) {
      const pk = schema[role].pk;
      const { rows } = await client.query(
        `SELECT "${pk}", "Password" FROM ${role}` +
          (apply ? " FOR UPDATE" : ""),
      );
      if (snapshot && rows.length !== snapshot[role].length)
        throw Error("Account count changed");
      for (const row of rows) {
        const original = snapshot?.[role].find((r) => r[pk] === row[pk]);
        if (
          snapshot &&
          (!original ||
            (original.Password !== row.Password &&
              !(await matches(original.Password, row.Password))))
        )
          throw Error("Account changed since backup");
        if (hashed(row.Password)) continue;
        if (!row.Password || /^(cc\d+:|\$2[aby]\$|\$argon2)/.test(row.Password))
          throw Error("Invalid account");
        count++;
        if (apply) {
          const encoded = await hash(row.Password);
          if (!(await matches(row.Password, encoded)))
            throw Error("Failed hash verification");
          const updated = await client.query(
            `UPDATE ${role} SET "Password"=$1 WHERE "${pk}"=$2`,
            [encoded, row[pk]],
          );
          if (updated.rowCount !== 1) throw Error("Unexpected update count");
        }
      }
    }
    await client.query("COMMIT");
    return count;
  } catch (e) {
    await client.query("ROLLBACK");
    throw e;
  } finally {
    client.release();
  }
}
if (require.main === module) {
  const apply = process.argv.includes("--apply");
  migrate(pool, apply)
    .then((n) =>
      console.log(
        apply ? "Accounts migrated" : "Accounts requiring migration",
        n,
      ),
    )
    .catch(() => {
      console.error("Password migration failed");
      process.exitCode = 1;
    })
    .finally(() => pool.end());
}
module.exports = migrate;
