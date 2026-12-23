const title = document.getElementById("payment-title");
const message = document.getElementById("payment-message");

const token = localStorage.getItem("token");

const params = new URLSearchParams(window.location.search);
const reference = params.get("reference");

const verifyPayment = async () => {
  if (!token) {
    title.textContent = "Login required";
    message.textContent = "Please log in to verify your payment.";
    return;
  }

  if (!reference) {
    title.textContent = "Missing payment reference";
    message.textContent = "We could not identify your transaction.";
    return;
  }

  try {
    const response = await fetch("http://localhost:3001/api/payments/verify", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${token}`,
      },
      body: JSON.stringify({ reference }),
    });

    const result = await response.json();

    if (!response.ok || !result.success) {
      throw new Error(result.message || "Payment verification failed");
    }

    title.textContent = "Payment successful!";
    message.textContent =
      "Your payment has been verified and your subscription is active.";
  } catch (error) {
    title.textContent = "Payment verification pending";
    message.textContent = error.message;
  }
};

verifyPayment();
