const pool = require("../config/database");

// Retrieve the logged-in user's current subscription.
const getCurrentSubscription = async (userId) => {
  const [rows] = await pool.execute(
    `SELECT
       s.subscription_id,
       s.status,
       s.current_period_start,
       s.current_period_end,
       p.plan_id,
       p.name AS plan_name,
       p.price,
       p.download_limit,
       p.monthly_data_limit_bytes,
       p.max_file_size_bytes
     FROM subscriptions s
     JOIN plans p ON s.plan_id = p.plan_id
     WHERE s.user_id = ?
       AND s.status = 'active'
       AND s.current_period_end > NOW()
     ORDER BY s.current_period_end DESC
     LIMIT 1`,
    [userId],
  );

  return rows[0] || null;
};

// Activate the Free plan for an authenticated user.
const activateFreeSubscription = async (userId) => {
  const connection = await pool.getConnection();

  try {
    await connection.beginTransaction();

    // Lock the user row while processing activation.
    const [users] = await connection.execute(
      "SELECT user_id FROM users WHERE user_id = ? FOR UPDATE",
      [userId],
    );

    if (users.length === 0) {
      throw new Error("User account not found");
    }

    // Find the Free plan.
    const [plans] = await connection.execute(
      "SELECT plan_id FROM plans WHERE name = 'Free' LIMIT 1",
    );

    if (plans.length === 0) {
      throw new Error("Free plan is not configured");
    }

    // Prevent activating another plan while an active subscription exists.
    const [existing] = await connection.execute(
      `SELECT subscription_id
       FROM subscriptions
       WHERE user_id = ?
         AND status = 'active'
         AND current_period_end > NOW()
       LIMIT 1
       FOR UPDATE`,
      [userId],
    );

    if (existing.length > 0) {
      const error = new Error("You already have an active subscription");
      error.statusCode = 409;
      throw error;
    }

    // Create the Free subscription for one month.
    await connection.execute(
      `INSERT INTO subscriptions (
         user_id,
         plan_id,
         status,
         current_period_start,
         current_period_end
       )
       VALUES (?, ?, 'active', NOW(), DATE_ADD(NOW(), INTERVAL 1 MONTH))`,
      [userId, plans[0].plan_id],
    );

    await connection.commit();

    return {
      message: "Free plan activated successfully",
    };
  } catch (error) {
    await connection.rollback();
    throw error;
  } finally {
    connection.release();
  }
};

module.exports = {
  getCurrentSubscription,
  activateFreeSubscription,
};
