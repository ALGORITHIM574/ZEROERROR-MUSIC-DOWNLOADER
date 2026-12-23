const express = require("express");
const router = express.Router();

const {
  handlePaystackWebhook,
} = require("../controllers/payments.webhook.controller");

// Preserve the raw request body for Paystack signature verification.
router.post(
  "/",
  express.raw({ type: "application/json" }),
  handlePaystackWebhook,
);

module.exports = router;
