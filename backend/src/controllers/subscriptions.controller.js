const {
  getCurrentSubscription,
  activateFreeSubscription,
} = require("../services/subscriptions.service");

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

const activateFreePlan = async (req, res) => {
  try {
    const userId = req.user.user_id;

    const result = await activateFreeSubscription(userId);

    return res.status(201).json({
      success: true,
      message: result.message,
    });
  } catch (error) {
    console.error("Free plan activation error:", error);

    return res.status(error.statusCode || 500).json({
      success: false,
      message: error.statusCode
        ? error.message
        : "Could not activate Free plan",
    });
  }
};

module.exports = {
  getCurrent,
  activateFreePlan,
};
