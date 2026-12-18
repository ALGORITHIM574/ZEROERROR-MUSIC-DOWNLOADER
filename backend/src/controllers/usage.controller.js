const { getMonthlyUsage } = require("../services/usage.service");

const getUsage = async (req, res) => {
  try {
    // Get the authenticated user's ID
    const userId = req.user.user_id;

    // Retrieve the user's monthly usage
    const usage = await getMonthlyUsage(userId);

    // Send the response
    return res.status(200).json({
      success: true,
      usage,
    });
  } catch (error) {
    console.error("Usage retrieval error:", error);

    return res.status(500).json({
      success: false,
      message: "Could not retrieve monthly usage",
    });
  }
};

module.exports = { getUsage };
