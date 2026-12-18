const { getAllPlans } = require("../services/plans.service");

const getPlans = async (req, res) => {
  try {
    const plans = await getAllPlans();

    return res.status(200).json({
      success: true,
      plans,
    });
  } catch (error) {
    console.error("Plans retrieval error:", error);

    return res.status(500).json({
      success: false,
      message: "Could not retrieve subscription plans",
    });
  }
};

module.exports = { getPlans };
