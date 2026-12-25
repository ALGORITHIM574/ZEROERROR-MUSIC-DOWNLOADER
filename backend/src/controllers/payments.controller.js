const pool = require("../config/database");
const crypto = require("crypto");

const {
  initializeTransaction,
  verifyTransaction,
} = require("../services/paystack.service");

// ========================================
// INITIALIZE PAYMENT
// ========================================

const createPayment = async (req, res) => {
  let connection;
  let subscriptionId;
  let paymentReference;

  try {
    const userId = req.user.user_id;
    const { plan_id } = req.body;

    if (!Number.isInteger(Number(plan_id)) || Number(plan_id) <= 0) {
      return res.status(400).json({
        success: false,
        message: "A valid plan_id is required",
      });
    }

    // Retrieve user email.
    const [users] = await pool.execute(
      "SELECT email FROM users WHERE user_id = ?",
      [userId],
    );

    if (!users.length || !users[0].email) {
      return res.status(400).json({
        success: false,
        message: "A valid account email is required",
      });
    }

    // Retrieve selected plan.
    const [plans] = await pool.execute(
      `SELECT plan_id, name, price
       FROM plans
       WHERE plan_id = ?`,
      [Number(plan_id)],
    );

    if (!plans.length) {
      return res.status(404).json({
        success: false,
        message: "Subscription plan not found",
      });
    }

    const plan = plans[0];
    const amount = Number(plan.price);

    if (!Number.isFinite(amount) || amount <= 0) {
      return res.status(400).json({
        success: false,
        message: "This plan does not require paid checkout",
      });
    }

    paymentReference = `SF-${crypto.randomUUID()}`;

    // Create pending subscription and payment.
    connection = await pool.getConnection();

    await connection.beginTransaction();

    // Lock the user account during subscription initialization.
    const [lockedUsers] = await connection.execute(
      "SELECT user_id FROM users WHERE user_id = ? FOR UPDATE",
      [userId],
    );

    if (lockedUsers.length === 0) {
      throw new Error("User account not found");
    }
    // Prevent duplicate pending subscriptions.
    const [pendingSubscriptions] = await connection.execute(
      `SELECT subscription_id
       FROM subscriptions
       WHERE user_id = ?
         AND status = 'pending'
       FOR UPDATE`,
      [userId],
    );

    if (pendingSubscriptions.length > 0) {
      await connection.rollback();
      connection.release();
      connection = null;

      return res.status(409).json({
        success: false,
        message: "You already have a pending subscription payment",
      });
    }

    const [subscriptionResult] = await connection.execute(
      `INSERT INTO subscriptions (
        user_id,
        plan_id,
        status,
        current_period_start,
        current_period_end
      )
      VALUES (
        ?, ?, 'pending', NOW(),
        DATE_ADD(NOW(), INTERVAL 1 MONTH)
      )`,
      [userId, plan.plan_id],
    );

    subscriptionId = subscriptionResult.insertId;

    await connection.execute(
      `INSERT INTO payments (
        user_id,
        subscription_id,
        status,
        amount,
        currency,
        provider_reference
      )
      VALUES (?, ?, 'pending', ?, 'KES', ?)`,
      [userId, subscriptionId, amount, paymentReference],
    );

    await connection.commit();

    connection.release();
    connection = null;

    // Initialize Paystack checkout.
    const checkout = await initializeTransaction({
      email: users[0].email,
      amount,
      reference: paymentReference,
    });

    if (!checkout.authorization_url) {
      throw new Error("Paystack did not return a checkout URL");
    }

    return res.status(200).json({
      success: true,
      message: "Payment initialized successfully",
      payment: {
        reference: paymentReference,
        authorization_url: checkout.authorization_url,
        access_code: checkout.access_code,
      },
    });
  } catch (error) {
    if (connection) {
      try {
        await connection.rollback();
      } catch (rollbackError) {
        console.error("Rollback error:", rollbackError.message);
      }

      connection.release();
    }

    console.error(
      "Payment initialization error:",
      error.response?.data || error.message,
    );

    // Clean up records if Paystack initialization fails.
    if (subscriptionId && paymentReference) {
      try {
        await pool.execute(
          `UPDATE payments
           SET status = 'failed'
           WHERE provider_reference = ?
             AND status = 'pending'`,
          [paymentReference],
        );

        await pool.execute(
          `UPDATE subscriptions
           SET status = 'cancelled'
           WHERE subscription_id = ?
             AND status = 'pending'`,
          [subscriptionId],
        );
      } catch (updateError) {
        console.error("Payment cleanup error:", updateError.message);
      }
    }

    return res.status(502).json({
      success: false,
      message: "Could not initialize Paystack payment",
    });
  }
};

// ========================================
// VERIFY PAYMENT
// ========================================

const verifyPayment = async (req, res) => {
  let connection;

  try {
    const userId = req.user.user_id;
    const { reference } = req.body;

    if (
      typeof reference !== "string" ||
      !reference.trim() ||
      reference.length > 100
    ) {
      return res.status(400).json({
        success: false,
        message: "A valid payment reference is required",
      });
    }

    // Find payment belonging to authenticated user.
    const [payments] = await pool.execute(
      `SELECT
        payment_id,
        subscription_id,
        amount,
        currency,
        status
       FROM payments
       WHERE provider_reference = ?
         AND user_id = ?
       LIMIT 1`,
      [reference, userId],
    );

    if (!payments.length) {
      return res.status(404).json({
        success: false,
        message: "Payment record not found",
      });
    }

    const payment = payments[0];

    if (payment.status === "success") {
      return res.status(200).json({
        success: true,
        message: "Payment already verified",
      });
    }

    if (payment.status !== "pending") {
      return res.status(409).json({
        success: false,
        message: "This payment is no longer pending",
      });
    }

    // Verify transaction directly with Paystack.
    const transaction = await verifyTransaction(reference);

    if (
      transaction.reference !== reference ||
      Number(transaction.amount) !== Math.round(Number(payment.amount) * 100) ||
      transaction.currency !== payment.currency
    ) {
      return res.status(400).json({
        success: false,
        message: "Payment verification failed",
      });
    }

    // Do not treat an unfinished transaction as a failure.
    if (transaction.status !== "success") {
      return res.status(202).json({
        success: false,
        pending: true,
        message: "Payment is still awaiting confirmation",
      });
    }

    // Begin atomic database update.
    connection = await pool.getConnection();

    await connection.beginTransaction();
    // Lock the user account during subscription activation.
    const [lockedUsers] = await connection.execute(
      "SELECT user_id FROM users WHERE user_id = ? FOR UPDATE",
      [userId],
    );

    if (lockedUsers.length === 0) {
      throw new Error("User account not found");
    }

    // Lock payment to prevent duplicate processing.
    const [lockedPayments] = await connection.execute(
      `SELECT status
       FROM payments
       WHERE payment_id = ?
       FOR UPDATE`,
      [payment.payment_id],
    );

    if (!lockedPayments.length) {
      throw new Error("Payment record not found during verification");
    }

    if (lockedPayments[0].status === "success") {
      await connection.rollback();

      return res.status(200).json({
        success: true,
        message: "Payment already verified",
      });
    }

    if (lockedPayments[0].status !== "pending") {
      await connection.rollback();

      return res.status(409).json({
        success: false,
        message: "Payment is no longer pending",
      });
    }

    // Confirm the purchased subscription is still pending.
    const [subscriptions] = await connection.execute(
      `SELECT subscription_id
       FROM subscriptions
       WHERE subscription_id = ?
         AND user_id = ?
         AND status = 'pending'
       FOR UPDATE`,
      [payment.subscription_id, userId],
    );

    if (!subscriptions.length) {
      await connection.rollback();

      return res.status(409).json({
        success: false,
        message: "Pending subscription not found",
      });
    }

    // Cancel previous active subscriptions first.
    await connection.execute(
      `UPDATE subscriptions
       SET status = 'cancelled'
       WHERE user_id = ?
         AND subscription_id != ?
         AND status = 'active'`,
      [userId, payment.subscription_id],
    );

    // Activate the purchased subscription.
    const [activationResult] = await connection.execute(
      `UPDATE subscriptions
       SET status = 'active',
           current_period_start = NOW(),
           current_period_end = DATE_ADD(NOW(), INTERVAL 1 MONTH)
       WHERE subscription_id = ?
         AND user_id = ?
         AND status = 'pending'`,
      [payment.subscription_id, userId],
    );

    if (activationResult.affectedRows !== 1) {
      throw new Error("Subscription activation failed");
    }

    // Mark payment successful only after activation succeeds.
    const [paymentResult] = await connection.execute(
      `UPDATE payments
       SET status = 'success'
       WHERE payment_id = ?
         AND status = 'pending'`,
      [payment.payment_id],
    );

    if (paymentResult.affectedRows !== 1) {
      throw new Error("Payment status update failed");
    }

    await connection.commit();

    return res.status(200).json({
      success: true,
      message: "Payment verified and subscription activated",
    });
  } catch (error) {
    if (connection) {
      try {
        await connection.rollback();
      } catch (rollbackError) {
        console.error("Rollback error:", rollbackError.message);
      }
    }

    console.error(
      "Payment verification error:",
      error.response?.data || error.message,
    );

    return res.status(500).json({
      success: false,
      message: "Could not verify payment",
    });
  } finally {
    if (connection) {
      connection.release();
    }
  }
};

module.exports = {
  createPayment,
  verifyPayment,
};
