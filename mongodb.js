function collection(req, name) {
  return req.app.locals.db.db("PawsUpAuction").collection(name);
}

async function addUser(req, user) {
  const result = await collection(req, "Auction").updateOne(
    {
      paint: user.paint,
      users: { $not: { $elemMatch: { money: { $gt: user.money - 5 } } } },
    },
    { $push: { users: user } },
  );
  return result.modifiedCount === 1;
}

async function getUsers(req, paint) {
  if (!Number.isSafeInteger(paint) || paint < 1) return [];
  const lot = await collection(req, "Auction").findOne({ paint });
  return lot?.users || [];
}

async function getCount(req) {
  const counter = await collection(req, "Counter").findOne({ party: "karaoke" });
  return counter?.count ?? 0;
}

async function changeCount(req, delta) {
  const counter = await collection(req, "Counter").findOneAndUpdate(
    { party: "karaoke" },
    { $inc: { count: delta } },
    { returnDocument: "after" },
  );
  if (!counter) throw new Error("Missing karaoke counter");
  return counter.count;
}

async function addGiveawayUser(req, { phone, name }) {
  const users = collection(req, "giveaway");
  const existing = await users.findOne({ $or: [{ phone }, { name }] });
  if (existing) {
    return { error: "Пользователь с таким телефоном или ником уже существует" };
  }

  const counter = await collection(req, "counters").findOneAndUpdate(
    { _id: "user_seq" },
    { $inc: { seq: 1 } },
    { upsert: true, returnDocument: "after" },
  );
  await users.insertOne({ phone, name, number: counter.seq });
  return { number: counter.seq };
}

async function getGiveawayUsers(req) {
  return collection(req, "giveaway").find(
    {},
    { projection: { _id: 0, name: 1, phone: 1, number: 1 } },
  ).toArray();
}

module.exports = { addUser, getUsers, getCount, changeCount, addGiveawayUser, getGiveawayUsers };
