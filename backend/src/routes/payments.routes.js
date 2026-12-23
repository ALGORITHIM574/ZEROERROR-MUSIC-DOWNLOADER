const express = require("express");
const router = express.Router();

const {
  createPayment,
  verifyPayment,
} = require("../controllers/payments.controller");

const authMiddleware = require("../middleware/auth.middleware");
router.post("/initialize", authMiddleware, createPayment);
router.post("/verify", authMiddleware, verifyPayment);

module.exports = router;
