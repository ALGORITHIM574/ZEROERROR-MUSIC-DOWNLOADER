const pool = require("../config/database");

const getMonthlyUsage = async (userId) => {
  const [rows] = await pool.execute(
    `SELECT
       COUNT(*) AS downloadCount,
       COALESCE(
         SUM(
           CASE
             WHEN status = 'completed' THEN file_size_bytes
             WHEN status = 'pending' THEN reserved_bytes
             ELSE 0
           END
         ), 0
       ) AS dataUsedBytes
     FROM download_history
     WHERE user_id = ?
       AND status IN ('completed', 'pending')
       AND created_at >= DATE_FORMAT(CURDATE(), '%Y-%m-01')
       AND created_at < DATE_ADD(
         DATE_FORMAT(CURDATE(), '%Y-%m-01'),
         INTERVAL 1 MONTH
       )`,
    [userId],
  );

  return {
    downloadCount: Number(rows[0].downloadCount),
    dataUsedBytes: Number(rows[0].dataUsedBytes),
  };
};

const getLifetimeUsage = async (userId) => {
  const [rows] = await pool.execute(
    `SELECT
       COUNT(*) AS downloadCount,
       COALESCE(
         SUM(
           CASE
             WHEN status = 'completed' THEN file_size_bytes
             WHEN status = 'pending' THEN reserved_bytes
             ELSE 0
           END
         ), 0
       ) AS dataUsedBytes
     FROM download_history
     WHERE user_id = ?
       AND status IN ('completed', 'pending')`,
    [userId],
  );

  return {
    downloadCount: Number(rows[0].downloadCount),
    dataUsedBytes: Number(rows[0].dataUsedBytes),
  };
};

module.exports = {
  getMonthlyUsage,
  getLifetimeUsage,
};
