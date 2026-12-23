const express = require("express");
const router = express.Router();

const {
  getCurrent,
  activateFreePlan,
} = require("../controllers/subscriptions.controller");

const authMiddleware = require("../middleware/auth.middleware");

// Get the logged-in user's current subscription
router.get("/current", authMiddleware, getCurrent);

// Activate the Free plan (login required)
router.post("/activate-free", authMiddleware, activateFreePlan);

module.exports = router;
