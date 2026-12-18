const { getCurrentSubscription } = require("../services/subscriptions.service");

const getCurrent = async (req, res) => {
  try {
    const userId = req.user.user_id;

    const subscription = await getCurrentSubscription(userId);

    return res.status(200).json({
      success: true,
      subscription,
    });
  } catch (error) {
    console.error("Subscription retrieval error:", error);

    return res.status(500).json({
      success: false,
      message: "Could not retrieve current subscription",
    });
  }
};

module.exports = { getCurrent };
