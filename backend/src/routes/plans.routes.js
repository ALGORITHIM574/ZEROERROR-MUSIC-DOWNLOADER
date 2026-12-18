const express = require("express");
const router = express.Router();

const { getPlans } = require("../controllers/plans.controller");

// Public endpoint: users can view plans without logging in
router.get("/", getPlans);

module.exports = router;
