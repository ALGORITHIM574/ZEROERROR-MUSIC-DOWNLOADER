const pricingCards = document.getElementById("pricingCards");
const pricingStatus = document.getElementById("pricingStatus");

const API_URL = "http://localhost:3001/api";

// Retrieve the login token.
const getPricingToken = () => localStorage.getItem("token");

// Retrieve the user's current subscription.
const getCurrentSubscription = async () => {
  const token = getPricingToken();

  if (!token) {
    return null;
  }

  try {
    const response = await fetch(`${API_URL}/subscriptions/current`, {
      headers: {
        Authorization: `Bearer ${token}`,
      },
    });

    const result = await response.json();

    if (!response.ok || !result.success) {
      throw new Error("Could not retrieve your current subscription.");
    }

    return result.subscription;
  } catch (error) {
    console.error("Subscription retrieval error:", error);
    return null;
  }
};

// Convert bytes into readable storage units.
const formatStorage = (bytes) => {
  const gb = 1024 ** 3;
  const mb = 1024 ** 2;

  if (bytes >= gb) {
    return `${(bytes / gb).toFixed(0)} GB`;
  }

  return `${(bytes / mb).toFixed(0)} MB`;
};

// Create an individual pricing card.
const createPlanCard = (plan, currentSubscription) => {
  const card = document.createElement("article");
  card.className = "plan-card";

  const name = document.createElement("span");
  name.className = "plan-name";
  name.textContent = plan.name.toUpperCase();

  const price = document.createElement("h3");
  price.className = "plan-price";
  price.textContent = `KSh ${Number(plan.price).toLocaleString("en-KE")}`;

  const period = document.createElement("span");
  period.className = "plan-period";
  period.textContent = Number(plan.price) === 0 ? "Free forever" : "Per month";

  const description = document.createElement("p");
  description.className = "plan-description";
  description.textContent = `Designed for your ${plan.name} downloads.`;

  const features = document.createElement("ul");
  features.className = "plan-features";

  const featureItems = [
    `${plan.download_limit} downloads per month`,
    `${formatStorage(Number(plan.monthly_data_limit_bytes))} monthly data`,
    `${formatStorage(Number(plan.max_file_size_bytes))} maximum file size`,
    "Audio and video downloads",
  ];

  featureItems.forEach((feature) => {
    const item = document.createElement("li");
    item.textContent = `✓ ${feature}`;
    features.appendChild(item);
  });

  // Create the plan button.
  const button = document.createElement("button");
  button.type = "button";
  button.className = "pricing-btn";

  const isFree = Number(plan.price) === 0;

  // Check whether this is the user's current plan.
  const isCurrentPlan =
    currentSubscription &&
    Number(currentSubscription.plan_id) === Number(plan.plan_id);

  if (isCurrentPlan) {
    button.textContent = "Current Plan";
    button.disabled = true;
  } else {
    button.textContent = isFree ? "Get Free Plan" : "Subscribe";

    button.addEventListener("click", () => {
      handlePlanSelection(plan, button);
    });
  }

  card.append(name, price, period, description, features, button);

  return card;
};

// Handle plan selection.
const handlePlanSelection = async (plan, button) => {
  const token = getPricingToken();

  // Every plan requires login.
  if (!token) {
    window.location.href = "/frontend/assets/auth/login.html";
    return;
  }

  button.disabled = true;
  button.textContent = "Processing...";
  pricingStatus.textContent = "";

  try {
    const isFree = Number(plan.price) === 0;

    const endpoint = isFree
      ? "/subscriptions/activate-free"
      : "/payments/initialize";

    const response = await fetch(`${API_URL}${endpoint}`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${token}`,
      },
      ...(isFree
        ? {}
        : {
            body: JSON.stringify({
              plan_id: plan.plan_id,
            }),
          }),
    });

    const result = await response.json();

    if (!response.ok || !result.success) {
      throw new Error(result.message || "Could not process your plan");
    }

    if (isFree) {
      pricingStatus.textContent = "Free plan activated successfully!";

      button.textContent = "Current Plan";
      return;
    }

    // Support either response structure.
    const authorizationUrl =
      result.payment?.authorization_url ||
      result.authorization_url ||
      result.data?.authorization_url;

    if (!authorizationUrl) {
      throw new Error("Paystack checkout URL was not returned.");
    }

    window.location.href = authorizationUrl;
  } catch (error) {
    pricingStatus.textContent = error.message;

    button.disabled = false;
    button.textContent =
      Number(plan.price) === 0 ? "Get Free Plan" : "Subscribe";

    console.error("Plan selection error:", error);
  }
};

// Fetch plans and the user's current subscription.
const loadPricingPlans = async () => {
  try {
    const token = getPricingToken();

    // Retrieve plans.
    const response = await fetch(`${API_URL}/plans`);
    const result = await response.json();

    if (!response.ok || !result.success) {
      throw new Error("Unable to retrieve subscription plans");
    }

    // Retrieve current subscription for logged-in users.
    const currentSubscription = token ? await getCurrentSubscription() : null;

    pricingCards.innerHTML = "";

    result.plans.forEach((plan) => {
      pricingCards.appendChild(createPlanCard(plan, currentSubscription));
    });

    if (result.plans.length === 0) {
      pricingStatus.textContent = "No subscription plans are available.";
    }
  } catch (error) {
    pricingCards.innerHTML = "";
    pricingStatus.textContent = error.message;

    console.error("Pricing loading error:", error);
  }
};

loadPricingPlans();
