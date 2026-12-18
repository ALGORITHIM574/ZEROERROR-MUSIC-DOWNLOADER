const pool = require("../config/database");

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

module.exports = { getCurrentSubscription };
