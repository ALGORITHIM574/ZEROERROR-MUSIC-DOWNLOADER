const express = require("express");
const router = express.Router();

const { getCurrent } = require("../controllers/subscriptions.controller");

const authMiddleware = require("../middleware/auth.middleware");

// Get the logged-in user's current subscription
router.get("/current", authMiddleware, getCurrent);

module.exports = router;
