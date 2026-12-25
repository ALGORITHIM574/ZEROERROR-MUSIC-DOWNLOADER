const pool = require("../config/database");

const reserveDownload = async (userId, estimatedBytes, type) => {
  // Validate media type.
  if (type !== "audio" && type !== "video") {
    throw new Error("Invalid download type");
  }

  // Validate estimated file size.
  if (!Number.isSafeInteger(estimatedBytes) || estimatedBytes <= 0) {
    throw new Error("Invalid estimated download size");
  }

  const connection = await pool.getConnection();

  try {
    await connection.beginTransaction();

    // Lock the user row to serialize quota reservations.
    const [users] = await connection.execute(
      "SELECT user_id FROM users WHERE user_id = ? FOR UPDATE",
      [userId],
    );

    if (users.length === 0) {
      throw new Error("User account not found");
    }

    // Find the active subscription and its plan limits.
    const [subscriptions] = await connection.execute(
      `SELECT
         s.subscription_id,
         s.current_period_start,
         s.current_period_end,
         p.name AS plan_name,
         p.download_limit,
         p.monthly_data_limit_bytes,
         p.max_file_size_bytes
       FROM subscriptions s
       JOIN plans p ON p.plan_id = s.plan_id
       WHERE s.user_id = ?
         AND s.status = 'active'
         AND (
           s.current_period_end IS NULL
           OR s.current_period_end > NOW()
         )
       ORDER BY s.current_period_end DESC
       LIMIT 1
       FOR UPDATE`,
      [userId],
    );

    if (subscriptions.length === 0) {
      const error = new Error("No active subscription found");
      error.statusCode = 403;
      throw error;
    }

    const plan = subscriptions[0];
    const isFree = plan.plan_name === "Free";

    // Check maximum permitted individual file size.
    if (estimatedBytes > Number(plan.max_file_size_bytes)) {
      const error = new Error("File exceeds your plan's maximum file size");
      error.statusCode = 403;
      throw error;
    }

    // Free usage is lifetime usage.
    // Paid usage is limited to the current subscription period.
    let usageQuery = `
      SELECT
        COUNT(*) AS downloadCount,
        COALESCE(
          SUM(
            CASE
              WHEN status = 'completed' THEN file_size_bytes
              WHEN status = 'pending' THEN reserved_bytes
              ELSE 0
            END
          ),
          0
        ) AS dataUsedBytes
      FROM download_history
      WHERE user_id = ?
        AND status IN ('completed', 'pending')
    `;

    const usageParams = [userId];

    if (!isFree) {
      usageQuery += `
        AND created_at >= ?
        AND created_at < ?
      `;

      usageParams.push(plan.current_period_start, plan.current_period_end);
    }

    const [usageRows] = await connection.execute(usageQuery, usageParams);

    const downloadCount = Number(usageRows[0].downloadCount);
    const dataUsedBytes = Number(usageRows[0].dataUsedBytes);

    const downloadLimit = Number(plan.download_limit);
    const dataLimit = Number(plan.monthly_data_limit_bytes);

    // Check download allowance.
    if (downloadCount >= downloadLimit) {
      const error = new Error("Your download allowance has been exhausted");
      error.statusCode = 403;
      throw error;
    }

    // Check remaining data allowance.
    if (dataUsedBytes + estimatedBytes > dataLimit) {
      const error = new Error("Your data allowance has been exhausted");
      error.statusCode = 403;
      throw error;
    }

    // Reserve the quota before starting the download.
    const [result] = await connection.execute(
      `INSERT INTO download_history (
         user_id,
         status,
         media_type,
         reserved_bytes
       )
       VALUES (?, 'pending', ?, ?)`,
      [userId, type, estimatedBytes],
    );

    await connection.commit();

    return {
      historyId: result.insertId,
      planName: plan.plan_name,
      reservedBytes: estimatedBytes,
      maxFileSizeBytes: Number(plan.max_file_size_bytes),
    };
  } catch (error) {
    await connection.rollback();
    throw error;
  } finally {
    connection.release();
  }
};

module.exports = {
  reserveDownload,
};
