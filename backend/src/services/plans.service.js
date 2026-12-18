const pool = require("../config/database");

const getAllPlans = async () => {
  const [plans] = await pool.execute(
    `SELECT
       plan_id,
       name,
       price,
       download_limit,
       monthly_data_limit_bytes,
       max_file_size_bytes
     FROM plans
     ORDER BY price ASC`,
  );

  return plans;
};

module.exports = { getAllPlans };
