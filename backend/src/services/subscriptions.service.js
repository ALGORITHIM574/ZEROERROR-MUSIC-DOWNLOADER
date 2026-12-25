const pool = require("../config/database");

// Retrieve the user's current active subscription.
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
       AND (
         s.current_period_end IS NULL
         OR s.current_period_end > NOW()
       )
     ORDER BY s.current_period_start DESC
     LIMIT 1`,
    [userId],
  );

  return rows[0] || null;
};

// Activate the permanent Free plan.
const activateFreeSubscription = async (userId) => {
  const connection = await pool.getConnection();

  try {
    await connection.beginTransaction();

    // Lock the user row to prevent simultaneous activations.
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

    const freePlanId = plans[0].plan_id;

    // Prevent activation if the user already has an active subscription.
    const [activeSubscriptions] = await connection.execute(
      `SELECT subscription_id
       FROM subscriptions
       WHERE user_id = ?
         AND status = 'active'
         AND (
           current_period_end IS NULL
           OR current_period_end > NOW()
         )
       LIMIT 1
       FOR UPDATE`,
      [userId],
    );

    if (activeSubscriptions.length > 0) {
      const error = new Error("You already have an active subscription");
      error.statusCode = 409;
      throw error;
    }

    // Prevent users from activating Free more than once.
    const [previousFreeSubscriptions] = await connection.execute(
      `SELECT subscription_id
       FROM subscriptions
       WHERE user_id = ?
         AND plan_id = ?
       LIMIT 1`,
      [userId, freePlanId],
    );

    if (previousFreeSubscriptions.length > 0) {
      const error = new Error("The Free plan can only be activated once");
      error.statusCode = 409;
      throw error;
    }

    // Create a permanent Free subscription.
    await connection.execute(
      `INSERT INTO subscriptions (
         user_id,
         plan_id,
         status,
         current_period_start,
         current_period_end
       )
       VALUES (?, ?, 'active', NOW(), NULL)`,
      [userId, freePlanId],
    );

    await connection.commit();

    return {
      message: "Permanent Free plan activated successfully",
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
