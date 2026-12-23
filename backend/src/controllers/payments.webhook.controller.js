const crypto = require("crypto");
const pool = require("../config/database");

// ========================================
// VERIFY PAYSTACK WEBHOOK SIGNATURE
// ========================================

const verifyPaystackWebhookSignature = (req) => {
  const signature = req.headers["x-paystack-signature"];
  const secret = process.env.PAYSTACK_SECRET_KEY;

  if (
    !signature ||
    !secret ||
    !Buffer.isBuffer(req.body) ||
    !/^[a-f0-9]{128}$/i.test(signature)
  ) {
    return false;
  }

  const expectedSignature = crypto
    .createHmac("sha512", secret)
    .update(req.body)
    .digest("hex");

  const received = Buffer.from(signature, "hex");
  const expected = Buffer.from(expectedSignature, "hex");

  if (received.length !== expected.length) {
    return false;
  }

  return crypto.timingSafeEqual(received, expected);
};

// ========================================
// HANDLE PAYSTACK WEBHOOK
// ========================================

const handlePaystackWebhook = async (req, res) => {
  if (!verifyPaystackWebhookSignature(req)) {
    return res.status(401).json({
      success: false,
      message: "Invalid webhook signature",
    });
  }

  let event;

  try {
    event = JSON.parse(req.body.toString("utf8"));
  } catch (error) {
    return res.status(400).json({
      success: false,
      message: "Invalid webhook payload",
    });
  }

  const { event: eventType, data } = event;

  if (!data || !data.reference) {
    return res.status(400).json({
      success: false,
      message: "Missing payment reference",
    });
  }

  if (!["charge.success", "charge.failed"].includes(eventType)) {
    return res.status(200).json({ received: true });
  }

  let connection;

  try {
    connection = await pool.getConnection();

    await connection.beginTransaction();

    // Lock payment to prevent concurrent processing.
    const [payments] = await connection.execute(
      `SELECT
        payment_id,
        user_id,
        subscription_id,
        amount,
        currency,
        status
       FROM payments
       WHERE provider_reference = ?
       FOR UPDATE`,
      [data.reference],
    );

    if (!payments.length) {
      await connection.rollback();

      return res.status(200).json({
        received: true,
        message: "Payment reference not found",
      });
    }

    const payment = payments[0];

    // Prevent duplicate processing.
    if (payment.status === "success") {
      await connection.commit();

      return res.status(200).json({ received: true });
    }

    if (payment.status !== "pending") {
      await connection.commit();

      return res.status(200).json({
        received: true,
        message: "Payment already processed",
      });
    }

    // ========================================
    // HANDLE FAILED PAYMENT
    // ========================================

    if (eventType === "charge.failed") {
      await connection.execute(
        `UPDATE payments
         SET status = 'failed'
         WHERE payment_id = ?
           AND status = 'pending'`,
        [payment.payment_id],
      );

      await connection.execute(
        `UPDATE subscriptions
         SET status = 'cancelled'
         WHERE subscription_id = ?
           AND user_id = ?
           AND status = 'pending'`,
        [payment.subscription_id, payment.user_id],
      );

      await connection.commit();

      return res.status(200).json({ received: true });
    }

    // ========================================
    // VALIDATE SUCCESSFUL PAYMENT
    // ========================================

    const expectedAmount = Math.round(Number(payment.amount) * 100);

    if (
      data.status !== "success" ||
      Number(data.amount) !== expectedAmount ||
      data.currency !== payment.currency ||
      data.reference !== payment.provider_reference
    ) {
      await connection.rollback();

      return res.status(400).json({
        success: false,
        message: "Payment details do not match",
      });
    }

    // Confirm pending subscription.
    const [subscriptions] = await connection.execute(
      `SELECT subscription_id
       FROM subscriptions
       WHERE subscription_id = ?
         AND user_id = ?
         AND status = 'pending'
       FOR UPDATE`,
      [payment.subscription_id, payment.user_id],
    );

    if (!subscriptions.length) {
      await connection.rollback();

      return res.status(409).json({
        success: false,
        message: "Pending subscription not found",
      });
    }

    // Cancel previous active subscriptions.
    await connection.execute(
      `UPDATE subscriptions
       SET status = 'cancelled'
       WHERE user_id = ?
         AND subscription_id != ?
         AND status = 'active'`,
      [payment.user_id, payment.subscription_id],
    );

    // Activate purchased subscription.
    const [activationResult] = await connection.execute(
      `UPDATE subscriptions
       SET status = 'active',
           current_period_start = NOW(),
           current_period_end = DATE_ADD(NOW(), INTERVAL 1 MONTH)
       WHERE subscription_id = ?
         AND user_id = ?
         AND status = 'pending'`,
      [payment.subscription_id, payment.user_id],
    );

    if (activationResult.affectedRows !== 1) {
      throw new Error("Subscription activation failed");
    }

    // Mark payment successful.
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
      message: "Payment successfully processed",
    });
  } catch (error) {
    if (connection) {
      try {
        await connection.rollback();
      } catch (rollbackError) {
        console.error("Webhook rollback error:", rollbackError.message);
      }
    }

    console.error("Paystack webhook error:", error);

    return res.status(500).json({
      success: false,
      message: "Webhook processing failed",
    });
  } finally {
    if (connection) {
      connection.release();
    }
  }
};

module.exports = {
  handlePaystackWebhook,
};
