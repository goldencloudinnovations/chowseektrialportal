import { createClient } from "https://esm.sh/@supabase/supabase-js@2.95.0?bundle";

const SUPABASE_URL = "https://api.chowseek.com/api/v1";
const SUPABASE_PUBLISHABLE_KEY = "sb_publishable_nWKfjnHjSSW6-Jj_zX8ADd_NFoOf6Zt";

const supabase = createClient(SUPABASE_URL, SUPABASE_PUBLISHABLE_KEY, {
  auth: {
    persistSession: true,
    autoRefreshToken: true,
    detectSessionInUrl: true,
  },
});

const $ = (id) => document.getElementById(id);
const views = {
  login: $("login-view"),
  password: $("password-view"),
  denied: $("denied-view"),
  portal: $("portal-view"),
};
let currentOffers = [];
let currentRedemptions = [];
let passwordRecovery = new URLSearchParams(window.location.hash.slice(1)).get("type") === "recovery" ||
  new URLSearchParams(window.location.search).get("type") === "recovery";

function showOnly(name) {
  Object.entries(views).forEach(([key, node]) => node.classList.toggle("hidden", key !== name));
  $("sign-out").classList.toggle("hidden", name !== "portal");
}

function setNotice(message, error = false) {
  const node = $("notice");
  if (!message) {
    node.classList.add("hidden");
    node.textContent = "";
    return;
  }
  node.textContent = message;
  node.classList.remove("hidden");
  node.classList.toggle("error", error);
}

function setBusy(button, busy, busyLabel = "Working…") {
  if (!button.dataset.defaultLabel) button.dataset.defaultLabel = button.textContent;
  button.disabled = busy;
  button.textContent = busy ? busyLabel : button.dataset.defaultLabel;
}

function html(value) {
  return String(value ?? "")
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;")
    .replaceAll("'", "&#039;");
}

function localDateTimeInput(date = new Date()) {
  const offsetMs = date.getTimezoneOffset() * 60_000;
  return new Date(date.getTime() - offsetMs).toISOString().slice(0, 16);
}

function toIsoOrNull(value) {
  if (!value) return null;
  const d = new Date(value);
  if (Number.isNaN(d.getTime())) throw new Error("Enter a valid date and time.");
  return d.toISOString();
}

function formatDate(value) {
  if (!value) return "—";
  const d = new Date(value);
  return Number.isNaN(d.getTime()) ? "—" : new Intl.DateTimeFormat(undefined, {
    dateStyle: "medium",
    timeStyle: "short",
  }).format(d);
}

function offerStatus(offer, claimedCount = 0) {
  const now = Date.now();
  const from = new Date(offer.valid_from).getTime();
  const until = offer.valid_until ? new Date(offer.valid_until).getTime() : null;
  if (!offer.active) return ["Inactive", ""];
  if (from > now) return ["Scheduled", ""];
  if (until && until <= now) return ["Closed", "expired"];
  if (
    offer.max_redemptions !== null &&
    offer.max_redemptions !== undefined &&
    claimedCount >= offer.max_redemptions
  ) {
    return ["Limit reached", "expired"];
  }
  return ["Active", "active"];
}

async function isPortalAdmin() {
  const { data, error } = await supabase.rpc("is_chowseek_portal_admin");
  if (error) throw error;
  return data === true;
}

async function routeAuthenticatedUser() {
  if (passwordRecovery) {
    showOnly("password");
    return;
  }
  const { data: { user }, error } = await supabase.auth.getUser();
  if (error || !user) {
    showOnly("login");
    return;
  }
  try {
    if (!(await isPortalAdmin())) {
      showOnly("denied");
      setNotice("This account is signed in, but it is not authorized for the Chowseek trial portal.", true);
      return;
    }
    showOnly("portal");
    setNotice("");
    await loadPortal();
  } catch (err) {
    showOnly("denied");
    setNotice(`Could not verify portal access: ${err.message}`, true);
  }
}

async function loadPortal() {
  const [offersResult, redemptionsResult] = await Promise.all([
    supabase
      .from("chowseek_trial_offers")
      .select("id,organization_name,match_type,match_value,duration,is_beta_tester,active,valid_from,valid_until,max_redemptions,notes,created_at,updated_at")
      .order("created_at", { ascending: false }),
    supabase
      .from("chowseek_trial_redemptions")
      .select("id,offer_id,email,trial_started_at,trial_ends_at,revoked_at,created_at")
      .order("trial_started_at", { ascending: false }),
  ]);
  if (offersResult.error) throw offersResult.error;
  if (redemptionsResult.error) throw redemptionsResult.error;
  currentOffers = offersResult.data ?? [];
  currentRedemptions = redemptionsResult.data ?? [];
  renderPortal();
}

function renderPortal() {
  const now = Date.now();
  const redemptionCounts = new Map();
  const isRedemptionActive = (row) => !row.revoked_at && new Date(row.trial_ends_at).getTime() > now;
  for (const row of currentRedemptions) {
    const entry = redemptionCounts.get(row.offer_id) ?? { total: 0, active: 0 };
    entry.total += 1;
    if (isRedemptionActive(row)) entry.active += 1;
    redemptionCounts.set(row.offer_id, entry);
  }

  const activeOffers = currentOffers.filter((offer) => {
    const counts = redemptionCounts.get(offer.id) ?? { total: 0, active: 0 };
    return offerStatus(offer, counts.total)[0] === "Active";
  }).length;
  const activeTrials = currentRedemptions.filter(isRedemptionActive).length;
  $("stat-active-offers").textContent = activeOffers;
  $("stat-active-trials").textContent = activeTrials;
  $("stat-redemptions").textContent = currentRedemptions.length;

  $("offers-empty").classList.toggle("hidden", currentOffers.length !== 0);
  $("offers-list").innerHTML = currentOffers.map((offer) => {
    const counts = redemptionCounts.get(offer.id) ?? { total: 0, active: 0 };
    const [status, statusClass] = offerStatus(offer, counts.total);
    const matcher = offer.match_type === "domain" ? `@${offer.match_value}` : offer.match_value;
    const durationLabel = offer.duration === "1_week"
      ? "1 week"
      : offer.duration === "2_weeks"
      ? "2 weeks"
      : "1 month";
    const betaBadge = offer.is_beta_tester ? `<span class="badge active">Beta tester</span>` : "";
    const limitLabel = offer.max_redemptions === null || offer.max_redemptions === undefined
      ? "Unlimited"
      : `Limit: ${counts.total}/${offer.max_redemptions}`;
    return `<article class="offer" data-offer-id="${html(offer.id)}">
      <div>
        <div class="offer-meta"><span class="badge ${statusClass}">${html(status)}</span>${betaBadge}<span>${html(durationLabel)}</span><span>${offer.match_type === "domain" ? "Domain" : "Exact email"}: <strong>${html(matcher)}</strong></span><span>${counts.active} active / ${counts.total} claimed (${html(limitLabel)})</span></div>
        <h3>${html(offer.organization_name)}</h3>
        <div class="offer-meta"><span>From ${html(formatDate(offer.valid_from))}</span><span>New claims end ${html(formatDate(offer.valid_until))}</span></div>
        ${offer.notes ? `<p class="offer-note">${html(offer.notes)}</p>` : ""}
      </div>
      <div class="actions">
        <button class="secondary edit-limit" type="button" data-id="${html(offer.id)}" data-limit="${offer.max_redemptions ?? ""}">Edit limit</button>
        <button class="secondary toggle-offer" type="button" data-id="${html(offer.id)}" data-active="${offer.active}">${offer.active ? "Pause" : "Activate"}</button>
        <button class="danger delete-offer" type="button" data-id="${html(offer.id)}" ${counts.total ? 'disabled title="Offers with redemptions are retained for audit history"' : ""}>Delete</button>
      </div>
    </article>`;
  }).join("");

  const offersById = new Map(currentOffers.map((offer) => [offer.id, offer]));
  $("redemptions-empty").classList.toggle("hidden", currentRedemptions.length !== 0);
  $("redemptions-table").classList.toggle("hidden", currentRedemptions.length === 0);
  $("redemptions-body").innerHTML = currentRedemptions.map((row) => {
    const revoked = Boolean(row.revoked_at);
    const active = !revoked && new Date(row.trial_ends_at).getTime() > now;
    const offer = offersById.get(row.offer_id);
    const orgLabel = offer ? offer.organization_name : "Unknown offer";
    const betaTag = offer?.is_beta_tester ? ` <span class="badge active">Beta tester</span>` : "";
    const statusLabel = revoked ? "Revoked" : active ? "Active" : "Ended";
    const actionHtml = active
      ? `<button class="danger revoke-redemption" type="button" data-id="${html(row.id)}" data-email="${html(row.email)}">Revoke</button>`
      : "—";
    return `<tr><td>${html(row.email)}</td><td>${html(orgLabel)}${betaTag}</td><td>${html(formatDate(row.trial_started_at))}</td><td>${html(formatDate(row.trial_ends_at))}</td><td><span class="badge ${active ? "active" : "expired"}">${statusLabel}</span></td><td>${actionHtml}</td></tr>`;
  }).join("");
}

$("match-type").addEventListener("change", () => {
  const exact = $("match-type").value === "exact_email";
  $("match-label").textContent = exact ? "Exact email address" : "Email domain";
  $("match-value").placeholder = exact ? "reporter@school.edu" : "school.edu";
  $("match-value").type = exact ? "email" : "text";
});

function syncRedemptionLimitInput() {
  const limited = $("limit-redemptions").checked;
  const input = $("max-redemptions");
  input.disabled = !limited;
  input.required = limited;
  $("max-redemptions-field").classList.toggle("hidden", !limited);
  if (limited && (!input.value || Number.parseInt(input.value, 10) < 1)) {
    input.value = "1";
  }
}
$("limit-redemptions").addEventListener("change", syncRedemptionLimitInput);

$("login-form").addEventListener("submit", async (event) => {
  event.preventDefault();
  setNotice("");
  const button = $("login-submit");
  setBusy(button, true, "Signing in…");
  const email = $("login-email").value.trim();
  const password = $("login-password").value;
  try {
    const { error } = await supabase.auth.signInWithPassword({ email, password });
    if (error) throw error;
    await routeAuthenticatedUser();
  } catch (err) {
    setNotice(err.message || "Sign-in failed.", true);
  } finally {
    setBusy(button, false);
  }
});

$("forgot-password").addEventListener("click", async () => {
  const email = $("login-email").value.trim();
  if (!email) {
    setNotice("Enter the admin email first, then request a password reset.", true);
    return;
  }
  try {
    const redirectTo = new URL("./", window.location.href).href;
    const { error } = await supabase.auth.resetPasswordForEmail(email, { redirectTo });
    if (error) throw error;
    setNotice("If that account exists, Supabase sent a password-reset link. The deployed portal URL must be in Supabase Auth Redirect URLs.");
  } catch (err) {
    setNotice(err.message || "Could not request a password reset.", true);
  }
});

$("password-form").addEventListener("submit", async (event) => {
  event.preventDefault();
  const password = $("new-password").value;
  try {
    const { error } = await supabase.auth.updateUser({ password });
    if (error) throw error;
    passwordRecovery = false;
    history.replaceState(null, "", new URL("./", window.location.href).pathname);
    setNotice("Password updated.");
    await routeAuthenticatedUser();
  } catch (err) {
    setNotice(err.message || "Could not update the password.", true);
  }
});

$("offer-form").addEventListener("submit", async (event) => {
  event.preventDefault();
  const button = $("create-offer");
  setBusy(button, true, "Creating…");
  setNotice("");
  try {
    let matchValue = $("match-value").value.trim().toLowerCase();
    if ($("match-type").value === "domain") matchValue = matchValue.replace(/^@+/, "");
    let maxRedemptions = null;
    if ($("limit-redemptions").checked) {
      const parsed = Number.parseInt($("max-redemptions").value, 10);
      if (!Number.isInteger(parsed) || parsed < 1) {
        throw new Error("Maximum redemptions must be a whole number of at least 1.");
      }
      maxRedemptions = parsed;
    }
    const rawDuration = $("duration").value;
    const duration = rawDuration === "1_week" || rawDuration === "2_weeks"
      ? rawDuration
      : "1_month";
    const payload = {
      organization_name: $("organization-name").value.trim(),
      match_type: $("match-type").value,
      match_value: matchValue,
      duration,
      is_beta_tester: $("is-beta-tester").checked,
      active: $("active").checked,
      valid_from: toIsoOrNull($("valid-from").value),
      valid_until: toIsoOrNull($("valid-until").value),
      max_redemptions: maxRedemptions,
      notes: $("notes").value.trim() || null,
    };
    const { data: inserted, error } = await supabase
      .from("chowseek_trial_offers")
      .insert(payload)
      .select("id")
      .single();
    if (error) throw error;
    let inviteStatus = "";
    if (payload.match_type === "exact_email" && payload.active) {
      try {
        const { data: inviteData, error: inviteError } = await supabase.functions.invoke(
          "send-trial-invite",
          {
            body: {
              offer_id: inserted?.id ?? null,
              email: payload.match_value,
              is_beta_tester: payload.is_beta_tester,
              duration: payload.duration,
            },
          },
        );
        if (inviteError || !inviteData?.sent) {
          inviteStatus = " (Approval saved, but the invite email could not be sent.)";
        } else {
          inviteStatus = payload.is_beta_tester
            ? ` Beta test invite email sent to ${payload.match_value}.`
            : ` Invite email sent to ${payload.match_value}.`;
        }
      } catch {
        inviteStatus = " (Approval saved, but the invite email could not be sent.)";
      }
    }
    $("offer-form").reset();
    $("match-type").value = "exact_email";
    $("duration").value = "1_month";
    $("is-beta-tester").checked = false;
    $("active").checked = true;
    $("limit-redemptions").checked = true;
    $("max-redemptions").value = "1";
    syncRedemptionLimitInput();
    $("valid-from").value = localDateTimeInput();
    $("match-type").dispatchEvent(new Event("change"));
    const durationText = duration === "1_week"
      ? "one week"
      : duration === "2_weeks"
      ? "two weeks"
      : "one month";
    setNotice(`Approval created. Matching verified accounts will receive ${durationText} when they next sign in/use Chowseek.${inviteStatus}`);
    await loadPortal();
  } catch (err) {
    const duplicate = err.code === "23505";
    setNotice(duplicate ? "That domain or exact email already has an approval. Reactivate the existing approval instead." : (err.message || "Could not create approval."), true);
  } finally {
    setBusy(button, false);
  }
});

$("offers-list").addEventListener("click", async (event) => {
  const editLimit = event.target.closest(".edit-limit");
  const toggle = event.target.closest(".toggle-offer");
  const del = event.target.closest(".delete-offer");
  if (!editLimit && !toggle && !del) return;
  setNotice("");
  try {
    if (editLimit) {
      const id = editLimit.dataset.id;
      const current = editLimit.dataset.limit || "";
      const raw = window.prompt(
        "Enter maximum redemptions (whole number >= 1), or leave blank for unlimited:",
        current,
      );
      if (raw === null) return;
      const trimmed = raw.trim();
      let nextLimit = null;
      if (trimmed !== "") {
        const parsed = Number.parseInt(trimmed, 10);
        if (!Number.isInteger(parsed) || parsed < 1) {
          setNotice("Maximum redemptions must be a whole number >= 1, or blank for unlimited.", true);
          return;
        }
        nextLimit = parsed;
      }
      editLimit.disabled = true;
      const { error } = await supabase.from("chowseek_trial_offers").update({ max_redemptions: nextLimit }).eq("id", id);
      if (error) throw error;
      setNotice(nextLimit === null ? "Redemption limit disabled (unlimited)." : `Redemption limit updated to ${nextLimit}.`);
    } else if (toggle) {
      toggle.disabled = true;
      const id = toggle.dataset.id;
      const next = toggle.dataset.active !== "true";
      const { error } = await supabase.from("chowseek_trial_offers").update({ active: next }).eq("id", id);
      if (error) throw error;
      setNotice(next ? "Approval activated." : "Approval paused. Existing trials are unchanged.");
    } else if (del) {
      const id = del.dataset.id;
      if (!window.confirm("Delete this unused approval?")) return;
      del.disabled = true;
      const { error } = await supabase.from("chowseek_trial_offers").delete().eq("id", id);
      if (error) throw error;
      setNotice("Approval deleted.");
    }
    await loadPortal();
  } catch (err) {
    setNotice(err.message || "Could not update approval.", true);
    await loadPortal();
  }
});

$("redemptions-body").addEventListener("click", async (event) => {
  const revoke = event.target.closest(".revoke-redemption");
  if (!revoke) return;
  const id = revoke.dataset.id;
  const email = revoke.dataset.email || "this account";
  if (!window.confirm(`Revoke the active trial for ${email} immediately?`)) return;
  setNotice("");
  revoke.disabled = true;
  try {
    const { data, error } = await supabase.rpc("revoke_chowseek_trial_redemption", { p_redemption_id: id });
    if (error) throw error;
    setNotice(data ? `Trial revoked for ${email}.` : `Trial for ${email} was already revoked.`);
    await loadPortal();
  } catch (err) {
    setNotice(err.message || "Could not revoke trial.", true);
    await loadPortal();
  }
});

$("refresh").addEventListener("click", async () => {
  try {
    await loadPortal();
    setNotice("Portal data refreshed.");
  } catch (err) {
    setNotice(err.message || "Refresh failed.", true);
  }
});

async function signOut() {
  await supabase.auth.signOut();
  currentOffers = [];
  currentRedemptions = [];
  $("login-password").value = "";
  $("new-password").value = "";
  window.location.reload();
}
$("sign-out").addEventListener("click", signOut);
$("denied-sign-out").addEventListener("click", signOut);

supabase.auth.onAuthStateChange(async (event) => {
  if (event === "PASSWORD_RECOVERY") {
    passwordRecovery = true;
    showOnly("password");
    setNotice("Choose a new admin password.");
  }
});

$("valid-from").value = localDateTimeInput();
syncRedemptionLimitInput();
await routeAuthenticatedUser();
