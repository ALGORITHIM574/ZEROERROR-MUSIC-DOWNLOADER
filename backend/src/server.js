const express = require("express");
const cors = require("cors");
require("dotenv").config();
const pool = require("./config/database");

const app = express();
// test to the connection
pool
  .getConnection()
  .then((connection) => {
    console.log("MySQL connection successful");
    connection.release();
  })
  .catch((error) => {
    console.error("MySQL connection failed:", error.message);
  });
const downloadRoutes = require("./routes/download.routes");
const authRoutes = require("./routes/auth.routes");
const historyRoutes = require("./routes/history.routes");
const usageRoutes = require("./routes/usage.routes");
const plansRoutes = require("./routes/plans.routes");
const subscriptionsRoutes = require("./routes/subscriptions.routes");
const paymentsRoutes = require("./routes/payments.routes");
const paymentsWebhookRoutes = require("./routes/payments.webhook.routes");

app.use(cors());
app.use(express.json());

app.use("/downloads", express.static("downloads"));

app.use("/api/download", downloadRoutes);
app.use("/api/auth", authRoutes);

app.use("/api/history", historyRoutes);
app.use("/api/usage", usageRoutes);
app.use("/api/plans", plansRoutes);
app.use("/api/subscriptions", subscriptionsRoutes);
app.use("/api/payments", paymentsRoutes);
// Paystack webhook must receive the raw request body first.
app.use("/api/payments/webhook", paymentsWebhookRoutes);

app.use(express.json());

app.get("/", (req, res) => {
  res.json({
    message: "Stream Fetch API is running",
  });
});

const PORT = process.env.PORT || 3001;

app.listen(PORT, () => {
  console.log(`Server is running at http://localhost:${PORT}`);
});
