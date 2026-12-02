/** Was partner.php?action=stats|payout_request — referral dashboard and payout requests. */
import { Router } from "express";
import { ReferralEarning, User, Withdrawal } from "../models/index.js";
import { ApiError } from "../lib/errors.js";
import { fmt2, money, round2 } from "../lib/body.js";
import { row } from "../lib/serialize.js";
import * as settings from "../services/settings.js";
import * as referrals from "../services/referrals.js";

const router = Router();

async function sum(model, match) {
  const [r] = await model.aggregate([{ $match: match }, { $group: { _id: null, total: { $sum: "$amount" } } }]);
  return round2(r?.total ?? 0);
}

const balanceParts = async (uid) => ({
  earned: await sum(ReferralEarning, { user_id: uid }),
  withdrawn: await sum(Withdrawal, { user_id: uid, status: "approved" }),
  pending: await sum(Withdrawal, { user_id: uid, status: "pending" }),
});

router.get("/stats", async (req, res) => {
  const uid = req.user.id;
  await referrals.backfill(uid);

  const me = await User.findById(uid, { referral_code: 1 }).lean();
  const totalReferrals = await User.countDocuments({ referred_by: uid });
  const { earned, withdrawn, pending } = await balanceParts(uid);

  // recent earnings with the referred friend's name (or the admin's, for manual adjustments)
  const earningDocs = await ReferralEarning.find({ user_id: uid }).sort({ created_at: -1, _id: -1 }).limit(10).lean();
  const nameIds = [...new Set(earningDocs.flatMap((e) => [e.referred_user_id, e.adjusted_by_admin_id]).filter((x) => x != null))];
  const names = new Map((await User.find({ _id: { $in: nameIds } }, { name: 1 }).lean()).map((u) => [u._id, u.name]));
  const recentEarnings = earningDocs.map((e) => ({
    id: e._id,
    amount: e.amount,
    description: e.description ?? null,
    created_at: row(e).created_at,
    referred_user_name: names.get(e.referred_user_id) ?? null,
    user_name: names.get(e.referred_user_id) ?? names.get(e.adjusted_by_admin_id) ?? null,
    adjusted_by_admin_id: e.adjusted_by_admin_id ?? null,
    is_admin_adjustment: e.is_admin_adjustment ? 1 : 0,
    referred_user_id: e.referred_user_id ?? null,
  }));

  const withdrawals = (
    await Withdrawal.find({ user_id: uid }, { amount: 1, status: 1, transaction_id: 1, requested_at: 1, screenshot_url: 1 })
      .sort({ requested_at: -1 })
      .limit(20)
      .lean()
  ).map(row);

  const referredDocs = await User.find({ referred_by: uid }, { name: 1, email: 1, created_at: 1 }).sort({ created_at: -1 }).limit(50).lean();
  const earningByFriend = new Map(
    (
      await ReferralEarning.find({ user_id: uid, referred_user_id: { $in: referredDocs.map((u) => u._id) } }, { referred_user_id: 1, amount: 1 })
        .sort({ _id: 1 })
        .lean()
    ).map((e) => [e.referred_user_id, e.amount]),
  );
  const referred = referredDocs.map((u) => ({
    id: u._id,
    name: u.name,
    user_name: u.name,
    email: u.email,
    created_at: row(u).created_at,
    earning_amount: earningByFriend.get(u._id) ?? null,
    commission_amount: earningByFriend.get(u._id) ?? null,
  }));

  const minPayout = await settings.get("minWithdrawalAmount", "100");
  const balance = round2(earned - withdrawn - pending);

  // Same keys as partner.php (several are aliases PartnerProgram.jsx reads).
  res.json({
    referral_code: me?.referral_code ?? String(uid),
    stats: {
      total_referrals: totalReferrals,
      total_earned: fmt2(earned),
      total_withdrawn: fmt2(withdrawn),
      pending_withdrawal: fmt2(pending),
      min_payout: minPayout,
    },
    recentEarnings,
    withdrawalHistory: withdrawals,
    referredUsers: referred,
    referrals: totalReferrals,
    referrals_list: referred,
    earnings: recentEarnings,
    payouts: withdrawals,
    total_pay: fmt2(earned),
    balance: fmt2(balance),
    min_payout: minPayout,
  });
});

/**
 * Balance = everything earned − approved payouts − pending payouts.
 * (PHP subtracted 'processed' payouts, a status that never exists in this
 * table, so already-approved money could be withdrawn a second time.)
 */
router.post("/payouts", async (req, res) => {
  const uid = req.user.id;
  const amount = money(req.body, "amount");
  if (amount == null || !(amount > 0)) throw ApiError.badRequest("Enter a valid amount");
  const min = await settings.getNumber("minWithdrawalAmount", 100);
  if (amount < min) throw ApiError.badRequest(`Minimum payout is ₹${Number(min.toFixed(2))}`);

  // Short per-user lock so two quick clicks can't both pass the balance check.
  const now = new Date();
  const locked = await User.findOneAndUpdate(
    { _id: uid, $or: [{ payout_lock: null }, { payout_lock: { $lt: new Date(now.getTime() - 30_000) } }] },
    { $set: { payout_lock: now } },
  );
  if (!locked) throw ApiError.conflict("A payout request is already being processed. Please wait a moment.");
  try {
    const { earned, withdrawn, pending } = await balanceParts(uid);
    if (amount > round2(earned - withdrawn - pending)) throw ApiError.badRequest("Insufficient balance");
    await Withdrawal.create({ user_id: uid, amount, status: "pending", requested_at: new Date() });
  } finally {
    await User.updateOne({ _id: uid }, { $set: { payout_lock: null } });
  }
  res.json({ success: true, message: "Payout request submitted" });
});

export default router;
