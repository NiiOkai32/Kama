// supabase/functions/_shared/duet-pricing.mjs
var USD_AMOUNT_MINOR = 299;
var FX_SOURCE = "https://open.er-api.com/v6/latest/USD";
var DISPLAY_TTL_MS = 15 * 60 * 1e3;
function validateRate(data, now = Date.now()) {
  const rate = data?.rates?.GHS;
  const asOf = data?.time_last_update_unix * 1e3, next = data?.time_next_update_unix * 1e3;
  if (data?.result !== "success" || data.base_code !== "USD" || data.rates?.USD !== 1 || typeof rate !== "number" || !Number.isFinite(rate) || rate <= 0 || rate > 1e6 || !Number.isSafeInteger(data.time_last_update_unix) || !Number.isSafeInteger(data.time_next_update_unix) || !Number.isSafeInteger(asOf) || !Number.isSafeInteger(next) || asOf <= 0 || asOf > now + 5 * 60 * 1e3 || now - asOf > 27 * 60 * 60 * 1e3 || next <= now || next <= asOf || next - asOf > 27 * 60 * 60 * 1e3) throw new Error("Fresh USD/GHS rate unavailable.");
  return { rate, asOf, next };
}
function ghsAmountMinor(rate) {
  if (typeof rate !== "number" || !Number.isFinite(rate) || rate <= 0 || rate > 1e6) throw new Error("Invalid rate.");
  const scale = 100000000n, scaled = BigInt(Math.round(rate * Number(scale)));
  const result = Number((BigInt(USD_AMOUNT_MINOR) * scaled + scale / 2n) / scale);
  if (!Number.isSafeInteger(result) || result <= 0) throw new Error("Invalid converted amount.");
  return result;
}
function createRateLoader(fetcher, now) {
  let cached = null, refreshAt = 0, inflight = null, retryAt = 0;
  return async function getRate() {
    const time = now();
    if (cached && time < refreshAt && time < cached.next) return cached;
    if (inflight) return inflight;
    if (time < retryAt) throw new Error("Rate service temporarily unavailable.");
    inflight = (async () => {
      try {
        const response = await fetcher(FX_SOURCE, { headers: { Accept: "application/json" }, redirect: "error", signal: AbortSignal.timeout(6e3) });
        if (!response.ok || Number(response.headers.get("Content-Length") || 0) > 2e5) throw new Error("Rate provider unavailable.");
        const raw = await response.text();
        if (raw.length > 2e5) throw new Error("Invalid rate response.");
        cached = validateRate(JSON.parse(raw), now());
        refreshAt = Math.min(now() + 60 * 60 * 1e3, cached.next);
        retryAt = 0;
        return cached;
      } catch (error) {
        cached = null;
        retryAt = now() + 6e4;
        throw error;
      }
    })().finally(() => {
      inflight = null;
    });
    return inflight;
  };
}

// supabase/functions/_shared/paystack-duet.mjs
var PAYSTACK = "https://api.paystack.co";
var CALLBACK = "https://niiokai32.github.io/Kama/ios/game.html?duet_checkout=return";
var REFERENCE = /^kama-[0-9a-f]{32}$/;
var encode = new TextEncoder();
var PaymentError = class extends Error {
  constructor(message, status = 503) {
    super(message);
    this.status = status;
  }
};
function namedKey(env, plural, legacy) {
  try {
    const keys = JSON.parse(env(plural) || "{}");
    if (typeof keys.default === "string") return keys.default;
  } catch {
  }
  return env(legacy) || "";
}
function createDuetPayments({ env, fetcher = fetch, cryptoImpl = globalThis.crypto, now = Date.now }) {
  const readSecret = () => (env("PAYSTACK_SECRET_KEY") || "").trim();
  const isLiveKey = (key) => /^sk_live_[A-Za-z0-9]+$/.test(key);
  const url = env("SUPABASE_URL") || "";
  const serverKey = namedKey(env, "SUPABASE_SECRET_KEYS", "SUPABASE_SERVICE_ROLE_KEY");
  const loadRate = createRateLoader(fetcher, now);
  const email = (value) => typeof value === "string" ? value.trim().toLowerCase() : "";
  async function checkoutState() {
    const key = readSecret();
    if (!key) return "key_missing";
    if (key.startsWith("sk_test_")) return "test_key";
    if (!isLiveKey(key)) return "invalid_key";
    try {
      const [settings] = await database("duet_settings?singleton=eq.true&select=*");
      const enabled = settings?.paystack_checkout_enabled;
      if (typeof enabled !== "boolean") return "switch_missing";
      return enabled ? "ready" : "switch_off";
    } catch {
      return "settings_unavailable";
    }
  }
  async function request(address, options = {}) {
    const response = await fetcher(address, { ...options, redirect: "error", signal: AbortSignal.timeout(1e4) });
    const raw = await response.text();
    if (raw.length > 2e5) throw new PaymentError("Payment service returned an invalid response.");
    let data;
    try {
      data = JSON.parse(raw);
    } catch {
      data = null;
    }
    return { response, data };
  }
  async function database(path, options = {}) {
    if (!/^https:\/\/[a-z0-9]{20}\.supabase\.co$/.test(url) || !serverKey) {
      throw new PaymentError("Duet payment setup is incomplete.");
    }
    const headers = { apikey: serverKey, "Content-Type": "application/json", ...options.headers };
    if (!serverKey.startsWith("sb_secret_")) headers.Authorization = "Bearer " + serverKey;
    const { response, data } = await request(url + "/rest/v1/" + path, { ...options, headers });
    if (!response.ok || data === null) {
      if (data?.code === "42501") throw new PaymentError("This account already has Duet hosting access.", 403);
      if (data?.code === "54000") throw new PaymentError("Too many checkout attempts. Try again later.", 429);
      throw new PaymentError("Could not update Duet payment. Try again shortly.");
    }
    return data;
  }
  const rpc = (name, payload) => database("rpc/" + name, { method: "POST", body: JSON.stringify(payload) });
  async function hashEmail(value) {
    const bytes = await cryptoImpl.subtle.digest("SHA-256", encode.encode(email(value)));
    return Array.from(new Uint8Array(bytes), (byte) => byte.toString(16).padStart(2, "0")).join("");
  }
  async function order(reference, userId) {
    if (reference && !REFERENCE.test(reference)) throw new PaymentError("Invalid payment reference.", 400);
    const query = new URLSearchParams({ select: "*", order: "created_at.desc", limit: "1" });
    if (reference) query.set("reference", "eq." + reference);
    if (userId) query.set("user_id", "eq." + userId);
    if (!reference) query.set("started_at", "not.is.null");
    const rows = await database("duet_payments?" + query);
    return rows[0];
  }
  async function needCheckout() {
    if (await checkoutState() !== "ready") throw new PaymentError("Membership purchases are not available yet. No payment has been taken.");
  }
  async function paystack(path, body) {
    const key = readSecret();
    if (!isLiveKey(key)) throw new PaymentError("Paystack payment setup is incomplete.");
    const { response, data } = await request(PAYSTACK + path, {
      method: body ? "POST" : "GET",
      headers: { Authorization: "Bearer " + key, "Content-Type": "application/json" },
      body: body ? JSON.stringify(body) : void 0
    });
    if (!response.ok || data?.status !== true) throw new PaymentError("Paystack could not complete the request. Try again shortly.");
    return data.data;
  }
  function checkoutUrl(value) {
    let address;
    try {
      address = new URL(value);
    } catch {
      throw new PaymentError("Invalid Paystack checkout link.");
    }
    if (address.origin !== "https://checkout.paystack.com" || address.username || address.password) {
      throw new PaymentError("Invalid Paystack checkout link.");
    }
    return address.href;
  }
  async function quote(user) {
    await needCheckout();
    if (!/^[^\s@]+@[^\s@]+$/.test(email(user.email))) throw new PaymentError("This Kama account needs a valid email address.", 400);
    let rate;
    try {
      rate = await loadRate();
    } catch {
      throw new PaymentError("The current GHS price is unavailable. Try again shortly.");
    }
    const time = now();
    const payment = await rpc("duet_payment_quote", {
      p_user: user.id,
      p_reference: "kama-" + cryptoImpl.randomUUID().replaceAll("-", ""),
      p_email_hash: await hashEmail(user.email),
      p_amount: ghsAmountMinor(rate.rate),
      p_expires_at: new Date(Math.min(time + 15 * 60 * 1e3, rate.next)).toISOString()
    });
    return { reference: payment.reference, amount_minor: payment.amount_minor, currency: payment.currency };
  }
  async function start(user, reference) {
    await needCheckout();
    if (!REFERENCE.test(reference || "")) throw new PaymentError("Invalid payment reference.", 400);
    const payment = await order(reference, user.id);
    if (!payment || payment.paid_at || payment.email_hash !== await hashEmail(user.email)) {
      throw new PaymentError("This checkout is unavailable. Check your Duet access or request a new quote.", 409);
    }
    const access = await rpc("duet_command", { p_actor: user.id, p_action: "membership" });
    if (access.free_trial === true || access.premium === true || access.can_host === true) {
      throw new PaymentError("This account already has Duet hosting access.", 409);
    }
    if (payment.checkout_url && Date.parse(payment.started_at) + 30 * 60 * 1e3 > now()) {
      return { checkout_url: checkoutUrl(payment.checkout_url) };
    }
    if (Date.parse(payment.quote_expires_at) <= now()) throw new PaymentError("This quote has expired. Request a new quote.", 409);
    const startedAt = new Date(now()).toISOString();
    const filter = new URLSearchParams({
      reference: "eq." + reference,
      user_id: "eq." + user.id,
      checkout_url: "is.null",
      paid_at: "is.null",
      quote_expires_at: "gt." + startedAt,
      or: "(started_at.is.null,started_at.lt." + new Date(now() - 3e4).toISOString() + ")"
    });
    const claimed = await database("duet_payments?" + filter, {
      method: "PATCH",
      headers: { Prefer: "return=representation" },
      body: JSON.stringify({ started_at: startedAt })
    });
    if (!claimed.length) throw new PaymentError("Checkout is opening. Try again in a moment.", 409);
    const initialized = await paystack("/transaction/initialize", {
      reference,
      email: email(user.email),
      amount: String(payment.amount_minor),
      currency: payment.currency,
      channels: ["card", "mobile_money"],
      callback_url: CALLBACK
    });
    if (initialized?.reference !== reference) throw new PaymentError("Paystack returned a different payment reference.");
    const checkout_url = checkoutUrl(initialized.authorization_url);
    const save = new URLSearchParams({ reference: "eq." + reference, user_id: "eq." + user.id });
    await database("duet_payments?" + save, {
      method: "PATCH",
      headers: { Prefer: "return=representation" },
      body: JSON.stringify({ checkout_url })
    });
    return { checkout_url };
  }
  async function verify(payment) {
    if (payment.paid_at) return "paid";
    if (!payment.started_at || !isLiveKey(readSecret())) return "pending";
    const data = await paystack("/transaction/verify/" + payment.reference);
    if (data?.status !== "success") return "pending";
    const id = typeof data.id === "string" ? data.id : Number.isSafeInteger(data.id) ? String(data.id) : "";
    const digest = await hashEmail(data.customer?.email);
    if (data.domain !== "live" || data.reference !== payment.reference || data.amount !== payment.amount_minor || data.currency !== payment.currency || digest !== payment.email_hash || !/^[0-9]{1,20}$/.test(id)) {
      throw new PaymentError("The payment did not match the saved checkout.", 422);
    }
    const completed = await rpc("duet_payment_complete", {
      p_reference: payment.reference,
      p_amount: data.amount,
      p_currency: data.currency,
      p_paystack_id: id,
      p_email_hash: digest
    });
    return completed ? "paid" : "missing";
  }
  return {
    checkoutState,
    quote,
    start,
    async status(user, reference) {
      const payment = await order(reference, user.id);
      return { payment_status: payment ? await verify(payment) : "missing" };
    },
    async webhook(request2) {
      if (request2.method !== "POST") return new Response(null, { status: 405 });
      const key = readSecret();
      if (!isLiveKey(key)) return new Response(null, { status: 503 });
      const signature = request2.headers.get("x-paystack-signature") || "";
      if (!/^[0-9a-f]{128}$/i.test(signature)) return new Response(null, { status: 401 });
      if (Number(request2.headers.get("Content-Length") || 0) > 64e3) return new Response(null, { status: 413 });
      const raw = await request2.arrayBuffer();
      if (raw.byteLength > 64e3) return new Response(null, { status: 413 });
      const hmac = await cryptoImpl.subtle.importKey("raw", encode.encode(key), { name: "HMAC", hash: "SHA-512" }, false, ["verify"]);
      const bytes = Uint8Array.from(signature.match(/../g), (value) => parseInt(value, 16));
      if (!await cryptoImpl.subtle.verify("HMAC", hmac, bytes, raw)) return new Response(null, { status: 401 });
      let event;
      try {
        event = JSON.parse(new TextDecoder().decode(raw));
      } catch {
        return new Response(null, { status: 400 });
      }
      if (event?.event !== "charge.success" || !REFERENCE.test(event.data?.reference || "")) return new Response(null, { status: 200 });
      try {
        const payment = await order(event.data.reference);
        if (!payment) return new Response(null, { status: 200 });
        if (await verify(payment) === "pending") return new Response(null, { status: 503 });
        return new Response(null, { status: 200 });
      } catch (error) {
        return new Response(null, { status: error instanceof PaymentError && error.status === 422 ? 422 : 503 });
      }
    }
  };
}

// supabase/functions/paystack-duet-webhook/index.ts
var payments = createDuetPayments({ env: (key) => Deno.env.get(key) });
Deno.serve((request) => payments.webhook(request));
