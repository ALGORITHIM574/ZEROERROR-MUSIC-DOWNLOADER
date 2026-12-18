const express = require("express");
const router = express.Router();

const { getUsage } = require("../controllers/usage.controller");
const authMiddleware = require("../middleware/auth.middleware");

// Protect the usage endpoint
router.get("/", authMiddleware, getUsage);

module.exports = router;
