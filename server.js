const express = require("express");
const path = require("path");
const mongodb = require("./mongodb");
const { MongoClient, ServerApiVersion } = require("mongodb");
const WebSocket = require("ws");
const http = require("http");
const { createHash, randomBytes, timingSafeEqual } = require("node:crypto");

const PORT = process.env.PORT || 3001;

const app = express();

// Создаем HTTP сервер
const server = http.createServer(app);

// Настраиваем WebSocket сервер на основе HTTP сервера
const wss = new WebSocket.Server({ server });

wss.on("connection", (ws) => {
  console.log("Client connected");
  ws.on("close", () => {
    console.log("Client disconnected");
  });
});

function start() {
  if (!Number.isFinite(Date.parse(endtime))) throw new Error("Invalid AUCTION_END_TIME");
  const uri = process.env.MONGODB_URI;
  if (!uri) throw new Error("MONGODB_URI is required");
  const client = new MongoClient(uri, {
    serverApi: {
      version: ServerApiVersion.v1,
      strict: true,
      deprecationErrors: true,
    },
  });

  return client
    .connect()
    .then((mongoClient) => {
      app.locals.db = mongoClient;
      const db = client.db("PawsUpAuction");
      const collection = db.collection("Auction");
      const counterCollection = db.collection("Counter");
      // Использование Change Streams для отслеживания изменений
      const changeStream = collection.watch([], { fullDocument: "updateLookup" });
      const counterChangeStream = counterCollection.watch([], { fullDocument: "updateLookup" });
      changeStream.on("change", (change) => {
        if (change.fullDocument && change.fullDocument.paint) {
          wss.clients.forEach((client) => {
            if (client.readyState === WebSocket.OPEN) {
              client.send(JSON.stringify(change.fullDocument.paint));
            }
          });
        }
      });

      counterChangeStream.on("change", (change) => {
        if (
          change.fullDocument &&
          typeof change.fullDocument.count !== "undefined"
        ) {
          wss.clients.forEach((client) => {
            if (client.readyState === WebSocket.OPEN) {
              client.send(
                JSON.stringify({
                  count: change.fullDocument.count,
                  type: "counter",
                }),
              );
            }
          });
        }
      });
      server.listen(PORT, () => {
        console.log("server is running on " + PORT);
      });
    });
}

function asyncRoute(handler) {
  return (req, res, next) => handler(req, res).catch(next);
}

function hash(value) {
  return createHash("sha256").update(value).digest();
}

function requireAdmin(req, res, next) {
  res.set("Cache-Control", "no-store");
  const expected = process.env.PAWS_UP_ADMIN_PASSWORD;
  if (!expected || expected.length < 24) return res.sendStatus(503);

  const match = /^Basic ([A-Za-z0-9+/=]+)$/i.exec(req.get("Authorization") || "");
  const credentials = match ? Buffer.from(match[1], "base64").toString("utf8") : "";
  if (!timingSafeEqual(hash(credentials), hash("admin:" + expected))) {
    res.set("WWW-Authenticate", 'Basic realm="Paws Up Fest", charset="UTF-8"');
    return res.sendStatus(401);
  }
  next();
}

const registrationPhone = /^\+375\(\d{2}\)\d{3}-\d{2}-\d{2}$/;
const receiptCookie = "__Host-paws-bid";
const cookieOptions = { httpOnly: true, secure: true, sameSite: "lax", path: "/" };

function receiptFrom(req) {
  const match = /(?:^|;\s*)__Host-paws-bid=([a-f0-9]{64})(?:;|$)/.exec(req.get("Cookie") || "");
  return match && match[1];
}

function contactInfo(body) {
  if (!body || typeof body.name !== "string" ||
      typeof body.phone !== "string" || !registrationPhone.test(body.phone)) {
    return null;
  }
  const name = body.name.trim();
  return name && name.length <= 100 ? { name, phone: body.phone } : null;
}

function highestBid(bids) {
  return bids.reduce((best, bid) => (
    Number.isSafeInteger(bid.money) && (!best || bid.money >= best.money) ? bid : best
  ), null);
}

function bidDeadline(lastBid, now) {
  const scheduledEnd = Date.parse(endtime);
  const lastTime = Date.parse(lastBid?.time);
  return Number.isFinite(lastTime) && lastTime <= now
    ? Math.max(scheduledEnd, lastTime + 60_000)
    : scheduledEnd;
}

function sendIndex(req, res) {
  res.sendFile(path.join(reactBuild, "index.html"));
}


const endtime = process.env.AUCTION_END_TIME || "2026-08-23T15:00+03:00";

const reactBuild = path.join(__dirname, "build");
app.use(express.static(reactBuild));

app.use(express.json({ limit: "16kb" }));

app.get("/", function (request, response) {
  response.sendFile(path.join(__dirname + "/build/index.html"));
});

app.get("/auction/", function (request, response) {
  response.sendFile(path.join(__dirname + "/build/index.html"));
  // response.redirect("/auction/lot/1");
});

app.get("/giveaway/", function (request, response) {
  response.sendFile(path.join(__dirname + "/build/index.html"));
  // response.redirect("/auction/lot/1");
});

app.get("/photo/", function (request, response) {
  response.sendFile(path.join(__dirname + "/build/index.html"));
  // response.redirect("/auction/lot/1");
});

app.get("/giveaway/results", requireAdmin, sendIndex);

app.get("/count/", requireAdmin, sendIndex);

app.get("/auction/lot/:id", function (request, response) {
  // const id = Number(request.params.id);
  return response.sendFile(path.join(__dirname, "build", "index.html"));
});

app.get("/auction/results/:id", requireAdmin, sendIndex);

app.get("/music/:id", function (request, response) {
  const ids = [
    "momy",
    "astronomia",
    "blue",
    "budilnik",
    "crazy_frog",
    "freestyler",
    "one_desire",
    "soobshhenie",
    "telefon_govorit",
    "zabud",
  ];
  if (ids.includes(request.params.id)) {
    response.sendFile(path.join(__dirname + "/build/index.html"));
    return;
  }
  response.sendStatus(404);
});

app.get("/api/maxvalue/:id", asyncRoute(async (req, res) => {
  const best = highestBid(await mongodb.getUsers(req, Number(req.params.id)));
  const max = best ? { name: best.name, money: best.money, time: best.time } : { name: "", money: 0 };
  res.json({ max, endDate: new Date(bidDeadline(best, Date.now())) });
}));

app.get("/api/auction/open", (req, res) => {
  const endDate = new Date(endtime);
  res.json({ isAuctionEnd: endDate.getTime() <= Date.now(), endDate });
});

app.get(["/api/info/:id", "/auction/results/:id/data"], requireAdmin, asyncRoute(async (req, res) => {
  const bids = await mongodb.getUsers(req, Number(req.params.id));
  res.json(bids.map(({ name, phone, money }) => ({ name, phone, money })));
}));

app.get("/api/auction/:id/user/", asyncRoute(async (req, res) => {
  res.set("Cache-Control", "no-store");
  res.clearCookie("Name", { path: "/" });
  res.clearCookie("Phone", { path: "/" });
  const receipt = receiptFrom(req);
  if (!receipt) return res.json({ max: null });

  const bids = await mongodb.getUsers(req, Number(req.params.id));
  const owner = hash(receipt).toString("hex");
  const best = highestBid(bids.filter((bid) => bid.owner === owner));
  res.json({ max: best ? { money: best.money } : null });
}));

app.post("/api/auction", asyncRoute(async (req, res) => {
  const contact = contactInfo(req.body);
  const { paint, money } = req.body || {};
  if (!contact || !Number.isSafeInteger(paint) || paint < 1 ||
      !Number.isSafeInteger(money) || money < 1) {
    return res.status(400).json({ message: "Некорректные данные ставки" });
  }

  const bids = await mongodb.getUsers(req, paint);
  const best = highestBid(bids);
  const now = Date.now();
  if (now >= bidDeadline(best, now)) {
    return res.status(409).json({ message: "Аукцион завершён" });
  }
  const increase = money - (best?.money || 0);
  if (increase < 5 || increase > 1000) {
    return res.status(409).json({ message: "Ставка должна быть на 5–1000 рублей выше текущей" });
  }

  const receipt = receiptFrom(req) || randomBytes(32).toString("hex");
  const saved = await mongodb.addUser(req, {
    ...contact,
    paint,
    money,
    time: new Date(now).toISOString(),
    owner: hash(receipt).toString("hex"),
  });
  if (!saved) return res.status(409).json({ message: "Лот недоступен или ставка уже изменилась" });

  res.cookie(receiptCookie, receipt, { ...cookieOptions, maxAge: 30 * 24 * 60 * 60 * 1000 });
  res.status(201).json({ message: "success" });
}));

app.get("/api/count", asyncRoute(async (req, res) => {
  res.json(await mongodb.getCount(req));
}));

function changeCount(delta) {
  return asyncRoute(async (req, res) => {
    if (req.get("X-Paws-Up-Action") !== "counter") return res.sendStatus(403);
    res.json(await mongodb.changeCount(req, delta));
  });
}

app.post(["/api/count/plus", "/count/plus"], requireAdmin, changeCount(1));
app.post(["/api/count/minus", "/count/minus"], requireAdmin, changeCount(-1));

app.post("/api/giveaway", asyncRoute(async (req, res) => {
  const contact = contactInfo(req.body);
  if (!contact) return res.status(400).json({ error: "Некорректные данные участника" });
  const user = await mongodb.addGiveawayUser(req, contact);
  if (user.error) return res.status(400).json({ error: user.error });
  res.json({ message: "success", number: user.number });
}));

app.get(["/api/giveaway/results", "/giveaway/results/data"], requireAdmin, asyncRoute(async (req, res) => {
  res.json(await mongodb.getGiveawayUsers(req));
}));

app.use((err, req, res, next) => {
  if (res.headersSent) return next(err);
  const status = err.status === 400 || err.status === 413 ? err.status : 500;
  if (status === 500) console.error("Request failed");
  res.status(status).json({ message: "Не удалось выполнить запрос" });
});

if (require.main === module) {
  Promise.resolve().then(start).catch(() => {
    console.error("Unable to start the server. Check MongoDB configuration.");
    process.exitCode = 1;
  });
}

module.exports = app;
