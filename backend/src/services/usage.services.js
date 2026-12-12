const pool = require("../config/database");

const getMonthlyUsage = async (userId) => {
  const [rows] = await pool.execute(
    `SELECT
       COUNT(*) AS downloadCount,
       COALESCE(SUM(file_size_bytes), 0) AS dataUsedBytes
     FROM download_history
     WHERE user_id = ?
       AND status = 'completed'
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

module.exports = { getMonthlyUsage };
